"""만들기: 보컬 분리, 음표 추출, 가사 정렬을 하고 곡 폴더에 결과를 남긴다."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, NotRequired, TypedDict

import numpy as np

from thebooth import (
    cache,
    gpu_failure,
    lyric_alignment,
    lyrics,
    models,
    pipeline,
    pitch,
    preview_video,
    song_notes,
    song_status,
)
from thebooth.audio import Audio
from thebooth.failures import log_unexpected
from thebooth.lyric_alignment import LyricLines, alignment_grade, badly_aligned
from thebooth.make_options import Factories
from thebooth.prepared_job import PreparedJob
from thebooth.progress import JobCancelled, Progress
from thebooth.song import Song, SongStatus, require_source
from thebooth.song_settings import validate_settings
from thebooth.song_status import ResultKey
from thebooth.stems import Stems

if TYPE_CHECKING:
    from thebooth.align import Alignment
    from thebooth.alignment_report import AlignmentReport
    from thebooth.library import Library

KARAOKE_MODEL = "melband-roformer-karaoke"
ALIGN_VOCALS_MODEL = "htdemucs"


@dataclass(frozen=True)
class _Work:
    """만들기 한 건 동안 단계마다 함께 쓰는 값."""

    lib: Library
    song: Song
    folder: Path
    prepared: PreparedJob
    factories: Factories
    reporter: Progress
    # 시작할 때의 결과 상태와 지금 설정의 결과 키
    state: SongStatus
    separation_key: ResultKey
    note_key: ResultKey
    alignment_key: ResultKey | None
    # 캐시를 다시 쓴 단계
    hits: dict[str, bool]


def prepare_make(
    lib: Library,
    song_id: str,
    factories: Factories,
) -> PreparedJob:
    from thebooth import align

    with lib.lock:
        song = lib.read(song_id)
        validate_settings(song.make_settings)
        source = lib.folder(song_id) / require_source(song).filename
        if not source.is_file() or source.stat().st_size != require_source(song).size:
            raise ValueError("보관된 원곡이 없거나 변경되었습니다.")
        state = lib.status(song, check_audio=False)
        file_paths: list[Path] = [source]
        model_id = None
        if state["separation"] != "ready" and factories.separator is None:
            models.require_installed(song.make_settings.model_id, lib.models_root)
            model_id = song.make_settings.model_id
        pitch_checkpoint = None
        if state["notes"] != "ready" and factories.pitch is None:
            pitch_checkpoint = pitch.require_ready(
                song.make_settings.pitch_extractor, lib.models_root
            )
            file_paths.append(pitch_checkpoint)
        align_checkpoint = None
        if song.has_lyrics:
            lib._load_lyrics(song)
            folder = lib.folder(song_id) / "lyrics"
            file_paths.append(folder / "lyrics.txt")
            if song.has_lyrics_extra:
                file_paths.append(folder / "lyrics-extra.txt")
            if state["alignment"] != "ready" and factories.aligner is None:
                align_checkpoint = align.require_ready(lib.models_root)
                file_paths.append(align_checkpoint)
        return PreparedJob(
            tuple((p, p.stat().st_size) for p in file_paths),
            model_id,
            pitch_checkpoint,
            align_checkpoint,
        )


def _align(
    work: _Work, mix: Audio, vocals: Audio, lyric: LyricLines
) -> tuple[Alignment, AlignmentReport]:
    """가사를 정렬한다. 카라오케 모델 곡이 크게 어긋나면 다른 모델의 보컬로 한 번 더 한다.

    카라오케 모델은 코러스를 반주로 보내서 정렬기가 들을 수 없는 가사가 생긴다.
    다시 뽑은 보컬은 정렬에만 쓰고 곡의 분리 결과는 바꾸지 않는다.
    """
    from thebooth.alignment_report import AlignmentFailed

    song, reporter = work.song, work.reporter

    def attempt(sound: Audio) -> tuple[Alignment, AlignmentReport]:
        return lyric_alignment.align_lyrics(
            sound,
            lyric,
            work.lib.models_root,
            reporter,
            work.factories.aligner,
            work.prepared.align_checkpoint,
            source=song.id,
        )

    aligned: Alignment | None = None
    try:
        aligned, report = attempt(vocals)
    except AlignmentFailed as exc:
        # 예외를 보관하면 traceback이 정렬 모델을 붙잡으므로 결과만 남긴다.
        report = exc.report
    if song.make_settings.model_id == KARAOKE_MODEL and badly_aligned(report):
        from thebooth.devices import release_memory

        reporter.check_cancelled()
        # 실패한 정렬의 모델은 예외가 사라진 지금에야 풀린다. 다음 모델을 올리기 전에 놓는다.
        release_memory()
        try:
            reporter.stage("align")
            reporter.message("가사가 크게 어긋나 다른 모델의 보컬로 다시 정렬 중...")
            again, new_report = attempt(_other_vocals(work, mix))
        except models.ModelNotInstalledError:
            reporter.message(
                f"{ALIGN_VOCALS_MODEL} 모델을 받으면 다른 보컬로 다시 정렬할 수 있습니다."
            )
        except JobCancelled:
            raise
        except Exception as exc:
            if aligned is None and gpu_failure.is_gpu_error(exc):
                raise
            reporter.message(f"다른 모델의 보컬로 정렬하지 못했습니다 ({type(exc).__name__}).")
        else:
            if alignment_grade(new_report) > alignment_grade(report):
                return again, new_report
    if aligned is None:
        raise AlignmentFailed(report)
    return aligned, report


def _other_vocals(work: _Work, mix: Audio) -> Audio:
    models_root, separator = work.lib.models_root, work.factories.separator
    key = pipeline._cache_key(ALIGN_VOCALS_MODEL, video_source=require_source(work.song).video)
    saved = cache.load(work.lib.cache_root, song_status.separation_input_sha(work.song), key)
    if saved is not None and saved.vocals.shape == mix.shape:
        return saved.vocals
    if separator is None:
        models.require_installed(ALIGN_VOCALS_MODEL, models_root)
    stems, _ = pipeline.separate_audio(
        mix, ALIGN_VOCALS_MODEL, models_root, work.reporter, separator
    )
    return np.asarray(stems.vocals, dtype=np.float32)


def _start(
    lib: Library, song_id: str, prepared: PreparedJob, factories: Factories, reporter: Progress
) -> tuple[_Work, Audio]:
    """원곡을 읽고 준비한 뒤로 바뀌지 않았는지 확인한다."""
    with lib.lock:
        song = lib.read(song_id)
        folder = lib.folder(song_id)
    reporter.stage("load")
    reporter.check_cancelled()
    source = folder / require_source(song).filename
    source_before = source.stat()
    mix = lib.load_source_audio(song)
    if mix.shape[1] == 0:
        raise ValueError("오디오가 비어 있습니다.")
    digest = cache.file_sha256(source)
    source_stat = source.stat()
    if (
        digest != require_source(song).sha256
        or source_before.st_size != source_stat.st_size
        or source_before.st_mtime_ns != source_stat.st_mtime_ns
    ):
        raise ValueError("보관된 원곡이 변경되었습니다.")
    with lib.lock:
        song = lib.read(song_id)
        if require_source(song).mtime_ns != source_stat.st_mtime_ns:
            require_source(song).mtime_ns = source_stat.st_mtime_ns
            lib.save(song)
        state = lib.status(song)
        separation_key, note_key, alignment_key = song_status.result_keys(lib, song)
    hits = {"separation": False, "notes": False, "alignment": False}
    work = _Work(
        lib=lib,
        song=song,
        folder=folder,
        prepared=prepared,
        factories=factories,
        reporter=reporter,
        state=state,
        separation_key=separation_key,
        note_key=note_key,
        alignment_key=alignment_key,
        hits=hits,
    )
    return work, mix


def _separated(work: _Work, mix: Audio) -> Stems:
    """캐시에 있거나 새로 분리한 결과. 길이나 형식이 다른 캐시는 쓰지 않는다."""
    song, reporter = work.song, work.reporter
    stems = cache.load(
        work.lib.cache_root,
        song_status.separation_input_sha(song),
        str(work.separation_key["model_key"]),
    )
    if stems is not None and not (
        stems.vocals.shape == stems.accompaniment.shape == mix.shape
        and stems.vocals.dtype == stems.accompaniment.dtype == np.float32
    ):
        stems = None
    if stems is not None:
        work.hits["separation"] = True
        reporter.message("분리 캐시 재사용")
        return stems
    reporter.stage("separate")
    reporter.check_cancelled()
    stems, _ = pipeline.separate_audio(
        mix,
        song.make_settings.model_id,
        work.lib.models_root,
        reporter,
        work.factories.separator,
    )
    if not (stems.vocals.shape == stems.accompaniment.shape == mix.shape):
        raise ValueError("분리 결과의 오디오 길이가 원곡과 다릅니다.")
    return Stems(
        vocals=np.asarray(stems.vocals, dtype=np.float32),
        accompaniment=np.asarray(stems.accompaniment, dtype=np.float32),
    )


def _make_stems(work: _Work, mix: Audio) -> Stems:
    lib, folder = work.lib, work.folder
    stems = cache.load_stems(folder / "stems") if work.state["separation"] == "ready" else None
    if stems is not None and stems.vocals.shape != mix.shape:
        stems = None
    if stems is None:
        stems = _separated(work, mix)
        work.reporter.check_cancelled()
        with lib.lock:
            current = lib.read(work.song.id)
            # 두 파일을 교체하는 중 중단되면 옛 기록과 새 파일이 섞여 ready가 되지 않게 한다.
            current.results.separation = None
            lib.save(current)
            cache.save_stems(folder / "stems", stems)
            current.results.separation = work.separation_key
            lib.save(current)
    return stems


def _make_notes(work: _Work, vocals: Audio) -> None:
    lib, reporter = work.lib, work.reporter
    extractor = work.song.make_settings.pitch_extractor
    path = work.folder / "notes.json"
    melody_key = f"{work.note_key['extractor_key']}-v{work.note_key['version']}"
    if work.state["notes"] == "ready" and cache.load_curve_file(path, melody_key) is not None:
        return
    cached = cache.melody_path(
        lib.cache_root,
        song_status.separation_input_sha(work.song),
        str(work.separation_key["model_key"]),
        melody_key,
    )
    notes = cache.load_melody_file(cached, melody_key)
    curve = cache.load_curve_file(cached, melody_key)
    if notes is None or curve is None:
        reporter.stage("pitch")
        reporter.message(f"음높이 추출 중 ({extractor})...")
        reporter.check_cancelled()
        notes, curve = pipeline.extract_notes(
            vocals,
            extractor,
            lib.models_root,
            reporter,
            work.factories.pitch,
            work.prepared.pitch_checkpoint,
        )
    else:
        work.hits["notes"] = True
        reporter.message("음표 캐시 재사용")
    reporter.check_cancelled()
    with lib.lock:
        cache.save_melody_file(path, melody_key, notes, curve)
        current = lib.read(work.song.id)
        current.results.notes = work.note_key
        lib.save(current)


def _cached_alignment(
    work: _Work, align_key: ResultKey, vocals: Audio, units: list[lyrics.LyricUnit], count: int
) -> tuple[Alignment, AlignmentReport] | None:
    aligned = cache.load_alignment(work.lib.cache_root, align_key, count)
    if aligned is None:
        return None
    from thebooth import align, alignment_report, alignment_tidy

    # 이전 버전이 남긴 정렬 캐시도 늘어진 음절 끝을 다시 자른다.
    cached_mono = align._mono16(vocals)
    aligned, trims = alignment_tidy.tidy(aligned, cached_mono)
    report = alignment_report.analyze(aligned, units, cached_mono)
    alignment_report.review_blocks(report, aligned, units, cached_mono, trims)
    if report.failed_blocks or report.result == "failure":
        return None
    return aligned, report


def _new_alignment(
    work: _Work,
    alignment_key: ResultKey,
    mix: Audio,
    vocals: Audio,
    lyric: LyricLines,
) -> tuple[Alignment, AlignmentReport]:
    """가사를 새로 정렬하고 성공·실패를 곡의 마지막 정렬 기록에 남긴다."""
    work.reporter.message("가사 강제 정렬 중 (Whisper large-v3)...")
    work.reporter.check_cancelled()
    from thebooth.alignment_report import AlignmentFailed

    def remember(path: str | None, result: str) -> None:
        song_status.remember_alignment_log(work.lib, work.song.id, path, result, alignment_key)

    try:
        aligned, report = _align(work, mix, vocals, lyric)
    except AlignmentFailed as exc:
        remember(exc.report.log_path, "failure")
        raise
    except JobCancelled:
        raise
    except Exception as exc:
        # 그래픽카드 오류는 가사 문제가 아니므로 정렬 실패로 남기지 않는다.
        if not gpu_failure.is_gpu_error(exc):
            remember(None, "failure")
        raise
    remember(report.log_path, report.result)
    return aligned, report


def _make_alignment(work: _Work, alignment_key: ResultKey, mix: Audio, vocals: Audio) -> None:
    lib, song, reporter = work.lib, work.song, work.reporter
    lines, units = lib._load_lyrics(song)
    lyric = LyricLines(lines, units, song.make_settings.lyrics_lang)
    align_key = song_status.align_cache_key(alignment_key)
    reporter.stage("align")
    cached = _cached_alignment(work, align_key, vocals, units, len(lines))
    if cached is None:
        aligned, report = _new_alignment(work, alignment_key, mix, vocals, lyric)
    else:
        aligned, report = cached
        work.hits["alignment"] = True
        reporter.message("정렬 캐시 재사용")
        song_status.remember_alignment_log(lib, song.id, None, "success", alignment_key)
    reporter.check_cancelled()
    cache.save_alignment_file(work.folder / "alignment.json", align_key, aligned, report.detail())
    with lib.lock:
        current = lib.read(song.id)
        current.results.alignment = alignment_key
        lib.save(current)


def _make_preview_video(work: _Work) -> str | None:
    """영상 곡의 미리보기 사본을 만든다. 만들지 못하면 경고 문구를 돌려준다."""
    work.reporter.check_cancelled()
    # 이 지점 이후에는 만들기 결과가 이미 저장되어 사본 취소만 경고로 남긴다.
    work.reporter.stage("proxy")
    try:
        preview_video.create(work.lib, work.song, work.reporter)
    except JobCancelled:
        return "미리보기 영상은 편집기를 열 때 다시 만듭니다."
    except Exception as exc:
        log_unexpected(exc)
        return "미리보기 영상을 만들지 못했습니다. 편집기에서 다시 만들 수 있습니다."
    return None


class MakeResult(TypedDict):
    song_id: str
    cache_hit: dict[str, bool]
    status: SongStatus
    warning: NotRequired[str]


def make(
    lib: Library, song_id: str, prepared: PreparedJob, factories: Factories, reporter: Progress
) -> MakeResult:
    reporter.check_cancelled()
    lib.recheck(prepared)
    work, mix = _start(lib, song_id, prepared, factories, reporter)
    reporter.check_cancelled()
    stems = _make_stems(work, mix)
    reporter.check_cancelled()
    _make_notes(work, stems.vocals)
    reporter.check_cancelled()
    if (
        work.song.has_lyrics
        and work.alignment_key is not None
        and work.state["alignment"] != "ready"
    ):
        _make_alignment(work, work.alignment_key, mix, stems.vocals)
    song_notes.follow_lyrics(lib, song_id)
    result: MakeResult = {
        "song_id": song_id,
        "cache_hit": work.hits,
        "status": lib.status(lib.read(song_id)),
    }
    if require_source(work.song).video and preview_video.status(work.folder, work.song) != "ready":
        warning = _make_preview_video(work)
        if warning is not None:
            result["warning"] = warning
    return result
