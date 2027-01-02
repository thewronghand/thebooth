"""곡의 원곡: 가져오기, 영상에서 뽑은 음원의 검사·복구, 음원 바꾸기."""

from __future__ import annotations

import os
import shutil
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING

from pedalboard.io import AudioFile

from thebooth import audio, cache, models
from thebooth.song import UNTITLED, ResultKeys, Song, Source, require_source
from thebooth.song_sweep import SOURCE_TEMP_PREFIX
from thebooth.video_options import (
    VIDEO_FFMPEG_MISSING,
    VIDEO_UNREADABLE,
    detect_video,
    extract_video_audio,
    validate_video,
)

if TYPE_CHECKING:
    from thebooth.library import Library

# 음원을 바꾸면 의미가 없어지는 작업 공간 파일(손으로 고친 음표 말고는 다시 처리하면 생긴다)
DERIVED_FROM_SOURCE = (
    "source-audio.wav",
    "stems",
    "notes.json",
    "note_edits.json",
    "alignment.json",
    "last_alignment_log.json",
    "preview",
    "taste",
)

SOURCE_EXTENSIONS = frozenset(
    {".mp3", ".m4a", ".wav", ".flac", ".ogg", ".webm", ".mp4", ".m4v", ".mov", ".mkv"}
)


def source_audio_path(lib: Library, song: Song) -> Path:
    """영상 곡의 추출 파일을 검사하고 모든 음원 사용처에 같은 경로를 제공한다."""
    folder = lib.folder(song.id)
    if not require_source(song).video:
        return folder / require_source(song).filename
    path = folder / "source-audio.wav"
    try:
        stat = path.stat()
        if (
            stat.st_size != require_source(song).audio_size
            or stat.st_mtime_ns != require_source(song).audio_mtime_ns
        ):
            raise ValueError("추출 음원이 변경되었습니다.")
    except (OSError, ValueError) as exc:
        raise ValueError("추출 음원이 없거나 변경되었습니다. 만들기를 다시 해주세요.") from exc
    return path


def ensure_source_audio(lib: Library, song: Song) -> Path:
    """추출 음원의 무결성을 확인하고 필요하면 원본 영상에서 복구한다."""
    if not require_source(song).video:
        return lib.source_audio_path(song)
    folder = lib.folder(song.id)
    path = folder / "source-audio.wav"
    try:
        before = path.stat()
        digest = cache.file_sha256(path)
        after_hash = path.stat()
        if (before.st_size, before.st_mtime_ns) != (
            after_hash.st_size,
            after_hash.st_mtime_ns,
        ):
            raise ValueError("추출 음원을 확인하는 중 파일이 변경되었습니다.")
    except FileNotFoundError:
        before = None
        digest = None
    except OSError as exc:
        raise ValueError("추출 음원을 읽지 못했습니다. 파일이 사용 중인지 확인해 주세요.") from exc
    if before is None or digest != require_source(song).audio_sha256:
        _restore_source_audio(lib, song, path)
        before = path.stat()
    elif (before.st_size, before.st_mtime_ns) != (
        require_source(song).audio_size,
        require_source(song).audio_mtime_ns,
    ):
        with lib.lock:
            current = lib.read(song.id)
            stat = path.stat()
            if require_source(current).sha256 != require_source(song).sha256 or (
                stat.st_size,
                stat.st_mtime_ns,
            ) != (before.st_size, before.st_mtime_ns):
                raise ValueError("추출 음원을 확인하는 중 파일이 변경되었습니다.")
            require_source(current).audio_size = stat.st_size
            require_source(current).audio_mtime_ns = stat.st_mtime_ns
            lib.save(current)
            song.source = current.source
    return path


def load_source_audio(lib: Library, song: Song) -> audio.Audio:
    """작업 시작 시 추출 음원을 확인하고 필요하면 원본 영상에서 복구한다."""
    path = lib.ensure_source_audio(song)
    if not require_source(song).video:
        return audio.load_audio(path)
    before = path.stat()
    mix = audio.load_audio(path)
    after = path.stat()
    if (
        before.st_size != after.st_size
        or before.st_mtime_ns != after.st_mtime_ns
        or after.st_size != require_source(song).audio_size
        or after.st_mtime_ns != require_source(song).audio_mtime_ns
    ):
        raise ValueError("보관된 추출 음원이 변경되었습니다.")
    return mix


def _restore_source_audio(lib: Library, song: Song, target: Path) -> None:
    from thebooth import tools

    with lib.lock:
        try:
            for old in target.parent.glob(".source-audio-*.wav"):
                if old not in lib._audio_recoveries and not old.is_symlink() and old.is_file():
                    old.unlink(missing_ok=True)
        except OSError as exc:
            raise ValueError("추출 음원의 임시 파일을 정리하지 못했습니다.") from exc
    original = lib.folder(song.id) / require_source(song).filename
    try:
        before = original.stat()
        digest = cache.file_sha256(original)
        after = original.stat()
    except OSError as exc:
        raise ValueError("보관된 원곡이 없거나 변경되었습니다.") from exc
    if digest != require_source(song).sha256 or (before.st_size, before.st_mtime_ns) != (
        after.st_size,
        after.st_mtime_ns,
    ):
        raise ValueError("보관된 원곡이 변경되었습니다.")
    try:
        ffmpeg = tools.ffmpeg_path(lib.models_root)
    except models.ModelNotInstalledError as exc:
        raise ValueError(VIDEO_FFMPEG_MISSING) from exc
    if not validate_video(original, ffmpeg):
        raise ValueError(VIDEO_UNREADABLE)
    failed = True
    with lib.lock:
        with tempfile.NamedTemporaryFile(
            dir=target.parent, prefix=".source-audio-", suffix=".wav", delete=False
        ) as staged:
            temporary = Path(staged.name)
        lib._audio_recoveries.add(temporary)
    try:
        extract_video_audio(original, temporary, ffmpeg)
        audio_sha = cache.file_sha256(temporary)
        with lib.lock:
            current = lib.read(song.id)
            stat = original.stat()
            if require_source(current).sha256 != require_source(song).sha256 or (
                stat.st_size,
                stat.st_mtime_ns,
            ) != (before.st_size, before.st_mtime_ns):
                raise ValueError("보관된 원곡이 변경되었습니다.")
            try:
                os.replace(temporary, target)
            except OSError as exc:
                raise ValueError(
                    "추출 음원을 복구하지 못했습니다. 파일이 사용 중인지 확인해 주세요."
                ) from exc
            restored = target.stat()
            require_source(current).audio_size = restored.st_size
            require_source(current).audio_mtime_ns = restored.st_mtime_ns
            require_source(current).audio_sha256 = audio_sha
            lib.save(current)
            song.source = current.source
        failed = False
    finally:
        with lib.lock:
            lib._audio_recoveries.discard(temporary)
            try:
                temporary.unlink(missing_ok=True)
            except OSError as exc:
                # 이미 실패 중이면 원래 원인을 덮지 않는다.
                if not failed:
                    raise ValueError("추출 음원의 임시 파일을 정리하지 못했습니다.") from exc


def check_source_path(source: Path) -> str:
    if not source.is_absolute() or not source.is_file():
        raise ValueError("원곡은 존재하는 절대 파일 경로여야 합니다.")
    suffix = source.suffix.lower()
    if suffix not in SOURCE_EXTENSIONS:
        raise ValueError("지원하지 않는 원곡 확장자입니다. 오디오·영상 파일을 선택해 주세요.")
    Source.valid_filename("source" + suffix)
    return suffix


def ingest_source(
    lib: Library, source: Path, target: Path, *, expected_sha: str | None = None
) -> Source:
    """원곡을 target 폴더에 복사하고(영상이면 음원 추출) 기록을 만든다."""
    suffix = check_source_path(source)
    filename = "source" + suffix
    copied = target / filename
    shutil.copyfile(source, copied)
    sha = cache.file_sha256(copied)
    if expected_sha is not None and sha != expected_sha:
        raise ValueError("프로젝트에 기록된 원곡과 다른 파일입니다.")
    is_video, ffmpeg = detect_video(copied, lib.models_root)
    audio_stat = None
    audio_sha = None
    if is_video:
        assert ffmpeg is not None
        extracted = target / "source-audio.wav"
        extract_video_audio(copied, extracted, ffmpeg)
        audio_stat = extracted.stat()
        try:
            with AudioFile(str(extracted)) as extracted_audio:
                if extracted_audio.frames <= 0:
                    raise ValueError(VIDEO_UNREADABLE)
        except (OSError, RuntimeError) as exc:
            raise ValueError(VIDEO_UNREADABLE) from exc
        audio_sha = cache.file_sha256(extracted)
    stat = copied.stat()
    return Source(
        filename=filename,
        original_name=source.name,
        sha256=sha,
        size=stat.st_size,
        mtime_ns=stat.st_mtime_ns,
        video=is_video,
        audio_size=audio_stat.st_size if audio_stat is not None else None,
        audio_mtime_ns=audio_stat.st_mtime_ns if audio_stat is not None else None,
        audio_sha256=audio_sha,
        origin_path=str(source),
    )


def set_source(
    lib: Library, song_id: str, source: Path, guard: Callable[[], None] | None = None
) -> Song:
    """음원을 넣거나 바꾼다. 이전 음원의 처리 결과는 지우고 가사·타이밍은 남긴다.

    새 원곡을 먼저 넣고 song.json을 저장한 뒤 이전 원곡과 파생 파일(DERIVED_FROM_SOURCE:
    분리 결과·음표·정렬 결과 alignment.json·미리보기·맛보기)을 지운다. 정렬 결과는 원곡에
    맞춘 것이라 함께 지워지므로 새 음원에서는 정렬을 다시 해야 한다. 정리에 실패한 파일은
    남을 수 있지만 song.json은 새 원곡을 가리킨다.
    """
    check_source_path(source)
    folder = lib.folder(song_id)
    lib.read(song_id)
    staged = Path(tempfile.mkdtemp(prefix=SOURCE_TEMP_PREFIX, dir=folder))
    try:
        record = ingest_source(lib, source, staged)
        with lib.lock:
            if guard is not None:
                guard()
            song = lib.read(song_id)
            previous = song.source
            os.replace(staged / record.filename, folder / record.filename)
            if record.video:
                os.replace(staged / "source-audio.wav", folder / "source-audio.wav")
                # rename은 mtime을 유지하므로 기록한 stat이 그대로 맞는다
            if previous is None and song.title == UNTITLED:
                song.title = source.stem or UNTITLED
            song.source = record
            song.results = ResultKeys(separation=None, notes=None, alignment=None)
            song.sound_only = False
            lib.save(song)
            _remove_derived(folder, previous, record)
            return song
    finally:
        shutil.rmtree(staged, ignore_errors=True)


def _remove_derived(folder: Path, previous: Source | None, record: Source) -> None:
    """음원을 바꾼 뒤 이전 원곡·파생 파일을 지운다. 실패해도 기록은 이미 일관하다."""
    targets = [
        folder / name
        for name in DERIVED_FROM_SOURCE
        # 새 원곡이 영상이면 방금 넣은 추출 음원은 남긴다
        if not (record.video and name == "source-audio.wav")
    ]
    if previous is not None and previous.filename != record.filename:
        targets.append(folder / previous.filename)
    for path in targets:
        try:
            if path.is_dir() and not path.is_symlink():
                shutil.rmtree(path)
            else:
                path.unlink(missing_ok=True)
        except OSError as exc:
            print(
                f"이전 음원 파일 정리 실패: {path.name} ({type(exc).__name__})",
                file=sys.stderr,
                flush=True,
            )
