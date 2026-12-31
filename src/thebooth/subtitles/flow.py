"""크기를 바꾸거나 칸 안에 놓는 가사의 배치.

블록의 모든 줄을 한 비율로 키우고 줄인다. 넘치는 줄은 둘로(`Split.most_rows`가 3이면 셋까지)
나누되, 덜 나누고 줄일 때보다 글자가 커질 때만 나눈다. 크기의 기준은 100%일 때 화면에 보이는
크기다. 그래서 이미 칸에 맞춰 작아진 줄도 줄이면 더 작아지고, 키웠을 때 원문이 작아지지 않는다.
전체 배경에 기본 크기인 가사는 `layout.block_layout`이 놓는다.
"""

from __future__ import annotations

import itertools
import math
from dataclasses import dataclass, replace
from typing import NamedTuple

from thebooth import lyric_theme
from thebooth.lyric_theme import LineFont
from thebooth.lyrics import LyricUnit
from thebooth.screen_layout import Split
from thebooth.subtitle_look import SubtitleLook
from thebooth.subtitles.breaks import halves, thirds
from thebooth.subtitles.karaoke import escape
from thebooth.subtitles.layout import (
    WIDTH,
    BlockLayout,
    Line,
    Stroke,
    block_layout,
    room,
    unit_lines,
)
from thebooth.subtitles.typefaces import Faces
from thebooth.subtitles.widths import MAX_WIDTH, box_width_factor
from thebooth.visualizer.common import Scene

JP_SIZE = 54.0
SMALLEST = 24.0 / JP_SIZE  # 원문이 24px보다 작아지면 읽을 수 없다. 발음과 번역에는 걸지 않는다
_RUBY_RISE = JP_SIZE * 0.45 * 1.3 + 3  # 원문 위로 루비가 차지하는 만큼
_NEXT_ROW = {"JP": 62.0, "PRON": 44.0, "TRANS": 36.0}  # 둘로 나눈 줄 사이
_RUBY_ROW = 30.0  # 나눈 둘째·셋째 줄에 루비가 있을 때 더 내리는 만큼
_HALF_GAP = 12.0  # 가사 칸 안의 위아래 자리 사이
_NEXT_SIZE = 44.0  # 다음 가사의 원문
_NEXT_RATIO = 0.8  # 지금 가사보다 클 수 없는 만큼
_NEXT_GAP = 24.0  # 지금 가사의 번역과 다음 가사가 한 덩이로 보이지 않을 만큼
_CAPTION_GAP = 10.0  # 낮은 칸에서는 다음 가사가 원문뿐이라 덜 벌려도 된다
_SLACK = 2.0  # 글자가 진행폭이나 줄 높이 밖으로 조금 나오는 만큼


class _Zone(NamedTuple):
    """블록 하나가 쓸 수 있는 자리. `start`는 자리가 넉넉할 때의 원문 y다."""

    anchor: int
    x: float
    width: float
    top: float
    bottom: float
    start: float


class _Part(NamedTuple):
    line: Line
    font: LineFont | None
    factor: float  # 비율 1일 때의 폭


@dataclass(frozen=True)
class _Fit:
    ratio: float
    parts: list[_Part]


def flows(look: SubtitleLook) -> bool:
    return look.layout.split is not None or look.lyric_scale != 100


def split_anchor(split: Split) -> tuple[int, float]:
    """한 번에 한 가사만 놓는 칸에서 가사를 맞추는 앵커와 x."""
    left, _, right, _ = split.lyrics
    centered = split.caption and not split.flush_left
    return (8, (left + right) / 2) if centered else (7, left)


def _zones(look: SubtitleLook, scene: Scene | None) -> tuple[_Zone, _Zone]:
    split = look.layout.split
    if split is not None:
        left, top, right, bottom = split.lyrics
        if split.next_top is not None:
            anchor, x = split_anchor(split)
            floor = split.next_top - (_CAPTION_GAP if split.caption else _NEXT_GAP)
            only = _Zone(anchor, x, right - left - _SLACK, top, floor, top)
            return only, only
        middle = (top + bottom) / 2
        upper = (top, middle - _HALF_GAP / 2)
        lower = (middle + _HALF_GAP / 2, bottom)
        return (
            _Zone(7, left, right - left - _SLACK, *upper, upper[0]),
            _Zone(7, left, right - left - _SLACK, *lower, lower[0]),
        )
    space = room(scene, look.resolution)
    middle = min(space.bottom / 2, 340.0)
    # 자막 박스의 위아래 여백과 외곽선
    above, below = (22.0, 32.0) if look.box else (4.0, 10.0)
    return (
        _Zone(7, 80.0, MAX_WIDTH, above, middle - below, 90.0),
        _Zone(9, 1200.0, space.side_width, middle + above, space.bottom - below, 400.0),
    )


def flow_rows(look: SubtitleLook, scene: Scene | None) -> tuple[float, float]:
    """키운 가사가 놓일 수 있는 맨 위와 맨 아래."""
    upper, lower = _zones(look, scene)
    return upper.top, lower.bottom


def _measured(line: Line, font: LineFont | None, faces: Faces | None) -> _Part:
    own = font.metrics if font is not None else None
    width = box_width_factor(line.text, line.style, faces, own) * line.size
    return _Part(line, font, width + max(len(line.text) - 1, 0) * line.spacing)


def _choices(
    unit: LyricUnit, look: SubtitleLook, ruby: bool, faces: Faces | None
) -> list[list[list[_Part]]]:
    """줄마다 그대로 둔 것과 둘이나 셋으로 나눈 것."""
    split = look.layout.split
    breakers = (halves, thirds) if split is not None and split.most_rows == 3 else (halves,)
    choices: list[list[list[_Part]]] = []
    for line in unit_lines(unit):
        font = lyric_theme.line_font(look.theme, line.style, escape(line.text))

        def measure(text: str, line: Line = line, font: LineFont | None = font) -> float:
            return _measured(line._replace(text=text), font, faces).factor

        groups = unit.ruby if ruby and line.style == "JP" else ()
        options = [[_measured(line, font, faces)]]
        for breaker in breakers:
            found = breaker(line.text, measure, groups)
            if found is not None:
                options.append(
                    [
                        _measured(line._replace(start=start, text=text), font, faces)
                        for start, text in found
                    ]
                )
        choices.append(options)
    return choices


def _stacked(rows: tuple[list[_Part], ...], unit: LyricUnit, ruby: bool, full: bool) -> list[_Part]:
    """비율 1일 때 줄마다 블록의 y에서 내려온 만큼을 정한다."""
    placed: list[_Part] = []
    offset, before = 0.0, ""
    for parts in rows:
        style = parts[0].line.style
        if style == "PRON":
            offset += 72.0
        elif style == "TRANS":
            # 전체 배경에서는 발음이 없어도 번역 자리를 지금처럼 비워 둔다.
            offset += 50.0 if before == "PRON" else 122.0 if full else 72.0
        for number, part in enumerate(parts):
            if number:
                offset += _NEXT_ROW[style]
                first, last = part.line.start, part.line.start + len(part.line.text)
                if style == "JP" and ruby and any(first <= s < last for s, _, _ in unit.ruby):
                    offset += _RUBY_ROW
            placed.append(part._replace(line=part.line._replace(offset=offset)))
        before = style
    return placed


def _fit(parts: list[_Part], zone: _Zone, rise: float, box: bool, wanted: float) -> _Fit:
    last = parts[-1].line
    height = rise + last.offset + last.size * (1.3 if box else 1.0)
    room_for = min(
        (zone.bottom - zone.top) / height,
        *(zone.width / part.factor for part in parts if part.factor > 0),
    )
    return _Fit(min(wanted, math.floor(room_for * 1000) / 1000), parts)


def _best(stacks: list[list[_Part]], zone: _Zone, rise: float, box: bool, wanted: float) -> _Fit:
    fits = [_fit(parts, zone, rise, box, wanted) for parts in stacks]
    return max(fits, key=lambda fit: (fit.ratio, -len(fit.parts)))


def _placed(fit: _Fit, zone: _Zone, rise: float, look: SubtitleLook) -> BlockLayout:
    ratio = max(fit.ratio, SMALLEST)
    split = look.layout.split
    lines = [
        part.line._replace(
            size=part.line.size * ratio,
            spacing=part.line.spacing * ratio,
            offset=part.line.offset * ratio,
            overhang=0.0 if split is not None else part.line.overhang * ratio,
        )
        for part in fit.parts
    ]
    last = lines[-1]
    height = last.offset + last.size * (1.3 if look.box else 1.0)
    wide = [part.factor * ratio > zone.width for part in fit.parts]
    if fit.ratio < SMALLEST and not any(wide):
        wide[0] = True  # 폭은 맞지만 높이가 넘친다
    highest, lowest = zone.top + rise * ratio, zone.bottom - height
    start = zone.start + rise * ratio * (split is not None)
    if split is not None and split.caption:
        start = (highest + lowest) / 2
    return BlockLayout(
        zone.anchor,
        zone.x,
        max(highest, min(start, lowest)),
        lines,
        [part.font for part in fit.parts],
        [(line.size, overflow) for line, overflow in zip(lines, wide, strict=True)],
        Stroke(ratio, flat=split is not None),
        (split.lyrics[0], split.lyrics[0] + zone.width) if split is not None else (0.0, WIDTH),
    )


def _sizes(layout: BlockLayout) -> list[float]:
    pairs = zip(layout.lines, layout.fitted, strict=True)
    return [line.size if size is None else size for line, (size, _) in pairs]


def _shrunk(base: BlockLayout, ratio: float) -> BlockLayout:
    """전체 배경의 기본 배치를 줄마다 같은 비율로 줄인 것."""
    smallest = SMALLEST * JP_SIZE
    sizes = [size * ratio for size in _sizes(base)]
    sizes[0] = max(sizes[0], min(sizes[0] / ratio, smallest))
    lines = [
        line._replace(
            size=size,
            spacing=line.spacing * ratio,
            offset=line.offset * ratio,
            overhang=line.overhang * ratio,
        )
        for line, size in zip(base.lines, sizes, strict=True)
    ]
    fitted: list[tuple[float | None, bool]] = [
        (size, overflow) for size, (_, overflow) in zip(sizes, base.fitted, strict=True)
    ]
    return replace(base, lines=lines, fitted=fitted, stroke=Stroke(ratio, flat=False))


def flow_layouts(
    units: list[LyricUnit],
    look: SubtitleLook,
    scene: Scene | None,
    ruby: bool,
    faces: Faces | None,
) -> list[BlockLayout]:
    zones = _zones(look, scene)
    cells = look.layout.split
    split = cells is not None
    normal = cells.lyric_size / JP_SIZE if cells is not None else 1.0
    wanted = look.lyric_scale / 100
    side_width = room(scene, look.resolution).side_width
    layouts: list[BlockLayout] = []
    for index, unit in enumerate(units):
        zone = zones[index % 2]
        base = None if split else block_layout(unit, index, look.theme, side_width)
        if base is not None and wanted < 1:
            layouts.append(_shrunk(base, wanted))
            continue
        # 칸 안에서는 루비가 없는 줄도 같은 높이에서 시작하게 곡 전체에 루비 자리를 비운다.
        rise = (_RUBY_RISE + _SLACK * split) if ruby and (split or unit.ruby) else 0.0
        stacks = [
            _stacked(rows, unit, ruby, not split)
            for rows in itertools.product(*_choices(unit, look, ruby, faces))
        ]
        best = _best(stacks, zone, rise, look.box, normal * max(wanted, 1.0))
        if wanted < 1:
            smaller = max(best.ratio * wanted, min(best.ratio, SMALLEST))
            best = _best(stacks, zone, rise, look.box, smaller)
        placed = _placed(best, zone, rise, look)
        layouts.append(base if base is not None and placed.jp_size < base.jp_size else placed)
    return layouts


def next_layouts(
    pairs: list[tuple[LyricUnit, float]], look: SubtitleLook, faces: Faces | None
) -> list[BlockLayout]:
    """가사 칸 아래쪽에 작게 놓는 다음 가사. 원문과 발음만 쓴다.

    `pairs`는 (다음 가사, 지금 가사의 비율)이다. 다음 가사는 지금 가사보다 늘 작다.
    """
    split = look.layout.split
    if split is None or split.next_top is None:
        return []
    left, _, right, bottom = split.lyrics
    top = split.next_top
    anchor, x = split_anchor(split)
    zone = _Zone(anchor, x, right - left - _SLACK, top, bottom, top)
    wanted = _NEXT_SIZE / JP_SIZE * min(look.lyric_scale / 100, 1.0)
    layouts: list[BlockLayout] = []
    for unit, current in pairs:
        pronunciation = None if split.caption else unit.pronunciation
        brief = replace(unit, translation=None, pronunciation=pronunciation)
        stacks = [
            _stacked(rows, brief, False, False)
            for rows in itertools.product(*_choices(brief, look, False, faces))
        ]
        layouts.append(
            _placed(
                _best(stacks, zone, 0.0, False, min(wanted, current * _NEXT_RATIO)), zone, 0.0, look
            )
        )
    return layouts
