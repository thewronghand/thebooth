"""사람이 고친 자막 줄을 블록으로 묶어 박스 자리를 계산한다."""

from __future__ import annotations

import math
from typing import NamedTuple

from thebooth.subtitles.box import Bounds, BoxRow, box_bounds
from thebooth.subtitles.edited_line import EditedLine, StyleValues, edited_line, overlap
from thebooth.subtitles.events import dialogue_fields
from thebooth.subtitles.widths import box_width_factor
from thebooth.video_options import Resolution, coordinate, dimensions, scale


class EditedBox(NamedTuple):
    """`start`와 `end`는 1/100초다."""

    start: int
    end: int
    bounds: Bounds


def _read_lines(
    lines: list[str], styles: StyleValues, factor: float
) -> tuple[list[EditedLine], list[EditedLine]]:
    """(원문·발음·번역 줄, 루비 줄)"""
    rows: list[EditedLine] = []
    rubies: list[EditedLine] = []
    for line in lines:
        fields = dialogue_fields(line)
        if fields is None:
            continue
        style = fields[3].strip()
        if style == "RUBY":
            rubies.append(edited_line(fields, styles, factor))
        elif style in ("JP", "PRON", "TRANS"):
            rows.append(edited_line(fields, styles, factor))
    return rows, rubies


def _continues(first: EditedLine, row: EditedLine) -> bool:
    """`row`가 `first`와 한 줄이던 원문을 둘로 나눈 아랫줄인지."""
    if not first.valid() or not row.valid():
        return False
    assert first.y is not None and row.y is not None and first.font is not None
    return (first.start, first.end, first.anchor, first.x, first.font) == (
        row.start,
        row.end,
        row.anchor,
        row.x,
        row.font,
    ) and 0 < row.y - first.y <= first.font * 2.1


def _jp_groups(rows: list[EditedLine]) -> list[list[EditedLine]]:
    groups: list[list[EditedLine]] = []
    for row in (item for item in rows if item.style == "JP"):
        if groups and len(groups[-1]) == 1 and _continues(groups[-1][0], row):
            groups[-1].append(row)
        else:
            groups.append([row])
    return groups


def _growth(jp: EditedLine) -> float:
    """기본 크기보다 키운 가사는 줄 사이도 그만큼 벌어진다."""
    return max(1.0, jp.font / 54) if jp.font is not None and math.isfinite(jp.font) else 1.0


def _ruby_group(groups: list[list[EditedLine]], row: EditedLine) -> int | None:
    if not row.valid() or row.anchor != 8:
        return None
    candidates = [
        (abs((jp.y or 0) - (row.y or 0)), index)
        for index, group in enumerate(groups)
        for jp in group
        if jp.position_valid()
        and overlap(jp, row)
        and jp.y is not None
        and row.y is not None
        and -100 * _growth(jp) <= row.y - jp.y <= 0
    ]
    return min(candidates)[1] if candidates else None


def _line_group(groups: list[list[EditedLine]], row: EditedLine) -> int | None:
    candidates: list[tuple[tuple[float, float, int], int]] = []
    for index, group in enumerate(groups):
        jp = group[0]
        if not overlap(jp, row):
            continue
        if jp.anchor is not None and row.anchor is not None and jp.anchor != row.anchor:
            continue
        dy = row.y - jp.y if row.y is not None and jp.y is not None else None
        # 720p 기준 JP 위 20px부터 아래 180px까지를 같은 블록 후보로 본다.
        if (
            dy is not None
            and math.isfinite(dy)
            and row.y is not None
            and jp.y is not None
            and row.y >= 0
            and jp.y >= 0
            and not -20 <= dy <= 180 * _growth(jp) + (group[-1].y or 0) - (jp.y or 0)
        ):
            continue
        expected_y = 72 if row.style == "PRON" else 122
        distance_y = abs(dy - expected_y) if dy is not None else 180.0
        distance_x = abs(row.x - jp.x) if row.x is not None and jp.x is not None else 1280.0
        distance_t = abs((row.start or 0) - (jp.start or 0))
        candidates.append(((distance_y, distance_x, distance_t), index))
    return min(candidates)[1] if candidates else None


def _with_ruby(bounds: Bounds, rubies: list[EditedLine], resolution: Resolution) -> Bounds:
    left, top, right, bottom = bounds
    screen_width, screen_height = dimensions(resolution)
    for row in rubies:
        assert row.x is not None and row.y is not None and row.font is not None
        half = (
            box_width_factor(row.text, "JP", own=row.own) * row.font
            + max(len(row.text) - 1, 0) * row.spacing
        ) * row.scale_x / 2 + row.overhang
        left = min(left, max(0, coordinate(max(0, row.x - half - 24), resolution)))
        right = max(right, min(screen_width, coordinate(row.x + half + 24, resolution)))
        top = min(top, max(0, coordinate(max(0, row.y - 18), resolution)))
        bottom = max(
            bottom, min(screen_height, coordinate(row.y + row.font * 1.3 + 22, resolution))
        )
    return left, top, right, bottom


def _group_box(
    group: list[EditedLine], rubies: list[EditedLine], resolution: Resolution
) -> EditedBox:
    jp = group[0]
    assert jp.anchor is not None and jp.x is not None
    y = min(row.y for row in group if row.y is not None)
    rows: list[BoxRow] = []
    starts: list[int] = []
    ends: list[int] = []
    for row in group:
        assert row.font is not None and row.x is not None and row.y is not None
        assert row.start is not None and row.end is not None
        rows.append(
            BoxRow(
                row.style,
                row.text,
                row.font,
                row.spacing,
                row.y - y,
                row.overhang,
                row.own,
                dx=row.x - jp.x,
                scale_x=row.scale_x,
                scale_y=row.scale_y,
            )
        )
        starts.append(row.start)
        ends.append(row.end)
    bounds = box_bounds(jp.anchor, jp.x, y, rows, resolution)
    return EditedBox(min(starts), max(ends), _with_ruby(bounds, rubies, resolution))


def edited_boxes(
    lines: list[str], styles: StyleValues, resolution: Resolution
) -> tuple[list[EditedBox], int, int]:
    """(박스, 박스를 못 만든 줄 수, 위치를 못 읽은 줄 수)"""
    rows, rubies = _read_lines(lines, styles, scale(resolution))
    invalid = sum(not row.position_valid() for row in rows)
    groups = _jp_groups(rows)
    ruby_groups: list[list[EditedLine]] = [[] for _ in groups]
    skipped = 0
    for row in rubies:
        index = _ruby_group(groups, row)
        if index is None:
            skipped += 1
        else:
            ruby_groups[index].append(row)
    for row in (item for item in rows if item.style != "JP"):
        index = _line_group(groups, row)
        if index is None:
            skipped += 1
        else:
            groups[index].append(row)
    boxes: list[EditedBox] = []
    for group, group_rubies in zip(groups, ruby_groups, strict=True):
        if all(row.valid() for row in group):
            boxes.append(_group_box(group, group_rubies, resolution))
        else:
            skipped += len(group)
    return boxes, skipped, invalid


def overlapping_boxes(boxes: list[EditedBox]) -> int:
    ordered = sorted(boxes)
    count = 0
    for index, (start, end, (x1, y1, x2, y2)) in enumerate(ordered):
        for other in range(index + 1, len(ordered)):
            start2, end2, (a1, b1, a2, b2) = ordered[other]
            if start2 >= end:
                break
            if start < end2 and x1 < a2 and a1 < x2 and y1 < b2 and b1 < y2:
                count += 1
    return count
