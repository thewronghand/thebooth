"""고른 범위의 음표를 평탄화 전 음높이에서 다시 계산한 것으로 바꾼다."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass

from thebooth import melody
from thebooth.note import Note
from thebooth.pitch_curve import PitchCurve
from thebooth.syllables import TimedLine, syllable_starts

# 범위 끝에서 잘린 조각이 이보다 짧으면 옆 음에 붙이거나 버린다. 저장할 수 있는 최소 길이다.
MIN_PIECE_SECONDS = 0.05
EPSILON = 1e-6

type Range = tuple[float, float]


@dataclass(frozen=True)
class Flattening:
    """평탄화 요청. `ranges`가 None이면 곡 전체다."""

    notes: list[Note]
    ranges: Sequence[Range] | None
    strength: melody.Strength
    lyrics: Sequence[TimedLine]


def _check(ranges: Sequence[Range]) -> None:
    previous = 0.0
    for start, end in ranges:
        if not (math.isfinite(start) and math.isfinite(end) and previous <= start < end):
            raise ValueError("평탄화할 범위가 올바르지 않습니다.")
        previous = end


def _overlaps(note: Note, ranges: Sequence[Range]) -> bool:
    return any(note.start < end - EPSILON and note.end > start + EPSILON for start, end in ranges)


def _clip(notes: list[Note], start: float, end: float) -> list[Note]:
    """범위 안의 음. 끝에서 짧게 잘린 조각의 자리는 붙어 있는 옆 음이 차지한다."""
    pieces = [
        Note(max(note.start, start), min(note.end, end), note.midi)
        for note in notes
        if note.start < end - EPSILON and note.end > start + EPSILON
    ]
    if len(pieces) > 1 and pieces[0].end - pieces[0].start < MIN_PIECE_SECONDS - EPSILON:
        short = pieces.pop(0)
        if pieces[0].start - short.end <= EPSILON:
            pieces[0] = Note(short.start, pieces[0].end, pieces[0].midi)
    if len(pieces) > 1 and pieces[-1].end - pieces[-1].start < MIN_PIECE_SECONDS - EPSILON:
        short = pieces.pop()
        if short.start - pieces[-1].end <= EPSILON:
            pieces[-1] = Note(pieces[-1].start, short.end, pieces[-1].midi)
    return [note for note in pieces if note.end - note.start >= MIN_PIECE_SECONDS - EPSILON]


def _heard(curve: PitchCurve, note: Note) -> bool:
    """음 하나가 나올 만큼 소리가 잡힌 자리인지. 다른 세기에서 나온 음은 언제나 참이다."""
    hop = curve.track.hop_seconds
    voiced = curve.f0[round(note.start / hop) : round(note.end / hop)] > 0
    return int(voiced.sum()) >= round(MIN_PIECE_SECONDS / hop)


def _rest(note: Note, fresh: Sequence[Note]) -> list[Note]:
    """시간순인 `fresh`가 차지하고 남은 자리. 경계는 새 음의 값 그대로라 겹치지 않는다."""
    rest: list[Note] = []
    start = note.start
    for other in fresh:
        if other.end <= start or other.start >= note.end:
            continue
        rest.append(Note(start, other.start, note.midi))
        start = other.end
    rest.append(Note(start, note.end, note.midi))
    return [piece for piece in rest if piece.end - piece.start >= MIN_PIECE_SECONDS - EPSILON]


def flatten(curve: PitchCurve, request: Flattening) -> tuple[list[Note], list[int]]:
    """(곡 전체의 음표, 범위에서 새로 나온 음의 번호). 곡 전체를 바꿀 때 번호는 비어 있다.

    소리가 음 하나만큼도 잡히지 않은 자리에 손으로 넣은 음은 새 음과 겹치지 않는 만큼 남긴다.
    """
    frames = curve.syllable_frames(syllable_starts(request.lyrics))
    fresh = melody.to_notes(curve.track, frames, request.strength)
    ranges = request.ranges
    if ranges is not None:
        _check(ranges)
        fresh = [piece for start, end in ranges for piece in _clip(fresh, start, end)]
    inside = [note for note in request.notes if ranges is None or _overlaps(note, ranges)]
    silent = [piece for note in inside if not _heard(curve, note) for piece in _rest(note, fresh)]
    replaced = set(inside)
    kept = [note for note in request.notes if note not in replaced]
    result = sorted([*kept, *silent, *fresh], key=lambda note: note.start)
    if ranges is None:
        return result, []
    new = {*fresh, *silent}
    return result, [index for index, note in enumerate(result) if note in new]
