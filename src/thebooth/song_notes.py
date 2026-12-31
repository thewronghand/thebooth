"""곡의 음표: 자동 결과, 손으로 고친 음표, 비주얼라이저에 그릴 자료."""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

import numpy as np

from thebooth import cache, song_timing
from thebooth.audio import SAMPLE_RATE
from thebooth.screen_layout import ScreenLayout
from thebooth.song import Song, require_source
from thebooth.syllables import TimedLine, syllable_starts
from thebooth.visualizer.common import Scene, Slots
from thebooth.visualizer.levels import vocal_levels
from thebooth.visualizer.sound import (
    VisualizerSound,
    measure_sound,
    needs_vocals,
    sound_needs,
    sound_payload,
)

if TYPE_CHECKING:
    from thebooth.library import Library
    from thebooth.note import Note
    from thebooth.note_ranges import Flattening
    from thebooth.pitch_curve import PitchCurve

NO_NOTES = "음표 결과가 없습니다. 먼저 만들기를 하세요."
# 손으로 고친 음표. 자동 결과(notes.json)와 따로 두어 다시 만들어도 남는다.
NOTE_EDITS = "note_edits.json"
MIN_EDITED_NOTE_SECONDS = 0.05


@dataclass(frozen=True)
class VocalNotes:
    notes: list[Note]
    auto: list[Note]

    @property
    def edited(self) -> bool:
        return self.notes != self.auto


def _note_edits_key(song: Song) -> str:
    """음원을 바꾸다 옛 파일이 남아도 새 음원에 쓰이지 않게 원곡에 묶는다."""
    return f"edits-v1-{require_source(song).sha256}"


def _check_edited_notes(notes: list[Note], limit: float) -> None:
    previous = 0.0
    for note in notes:
        if not (math.isfinite(note.start) and math.isfinite(note.end)):
            raise ValueError("음표의 시각이 올바르지 않습니다.")
        if not 1 <= note.midi <= 127:
            raise ValueError("음표의 높이가 올바르지 않습니다.")
        if note.start < 0 or note.end > limit + 0.001:
            raise ValueError("음표가 곡 길이를 벗어났습니다.")
        if note.end - note.start < MIN_EDITED_NOTE_SECONDS - 1e-6:
            raise ValueError("음표가 너무 짧습니다.")
        if note.start < previous:
            raise ValueError("음표가 서로 겹칩니다.")
        previous = note.end


def saved_notes(lib: Library, song: Song) -> list[Note] | None:
    """지금 설정과 맞는 만들기 결과의 음표. 없거나 오래됐으면 None."""
    if lib.status(song, check_audio=False)["notes"] != "ready":
        return None
    return notes_file(lib, song)[1]


def _auto_file(lib: Library, song: Song) -> tuple[Path, str] | None:
    """자동 음표 파일과 그 안에 적힌 키."""
    key = song.results.notes
    if key is None:
        return None
    return lib.folder(song.id) / "notes.json", f"{key['extractor_key']}-v{key['version']}"


def _auto_notes(lib: Library, song: Song) -> list[Note] | None:
    saved = _auto_file(lib, song)
    return None if saved is None else cache.load_melody_file(*saved)


def _curve(lib: Library, song: Song) -> PitchCurve | None:
    saved = _auto_file(lib, song)
    return None if saved is None else cache.load_curve_file(*saved)


def notes_file(lib: Library, song: Song) -> tuple[Path, list[Note] | None]:
    """곡에 쓰는 음표와 그 파일. 손으로 고친 음표가 있으면 자동 결과 대신 그것이다."""
    folder = lib.folder(song.id)
    edited = cache.load_melody_file(folder / NOTE_EDITS, _note_edits_key(song))
    if edited is not None:
        return folder / NOTE_EDITS, edited
    return folder / "notes.json", _auto_notes(lib, song)


def _file_key(path: Path) -> tuple[Path, int, int] | None:
    try:
        stat = path.stat()
    except OSError:
        return None
    return path, stat.st_size, stat.st_mtime_ns


def saved_sound(lib: Library, song_id: str, slots: Slots) -> VisualizerSound | None:
    """스템에서 잰 값 가운데 `slots`에 필요한 것. 같은 파일이면 다시 재지 않는다."""
    needs = sound_needs(slots)
    stems = lib.folder(song_id) / "stems"
    paths = (stems / "accompaniment.npy", stems / "vocals.npy")
    key = tuple(_file_key(path) for path in paths)
    if not needs or key[0] is None or (needs_vocals(needs) and key[1] is None):
        return None
    cached = lib._sound_cache.get(song_id)
    measured = cached[1] if cached is not None and cached[0] == key else {}
    missing = needs - measured.keys()
    if missing:
        try:
            accompaniment = np.load(paths[0], mmap_mode="r")
            vocals = np.load(paths[1], mmap_mode="r") if needs_vocals(missing) else None
        except (OSError, ValueError):
            return None
        measured = {**measured, **measure_sound(vocals, accompaniment, missing)}
        del accompaniment, vocals
        lib._sound_cache[song_id] = (key, measured)
    return sound_payload(measured, needs)


def saved_vocal_levels(lib: Library, song_id: str) -> tuple[float, ...]:
    """보컬 스템의 음량. 같은 파일이면 다시 재지 않는다."""
    path = lib.folder(song_id) / "stems" / "vocals.npy"
    if (key := _file_key(path)) is None:
        return ()
    cached = lib._levels_cache.get(song_id)
    if cached is not None and cached[0] == key:
        return cached[1]
    try:
        vocals = np.load(path, mmap_mode="r")
    except (OSError, ValueError):
        return ()
    levels = vocal_levels(vocals)
    del vocals
    lib._levels_cache[song_id] = (key, levels)
    return levels


def visualizer(
    lib: Library,
    song: Song,
    slots: Slots,
    layout: ScreenLayout,
    *,
    levels_needed: bool = True,
) -> Scene | None:
    """영상에 그릴 비주얼라이저. 음표 결과가 없거나 비었으면 None.

    `levels_needed`가 거짓이면(자막 배치처럼 칸의 자리만 볼 때) 보컬 음량을 재지 않는다.
    """
    notes = saved_notes(lib, song)
    if not notes:
        return None
    levels: tuple[float, ...] = ()
    if levels_needed and slots.needs_levels:
        levels = saved_vocal_levels(lib, song.id)
    return Scene(
        notes,
        slots.square,
        slots.wide,
        levels,
        slots.second,
        layout,
        slots.small,
        None,
        slots.sources,
    )


def vocal_notes(lib: Library, song_id: str) -> VocalNotes:
    """편집기가 보이고 고치는 음표. 지금 쓰는 음표와 자동 결과를 함께 준다."""
    with lib.lock:
        song = lib.read(song_id)
        notes = saved_notes(lib, song)
        auto = _auto_notes(lib, song)
        if notes is None or auto is None:
            raise ValueError(NO_NOTES)
        return VocalNotes(notes, auto)


def _limit(lib: Library, song: Song, *known: list[Note]) -> float:
    """음표가 끝날 수 있는 가장 늦은 시각.

    자동 음표의 끝은 분석 창 때문에 곡 끝을 조금 넘을 수 있어 `known`과 원본 음높이의 끝까지는
    받는다. 평탄화가 돌려준 음표는 언제나 저장할 수 있어야 한다.
    """
    stems = cache.stem_headers(lib.folder(song.id) / "stems")
    if stems is None:
        raise ValueError("보컬 분리 결과를 읽을 수 없습니다.")
    curve = _curve(lib, song)
    measured = 0.0 if curve is None else len(curve.f0) * curve.track.hop_seconds
    ends = [rows[-1].end for rows in known if rows]
    return max([stems[0][0][-1] / SAMPLE_RATE, measured, *ends])


def follow_lyrics(lib: Library, song_id: str) -> None:
    """자동 음표를 지금 가사 타이밍의 음절에 맞춰 나눈다. 맞는 정렬이 없으면 음절 없이 정리한다."""
    from thebooth import melody

    with lib.lock:
        song = lib.read(song_id)
        saved, curve = _auto_file(lib, song), _curve(lib, song)
        if saved is None or curve is None:
            return
        lines: list[TimedLine] = []
        if lib.status(song, check_audio=False, check_notes=False)["alignment"] == "ready":
            rows = song_timing.timing_blocks(
                lib, song_id, allow_unplaceable=True, check_notes=False
            )
            lines = [(row["text"], [char["start"] for char in row["chars"]]) for row in rows]
        notes = melody.to_notes(curve.track, curve.syllable_frames(syllable_starts(lines)))
        if notes != _auto_notes(lib, song):
            cache.save_melody_file(*saved, notes, curve)


def flatten_notes(lib: Library, song_id: str, request: Flattening) -> tuple[list[Note], list[int]]:
    """평탄화 전 음높이에서 다시 계산한 음표와 새로 나온 음의 번호. 저장하지 않는다."""
    from thebooth import note_ranges

    with lib.lock:
        song = lib.read(song_id)
        saved, curve = vocal_notes(lib, song_id), _curve(lib, song)
        if curve is None:
            raise ValueError(NO_NOTES)
        limit = _limit(lib, song, saved.auto, saved.notes, request.notes)
    _check_edited_notes(request.notes, limit)
    notes, picked = note_ranges.flatten(curve, request)
    _check_edited_notes(notes, limit)
    return notes, picked


def save_notes(lib: Library, song_id: str, notes: list[Note] | None) -> VocalNotes:
    """손으로 고친 음표를 저장한다. None이거나 자동 결과와 같으면 고친 것을 지운다."""
    with lib.lock:
        saved = vocal_notes(lib, song_id)
        auto = saved.auto
        path = lib.folder(song_id) / NOTE_EDITS
        if notes is None or notes == auto:
            path.unlink(missing_ok=True)
            return VocalNotes(auto, auto)
        song = lib.read(song_id)
        _check_edited_notes(notes, _limit(lib, song, auto, saved.notes))
        cache.save_melody_file(path, _note_edits_key(song), notes)
        return VocalNotes(notes, auto)
