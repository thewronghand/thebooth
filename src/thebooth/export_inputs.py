"""내보내기가 쓸 곡의 결과를 읽고, 이번 설정을 곡에 기억한다."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

from thebooth import cache, lyrics, song_notes, song_status, song_timing
from thebooth.audio import Audio
from thebooth.export_plan import shows_screen
from thebooth.prepared_job import PreparedJob
from thebooth.song import ExportSettings, Song, require_source, with_mixer_key
from thebooth.stems import Stems

if TYPE_CHECKING:
    from thebooth.align import Alignment
    from thebooth.library import Library
    from thebooth.note import Note


@dataclass(frozen=True)
class ExportInputs:
    """잠금 안에서 한 번에 읽은 곡의 결과."""

    song: Song
    units: list[lyrics.LyricUnit]
    aligned: Alignment
    overrides: dict[int, list[tuple[float, float]]]
    bar_notes: list[Note] | None
    practice_notes: list[Note] | None


def _lyrics_screen(
    lib: Library, song: Song, alignment_key: song_status.ResultKey | None
) -> tuple[list[lyrics.LyricUnit], Alignment, dict[int, list[tuple[float, float]]]]:
    lines, units = lib._load_lyrics(song)
    assert alignment_key is not None
    aligned = cache.load_alignment_file(
        lib.folder(song.id) / "alignment.json",
        song_status.align_cache_key(alignment_key),
        len(lines),
    )
    if aligned is None:
        raise ValueError("가사 정렬 결과를 읽을 수 없습니다. 먼저 만들기를 하세요.")
    overrides, _ = song_timing.subtitle_overrides(lib, song.id, units, aligned)
    return units, aligned, overrides


def _remember_options(
    lib: Library,
    song: Song,
    options: ExportSettings,
    guide_revision: int | None,
    *,
    aligned: bool,
) -> None:
    """이번 설정을 이 곡의 내보내기 기본값으로 저장한다."""
    # 파일 이름은 그때그때 곡 제목에서 다시 채우므로 기본값에 남기지 않는다
    saved_options = options.model_copy(update={"file_name": None})
    if guide_revision is not None and lib._guide_revisions.get(song.id, 0) != guide_revision:
        # 내보내는 동안 편집기 믹서에서 바꾼 값만 남긴다
        current = song.export_defaults
        changed = lib._mixer_changes.get(song.id, {})
        kept = {
            name: getattr(current, name)
            for name, revision in changed.items()
            if revision > guide_revision
            and current is not None
            and getattr(current, name) is not None
        }
        if "variants" in kept:
            # 믹서는 첫 항목만 바꾼다 — 내보낸 나머지 키는 남긴다
            kept["variants"] = with_mixer_key(options.variants, kept["variants"][0])
        saved_options = saved_options.model_copy(update=kept)
    if not song.has_lyrics or not aligned:
        previous_lyrics = (
            song.export_defaults.lyrics
            if isinstance(song.export_defaults, ExportSettings)
            else None
        )
        song.export_defaults = saved_options.model_copy(update={"lyrics": previous_lyrics})
    else:
        song.export_defaults = saved_options
    lib.save(song)


def read_inputs(
    lib: Library,
    song_id: str,
    options: ExportSettings,
    prepared: PreparedJob,
    guide_revision: int | None,
) -> ExportInputs:
    with lib.lock:
        song = lib.read(song_id)
        state = lib.status(song, check_audio=False)
        with_lyrics = shows_screen(options) and options.lyrics is not False
        if (
            state["separation"] != "ready"
            or (options.guide and state["notes"] != "ready")
            or (with_lyrics and state["alignment"] != "ready")
        ):
            raise ValueError("곡이 변경되었습니다. 먼저 만들기를 하세요.")
        _, _, alignment_key = song_status.result_keys(lib, song)
        portrait = prepared.portrait
        draws = prepared.visualizer or (portrait is not None and portrait.visualizer)
        bar_notes = song_notes.saved_notes(lib, song) if draws else None
        if draws and bar_notes is None:
            raise ValueError("곡이 변경되었습니다. 먼저 만들기를 하세요.")
        practice_notes = (
            song_notes.saved_notes(lib, song)
            if "boothplay" in options.formats and state["notes"] == "ready"
            else None
        )
        units: list[lyrics.LyricUnit] = []
        aligned: Alignment = []
        overrides: dict[int, list[tuple[float, float]]] = {}
        if with_lyrics:
            units, aligned, overrides = _lyrics_screen(lib, song, alignment_key)
        _remember_options(lib, song, options, guide_revision, aligned=state["alignment"] == "ready")
        return ExportInputs(song, units, aligned, overrides, bar_notes, practice_notes)


def load_sound(
    lib: Library, song: Song, source: Path, before: tuple[int, int]
) -> tuple[Audio, Stems]:
    """원곡과 분리 결과를 읽는다. before는 해시를 확인하기 전 원곡의 크기와 수정 시각."""
    audio_sha_before = require_source(song).audio_sha256
    mix = lib.load_source_audio(song)
    if require_source(song).audio_sha256 != audio_sha_before:
        raise ValueError(
            "원본 영상에서 추출 음원을 다시 만들었는데 이전과 달라졌습니다. "
            "만들기를 다시 해 주세요."
        )
    after = source.stat()
    if before != (after.st_size, after.st_mtime_ns):
        raise ValueError("보관된 원곡이 변경되었습니다.")
    stems = cache.load_stems(lib.folder(song.id) / "stems")
    if stems is None or not (stems.vocals.shape == stems.accompaniment.shape == mix.shape):
        raise ValueError("분리 결과를 읽을 수 없습니다. 먼저 만들기를 하세요.")
    return mix, stems
