"""가사 글자를 그리는 비주얼라이저에 넘기는 낱말."""

from __future__ import annotations

from itertools import groupby
from typing import TYPE_CHECKING

from thebooth.subtitles.blocks import place_blocks

if TYPE_CHECKING:
    from thebooth.align import Alignment
    from thebooth.lyrics import LyricUnit
    from thebooth.subtitles.karaoke import TimedChar
    from thebooth.visualizer.common import LyricWord

# 띄어 쓰지 않는 말은 줄 하나가 통째로 한 낱말이라, 이보다 길면 나눈다.
_LONGEST = 6
_PIECE = 4


def _pieces(word: list[TimedChar]) -> list[list[TimedChar]]:
    if len(word) <= _LONGEST or word[0][0].isascii():
        return [word]
    return [word[at : at + _PIECE] for at in range(0, len(word), _PIECE)]


def lyric_words(
    units: list[LyricUnit],
    aligned: Alignment,
    overrides: dict[int, list[tuple[float, float]]] | None = None,
) -> tuple[LyricWord, ...]:
    """자막과 같은 시각의 낱말. 표시 시간을 배치할 수 없는 가사면 없다."""
    try:
        blocks = place_blocks(units, aligned, overrides)
    except ValueError:
        return ()
    return tuple(
        (
            round(piece[0][1], 3),
            round(piece[-1][2], 3),
            "".join(char for char, _, _ in piece),
            line,
        )
        for line, block in enumerate(blocks)
        for blank, chars in groupby(block.chars, key=lambda char: char[0].isspace())
        if not blank
        for piece in _pieces(list(chars))
    )
