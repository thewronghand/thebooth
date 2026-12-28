"""가사 블록 하나의 줄·글꼴·크기와 놓을 자리."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import NamedTuple

from thebooth import lyric_theme
from thebooth.lyric_theme import LineFont
from thebooth.lyrics import LyricUnit
from thebooth.screen_layout import FULL
from thebooth.subtitles.box import Bounds, BoxRow, box_bounds
from thebooth.subtitles.events import Spot
from thebooth.subtitles.karaoke import escape
from thebooth.subtitles.typefaces import Faces, Metrics
from thebooth.subtitles.widths import MAX_WIDTH, fit_font
from thebooth.video_options import Resolution, coordinate, scale
from thebooth.visualizer.common import Scene, VisualizerStyle

WIDTH = 1280.0
_SIDE_RIGHT = 1200.0  # 오른쪽 아래 가사 줄의 오른쪽 끝
_SIDE_GAP = 40.0  # 박스 여백과 비주얼라이저 칸 사이
# 스타일마다의 (자간, 외곽선, 그림자). `header`의 값과 같다.
STROKES = {
    "JP": (1.0, 4.0, 2.0),
    "PRON": (1.0, 3.0, 2.0),
    "TRANS": (0.0, 2.0, 1.0),
    "RUBY": (1.0, 1.8, 0.9),
}


class Line(NamedTuple):
    """블록의 한 줄. 크기와 자리는 720p 기준이다."""

    style: str
    text: str
    size: float
    spacing: float
    offset: float  # 블록의 y에서 내려온 만큼
    overhang: float  # 외곽선·그림자
    start: int = 0  # 줄을 나눴을 때 원래 글에서 시작하는 글자


@dataclass(frozen=True)
class Room:
    """가사가 쓸 수 있는 자리."""

    floor: int  # 이 아래(영상 픽셀)로는 내려가지 않는다
    side_width: float  # 오른쪽 아래 블록의 폭(720p 기준)
    bottom: float  # `floor`와 같은 자리(720p 기준)


@dataclass(frozen=True)
class Stroke:
    """스타일의 자간·외곽선·그림자에 곱하는 비율. `flat`이면 외곽선과 그림자를 없앤다."""

    ratio: float
    flat: bool

    def tags(self, style: str, factor: float) -> str:
        spacing, outline, shadow = STROKES[style]
        if self.flat:
            outline = shadow = 0.0
        size = self.ratio * factor
        return f"\\fsp{spacing * size:g}\\bord{outline * size:g}\\shad{shadow * size:g}"


@dataclass(frozen=True)
class BlockLayout:
    """블록의 줄마다 정한 글꼴과 크기. 자리는 720p 기준이다."""

    anchor: int
    x: float
    y: float
    lines: list[Line]
    fonts: list[LineFont | None]
    # 줄마다 (줄인 크기 또는 None, 줄여도 넘치는지)
    fitted: list[tuple[float | None, bool]]
    # 스타일의 외곽선·자간을 그대로 쓰면 None
    stroke: Stroke | None = None
    # 루비가 넘어가지 않을 왼쪽·오른쪽 끝(720p 기준)
    limits: tuple[float, float] = (0.0, WIDTH)

    @property
    def own(self) -> list[Metrics | None]:
        return [font.metrics if font is not None else None for font in self.fonts]

    @property
    def jp_size(self) -> float:
        size = self.fitted[0][0]
        return size if size is not None else 54

    @property
    def ruby_size(self) -> float:
        return self.jp_size * 0.45

    @property
    def ratio(self) -> float:
        return self.stroke.ratio if self.stroke is not None else 1.0

    @property
    def ruby_y(self) -> float:
        return self.ruby_top(self.lines[0])

    def ruby_top(self, line: Line) -> float:
        """원문 줄 `line` 위에 붙는 루비의 y."""
        return max(0.0, self.y + line.offset - self.ruby_size * 1.3 - 3 * self.ratio)

    def tags(self, style: str, factor: float) -> str:
        return self.stroke.tags(style, factor) if self.stroke is not None else ""

    def bounds(self, resolution: Resolution, faces: Faces | None) -> Bounds:
        rows = [
            BoxRow(
                line.style,
                line.text,
                line.size if size is None else size,
                line.spacing,
                line.offset,
                line.overhang,
                own,
            )
            for line, (size, _), own in zip(self.lines, self.fitted, self.own, strict=True)
        ]
        return box_bounds(self.anchor, self.x, self.y, rows, resolution, faces)


def room(scene: Scene | None, resolution: Resolution) -> Room:
    # 비주얼라이저는 따로 그려 영상에 겹치므로 가사는 그 칸들만 피한다.
    bottom = FULL.wide[1] if scene is not None else 720.0
    floor = coordinate(bottom, resolution)
    # 네모난 칸이 있으면 오른쪽 아래 가사 줄은 그 칸 오른쪽까지만 쓴다.
    side_width = (
        _SIDE_RIGHT - FULL.square[2] - _SIDE_GAP
        if scene is not None and scene.square is not None
        else MAX_WIDTH
    )
    return Room(floor, side_width, bottom)


def unit_lines(unit: LyricUnit) -> list[Line]:
    lines = [Line("JP", unit.text, 54.0, 1.0, 0.0, 6.0)]
    if unit.pronunciation is not None:
        lines.append(Line("PRON", unit.pronunciation, 38.0, 1.0, 72.0, 5.0))
    if unit.translation is not None:
        lines.append(Line("TRANS", unit.translation, 30.0, 0.0, 122.0, 3.0))
    return lines


def block_layout(
    unit: LyricUnit, index: int, theme: VisualizerStyle, side_width: float
) -> BlockLayout:
    top = index % 2 == 0
    anchor, x, y = (7, 80, 90) if top else (9, 1200, 400)
    limit = MAX_WIDTH if top else side_width
    lines = unit_lines(unit)
    fonts = [lyric_theme.line_font(theme, line.style, escape(line.text)) for line in lines]
    fitted = [
        fit_font(line.text, line.size, line.spacing, limit, font.metrics if font else None)
        for line, font in zip(lines, fonts, strict=True)
    ]
    return BlockLayout(anchor, x, y, lines, fonts, fitted)


def countdown_spot(
    layout: BlockLayout,
    ruby: bool,
    limits: tuple[int, int],
    resolution: Resolution,
    faces: Faces | None,
) -> Spot | None:
    """카운트다운은 블록 아래에, 자리가 없으면 위에 둔다. 둘 다 없으면 None.

    `limits`는 가사가 쓸 수 있는 자리의 위와 아래(영상 픽셀)다.
    """
    ceiling, floor = limits
    _, top, _, bottom = layout.bounds(resolution, faces)
    if ruby:
        top = min(top, coordinate(max(0, layout.ruby_y - 18), resolution))
    x = coordinate(layout.x, resolution)
    factor = scale(resolution)
    margin = math.ceil(8 * factor)
    dot_height = math.ceil(60 * factor)
    if bottom + margin + dot_height <= floor:
        return Spot(layout.anchor, x, bottom + margin)
    if top >= ceiling + margin + dot_height:
        return Spot(1 if layout.anchor == 7 else 3, x, top - margin)
    return None
