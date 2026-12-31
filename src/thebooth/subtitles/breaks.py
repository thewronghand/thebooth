"""긴 가사 줄을 둘이나 셋으로 나눌 자리."""

from __future__ import annotations

import itertools
import unicodedata
from collections.abc import Callable
from typing import NamedTuple

_CLOSERS = set("、。，．・：；！？,.:;!?…‥’”'\")]}）］｝」』】〉》〕ー～〜々ゝゞヽヾ％%")
_OPENERS = set("‘“([{（［｛「『【〈《〔")
_SMALL_KANA = set("ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶｧｨｩｪｫｬｭｮｯｰ")
_JOINER = "\u200d"
_LOPSIDED = 1.25  # 띄어쓰기에서 나눈 긴 쪽이 이만큼 더 길면 글자 사이에서 나눈다
Groups = tuple[tuple[int, int, str], ...]


def _attached(before: str, after: str) -> bool:
    """`after`가 `before`와 한 글자로 붙거나 줄 첫머리에 올 수 없는지."""
    return (
        after in _CLOSERS
        or after in _SMALL_KANA
        or before in _OPENERS
        or before == _JOINER
        or unicodedata.category(after) in ("Mn", "Mc", "Me", "Cf")
        or "\U0001f3fb" <= after <= "\U0001f3ff"
    )


def _in_word(before: str, after: str) -> bool:
    return all(
        char.isalnum() and unicodedata.east_asian_width(char) == "Na" for char in before + after
    )


def _in_korean_word(before: str, after: str) -> bool:
    """한글과 거기 붙은 영문·숫자(`TV를`, `2024년`)의 가운데인지."""
    return all(
        "가" <= char <= "힣" or (char.isalnum() and unicodedata.east_asian_width(char) == "Na")
        for char in before + after
    )


class _Places(NamedTuple):
    """줄을 나눌 수 있는 자리."""

    first: list[int]  # 띄어쓰기, 글자 사이, 영어 낱말 가운데 순서로 먼저 있는 것
    between: list[int]  # 띄어쓰기에서 나눈 줄이 치우쳤을 때 대신 쓸 글자 사이


def _places(text: str, groups: Groups) -> _Places:
    places = [
        at
        for at in range(1, len(text))
        if text[:at].strip()
        and text[at:].strip()
        and not any(start < at < end for start, end, _ in groups)
    ]
    spaces = [at for at in places if text[at].isspace()]
    letters = [at for at in places if not _attached(text[at - 1], text[at])]
    whole = [at for at in letters if not _in_word(text[at - 1], text[at])]
    between = [at for at in whole if not _in_korean_word(text[at - 1], text[at])]
    return _Places(spaces or whole or letters, between if spaces else [])


def thirds(
    text: str, width: Callable[[str], float], groups: Groups = ()
) -> tuple[tuple[int, str], ...] | None:
    """세 줄의 (시작 글자, 글). 가장 긴 줄이 가장 짧아지게 나눈다.

    나눌 수 있는 자리는 `halves`와 같다.
    """
    places = _places(text, groups)
    cuts = sorted({*places.first, *places.between})
    after = {at: len(text) - len(text[at:].lstrip()) for at in cuts}
    # 자리마다 거기까지의 폭을 한 번씩만 재고 가운데 줄은 그 차이로 구한다.
    ends = {at: width(text[:at].rstrip()) for at in cuts}
    starts = {at: width(text[: after[at]]) for at in cuts}
    lasts = {at: width(text[at:].strip()) for at in cuts}

    def widths(pair: tuple[int, int]) -> tuple[float, float, float]:
        one, two = pair
        return ends[one], ends[two] - starts[one], lasts[two]

    def longest(pair: tuple[int, int]) -> float:
        return max(widths(pair))

    def best(found: list[int]) -> tuple[int, int] | None:
        pairs = ((a, b) for a, b in itertools.combinations(found, 2) if after[a] < b)
        return min(pairs, key=lambda pair: (longest(pair), -min(widths(pair))), default=None)

    chosen, even = best(places.first), best(places.between)
    if chosen is None or (even is not None and longest(chosen) > longest(even) * _LOPSIDED):
        chosen = even
    if chosen is None:
        return None
    one, two = chosen
    return (
        (0, text[:one].rstrip()),
        (after[one], text[after[one] : two].rstrip()),
        (after[two], text[after[two] :].rstrip()),
    )


def halves(
    text: str, width: Callable[[str], float], groups: Groups = ()
) -> tuple[tuple[int, str], tuple[int, str]] | None:
    """두 줄의 (시작 글자, 글). 나눌 곳이 없으면 None.

    띄어쓰기가 있으면 거기서, 없으면 글자 사이에서 두 줄의 폭이 가장 비슷해지는 곳을 고른다.
    띄어쓰기가 한쪽 끝에 치우친 줄은 글자 사이에서 나누되 한글 낱말은 가르지 않는다.
    루비 한 덩이는 가르지 않고, 영어 낱말 가운데는 달리 나눌 곳이 없을 때만 자른다.
    """

    def parts(at: int) -> tuple[tuple[int, str], tuple[int, str]]:
        rest = text[at:].lstrip()
        return (0, text[:at].rstrip()), (len(text) - len(rest), rest.rstrip())

    candidates, between = _places(text, groups)
    if not candidates:
        return None

    def longer(at: int) -> float:
        (_, first), (_, second) = parts(at)
        return max(width(first), width(second))

    def uneven(at: int) -> float:
        (_, first), (_, second) = parts(at)
        return abs(width(first) - width(second))

    chosen = min(candidates, key=uneven)
    if between:
        even = min(between, key=uneven)
        if longer(chosen) > longer(even) * _LOPSIDED:
            chosen = even
    return parts(chosen)
