"""가사 블록 하나의 박스·루비·줄 이벤트."""

from __future__ import annotations

import math
from dataclasses import dataclass
from functools import partial
from typing import NamedTuple

from thebooth import lyric_theme
from thebooth.lyric_theme import LineFont
from thebooth.lyrics import LyricUnit
from thebooth.subtitle_look import SubtitleLook
from thebooth.subtitles.blocks import Block
from thebooth.subtitles.box import Bounds, draw_box, draw_box_outline
from thebooth.subtitles.colors import box_color, frame_color, text_color
from thebooth.subtitles.events import Lettering, Spot, event
from thebooth.subtitles.karaoke import escape, kara, pronunciation_times, ruby_kara
from thebooth.subtitles.layout import BlockLayout
from thebooth.subtitles.typefaces import Faces
from thebooth.subtitles.widths import jp_widths, ruby_positions
from thebooth.tone import DARK, TEXT_CHANGE_SECONDS
from thebooth.video_options import alpha, coordinate, scale, timestamp


class RubySpot(NamedTuple):
    """루비 한 덩이의 가운데와 반폭(영상 픽셀). `clipped`는 화면보다 넓은지다."""

    center: int
    half: int
    clipped: bool
    y: float  # 720p 기준
    group: tuple[int, int, str]


@dataclass(frozen=True)
class LyricBlock:
    """그릴 블록 하나."""

    unit: LyricUnit
    timing: Block
    layout: BlockLayout
    look: SubtitleLook
    ruby: bool
    faces: Faces | None

    @property
    def times(self) -> str:
        return f"{timestamp(self.timing.show)},{timestamp(self.timing.hide)}"

    @property
    def layer(self) -> int:
        return 1 if self.look.box else 0

    @property
    def ruby_groups(self) -> tuple[tuple[int, int, str], ...]:
        return self.unit.ruby if self.ruby else ()

    def tinted(self, style: str) -> str:
        """박스 안 글자색. 박스가 없으면 배경 위에서 읽히는 스타일 색을 그대로 쓴다."""
        placed = self.look.box or self.look.layout.split is not None
        if not placed or self.look.shade == DARK:
            return ""
        paint = partial(text_color, style)
        show, hide = self.timing.show, self.timing.hide
        return f"{{{self.look.shade.tags(show, hide, paint, TEXT_CHANGE_SECONDS)}}}"


def _ruby_font(block: LyricBlock) -> LineFont | None:
    # 루비는 원문 줄과 같은 글꼴로만 쓴다.
    if block.layout.fonts[0] is None:
        return None
    text = "".join(reading for _, _, reading in block.ruby_groups)
    return lyric_theme.line_font(block.look.theme, "RUBY", text)


def _ruby_centers(block: LyricBlock) -> list[tuple[float, float, tuple[int, int, str]]]:
    """루비 덩이마다 (가운데 x, y, 덩이). 줄을 나눴으면 덩이가 있는 줄 위에 놓는다."""
    layout = block.layout
    found: list[tuple[float, float, tuple[int, int, str]]] = []
    for line, own in zip(layout.lines, layout.own, strict=True):
        if line.style != "JP":
            continue
        last = line.start + len(line.text)
        groups = [group for group in block.ruby_groups if line.start <= group[0] < last]
        centers = ruby_positions(
            line.text,
            tuple((start - line.start, end - line.start, text) for start, end, text in groups),
            layout.jp_size,
            layout.x,
            layout.anchor,
            block.faces,
            own,
            layout.ratio,
        )
        y = layout.ruby_top(line)
        found += [(center, y, group) for center, group in zip(centers, groups, strict=True)]
    return found


def _ruby_spots(block: LyricBlock, font: LineFont | None) -> list[RubySpot]:
    layout, resolution = block.layout, block.look.resolution
    if not block.ruby_groups:
        return []
    left, right = (coordinate(value, resolution) for value in layout.limits)
    factor = scale(resolution)
    own = font.metrics if font is not None else None
    spots: list[RubySpot] = []
    for center, y, group in _ruby_centers(block):
        reading = group[2]
        advance = (
            sum(jp_widths(reading, layout.ruby_size * factor, block.faces, own))
            + len(reading) * layout.ratio * factor
        )
        half = math.ceil(advance / 2 + 4 * factor)  # 외곽선과 그림자 여유
        clipped = half * 2 > right - left
        position = (
            (left + right) // 2
            if clipped
            else min(right - half, max(left + half, coordinate(center, resolution)))
        )
        spots.append(RubySpot(position, half, clipped, y, group))
    return spots


def _bounds(block: LyricBlock, spots: list[RubySpot]) -> Bounds:
    resolution = block.look.resolution
    left, top, right, bottom = block.layout.bounds(resolution, block.faces)
    if not spots:
        return left, top, right, bottom
    width, _ = block.look.screen
    # 루비가 원문보다 긴 경우에도 박스 좌우를 넓힌다.
    for center, half, *_ in spots:
        padding = coordinate(24, resolution)
        left = min(left, max(0, center - half - padding))
        right = max(right, min(width, center + half + padding))
    top = min(top, coordinate(max(0, block.layout.ruby_y - 18), resolution))
    return left, top, right, bottom


def _box_events(block: LyricBlock, spots: list[RubySpot]) -> list[str]:
    look, timing = block.look, block.timing
    bounds = _bounds(block, spots)
    paint = partial(box_color, alpha(look.box_opacity))
    fill = "" if look.shade == DARK else look.shade.tags(timing.show, timing.hide, paint)
    events = [draw_box(block.times, bounds, look.resolution, fill)]
    if "lyrics" not in look.outlines_off:
        edge = look.shade.tags(timing.show, timing.hide, frame_color)
        events.append(
            draw_box_outline(block.times, bounds, look.resolution, look.outline_width, edge)
        )
    return events


def _ruby_events(block: LyricBlock, spots: list[RubySpot], font: LineFont | None) -> list[str]:
    resolution, size = block.look.resolution, block.layout.ruby_size
    left, right = (coordinate(value, resolution) for value in block.layout.limits)
    height = block.look.screen[1]
    extra = block.layout.tags("RUBY", scale(resolution))
    events: list[str] = []
    for center, _, clipped, y, (start, end, reading) in spots:
        chars = block.timing.chars[start:end]
        content = block.tinted("RUBY") + ruby_kara(reading, chars, block.timing.show)
        if clipped:
            content = f"{{\\clip({left},0,{right},{height})}}" + content
        spot = Spot(8, center, coordinate(y, resolution))
        lettering = Lettering(size, size, font, extra)
        events.append(
            event(block.times, "RUBY", spot, content, lettering, scale(resolution), block.layer)
        )
    return events


def _line_events(block: LyricBlock) -> list[str]:
    layout, resolution = block.layout, block.look.resolution
    chars, show = block.timing.chars, block.timing.show
    events: list[str] = []
    for line, (size, _), font in zip(layout.lines, layout.fitted, layout.fonts, strict=True):
        offset = line.offset
        if font is not None:
            # 줄 높이가 기본 글꼴보다 낮은 만큼 내려 기본 글꼴의 줄 가운데에 맞춘다.
            offset += (line.size if size is None else size) * (1 - font.scale) / 2
        shown = slice(line.start, line.start + len(line.text))
        if line.style == "JP":
            content = kara(chars[shown], show)
        elif line.style == "PRON":
            content = kara(pronunciation_times(block.unit, chars)[shown], show)
        else:
            content = escape(line.text)
        spot = Spot(
            layout.anchor,
            coordinate(layout.x, resolution),
            coordinate(layout.y + offset, resolution),
        )
        content = block.tinted(line.style) + content
        lettering = Lettering(line.size, size, font, layout.tags(line.style, scale(resolution)))
        events.append(
            event(block.times, line.style, spot, content, lettering, scale(resolution), block.layer)
        )
    return events


def lyric_events(block: LyricBlock) -> list[str]:
    """아래에 깔리는 것부터 박스, 루비, 가사 줄 순서다."""
    font = _ruby_font(block)
    spots = _ruby_spots(block, font)
    box = _box_events(block, spots) if block.look.box else []
    return [*box, *_ruby_events(block, spots, font), *_line_events(block)]
