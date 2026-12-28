"""곡의 글자 타이밍 수정본을 저장하고 표시 블록에 맞춘다."""

from __future__ import annotations

import hashlib
import json
import math
from collections.abc import Sequence
from pathlib import Path
from typing import NamedTuple, NotRequired, TypedDict

from thebooth import atomic_file
from thebooth.align import Alignment
from thebooth.lyrics import LyricUnit
from thebooth.subtitles.blocks import Block, place_blocks
from thebooth.subtitles.karaoke import characters

MIN_CHAR = 0.02


class TimedCharacter(TypedDict):
    text: str
    start: float
    end: float


class TimingRow(TypedDict):
    """편집기 줄 하나."""

    index: int
    key: str
    occurrence: int
    text: str
    show: float
    hide: float
    modified: bool
    chars: list[TimedCharacter]
    output_start: float
    output_end: float
    auto_start: float
    auto_end: float
    span: list[float] | None
    save_issue: NotRequired[str]


class SavedEntry(TypedDict):
    """저장된 수정본 하나. 글자나 줄 구간을 읽을 수 없으면 그 값만 없다."""

    occurrence: int
    chars: NotRequired[list[list[float]]]
    span: NotRequired[list[float]]


type Edits = dict[str, list[SavedEntry]]


class _Saved(NamedTuple):
    blocks: Edits
    # 저장할 때 가사에 같은 텍스트가 몇 번 나왔는지. 옛 파일에는 없다.
    counts: dict[str, int] | None


def text_key(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


# 저장된 수정본이 새 자동 표시 범위에서 이만큼 넘게 벗어나면 다른 블록 것으로 보고 버린다
WINDOW_SLACK = 1.0


def _is_pair(value: object) -> bool:
    return (
        isinstance(value, list) and len(value) == 2 and all(type(v) in (int, float) for v in value)
    )


def _saved_entry_of(item: object) -> SavedEntry | None:
    if not isinstance(item, dict) or type(item.get("occurrence")) is not int:
        return None
    entry = SavedEntry(occurrence=item["occurrence"])
    chars, span = item.get("chars"), item.get("span")
    # 프로젝트는 파일의 글을 그대로 비교하므로 `_replace_entry`가 쓰는 순서를 지킨다.
    if _is_pair(span):
        entry["span"] = item["span"]
    if isinstance(chars, list) and all(_is_pair(pair) for pair in chars):
        entry["chars"] = chars
    return entry


def _load(path: Path) -> _Saved:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return _Saved({}, None)
    if not isinstance(data, dict) or data.get("version") not in (1, 2):
        return _Saved({}, None)
    blocks, counts = data.get("blocks"), data.get("counts")
    if not isinstance(blocks, dict):
        return _Saved({}, None)
    return _Saved(
        {
            key: [entry for item in items if (entry := _saved_entry_of(item)) is not None]
            for key, items in blocks.items()
            if isinstance(items, list)
        },
        counts if isinstance(counts, dict) else None,
    )


def read_edits(path: Path) -> Edits:
    return _load(path).blocks


def count_texts(texts: list[str]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for text in texts:
        key = text_key(text)
        counts[key] = counts.get(key, 0) + 1
    return counts


def _write(path: Path, blocks: Edits, counts: dict[str, int]) -> None:
    atomic_file.write_text(
        path,
        json.dumps(
            {"version": 2, "blocks": blocks, "counts": counts}, ensure_ascii=False, allow_nan=False
        ),
    )


def validate(chars: list[list[float]], count: int, start: float, end: float) -> None:
    if len(chars) != count:
        raise ValueError("글자 타이밍 개수가 맞지 않습니다.")
    previous = start
    for number, pair in enumerate(chars, 1):
        if (
            not isinstance(pair, list)
            or len(pair) != 2
            or any(type(value) not in (int, float) or not math.isfinite(value) for value in pair)
        ):
            raise ValueError(f"{number}번째 글자의 타이밍이 올바르지 않습니다.")
        left, right = pair
        if left < previous - 1e-9 or right - left < MIN_CHAR - 1e-9 or right > end + 1e-9:
            raise ValueError(
                f"{number}번째 글자: 타이밍은 표시 범위 안에서 겹치지 않고 20ms 이상이어야 합니다."
            )
        previous = right


def _normalized(times: list[list[float]], start: float) -> list[list[float]]:
    """자동 정렬값은 단어 시간을 글자 수로 나눠 0·초단기 글자가 생길 수 있어 편집 가능하게 편다."""
    result: list[list[float]] = []
    previous = start
    for left, right in times:
        left = max(left, previous)
        right = max(right, left + MIN_CHAR)
        result.append([left, right])
        previous = right
    return result


def blocks(
    units: list[LyricUnit],
    alignment: Alignment,
    path: Path,
    *,
    allow_unplaceable: bool = False,
) -> list[TimingRow]:
    return edit_rows(units, alignment, read_edits(path), allow_unplaceable=allow_unplaceable)


def _inspection_blocks(
    units: list[LyricUnit],
    alignment: Alignment,
    span_overrides: dict[int, list[tuple[float, float]]],
) -> list[Block]:
    try:
        return place_blocks(units, alignment, span_overrides)
    except ValueError as exc:
        if "표시 시간을 배치할 수 없습니다" not in str(exc):
            raise
    # 배치가 불가능해도 편집기는 원래 글자를 보여 수정할 수 있어야 한다.
    # 출력과 저장 검증은 여전히 place_blocks의 예외를 사용한다.
    result: list[Block] = []
    for index, unit in enumerate(units):
        override = {0: span_overrides[index]} if index in span_overrides else None
        block = place_blocks([unit], alignment, override)[0]
        if index >= 2:
            previous = result[index - 2]
            start = block.chars[0][1]
            block.show = max(block.show, previous.hide)
            if start - block.show < 0.2:
                previous.hide = min(previous.hide, max(previous.chars[-1][2], start - 0.2))
                block.show = previous.hide
        result.append(block)
    return result


def _saved_entry(stored: Edits, key: str, occurrence: int) -> SavedEntry | None:
    return next((item for item in stored.get(key, []) if item["occurrence"] == occurrence), None)


def _numbered(units: list[LyricUnit]) -> list[tuple[str, int]]:
    """블록마다 (텍스트 키, 같은 텍스트 가운데 몇 번째인지)."""
    seen: dict[str, int] = {}
    result: list[tuple[str, int]] = []
    for unit in units:
        key = text_key(unit.text)
        occurrence = seen.get(key, 0)
        seen[key] = occurrence + 1
        result.append((key, occurrence))
    return result


def _span_chars(entry: SavedEntry, count: int) -> list[tuple[float, float]] | None:
    """직접 정한 줄 구간의 글자 시각. 저장된 글자를 쓸 수 없으면 구간을 고르게 나눈다."""
    span = entry.get("span")
    if not (
        span is not None
        and count
        and all(math.isfinite(value) for value in span)
        and 0 <= span[0] < span[1]
        and span[1] - span[0] >= count * MIN_CHAR - 1e-9
    ):
        return None
    saved = entry.get("chars")
    try:
        if saved is None:
            raise ValueError
        validate(saved, count, span[0] - WINDOW_SLACK, span[1] + WINDOW_SLACK)
        return [(pair[0], pair[1]) for pair in saved]
    except ValueError:
        return [
            (
                span[0] + (span[1] - span[0]) * i / count,
                span[0] + (span[1] - span[0]) * (i + 1) / count,
            )
            for i in range(count)
        ]


def _saved_chars(entry: SavedEntry | None, block: Block, count: int) -> list[list[float]] | None:
    saved = entry.get("chars") if entry else None
    if saved is None:
        return None
    try:
        validate(saved, count, 0.0, math.inf)
    except ValueError:
        return None
    # 같은 텍스트 블록이 지워지거나 끼워져 순번이 밀리면 엉뚱한 블록의 수정본이 걸린다
    if saved and (
        saved[0][0] < block.show - WINDOW_SLACK or saved[-1][1] > block.hide + WINDOW_SLACK
    ):
        return None
    return saved


def _row(
    index: int,
    unit: LyricUnit,
    numbered: tuple[str, int],
    alignment: Alignment,
    block: Block,
    entry: SavedEntry | None,
    spanned: bool,
) -> TimingRow:
    """블록 하나의 표시 범위와 편집할 글자, 출력에 쓰이는 시각."""
    editable = [(char, start, end) for char, start, end in block.chars if not char.isspace()]
    saved = _saved_chars(entry, block, len(editable))
    original = [[start, end] for _, start, end in editable]
    times = saved if saved is not None else _normalized(original, 0.0)
    if saved is None and times and times[-1][1] > block.hide:
        # 자동 글자를 펼칠 때 다음 자막에 침범하지 않도록 가능한 만큼 앞쪽으로 옮긴다.
        shift = min(times[-1][1] - block.hide, times[0][0])
        times = [[left - shift, right - shift] for left, right in times]
    modified = saved is not None or spanned
    # 편집용 자동 글자는 최소 길이로 펴지만 출력에는 원래 정렬값이 쓰인다.
    automatic = characters(unit, alignment)
    auto_start, auto_end = automatic[0][1], automatic[-1][2]
    output_start, output_end = auto_start, auto_end
    if modified and times:
        # 맨 앞 공백의 시작에는 원래 정렬 시각을 남긴다.
        output_start = auto_start if automatic[0][0].isspace() else times[0][0]
        output_end = times[-1][1]
    key, occurrence = numbered
    return {
        "index": index,
        "key": key,
        "occurrence": occurrence,
        "text": unit.text,
        "show": min(block.show, times[0][0]) if times else block.show,
        "hide": max(block.hide, times[-1][1]) if times else block.hide,
        "modified": modified,
        "span": entry.get("span") if spanned and entry else None,
        "chars": [
            {"text": char, "start": pair[0], "end": pair[1]}
            for (char, _, _), pair in zip(editable, times, strict=True)
        ],
        "output_start": output_start,
        "output_end": output_end,
        "auto_start": auto_start,
        "auto_end": auto_end,
    }


def _keep_order(rows: list[TimingRow], auto: list[Block]) -> None:
    """편집되지 않은 줄의 글자가 앞앞·뒤뒤 줄을 넘지 않게 밀고, 자리가 없으면 표시한다."""

    # 편집되지 않은 이웃은 실제 출력의 자동 시각을 기준으로 검사한다.
    def effective_end(number: int) -> float:
        other = rows[number]
        return (
            other["chars"][-1]["end"]
            if other["modified"] and other["chars"]
            else auto[number].chars[-1][2]
        )

    for index, row in enumerate(rows):
        chars = row["chars"]
        if row["modified"] or not chars:
            continue
        lower = effective_end(index - 2) if index >= 2 else 0.0
        upper = effective_end(index + 2) if index + 2 < len(rows) else math.inf
        end = chars[-1]["end"]
        if end > upper:
            shift = min(end - upper, chars[0]["start"], max(end - lower, 0.0))
        elif end < lower:
            shift = -min(lower - end, max(upper - end, 0.0))
        else:
            shift = 0.0
        for char in chars:
            char["start"] -= shift
            char["end"] -= shift
        row["show"] = min(row["show"], chars[0]["start"])
        row["hide"] = max(row["hide"], chars[-1]["end"])
        if chars[-1]["end"] > upper + 1e-9 or chars[-1]["end"] < lower - 1e-9:
            row["save_issue"] = (
                "이 줄을 저장할 공간이 부족합니다. 앞뒤 줄의 위치를 먼저 조정해 주세요."
            )


def edit_rows(
    units: list[LyricUnit],
    alignment: Alignment,
    stored: Edits,
    *,
    allow_unplaceable: bool = False,
) -> list[TimingRow]:
    """저장된 수정본을 얹은 편집기 줄."""
    numbered = _numbered(units)
    entries = [_saved_entry(stored, key, occurrence) for key, occurrence in numbered]
    # 수동 구간을 먼저 적용해야 표시 범위와 앞앞 블록 보정도 새 위치를 기준으로 계산된다.
    span_overrides: dict[int, list[tuple[float, float]]] = {}
    for index, (unit, entry) in enumerate(zip(units, entries, strict=True)):
        count = sum(not char.isspace() for char in unit.text)
        chars = _span_chars(entry, count) if entry is not None else None
        if chars is not None:
            span_overrides[index] = chars
    auto = (
        _inspection_blocks(units, alignment, span_overrides)
        if allow_unplaceable
        else place_blocks(units, alignment, span_overrides)
    )
    rows = [
        _row(index, unit, number, alignment, block, entry, index in span_overrides)
        for index, (unit, number, entry, block) in enumerate(
            zip(units, numbered, entries, auto, strict=True)
        )
    ]
    # 자리만 옮기는 줄은 편집되지 않은 줄이라 출력 시각은 그대로다.
    _keep_order(rows, auto)
    return rows


def prune(path: Path, texts: list[str]) -> None:
    """가사가 바뀐 뒤 쓸 수 없는 수정본을 버린다.

    텍스트가 같은 블록이 여러 번 나오는 곡에서 그 블록 수가 바뀌면 순번(occurrence)이
    밀려 수정본이 다른 블록에 붙으므로, 개수가 달라진 텍스트의 수정본은 모두 버린다.
    """
    if not path.exists():
        return
    data, old_counts = _load(path)
    counts = count_texts(texts)
    kept = {
        key: [item for item in entries if 0 <= item["occurrence"] < counts[key]]
        for key, entries in data.items()
        if key in counts
        and (old_counts.get(key) == counts[key] if old_counts is not None else counts[key] == 1)
    }
    _write(path, {k: v for k, v in kept.items() if v}, counts)


def overrides(rows: Sequence[TimingRow]) -> dict[int, list[tuple[float, float]]]:
    return {
        row["index"]: [(char["start"], char["end"]) for char in row["chars"]]
        for row in rows
        if row["modified"]
    }
