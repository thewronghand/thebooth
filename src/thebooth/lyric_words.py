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


def _unspaced(char: str) -> bool:
    """가나와 한자. 한글과 로마자는 띄어 쓰므로 나누지 않는다."""
    return "\u3040" <= char < "\u3130" or "\u3190" <= char < "\ua000"


def _pieces(word: list[TimedChar]) -> list[list[TimedChar]]:
    if len(word) <= _LONGEST or not any(_unspaced(char) for char, _, _ in word):
        return [word]
    return [word[at : at + _PIECE] for at in range(0, len(word), _PIECE)]


def lyric_words(
    units: list[LyricUnit],
    aligned: Alignment,
    overrides: dict[int, list[tuple[float, float]]] | None = None,
) -> tuple[LyricWord, ...]:
    """자막과 같은 시각의 낱말. 표시 시간을 배치할 수 없는 가사면 없다.

    뒤에 다른 낱말이 띄어쓰기로 이어지면 글자 끝에 빈칸을 붙인다.
    """
    try:
        blocks = place_blocks(units, aligned, overrides)
    except ValueError:
        return ()
    words: list[LyricWord] = []
    for line, block in enumerate(blocks):
        spaced = [
            _pieces(list(chars))
            for blank, chars in groupby(block.chars, key=lambda char: char[0].isspace())
            if not blank
        ]
        for order, pieces in enumerate(spaced):
            for piece in pieces:
                ending = " " if piece is pieces[-1] and order < len(spaced) - 1 else ""
                text = "".join(char for char, _, _ in piece) + ending
                words.append((round(piece[0][1], 3), round(piece[-1][2], 3), text, line))
    return tuple(words)
