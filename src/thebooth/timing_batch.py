"""편집기에서 여러 줄을 한꺼번에 고칠 때의 검사."""

from __future__ import annotations

import math
import re
from pathlib import Path
from typing import Literal, NotRequired, TypedDict

from thebooth.align import Alignment
from thebooth.lyrics import LyricUnit
from thebooth.subtitles.blocks import Block, place_blocks
from thebooth.timing import (
    MIN_CHAR,
    Edits,
    SavedEntry,
    TimingRow,
    count_texts,
    edit_rows,
    overrides,
    read_edits,
    validate,
)


class TimingUpdate(TypedDict):
    """편집기가 보낸 블록 하나. 글자와 구간이 모두 없으면 자동 시각으로 되돌린다."""

    index: int
    chars: NotRequired[list[list[float]] | None]
    span: NotRequired[list[float] | None]


class TimingProblem(TypedDict):
    index: int
    level: Literal["error", "warning"]
    code: str
    message: str
    seconds: NotRequired[float]


type Problems = list[TimingProblem]


def _error(index: int, code: str, message: str) -> TimingProblem:
    return {"index": index, "level": "error", "code": code, "message": message}


def _warning(index: int, code: str, message: str, seconds: float | None = None) -> TimingProblem:
    problem: TimingProblem = {
        "index": index,
        "level": "warning",
        "code": code,
        "message": message,
    }
    if seconds is not None:
        problem["seconds"] = seconds
    return problem


def _checked(
    update: TimingUpdate, count: int
) -> tuple[list[list[float]] | None, list[float] | None]:
    """검사한 (글자 시각, 줄 구간). 글자만 있으면 그 범위를 구간으로 쓴다."""
    chars = update.get("chars")
    span = update.get("span")
    if span is not None and (
        len(span) != 2
        or any(type(v) not in (int, float) or not math.isfinite(v) for v in span)
        or span[0] < 0
        or span[1] - span[0] < count * MIN_CHAR - 1e-9
    ):
        raise ValueError("줄 위치는 0초 이상이고 글자마다 20ms 이상이어야 합니다.")
    if chars is not None:
        validate(
            chars,
            count,
            span[0] if span is not None else 0.0,
            span[1] if span is not None else math.inf,
        )
        if not chars:
            raise ValueError("글자 타이밍이 없습니다.")
        # 수정된 글자와 그 범위를 함께 보관해야 멀리 옮긴 결과도 살아남는다.
        if span is None:
            span = [chars[0][0], chars[-1][1]]
    return chars, span


def _replace_entry(
    data: Edits, row: TimingRow, chars: list[list[float]] | None, span: list[float] | None
) -> None:
    key, occurrence = row["key"], row["occurrence"]
    entries = [item for item in data.get(key, []) if item["occurrence"] != occurrence]
    if span is not None or chars is not None:
        entry = SavedEntry(occurrence=occurrence)
        if span is not None:
            entry["span"] = span
        if chars is not None:
            entry["chars"] = chars
        entries.append(entry)
    if entries:
        data[key] = entries
    else:
        data.pop(key, None)


def _apply(
    data: Edits, rows: list[TimingRow], updates: list[TimingUpdate]
) -> tuple[set[int], Problems]:
    """data에 수정을 반영하고 (고친 블록, 문제)를 돌려준다."""
    seen: set[int] = set()
    problems: Problems = []
    for update in updates:
        index = update["index"]
        if index in seen:
            message = f"{index + 1}번째 블록이 두 번 포함되었습니다."
            problems.append(_error(index, "duplicate_index", message))
            continue
        seen.add(index)
        if not 0 <= index < len(rows):
            message = f"{index + 1}번째 블록 번호가 올바르지 않습니다."
            problems.append(_error(index, "invalid_index", message))
            continue
        row = rows[index]
        try:
            chars, span = _checked(update, len(row["chars"]))
        except (ValueError, TypeError) as exc:
            problems.append(_error(index, "invalid_timing", f"{index + 1}번째 블록: {exc}"))
            continue
        _replace_entry(data, row, chars, span)
    return seen, problems


def _side_effects(before: list[TimingRow], after: list[TimingRow], seen: set[int]) -> Problems:
    """고치지 않은 블록인데 수정본이 풀리거나 출력 시각이 바뀌는 곳."""
    problems: Problems = []
    for old, new in zip(before, after, strict=True):
        index = old["index"]
        if index in seen:
            continue
        changed = old["modified"] != new["modified"] or (
            old["output_start"],
            old["output_end"],
        ) != (new["output_start"], new["output_end"])
        if changed:
            dropped = old["modified"] and not new["modified"]
            problems.append(
                _error(
                    index,
                    "override_dropped" if dropped else "override_changed",
                    f"{index + 1}번째 블록의 이전 수정본 적용 여부나 출력 시각이 바뀝니다. "
                    "이 블록도 옮기거나 되돌린 뒤 저장해 주세요.",
                )
            )
    return problems


def _unplaceable(exc: ValueError, units: list[LyricUnit], updates: list[TimingUpdate]) -> Problems:
    # place_blocks는 원문 가사 줄 번호를 반환하므로 편집기 인덱스로 변환한다.
    match = re.search(r"가사 (\d+)번째 줄", str(exc))
    line_number = int(match.group(1)) if match else None
    index = next(
        (i for i, unit in enumerate(units) if unit.line_numbers[0] == line_number),
        updates[-1]["index"] if updates else 0,
    )
    message = f"{index + 1}번째 블록의 표시 시간을 배치할 수 없습니다."
    problems = [_error(index, "unplaceable", message)]
    if index >= 2:
        message = f"{index - 1}번째 블록 때문에 {index + 1}번째 블록을 배치할 수 없습니다."
        problems.append(_error(index - 2, "unplaceable", message))
    return problems


def _warnings(rendered: list[Block], seen: set[int]) -> Problems:
    """저장은 되지만 고친 블록 때문에 순서나 표시 시간이 어색해지는 곳."""
    problems: Problems = []
    for index, block in enumerate(rendered):
        if (
            index
            and (index in seen or index - 1 in seen)
            and block.chars[0][1] < rendered[index - 1].chars[0][1] - 1e-9
        ):
            warned = index if index in seen else index - 1
            message = (
                f"{index + 1}번째 블록이 앞 블록보다 먼저 시작합니다."
                if warned == index
                else f"{index}번째 블록이 뒤 블록보다 늦게 시작합니다."
            )
            problems.append(_warning(warned, "out_of_order", message))
        if index >= 2 and (index in seen or index - 2 in seen):
            previous = rendered[index - 2]
            shortened = previous.chars[-1][2] + 0.6 - previous.hide
            if shortened > 1e-9:
                seconds = round(shortened, 3)
                message = f"{index - 1}번째 블록이 {seconds:.3f}초 일찍 사라집니다."
                problems.append(_warning(index - 2, "hide_shortened", message, seconds))
            late = block.show - block.chars[0][1]
            if late > 1e-9:
                seconds = round(late, 3)
                message = f"{index + 1}번째 블록이 {seconds:.3f}초 늦게 나타납니다."
                problems.append(_warning(index, "late_show", message, seconds))
    return problems


def prepare_batch(
    path: Path,
    units: list[LyricUnit],
    alignment: Alignment,
    updates: list[TimingUpdate],
) -> tuple[Edits, list[TimingRow], Problems]:
    """파일을 변경하지 않고 일괄 수정 결과와 내보내기 가능 여부를 계산한다."""
    counts = count_texts([unit.text for unit in units])
    data = {key: value for key, value in read_edits(path).items() if key in counts}
    before = rows = edit_rows(units, alignment, data, allow_unplaceable=True)
    seen, problems = _apply(data, rows, updates)
    if problems:
        return data, rows, problems
    try:
        # 내보내기의 첫 단계도 같은 데이터로 strict 계산해야 한다.
        rows = edit_rows(units, alignment, data)
        problems = _side_effects(before, rows, seen)
        if problems:
            return data, rows, problems
        rendered = place_blocks(units, alignment, overrides(rows))
    except ValueError as exc:
        return data, rows, _unplaceable(exc, units, updates)
    return data, rows, _warnings(rendered, seen)
