"""가사 글자의 시각에서 음절이 시작하는 자리를 고른다."""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence

# (띄어쓰기를 포함한 줄, 공백이 아닌 글자마다의 시작 시각)
type TimedLine = tuple[str, Sequence[float]]

# 앞 글자의 소리를 잇거나 줄이는 가나. 새로 소리 내는 음절로 보지 않는다.
JOINED = frozenset("っッんンーァィゥェォヮャュョぁぃぅぇぉゎゃゅょ")
_VOWELS = re.compile(r"[aeiouy]+")


def _latin(char: str) -> bool:
    return char.isalpha() and unicodedata.name(char, "").startswith("LATIN")


def _word_starts(word: str) -> set[int]:
    """로마자 낱말에서 음절이 시작하는 글자 번호. 모음 묶음마다 하나로 본다."""
    plain = "".join(unicodedata.normalize("NFD", char)[0] for char in word.lower())
    groups = [match.start() for match in _VOWELS.finditer(plain)]
    # 자음 뒤에 홀로 붙은 끝의 e는 소리 나지 않는다(love). le로 끝나는 말(little)은 난다.
    silent = len(groups) > 1 and groups[-1] == len(plain) - 1 and word[-1] in "eE"
    if silent and not (plain.endswith("le") and plain[-3] not in "aeiouy"):
        groups.pop()
    return {0, *(max(at - 1, 1) for at in groups[1:])}


def _starts(text: str) -> list[bool]:
    """공백이 아닌 글자마다 음절이 시작하는지."""
    result: list[bool] = []
    for word in text.split():
        at = 0
        while at < len(word):
            end = at
            while end < len(word) and (_latin(word[end]) or (end > at and word[end] in "'’")):
                end += 1
            if end > at:
                starts = _word_starts(word[at:end])
                result += [index in starts for index in range(end - at)]
                at = end
                continue
            sounded = unicodedata.category(word[at])[0] in "LN" and word[at] not in JOINED
            result.append(sounded)
            at += 1
    return result


def syllable_starts(lines: Sequence[TimedLine]) -> list[float]:
    """음절이 시작하는 시각을 이른 순서로. 글자 수가 맞지 않는 줄은 뺀다."""
    found: set[float] = set()
    for text, times in lines:
        starts = _starts(text)
        if len(starts) == len(times):
            found.update(time for time, start in zip(times, starts, strict=True) if start)
    return sorted(found)
