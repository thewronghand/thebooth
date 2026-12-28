"""붙여넣기 가사의 형식과 한자 뒤 루비 경계를 계산한다."""

from __future__ import annotations

import unicodedata
from typing import Literal, TypedDict

from thebooth import lyrics
from thebooth.subtitles.karaoke import is_pronunciation_syllable

LANGUAGES = {"ja", "ko", "en", "zh"}
LyricsFormat = Literal["auto", "three_line", "lines"]
# 루비 없는 한자 한 글자의 읽기 음절 수 추정치와 루비 길이 비율.
# 폭탄마·다른 곡 하나의 정답(루비 없는 가사 파일)으로 측정한 값이다(2026-11-13).
READING_PER_KANJI = 1.7
RUBY_PER_KANJI = 1.5
# 발음 줄에서 받침으로 합쳐지거나 따로 세지 않는 가나
_NOT_SYLLABLE = set("っッんンー") | lyrics.SMALL_KANA
_EXHAUSTIVE_GROUPS = 16


class RubyGroup(TypedDict):
    kanji_start: int
    kanji_end: int
    start: int
    end: int
    candidates: list[int]
    selected: int
    uncertain: bool
    reading: int


class LyricsBlock(TypedDict):
    number: int
    original: str
    pronunciation: str
    translation: str | None
    ruby: list[RubyGroup]
    syllables: int
    pronunciation_syllables: int
    error: str | None


class ParsedLyrics(TypedDict):
    blocks: list[LyricsBlock]
    removed_sections: int
    removed_notes: int
    format: Literal["three_line", "lines"]
    ruby: bool


def _reading(kanji: int) -> int:
    return int(READING_PER_KANJI * kanji + 0.5)


def infer_ruby(text: str, pronunciation: str) -> tuple[list[RubyGroup], int, int]:
    """한자 묶음마다 루비가 있는지와 길이를 추정한다.

    한자 바로 뒤 가나가 루비인지 가사(오쿠리가나)인지는 글자만으로 구분할 수 없다.
    루비 유무는 발음 줄 음절 수로 가린다 — 루비가 있는 한자는 읽기가 가나로 이미 들어 있고,
    루비가 없는 한자만 발음 줄에 음절을 더 보탠다(한 글자 약 1.7음절). 루비 길이는
    한자 수의 1.5배를 기본값으로 두고, 판별할 수 없는 경계는 불확실로 남긴다.
    """
    groups: list[RubyGroup] = []
    lone_kanji = 0
    index = 0
    while index < len(text):
        if not lyrics._kanji(text[index]):
            index += 1
            continue
        start = index
        while index < len(text) and lyrics._kanji(text[index]):
            index += 1
        kanji_end = index
        while index < len(text) and lyrics._kana(text[index]):
            index += 1
        if index == kanji_end:
            lone_kanji += kanji_end - start
        else:
            size = kanji_end - start
            groups.append(
                {
                    "kanji_start": start,
                    "kanji_end": kanji_end,
                    "start": kanji_end,
                    "end": index,
                    "candidates": [],
                    "selected": 0,
                    "uncertain": False,
                    "reading": _reading(size),
                }
            )
    kana = sum(lyrics._kana(char) and char not in _NOT_SYLLABLE for char in text)
    target = sum(is_pronunciation_syllable(char) for char in pronunciation)
    extra = target - kana - READING_PER_KANJI * lone_kanji
    sizes = [group["kanji_end"] - group["kanji_start"] for group in groups]

    # 루비가 없는 묶음 조합: 읽기 추정 합이 남는 음절과 가장 가까운 것(같으면 묶음이 적은 쪽).
    def error(members: tuple[int, ...]) -> float:
        return abs(READING_PER_KANJI * sum(sizes[i] for i in members) - extra)

    if len(groups) <= _EXHAUSTIVE_GROUPS:
        subsets = [
            tuple(i for i in range(len(groups)) if mask >> i & 1)
            for mask in range(1 << len(groups))
        ]
    else:  # 묶음이 아주 많으면 큰 묶음부터 채우는 근사
        chosen: list[int] = []
        for i in sorted(range(len(groups)), key=lambda i: -sizes[i]):
            if error((*chosen, i)) < error(tuple(chosen)):
                chosen.append(i)
        subsets = [tuple(sorted(chosen))]
    best = min(subsets, key=lambda members: (error(members), len(members)))
    close = [members for members in subsets if error(members) <= error(best) + 0.5]
    bare = set(best)
    for i, group in enumerate(groups):
        run = group["end"] - group["start"]
        group["candidates"] = list(range(run + 1))
        presence_ambiguous = any((i in members) != (i in bare) for members in close)
        if i in bare:
            group["selected"] = 0
            group["uncertain"] = presence_ambiguous
        else:
            group["selected"] = min(run, max(1, int(RUBY_PER_KANJI * sizes[i] + 0.5)))
            group["uncertain"] = presence_ambiguous or run > 1
    estimate = kana + _reading(lone_kanji) + sum(groups[i]["reading"] for i in bare)
    return groups, estimate, target


def _has_hangul(text: str) -> bool:
    return any("\uac00" <= char <= "\ud7a3" for char in text)


def parse(
    text: str, language: str, ruby: bool = False, format: LyricsFormat = "auto"
) -> ParsedLyrics:
    """붙여넣기를 화면 블록으로 나눈다.

    일본어는 지정한 형식 또는 둘째 줄의 한글 여부로 구분한다.
    다른 언어는 한 줄이 한 블록이며 루비 처리는 일본어 세 줄 형식에서만 한다.
    """
    if language not in LANGUAGES:
        raise ValueError("언어를 선택해 주세요.")
    if format not in ("auto", "three_line", "lines"):
        raise ValueError("가사 형식을 선택해 주세요.")
    if len(text) > 200_000:
        raise ValueError("입력한 가사가 너무 깁니다.")
    units: list[list[str]] = []
    current: list[str] = []
    sections = notes = 0
    for line in text.splitlines():
        cleaned, section_count, note_count = lyrics.clean_extra_line(line)
        sections += section_count
        notes += note_count
        if cleaned:
            current.append(cleaned)
        elif current:
            units.append(current)
            current = []
    if current:
        units.append(current)
    multi = [unit for unit in units if len(unit) >= 2]
    three_line = language == "ja" and (
        format == "three_line"
        or (
            format == "auto"
            and bool(multi)
            and sum(_has_hangul(u[1]) for u in multi) * 2 > len(multi)
        )
    )
    if not three_line:
        # 발음·번역 줄이 없는 평범한 가사 — 한 줄이 화면의 한 블록이다
        units = [[line] for unit in units for line in unit]
    blocks: list[LyricsBlock] = []
    # 발음 줄이 없는 가사(원문만, 한 줄씩)도 받는다 — 기존 "가사 파일만" 입력과 같다.
    # 다만 발음이 있는 블록과 섞이면 보조 파일 짝짓기가 깨지므로 섞지 않는다.
    lyrics_only = bool(units) and all(len(unit) == 1 for unit in units)
    for number, unit in enumerate(units, 1):
        if (lyrics_only and not three_line) or len(unit) in (2, 3):
            error = None
        elif len(unit) == 1:
            error = "발음 줄이 없는 블록입니다. 모든 블록에 발음을 넣거나 모두 빼 주세요."
        else:
            error = "원문·발음·선택 번역 순서로 2~3줄이 필요합니다."
        original = unit[0]
        pronunciation = unit[1] if len(unit) > 1 else ""
        if len(original) > 1000:
            error = "원문은 한 블록에 1000자 이하로 입력해 주세요."
        # 발음이 없으면 루비를 가릴 근거가 없다 — 원문을 루비 없는 가사로 그대로 쓴다.
        groups, count, target = (
            infer_ruby(original, pronunciation)
            if ruby and three_line and pronunciation and len(original) <= 1000
            else ([], 0, 0)
        )
        blocks.append(
            {
                "number": number,
                "original": original,
                "pronunciation": pronunciation,
                "translation": unit[2] if len(unit) == 3 else None,
                "ruby": groups,
                "syllables": count,
                "pronunciation_syllables": target,
                "error": error,
            }
        )
    return {
        "blocks": blocks,
        "removed_sections": sections,
        "removed_notes": notes,
        "format": "three_line" if three_line else "lines",
        "ruby": ruby and three_line,
    }


def plain_and_expected(
    original: str, groups: list[RubyGroup], selected: list[int]
) -> tuple[str, tuple[int, ...]]:
    """선택 경계를 강제로 반영한 원문과 예상 weights를 계산한다."""
    if len(groups) != len(selected):
        raise ValueError("루비 경계 개수가 맞지 않습니다.")
    removed: set[int] = set()
    for group, count in zip(groups, selected, strict=True):
        if type(count) is not int or not 0 <= count <= group["end"] - group["start"]:
            raise ValueError("루비 경계가 올바르지 않습니다.")
        removed.update(range(group["start"], group["start"] + count))
    plain = "".join(char for i, char in enumerate(original) if i not in removed)
    # 일치될 수 없는 가나로 선택된 루비를 치환해 선택한 위치의 가중치를 구한다.
    normal = next(
        (
            chr(i)
            for i in range(0x3041, 0x3100)
            if lyrics._kana(chr(i))
            and chr(i) not in lyrics.SMALL_KANA
            and unicodedata.normalize("NFKC", chr(i)) == chr(i)
            and chr(i) not in lyrics._squash(plain)
        ),
        None,
    )
    small = next((char for char in lyrics.SMALL_KANA if char not in lyrics._squash(plain)), None)
    if removed and (normal is None or small is None):
        raise ValueError("이 블록의 루비 경계를 검증할 수 없습니다.")
    normal = normal or "あ"
    small = small or "ゃ"
    masked = "".join(
        (small if char in lyrics.SMALL_KANA else normal) if i in removed else char
        for i, char in enumerate(original)
    )
    return plain, lyrics._weights(plain, masked)
