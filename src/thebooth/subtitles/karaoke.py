"""글자별 채움 시각과 ASS `\\k` 태그."""

from __future__ import annotations

import unicodedata
from typing import TYPE_CHECKING

from thebooth.lyrics import LyricUnit

if TYPE_CHECKING:
    from thebooth.align import Alignment

TimedChar = tuple[str, float, float]


def escape(text: str) -> str:
    return text.replace("\\", "＼").replace("{", "｛").replace("}", "｝")


def kara(items: list[TimedChar], show: float) -> str:
    out: list[str] = []
    cursor = round(show * 100)
    for char, start, end in items:
        start_cs = max(cursor, round(start * 100))
        end_cs = max(start_cs, round(end * 100))
        if start_cs > cursor:
            out.append(f"{{\\k{start_cs - cursor}}}")
        out.append(f"{{\\kf{end_cs - start_cs}}}{escape(char)}")
        cursor = end_cs
    return "".join(out)


def characters(unit: LyricUnit, alignment: Alignment) -> list[TimedChar]:
    timed: list[TimedChar] = []
    for index, number, text in zip(
        unit.line_indices, unit.line_numbers, unit.line_texts, strict=True
    ):
        actual = "".join(c for word in alignment[index] for c in word.text if not c.isspace())
        expected = "".join(c for c in text if not c.isspace())
        if actual != expected:
            raise ValueError(f"가사 {number}번째 줄의 정렬 결과가 일치하지 않습니다.")
        for word in alignment[index]:
            chars = [char for char in word.text if not char.isspace()]
            if not chars:
                continue
            duration = (word.end - word.start) / len(chars)
            timed.extend(
                (char, word.start + i * duration, word.start + (i + 1) * duration)
                for i, char in enumerate(chars)
            )
    if not timed:
        raise ValueError(f"가사 {unit.line_numbers[0]}번째 줄의 정렬 결과에 글자가 없습니다.")
    result: list[TimedChar] = []
    offset = 0
    for char in unit.text:
        if char.isspace():
            time = result[-1][2] if result else timed[0][1]
            result.append((char, time, time))
        else:
            _, start, end = timed[offset]
            result.append((char, start, end))
            offset += 1
    return result


def is_pronunciation_syllable(char: str) -> bool:
    return not char.isspace() and not unicodedata.category(char).startswith(("P", "S"))


def pronunciation_times(unit: LyricUnit, chars: list[TimedChar]) -> list[TimedChar]:
    start, end = chars[0][1], chars[-1][2]
    marks = [(0.0, start)]
    total = 0.0
    for (_, char_start, char_end), weight in zip(chars, unit.weights, strict=True):
        if weight:
            marks.append((total, char_start))
            total += weight
            marks.append((total, char_end))

    def at(value: float) -> float:
        if total == 0:
            return start + (end - start) * value
        for (left, t0), (right, t1) in zip(marks, marks[1:], strict=False):
            if left <= value <= right:
                return t0 if left == right else t0 + (t1 - t0) * (value - left) / (right - left)
        return end

    pron = unit.pronunciation or ""

    count = sum(is_pronunciation_syllable(c) for c in pron)
    ratio = (total if total else 1.0) / max(count, 1)
    result: list[TimedChar] = []
    index = 0
    for char in pron:
        if not is_pronunciation_syllable(char):
            time = result[-1][2] if result else start
            result.append((char, time, time))
        else:
            result.append((char, at(index * ratio), at((index + 1) * ratio)))
            index += 1
    return result


def ruby_kara(reading: str, chars: list[TimedChar], show: float) -> str:
    start = max(round(show * 100), round(chars[0][1] * 100))
    end = max(start, round(chars[-1][2] * 100))
    duration, remainder = divmod(end - start, len(reading))
    prefix = f"{{\\k{start - round(show * 100)}}}" if start > round(show * 100) else ""
    return prefix + "".join(
        f"{{\\kf{duration + int(index < remainder)}}}{escape(char)}"
        for index, char in enumerate(reading)
    )
