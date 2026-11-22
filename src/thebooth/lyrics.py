"""사용자가 제공한 가사와 보조 파일을 화면 단위로 짝짓는다."""

import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path

SMALL_KANA = set("ゃゅょぁぃぅぇぉャュョァィゥェォゎ")


@dataclass(frozen=True)
class LyricUnit:
    text: str
    line_numbers: tuple[int, ...]  # 가사 파일의 실제 줄 번호 (1부터)
    line_indices: tuple[int, ...]  # 빈 줄을 제외한 정렬 입력의 인덱스
    pronunciation: str | None
    translation: str | None
    weights: tuple[int, ...]  # text의 글자마다 하나, 공백은 0
    line_texts: tuple[str, ...]
    ruby: tuple[tuple[int, int, str], ...] = ()


@dataclass
class _MatchFrame:
    unit: int
    start: int
    annotated: str
    end: int
    saw_partial: bool = False


def _squash(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKC", text) if not c.isspace())


def _normalized_with_owners(text: str) -> tuple[str, list[int]]:
    """정규화된 각 글자가 원문의 어느 글자에서 왔는지 보존한다."""
    normalized = ""
    owners: list[int] = []
    for index, char in enumerate(text):
        new = unicodedata.normalize("NFKC", normalized + char)
        prefix = 0
        while prefix < min(len(normalized), len(new)) and normalized[prefix] == new[prefix]:
            prefix += 1
        owner = owners[prefix] if prefix < len(owners) else index
        owners = owners[:prefix] + [owner] * (len(new) - prefix)
        normalized = new
    kept = [
        (char, owner) for char, owner in zip(normalized, owners, strict=True) if not char.isspace()
    ]
    return "".join(char for char, _ in kept), [owner for _, owner in kept]


def _match(plain: str, annotated: str, *, right: bool = False) -> list[int] | None:
    """부분열 위치를 한쪽 끝부터 탐욕적으로 찾는다."""
    if right:
        reverse_positions: list[int] = []
        offset = len(annotated)
        for char in reversed(plain):
            offset = annotated.rfind(char, 0, offset)
            if offset < 0:
                return None
            reverse_positions.append(offset)
        return list(reversed(reverse_positions))
    positions: list[int] = []
    offset = 0
    for char in plain:
        offset = annotated.find(char, offset)
        if offset < 0:
            return None
        positions.append(offset)
        offset += 1
    return positions


def _kana(char: str) -> bool:
    return "\u3040" <= char <= "\u30ff" and char not in "・ヶ゠"


def _kanji(char: str) -> bool:
    name = unicodedata.name(char, "")
    return (
        name.startswith(("CJK UNIFIED IDEOGRAPH-", "CJK COMPATIBILITY IDEOGRAPH-"))
        or char in "々ヶ"
    )


def _valid_remaining(annotated: str, positions: list[int]) -> bool:
    """남은 글자는 한자 뒤 루비와 부호만 허용한다.

    한자 뒤에만 있는 가나는 루비인지 누락된 가사인지 표기만으로 구분할 수 없는 한계가 있다.
    """
    matched = set(positions)
    ruby = False
    for index, char in enumerate(annotated):
        if index in matched:
            ruby = _kanji(char)
        elif _kana(char):
            # 장음도 한자 뒤 루비 범위에서만 남을 수 있다.
            if not ruby:
                return False
        elif unicodedata.category(char).startswith(("P", "S")):
            ruby = False
        else:
            return False
    return True


def _weights_and_ruby(
    text: str, annotated: str | None
) -> tuple[tuple[int, ...], tuple[tuple[int, int, str], ...]]:
    plain, owners = _normalized_with_owners(text)
    extra = _squash(annotated) if annotated is not None else plain
    positions = _match(plain, extra, right=True)
    if positions is None:
        raise ValueError("가사와 보조 원문의 글자 위치가 맞지 않습니다.")
    weights = [0] * len(text)
    kanji_group: list[int] = []
    readings: list[tuple[int, int, str]] = []

    def finish_unannotated() -> None:
        if annotated is not None:
            for group_owner in set(kanji_group):
                weights[group_owner] += 1
        kanji_group.clear()

    for i, char in enumerate(plain):
        owner = owners[i]
        if _kanji(char):
            if i and (
                not _kanji(plain[i - 1])
                or owner > owners[i - 1] + 1
                or positions[i] > positions[i - 1] + 1
            ):
                finish_unannotated()
            kanji_group.append(owner)
            end = positions[i + 1] if i + 1 < len(positions) else len(extra)
            ruby = [c for c in extra[positions[i] + 1 : end] if _kana(c)]
            if ruby:
                if annotated is not None:
                    readings.append((kanji_group[0], kanji_group[-1] + 1, "".join(ruby)))
                syllables = sum(c not in SMALL_KANA for c in ruby)
                share, remainder = divmod(syllables, len(kanji_group))
                for index, group_owner in enumerate(kanji_group):
                    weights[group_owner] += share + int(index < remainder)
                kanji_group.clear()
        else:
            finish_unannotated()
            if _kana(char):
                weights[owner] += int(char not in SMALL_KANA)
    finish_unannotated()
    return tuple(weights), tuple(readings)


def _weights(text: str, annotated: str | None) -> tuple[int, ...]:
    return _weights_and_ruby(text, annotated)[0]


def _groups(numbered: list[tuple[int, str]], extras: list[list[str]]) -> list[tuple[int, int]]:
    """나머지 단위까지 맞도록 연속 행 후보를 짧은 순서로 탐색한다."""
    lines = [text for _, text in numbered]
    if not extras:
        raise ValueError(f"가사 {numbered[0][0]}번째 줄부터 대응하는 보조 단위가 없음")
    failure = (-1, -1, "mismatch")
    failed: set[tuple[int, int]] = set()
    stack = [_MatchFrame(0, 0, _squash(extras[0][0]), 1)]
    groups: list[tuple[int, int]] = []

    def remember(unit: int, line: int, reason: str) -> None:
        nonlocal failure
        if (unit, line) >= failure[:2]:
            failure = (unit, line, reason)

    while stack:
        frame = stack[-1]
        if frame.end > len(lines):
            failed.add((frame.unit, frame.start))
            remember(frame.unit, frame.start, "missing" if frame.saw_partial else "mismatch")
            stack.pop()
            if stack:
                groups.pop()
            continue

        end = frame.end
        frame.end += 1
        plain, _ = _normalized_with_owners(" ".join(lines[frame.start : end]))
        positions = _match(plain, frame.annotated, right=True)
        if positions is None:
            frame.end = len(lines) + 1  # 이 접두사가 부분열이 아니면 더 이어 붙여도 아니다
            continue
        if not _valid_remaining(frame.annotated, positions):
            frame.saw_partial = True
            continue

        next_unit = frame.unit + 1
        if next_unit == len(extras):
            if end == len(lines):
                return [*groups, (frame.start, end)]
            remember(next_unit, end, "lyrics_left")
        elif end == len(lines):
            remember(next_unit, end, "extras_left")
        elif (next_unit, end) not in failed:
            groups.append((frame.start, end))
            stack.append(_MatchFrame(next_unit, end, _squash(extras[next_unit][0]), end + 1))

    unit, line, reason = failure
    if reason == "lyrics_left":
        raise ValueError(f"가사 {numbered[line][0]}번째 줄부터 대응하는 보조 단위가 없음")
    if reason == "extras_left":
        raise ValueError(f"보조 파일 {unit + 1}번째 단위부터 대응하는 가사 줄이 없음")
    number = numbered[line][0]
    if reason == "missing":
        raise ValueError(
            f"보조 파일 {unit + 1}번째 단위에 가사 파일에 없는 글자가 있음"
            f"(가사 {number}번째 줄 부근)"
        )
    raise _mismatch(unit + 1, number)


def _read_text(path: Path, role: str) -> str:
    try:
        return path.read_text(encoding="utf-8-sig")
    except UnicodeDecodeError:
        raise ValueError(f"{role}을 UTF-8로 읽을 수 없습니다: {path}") from None


def clean_extra_line(line: str) -> tuple[str, int, int]:
    """섹션 표시와 짧은 각주를 제거하고 각각의 제거 개수를 반환한다."""
    cleaned = line.strip()
    if re.fullmatch(r"(?:\[[^\]]*\]|［[^］]*］)", cleaned):
        return "", 1, 0
    cleaned, notes = re.subn(r"\[[^\[\]]{0,10}\]|［[^［］]{0,10}］", "", cleaned)
    return cleaned.strip(), 0, notes


def _extra_units(path: Path) -> list[list[str]]:
    units: list[list[str]] = []
    current: list[str] = []
    for line in _read_text(path, "보조 파일").splitlines():
        cleaned, _, _ = clean_extra_line(line)
        if cleaned:
            current.append(cleaned)
        elif current:
            units.append(current)
            current = []
    if current:
        units.append(current)
    for index, unit in enumerate(units, 1):
        if len(unit) not in (2, 3):
            raise ValueError(
                f"보조 파일 {index}번째 단위는 원문·발음·선택 번역 2~3줄이어야 합니다."
            )
    return units


def _mismatch(unit: int, line: int) -> ValueError:
    return ValueError(f"보조 파일 {unit}번째 단위와 가사 {line}번째 줄이 맞지 않음")


def load(path: Path, extra_path: Path | None = None) -> tuple[list[str], list[LyricUnit]]:
    """가사 줄과 화면 단위 목록을 돌려준다. 공백 줄은 무시하되 파일 줄 번호를 보존한다."""
    numbered = [
        (i, line.strip())
        for i, line in enumerate(_read_text(path, "가사 파일").splitlines(), 1)
        if line.strip()
    ]
    if not numbered:
        raise ValueError("가사 파일이 비어 있습니다.")
    lines = [line for _, line in numbered]
    if extra_path is None:
        return lines, [
            LyricUnit(text, (number,), (i,), None, None, _weights(text, None), (text,))
            for i, (number, text) in enumerate(numbered)
        ]

    extras = _extra_units(extra_path)
    result: list[LyricUnit] = []
    for (start, end), extra in zip(_groups(numbered, extras), extras, strict=True):
        text = " ".join(lines[start:end])
        weights, ruby = _weights_and_ruby(text, extra[0])
        result.append(
            LyricUnit(
                text=text,
                line_numbers=tuple(number for number, _ in numbered[start:end]),
                line_indices=tuple(range(start, end)),
                pronunciation=extra[1],
                translation=extra[2] if len(extra) == 3 else None,
                weights=weights,
                line_texts=tuple(lines[start:end]),
                ruby=ruby,
            )
        )
    return lines, result
