"""칸을 나눈 레이아웃의 아랫줄: 진행 막대, 시간, 곡 제목."""

from __future__ import annotations

import math

from thebooth import lyric_theme
from thebooth.lyric_theme import LineFont
from thebooth.screen_layout import Box
from thebooth.subtitle_look import SubtitleLook
from thebooth.subtitles.colors import bar_color, text_color
from thebooth.subtitles.events import Lettering, Spot, event
from thebooth.subtitles.header import FOOT_SIZE, hangul
from thebooth.subtitles.karaoke import escape
from thebooth.subtitles.typefaces import Faces
from thebooth.subtitles.widths import box_width_factor
from thebooth.video_options import coordinate, scale, timestamp

_BAR_WIDTH, _BAR_HEIGHT = 200.0, 2.0
_GAP = 18.0


def _clock(seconds: int) -> str:
    return f"{seconds // 60}:{seconds % 60:02d}"


def _shorten(
    text: str, limit: float, title: str, font: LineFont | None, faces: Faces | None
) -> str:
    if _width(text, title, font, faces) <= limit:
        return text
    while text and _width(f"{text}…", title, font, faces) > limit:
        text = text[:-1].rstrip()
    return f"{text}…" if text else ""


def _width(text: str, title: str, font: LineFont | None, faces: Faces | None) -> float:
    # 글꼴은 제목에 맞춰 고른다(`header`).
    style = "TRANS" if hangul(title) else "JP"
    own = font.metrics if font is not None else None
    return box_width_factor(text, style, faces, own) * FOOT_SIZE


def _bar(box: Box, look: SubtitleLook, seconds: float) -> list[str]:
    resolution, tone = look.resolution, look.shade.first
    x1, x2 = coordinate(box[0], resolution), coordinate(box[0] + _BAR_WIDTH, resolution)
    height = coordinate(_BAR_HEIGHT, resolution)
    y1 = coordinate((box[1] + box[3]) / 2, resolution) - height // 2
    y2, width = y1 + height, x2 - x1
    drawing = f"m 0 0 l {width} 0 {width} {height} 0 {height}{{\\p0}}"
    moving = (
        f"\\clip({x1},{y1},{x1},{y2})"
        f"\\t(0,{max(1, round(seconds * 1000))},\\clip({x1},{y1},{x2},{y2}))"
    )
    times = f"{timestamp(0)},{timestamp(seconds + 1)}"
    return [
        f"Dialogue: 0,{times},FOOT,,0,0,0,,{{\\an7\\pos({x1},{y1}){paint}\\p1}}{drawing}"
        for paint in (bar_color(tone, filled=False), bar_color(tone, filled=True) + moving)
    ]


def footer_events(title: str, look: SubtitleLook, faces: Faces | None) -> list[str]:
    split, seconds = look.layout.split, look.duration
    if split is None or seconds is None:
        return []
    box, resolution = split.footer, look.resolution
    total = math.floor(seconds)
    tint = f"{{{text_color('FOOT', look.shade.first)}}}"
    clock_font = lyric_theme.line_font(look.theme, "FOOT", "0123456789:/ ")
    title_font = lyric_theme.line_font(look.theme, "FOOT", escape(title))
    after = f"/ {_clock(total)}"

    def text(
        start: float, end: float, spot: tuple[int, float], content: str, font: LineFont | None
    ) -> str:
        anchor, x = spot
        place = Spot(
            anchor, coordinate(x, resolution), coordinate((box[1] + box[3]) / 2, resolution)
        )
        return event(
            f"{timestamp(start)},{timestamp(end)}",
            "FOOT",
            place,
            tint + content,
            Lettering(FOOT_SIZE, FOOT_SIZE, font),
            scale(resolution),
        )

    # 숫자가 바뀌어도 자리가 흔들리지 않게 지난 시간은 오른쪽 끝을 맞춘다.
    elapsed = (
        box[0] + _BAR_WIDTH + _GAP + _width("0" * len(_clock(total)), title, clock_font, faces)
    )
    slash = elapsed + _width(" ", title, clock_font, faces)
    name = slash + _width(after, title, clock_font, faces) + _GAP
    events = _bar(box, look, seconds)
    events += [
        text(at, at + 1 if at < total else seconds + 1, (6, elapsed), _clock(at), clock_font)
        for at in range(total + 1)
    ]
    events.append(text(0, seconds + 1, (4, slash), after, clock_font))
    shown = _shorten(title, box[2] - name, title, title_font, faces)
    if shown:
        events.append(text(0, seconds + 1, (4, name), escape(shown), title_font))
    return events
