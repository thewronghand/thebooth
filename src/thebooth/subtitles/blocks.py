"""가사 블록의 표시 시간과 카운트다운 시간."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from thebooth.lyrics import LyricUnit
from thebooth.subtitles.karaoke import TimedChar, characters

if TYPE_CHECKING:
    from thebooth.align import Alignment


_LEAD = 1.0  # 부르기 전에 미리 보이는 시간
_SHORT_LEAD = 0.5  # 앞 블록에 이어서 나올 때
_LINGER = 0.6  # 다 부른 뒤에 남는 시간


@dataclass
class Block:
    chars: list[TimedChar]
    show: float
    hide: float


def place_blocks(
    units: list[LyricUnit],
    alignment: Alignment,
    overrides: dict[int, list[tuple[float, float]]] | None = None,
) -> list[Block]:
    blocks: list[Block] = []
    for index, unit in enumerate(units):
        chars = characters(unit, alignment)
        if overrides and index in overrides:
            times = iter(overrides[index])
            adjusted: list[TimedChar] = []
            for char, start, end in chars:
                if char.isspace():
                    at = adjusted[-1][2] if adjusted else start
                    adjusted.append((char, at, at))
                else:
                    start, end = next(times)
                    adjusted.append((char, start, end))
            chars = adjusted
        start, end = chars[0][1], chars[-1][2]
        show, hide = max(start - _LEAD, 0.0), end + _LINGER
        if index >= 2:
            previous = blocks[index - 2]
            show = max(show, previous.hide)
            if start - show < 0.2:
                previous.hide = min(previous.hide, max(previous.chars[-1][2], start - 0.2))
                show = previous.hide
            if show > end:
                raise ValueError(
                    f"가사 {unit.line_numbers[0]}번째 줄의 표시 시간을 배치할 수 없습니다."
                )
        blocks.append(Block(chars, show, hide))
    return blocks


def one_at_a_time(blocks: list[Block]) -> list[Block]:
    """한 자리를 차례로 쓰도록 앞 블록이 사라질 때 다음 블록이 나오게 한 표시 시간."""
    placed: list[Block] = []
    for block in blocks:
        start, end = block.chars[0][1], block.chars[-1][2]
        show = max(start - _LEAD, 0.0)
        if placed and show < placed[-1].hide:
            previous = placed[-1]
            sung = previous.chars[-1][2]
            show = max(min(sung, start), start - _SHORT_LEAD, previous.show)
            previous.hide = show
        placed.append(Block(block.chars, show, end + _LINGER))
    return placed


def countdown_intervals(blocks: list[Block], min_gap: float) -> dict[int, tuple[float, float]]:
    intervals: dict[int, tuple[float, float]] = {}
    for index, block in enumerate(blocks):
        start = block.chars[0][1]
        previous_end = blocks[index - 1].chars[-1][2] if index else 0.0
        if start - previous_end < min_gap:
            continue
        end = round(start * 100)
        begin = max(0, end - 300)
        # 다른 블록이 보이는 동안은 표시하지 않는다. 완전한 1초 단위만 남긴다.
        for other in blocks:
            if other is not block and round(other.show * 100) < end:
                begin = max(begin, round(other.hide * 100))
        steps = min(3, (end - begin) // 100)
        if steps > 0:
            intervals[index] = ((end - steps * 100) / 100, end / 100)
    return intervals
