"""ASS 자막: 가사와 발음의 글자별 채움 타이밍을 만든다."""

from __future__ import annotations

import math
import os
import re
import sys
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from functools import partial
from pathlib import Path
from typing import TYPE_CHECKING

from thebooth import lyric_theme, output
from thebooth.lyric_theme import LineFont
from thebooth.lyrics import LyricUnit
from thebooth.tone import DARK, TEXT_CHANGE_SECONDS, Paints, Shade, Tone, color
from thebooth.video_options import (
    DEFAULT_RESOLUTION,
    Resolution,
    alpha,
    coordinate,
    dimensions,
    scale,
    timestamp,
)
from thebooth.visualizer.common import SQUARE, WIDE_TOP, VisualizerStyle

if TYPE_CHECKING:
    from thebooth.align import Alignment
    from thebooth.visualizer import Scene

TimedChar = tuple[str, float, float]
Metrics = tuple[float, dict[int, int]]  # (libass 높이, 코드포인트별 진행폭)


@dataclass(frozen=True)
class Faces:
    """이 컴퓨터의 시스템 글꼴 대신 쓸 글꼴 이름과 폭(폰용 자막)."""

    jp: str
    box: str
    kr: str
    advances: Callable[[str], Metrics | None]


@dataclass
class _Block:
    chars: list[TimedChar]
    show: float
    hide: float


def fonts() -> tuple[str, str, str]:
    """(JP 굵게, BOX, 한글) 글꼴 이름.

    이름은 글꼴 파일의 family 이름(name ID 1)이다. 미리보기(JASSUB)의 libass는 메모리 글꼴을
    ID 1·4로만 찾으므로 typographic family(ID 16)인 `Hiragino Sans`로는 찾지 못한다.
    맥 ffmpeg(CoreText)는 W7·W4 이름으로도 같은 파일을 고른다(렌더 프레임 동일 실측).
    Windows 이름이 파일의 ID 1과 맞는지는 아직 확인하지 않았다.
    """
    if sys.platform == "darwin":
        return "Hiragino Sans W7", "Hiragino Sans W4", "Apple SD Gothic Neo"
    if sys.platform == "win32":
        return "Yu Gothic", "Yu Gothic", "Malgun Gothic"
    return "Noto Sans CJK JP", "Noto Sans CJK JP", "Noto Sans CJK KR"


def _escape(text: str) -> str:
    return text.replace("\\", "＼").replace("{", "｛").replace("}", "｝")


def _kara(items: list[TimedChar], show: float) -> str:
    out: list[str] = []
    cursor = round(show * 100)
    for char, start, end in items:
        start_cs = max(cursor, round(start * 100))
        end_cs = max(start_cs, round(end * 100))
        if start_cs > cursor:
            out.append(f"{{\\k{start_cs - cursor}}}")
        out.append(f"{{\\kf{end_cs - start_cs}}}{_escape(char)}")
        cursor = end_cs
    return "".join(out)


def _characters(unit: LyricUnit, alignment: Alignment) -> list[TimedChar]:
    timed: list[TimedChar] = []
    for index, number, text in zip(
        unit.line_indices, unit.line_numbers, unit.line_texts, strict=True
    ):
        actual = "".join(c for word in alignment[index] for c in word.text if not c.isspace())
        expected = "".join(c for c in text if not c.isspace())
        if actual != expected:
            raise ValueError(f"가사 {number}번째 줄의 정렬 결과가 일치하지 않습니다.")
        for word in alignment[index]:
            chars = [char for char in word.text if not char.isspace()]
            if not chars:
                continue
            duration = (word.end - word.start) / len(chars)
            timed.extend(
                (char, word.start + i * duration, word.start + (i + 1) * duration)
                for i, char in enumerate(chars)
            )
    if not timed:
        raise ValueError(f"가사 {unit.line_numbers[0]}번째 줄의 정렬 결과에 글자가 없습니다.")
    result: list[TimedChar] = []
    offset = 0
    for char in unit.text:
        if char.isspace():
            time = result[-1][2] if result else timed[0][1]
            result.append((char, time, time))
        else:
            _, start, end = timed[offset]
            result.append((char, start, end))
            offset += 1
    return result


def _is_pronunciation_syllable(char: str) -> bool:
    return not char.isspace() and not unicodedata.category(char).startswith(("P", "S"))


def _pronunciation(unit: LyricUnit, chars: list[TimedChar]) -> list[TimedChar]:
    start, end = chars[0][1], chars[-1][2]
    marks = [(0.0, start)]
    total = 0.0
    for (_, char_start, char_end), weight in zip(chars, unit.weights, strict=True):
        if weight:
            marks.append((total, char_start))
            total += weight
            marks.append((total, char_end))

    def at(value: float) -> float:
        if total == 0:
            return start + (end - start) * value
        for (left, t0), (right, t1) in zip(marks, marks[1:], strict=False):
            if left <= value <= right:
                return t0 if left == right else t0 + (t1 - t0) * (value - left) / (right - left)
        return end

    pron = unit.pronunciation or ""

    count = sum(_is_pronunciation_syllable(c) for c in pron)
    ratio = (total if total else 1.0) / max(count, 1)
    result: list[TimedChar] = []
    index = 0
    for char in pron:
        if not _is_pronunciation_syllable(char):
            time = result[-1][2] if result else start
            result.append((char, time, time))
        else:
            result.append((char, at(index * ratio), at((index + 1) * ratio)))
            index += 1
    return result


def _width_factor(text: str) -> float:
    return sum(
        0.3 if c.isspace() else 1.0 if unicodedata.east_asian_width(c) in ("W", "F") else 0.55
        for c in text
    )


# macOS libass에서 Hiragino Sans와 Apple SD Gothic Neo를 45~81px로 실측했다.
# libass의 크기는 줄 높이 기준이라 글꼴마다 비율이 달라진다. 그래서 macOS가 아니면
# 이 표 대신 글꼴 파일의 진행폭을 쓰고(_box_advances), 글꼴을 못 읽을 때만 이 표를 쓴다.
_BOX_ASCII_GROUPS = {
    "JP": {
        0.19: "'",
        0.21: ",.:;il",
        0.23: "I",
        0.24: "j",
        0.26: "!",
        0.29: "*",
        0.3: "()",
        0.31: '"[]',
        0.32: "-|",
        0.33: "t",
        0.36: "_`",
        0.37: "fr",
        0.39: "/",
        0.4: "<>",
        0.41: "z",
        0.44: "^",
        0.45: "s",
        0.46: "J~",
        0.47: "?c",
        0.48: "FLaevxy",
        0.5: "+=ko",
        0.51: "Ehnu",
        0.52: "Zg",
        0.53: "$0123456789PSTbdpq",
        0.54: "#",
        0.56: "B",
        0.57: "RY",
        0.59: "CGKV",
        0.6: "AD",
        0.61: "HN",
        0.62: "OQUX",
        0.64: "&w",
        0.69: "@",
        0.7: "%",
        0.73: "M",
        0.76: "m",
        0.78: "W",
    },
    "PRON": {
        0.18: "'",
        0.21: ",.",
        0.22: "ijl",
        0.23: "!:;",
        0.24: "I|",
        0.28: "(",
        0.29: ")f",
        0.3: "/[]_",
        0.31: "-1rt",
        0.32: '"*',
        0.36: "?",
        0.37: "Js",
        0.39: "^c",
        0.4: "z",
        0.41: "<>",
        0.42: "+`a",
        0.43: "$57",
        0.44: "#=Lekvxy",
        0.45: "23FSg",
        0.47: "Zhnou",
        0.48: "69ETbdpq",
        0.49: "4C",
        0.5: "8PY",
        0.51: "B",
        0.52: "R",
        0.53: "K",
        0.54: "0AVX~",
        0.55: "&G",
        0.57: "DU",
        0.58: "HN",
        0.59: "OQ",
        0.64: "w",
        0.7: "Mm",
        0.73: "%",
        0.75: "@W",
    },
    "TRANS": {
        0.17: "'",
        0.19: ",.ijl",
        0.21: "!I",
        0.23: "|",
        0.24: ":;",
        0.26: ")",
        0.27: "(f",
        0.28: '"/_',
        0.29: "[]rt",
        0.3: "1",
        0.31: "*",
        0.34: "s",
        0.35: "J",
        0.36: "-",
        0.37: "?z",
        0.38: "^c",
        0.4: "akxy",
        0.41: "57ev",
        0.42: "$LS`g",
        0.43: "#F",
        0.44: "3=hnou~",
        0.45: "+2TZbdpq",
        0.46: "469EPY",
        0.48: "8<>CR",
        0.49: "BK",
        0.5: "AVX",
        0.52: "&0",
        0.53: "G",
        0.54: "DU",
        0.56: "HN",
        0.57: "OQ",
        0.61: "w",
        0.67: "Mm",
        0.69: "%",
        0.71: "W",
        0.73: "@",
    },
}
_BOX_ASCII_WIDTH = {
    style: {char: width for width, chars in groups.items() for char in chars}
    for style, groups in _BOX_ASCII_GROUPS.items()
}


_BOX_FACES = {"JP": "jp", "PRON": "kr-bold", "TRANS": "kr"}


def _box_advances(style: str, faces: Faces | None = None) -> Metrics | None:
    if faces is not None:
        return faces.advances(_BOX_FACES.get(style, "jp"))
    if sys.platform == "darwin":
        return None
    from thebooth import fonts as font_files

    metrics = font_files.advances(_BOX_FACES.get(style, "jp"))
    return metrics if metrics is not None and metrics[0] > 0 else None


def _box_width_factor(
    text: str, style: str, faces: Faces | None = None, own: Metrics | None = None
) -> float:
    """`own`은 이 줄이 테마 글꼴을 쓸 때 그 글꼴의 폭이다."""
    total = 0.0
    widths = _BOX_ASCII_WIDTH.get(style, _BOX_ASCII_WIDTH["JP"])
    metrics = own if own is not None else _box_advances(style, faces)
    for char in text:
        if unicodedata.category(char) in ("Mn", "Me", "Cf"):
            continue
        elif metrics is not None and ord(char) in metrics[1]:
            total += metrics[1][ord(char)] / metrics[0]
        elif char.isspace():
            total += 0.24 if style == "JP" else 0.22
        elif char in widths:
            total += widths[char]
        elif 0xFF61 <= ord(char) <= 0xFF9F:
            total += 0.37  # 반각 가나는 전각 폭의 절반에 약간의 여유를 둔다.
        else:
            normalized = unicodedata.normalize("NFD", char)
            base = next((item for item in normalized if not unicodedata.combining(item)), "")
            if base in widths:
                total += widths[base]
            elif unicodedata.east_asian_width(char) in ("H", "Na"):
                total += 0.55
            else:
                total += 0.725
    return total


_MAX_WIDTH = 1120.0
_SIDE_RIGHT = 1200.0  # 오른쪽 아래 가사 줄의 오른쪽 끝
_SIDE_GAP = 40.0  # 박스 여백과 비주얼라이저 칸 사이


def _fit_font(
    text: str,
    size: float,
    spacing: float,
    limit: float = _MAX_WIDTH,
    own: Metrics | None = None,
) -> tuple[float | None, bool]:
    """720p 폭(`limit`)에서 글꼴 크기를 정한 뒤 해상도에 비례시킨다."""
    width_factor = _width_factor(text) if own is None else _box_width_factor(text, "JP", own=own)
    gaps = max(len(text) - 1, 0) * spacing
    if width_factor * size + gaps <= limit:
        return None, False
    fitted = max(size * 0.6, int((limit - gaps) / width_factor * 10) / 10)
    return fitted, width_factor * fitted + gaps > limit


def _fit_card(text: str, size: float, own: Metrics | None = None) -> tuple[float | None, bool]:
    if own is not None:
        width = max(_box_width_factor(text, "JP", own=own), 1.0)
        fitted = min(size, 1080 / width)
        return (fitted if fitted < size else None), width * size * 0.6 > 1080
    # 카드에는 최소 크기를 두지 않는다. 글자당 1em으로 폭을 넉넉히 잡는다.
    width = max(float(len(text)), _width_factor(text), 1.0)
    fitted = min(size, 1080 / width)
    return (fitted if fitted < size else None), width * size * 0.6 > 1080


# 박스 안 글자의 (부른 글자, 부를 글자, 외곽선, 그림자). 어두운 쪽은 스타일의 색과 같다.
_SUNG: Paints = {"dark": ("#3D9AFF", 0x00), "light": ("#1D4FD8", 0x00)}
_OUTLINE: Paints = {"dark": ("#000000", 0x00), "light": ("#FFFFFF", 0x00)}
_SHADOW: Paints = {"dark": ("#000000", 0x80), "light": ("#FFFFFF", 0xFF)}
_UNSUNG: Paints = {"dark": ("#FFFFFF", 0x00), "light": ("#1F2533", 0x00)}
_PRONUNCIATION: Paints = {"dark": ("#E6E6E6", 0x00), "light": ("#3A4254", 0x00)}
_TRANSLATION: Paints = {"dark": ("#B4B4B4", 0x00), "light": ("#5B6477", 0x00)}
_TEXT_COLORS: dict[str, tuple[Paints, Paints]] = {
    "JP": (_SUNG, _UNSUNG),
    "RUBY": (_SUNG, _UNSUNG),
    "PRON": (_SUNG, _PRONUNCIATION),
    "TRANS": (_TRANSLATION, _TRANSLATION),
}
_BOX: dict[Tone, str] = {"dark": "#000000", "light": "#F3F5F9"}


def _text_color(style: str, tone: Tone) -> str:
    paints = (*_TEXT_COLORS[style], _OUTLINE, _SHADOW)
    return "".join(color(paint[tone], channel) for channel, paint in enumerate(paints, 1))


def _line_specs(unit: LyricUnit) -> list[tuple[str, str, float, float, float, float]]:
    lines = [("JP", unit.text, 54.0, 1.0, 0.0, 6.0)]
    if unit.pronunciation is not None:
        lines.append(("PRON", unit.pronunciation, 38.0, 1.0, 72.0, 5.0))
    if unit.translation is not None:
        lines.append(("TRANS", unit.translation, 30.0, 0.0, 122.0, 3.0))
    return lines


def _line_fonts(
    theme: VisualizerStyle, lines: list[tuple[str, str, float, float, float, float]]
) -> list[LineFont | None]:
    return [lyric_theme.line_font(theme, style, _escape(text)) for style, text, *_ in lines]


def _line_metrics(line_fonts: list[LineFont | None]) -> list[Metrics | None]:
    return [font.metrics if font is not None else None for font in line_fonts]


def _fit_lines(
    lines: list[tuple[str, str, float, float, float, float]],
    limit: float,
    own: list[Metrics | None],
) -> list[tuple[float | None, bool]]:
    return [
        _fit_font(text, size, spacing, limit, metrics)
        for (_, text, size, spacing, _, _), metrics in zip(lines, own, strict=True)
    ]


def _blocks(
    units: list[LyricUnit],
    alignment: Alignment,
    overrides: dict[int, list[tuple[float, float]]] | None = None,
) -> list[_Block]:
    blocks: list[_Block] = []
    for index, unit in enumerate(units):
        chars = _characters(unit, alignment)
        if overrides and index in overrides:
            times = iter(overrides[index])
            adjusted: list[TimedChar] = []
            for char, start, end in chars:
                if char.isspace():
                    at = adjusted[-1][2] if adjusted else start
                    adjusted.append((char, at, at))
                else:
                    start, end = next(times)
                    adjusted.append((char, start, end))
            chars = adjusted
        start, end = chars[0][1], chars[-1][2]
        show, hide = max(start - 1, 0.0), end + 0.6
        if index >= 2:
            previous = blocks[index - 2]
            show = max(show, previous.hide)
            if start - show < 0.2:
                previous.hide = min(previous.hide, max(previous.chars[-1][2], start - 0.2))
                show = previous.hide
            if show > end:
                raise ValueError(
                    f"가사 {unit.line_numbers[0]}번째 줄의 표시 시간을 배치할 수 없습니다."
                )
        blocks.append(_Block(chars, show, hide))
    return blocks


def _jp_widths(
    text: str, size: float, faces: Faces | None = None, own: Metrics | None = None
) -> list[float]:
    from thebooth import fonts as font_files

    metrics: Metrics | None = own
    if metrics is None:
        metrics = font_files.jp_advances() if faces is None else faces.advances("jp")
    # 진행폭과 같은 단위인 libass 면 높이로 나눠 ASS 글자 크기에 맞춘다.
    return [
        size * metrics[1][ord(char)] / metrics[0]
        if metrics is not None and metrics[0] > 0 and ord(char) in metrics[1]
        else size * _width_factor(char)
        for char in text
    ]


def _ruby_positions(
    text: str,
    groups: tuple[tuple[int, int, str], ...],
    size: float,
    x: float,
    anchor: int,
    faces: Faces | None = None,
    own: Metrics | None = None,
) -> list[float]:
    widths = _jp_widths(text, size, faces, own)
    # libass는 마지막 글자의 진행폭에도 Spacing을 더한 폭으로 앵커를 잡는다.
    # https://github.com/libass/libass/blob/0.17.5/libass/ass_render.c#L820-L834
    # https://github.com/libass/libass/blob/0.17.5/libass/ass_render.c#L2020-L2044
    total = sum(widths) + len(text)
    left = x - total if anchor == 9 else x
    return [
        left + sum(widths[:start]) + start + (sum(widths[start:end]) + end - start) / 2
        for start, end, _ in groups
    ]


def _ruby_kara(reading: str, chars: list[TimedChar], show: float) -> str:
    start = max(round(show * 100), round(chars[0][1] * 100))
    end = max(start, round(chars[-1][2] * 100))
    duration, remainder = divmod(end - start, len(reading))
    prefix = f"{{\\k{start - round(show * 100)}}}" if start > round(show * 100) else ""
    return prefix + "".join(
        f"{{\\kf{duration + int(index < remainder)}}}{_escape(char)}"
        for index, char in enumerate(reading)
    )


def _countdown_intervals(blocks: list[_Block], min_gap: float) -> dict[int, tuple[float, float]]:
    intervals: dict[int, tuple[float, float]] = {}
    for index, block in enumerate(blocks):
        start = block.chars[0][1]
        previous_end = blocks[index - 1].chars[-1][2] if index else 0.0
        if start - previous_end < min_gap:
            continue
        end = round(start * 100)
        begin = max(0, end - 300)
        # 다른 블록이 보이는 동안은 표시하지 않는다. 완전한 1초 단위만 남긴다.
        for other in blocks:
            if other is not block and round(other.show * 100) < end:
                begin = max(begin, round(other.hide * 100))
        steps = min(3, (end - begin) // 100)
        if steps > 0:
            intervals[index] = ((end - steps * 100) / 100, end / 100)
    return intervals


def _countdown_position(
    unit: LyricUnit,
    index: int,
    resolution: Resolution,
    ruby: bool,
    floor: int,
    side_width: float = _MAX_WIDTH,
    faces: Faces | None = None,
    theme: VisualizerStyle = "smooth",
) -> tuple[int, int, int] | None:
    anchor, x, y = (7, 80, 90) if index % 2 == 0 else (9, 1200, 400)
    limit = _MAX_WIDTH if index % 2 == 0 else side_width
    lines = _line_specs(unit)
    own = _line_metrics(_line_fonts(theme, lines))
    fitted = _fit_lines(lines, limit, own)
    _, top, _, bottom = _box_bounds(anchor, x, y, lines, fitted, resolution, faces=faces, own=own)
    if ruby and unit.ruby:
        jp_size = fitted[0][0] if fitted[0][0] is not None else 54
        ruby_y = max(0.0, y - jp_size * 0.45 * 1.3 - 3)
        top = min(top, coordinate(max(0, ruby_y - 18), resolution))
    factor = scale(resolution)
    margin = math.ceil(8 * factor)
    dot_height = math.ceil(60 * factor)
    if bottom + margin + dot_height <= floor:
        return anchor, coordinate(x, resolution), bottom + margin
    if top >= margin + dot_height:
        return (1 if anchor == 7 else 3), coordinate(x, resolution), top - margin
    return None


def generate(
    units: list[LyricUnit],
    alignment: Alignment,
    *,
    resolution: Resolution = DEFAULT_RESOLUTION,
    box: bool = False,
    box_opacity: int = 60,
    overrides: dict[int, list[tuple[float, float]]] | None = None,
    ruby: bool = False,
    title: str = "",
    artist: str | None = None,
    title_card: float | None = None,
    countdown: float | None = None,
    visualizer: Scene | None = None,
    shade: Shade = DARK,
    theme: VisualizerStyle = "smooth",
) -> str:
    return generate_with_warnings(
        units,
        alignment,
        resolution=resolution,
        box=box,
        box_opacity=box_opacity,
        overrides=overrides,
        ruby=ruby,
        title=title,
        artist=artist,
        title_card=title_card,
        countdown=countdown,
        visualizer=visualizer,
        shade=shade,
        theme=theme,
    )[0]


def generate_with_warnings(
    units: list[LyricUnit],
    alignment: Alignment,
    *,
    resolution: Resolution = DEFAULT_RESOLUTION,
    box: bool = False,
    box_opacity: int = 60,
    overrides: dict[int, list[tuple[float, float]]] | None = None,
    ruby: bool = False,
    title: str = "",
    artist: str | None = None,
    title_card: float | None = None,
    countdown: float | None = None,
    visualizer: Scene | None = None,
    shade: Shade = DARK,
    theme: VisualizerStyle = "smooth",
    faces: Faces | None = None,
) -> tuple[str, int]:
    width, height = dimensions(resolution)
    factor = scale(resolution)
    opacity = alpha(box_opacity)
    jp_font, box_font, kr_font = fonts() if faces is None else (faces.jp, faces.box, faces.kr)
    # 카드 텍스트의 줄바꿈이 ASS 이벤트를 나누지 않도록 한 줄로 만든다.
    title = " ".join(title.split())
    artist = " ".join(artist.split()) if artist else None
    header = (
        f"[Script Info]\nScriptType: v4.00+\nPlayResX: {width}\n"
        f"PlayResY: {height}\nWrapStyle: 2\n\n"
        "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, "
        "OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, "
        "Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, "
        "MarginV, Encoding\n"
        f"Style: JP,{jp_font},{54 * factor:g},&H00FF9A3D,&H00FFFFFF,&H00000000,&H80000000,"
        f"-1,0,0,0,100,100,{factor:g},0,1,{4 * factor:g},{2 * factor:g},7,0,0,0,1\n"
        f"Style: PRON,{kr_font},{38 * factor:g},&H00FF9A3D,&H00E6E6E6,&H00000000,&H80000000,"
        f"-1,0,0,0,100,100,{factor:g},0,1,{3 * factor:g},{2 * factor:g},7,0,0,0,1\n"
        f"Style: TRANS,{kr_font},{30 * factor:g},&H00B4B4B4,&H00B4B4B4,&H00000000,&H80000000,"
        f"0,0,0,0,100,100,0,0,1,{2 * factor:g},{factor:g},7,0,0,0,1\n"
    )
    if box:
        header += (
            f"Style: BOX,{box_font},1,&H{opacity:02X}000000,&H{opacity:02X}000000,"
            "&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1\n"
        )
    use_ruby = ruby and any(unit.ruby for unit in units)
    if use_ruby:
        header += (
            f"Style: RUBY,{jp_font},{54 * 0.45 * factor:g},"
            "&H00FF9A3D,&H00FFFFFF,&H00000000,&H80000000,"
            f"-1,0,0,0,100,100,{factor:g},0,1,"
            f"{4 * 0.45 * factor:g},{2 * 0.45 * factor:g},8,0,0,0,1\n"
        )
    if title_card is not None and title:
        card_font = (
            kr_font
            if any(unicodedata.name(char, "").startswith("HANGUL") for char in title)
            else jp_font
        )
        header += (
            f"Style: CARD,{card_font},{64 * factor:g},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,"
            f"-1,0,0,0,100,100,0,0,1,{4 * factor:g},{2 * factor:g},5,0,0,0,1\n"
            f"Style: CARDSUB,{kr_font},{36 * factor:g},&H00E6E6E6,&H00E6E6E6,&H00000000,&H80000000,"
            f"-1,0,0,0,100,100,0,0,1,{3 * factor:g},{2 * factor:g},5,0,0,0,1\n"
        )
    scene = visualizer if visualizer is not None and visualizer.visible else None
    if countdown is not None and units:
        header += (
            f"Style: COUNTDOWN,{jp_font},{40 * factor:g},"
            "&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,"
            f"-1,0,0,0,100,100,{factor:g},0,1,{3 * factor:g},{2 * factor:g},7,0,0,0,1\n"
        )
    header += (
        "\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, "
        "MarginV, Effect, Text\n"
    )

    def box_color(tone: Tone) -> str:
        return color((_BOX[tone], opacity))

    blocks = _blocks(units, alignment, overrides)
    events: list[str] = []
    # 비주얼라이저는 따로 그려 영상에 겹치므로 가사는 그 칸들만 피한다.
    floor = coordinate(WIDE_TOP, resolution) if scene is not None else height
    # 네모난 칸이 있으면 오른쪽 아래 가사 줄은 그 칸 오른쪽까지만 쓴다.
    side_width = (
        _SIDE_RIGHT - SQUARE[2] - _SIDE_GAP
        if scene is not None and scene.square is not None
        else _MAX_WIDTH
    )
    countdowns = _countdown_intervals(blocks, countdown) if countdown is not None else {}
    positions = {
        index: count_position
        for index in countdowns
        if (
            count_position := _countdown_position(
                units[index], index, resolution, use_ruby, floor, side_width, faces, theme
            )
        )
        is not None
    }
    countdowns = {index: interval for index, interval in countdowns.items() if index in positions}
    card_end = (
        min(title_card, *(block.show for block in blocks))
        if title_card is not None and blocks
        else title_card
    )
    if card_end is not None and countdowns:
        card_end = min(card_end, *(begin for begin, _ in countdowns.values()))
    overflow_count = 0
    if card_end is not None and card_end >= 1 and title:
        times = f"{timestamp(0)},{timestamp(card_end)}"
        card_line = lyric_theme.line_font(theme, "CARD", _escape(title))
        size, overflow = _fit_card(title, 64, card_line.metrics if card_line else None)
        overflow_count += int(overflow)
        clip = f"{{\\clip(0,0,{width},{height})}}"
        card_content = r"{\fad(200,200)}" + clip + _escape(title)
        events.append(
            _event(
                times,
                "CARD",
                5,
                coordinate(640, resolution),
                coordinate(320 if artist else 360, resolution),
                card_content,
                size,
                factor,
                nominal=64,
                font=card_line,
            )
        )
        if artist:
            artist_line = lyric_theme.line_font(theme, "CARDSUB", _escape(artist))
            artist_size, overflow = _fit_card(
                artist, 36, artist_line.metrics if artist_line else None
            )
            overflow_count += int(overflow)
            events.append(
                _event(
                    times,
                    "CARDSUB",
                    5,
                    coordinate(640, resolution),
                    coordinate(385, resolution),
                    r"{\fad(200,200)}" + clip + _escape(artist),
                    artist_size,
                    factor,
                    nominal=36,
                    font=artist_line,
                )
            )
    else:
        card_end = 0
    for index, (begin, end) in countdowns.items():
        begin = max(begin, card_end or 0)
        begin_cs, end_cs = round(begin * 100), round(end * 100)
        anchor, x, y = positions[index]
        for dots in (3, 2, 1):
            left, right = end_cs - dots * 100, end_cs - (dots - 1) * 100
            if left < begin_cs:
                continue
            times = f"{timestamp(left / 100)},{timestamp(right / 100)}"
            events.append(
                _event(
                    times,
                    "COUNTDOWN",
                    anchor,
                    x,
                    y,
                    "●" * dots,
                    None,
                    factor,
                    nominal=40,
                    font=lyric_theme.line_font(theme, "COUNTDOWN", "●"),
                )
            )
    for index, (unit, block) in enumerate(zip(units, blocks, strict=True)):
        chars, show, hide = block.chars, block.show, block.hide
        top = index % 2 == 0
        anchor, x, y = (7, 80, 90) if top else (9, 1200, 400)
        times = f"{timestamp(show)},{timestamp(hide)}"

        def tinted(style: str, span: tuple[float, float] = (show, hide)) -> str:
            """박스 안 글자색. 박스가 없으면 배경 위에서 읽히는 스타일 색을 그대로 쓴다."""
            if not box or shade == DARK:
                return ""
            return f"{{{shade.tags(*span, partial(_text_color, style), TEXT_CHANGE_SECONDS)}}}"

        lines = _line_specs(unit)
        limit = _MAX_WIDTH if top else side_width
        line_fonts = _line_fonts(theme, lines)
        own = _line_metrics(line_fonts)
        fitted = _fit_lines(lines, limit, own)
        overflow_count += sum(int(overflow) for _, overflow in fitted)
        ruby_groups = unit.ruby if use_ruby else ()
        jp_size = fitted[0][0] if fitted[0][0] is not None else 54
        ruby_size = jp_size * 0.45
        ruby_y = max(0.0, y - ruby_size * 1.3 - 3)
        ruby_x = (
            _ruby_positions(unit.text, ruby_groups, jp_size, x, anchor, faces, own[0])
            if ruby_groups
            else []
        )
        # 루비는 원문 줄과 같은 글꼴로만 쓴다.
        ruby_font = (
            lyric_theme.line_font(theme, "RUBY", "".join(reading for _, _, reading in ruby_groups))
            if line_fonts[0] is not None
            else None
        )
        ruby_own = ruby_font.metrics if ruby_font is not None else None
        ruby_placement: list[tuple[int, int, bool]] = []
        for center, (_, _, reading) in zip(ruby_x, ruby_groups, strict=True):
            advance = (
                sum(_jp_widths(reading, ruby_size * factor, faces, ruby_own))
                + len(reading) * factor
            )
            half = math.ceil(advance / 2 + 4 * factor)  # 외곽선과 그림자 여유
            clipped = half * 2 > width
            position = (
                width // 2
                if clipped
                else min(width - half, max(half, coordinate(center, resolution)))
            )
            ruby_placement.append((position, half, clipped))
        if box:
            bounds = _box_bounds(anchor, x, y, lines, fitted, resolution, faces=faces, own=own)
            if ruby_groups:
                left, top_y, right, bottom = bounds
                # 루비가 원문보다 긴 경우에도 박스 좌우를 넓힌다.
                for center, half, _ in ruby_placement:
                    padding = coordinate(24, resolution)
                    left = min(left, max(0, center - half - padding))
                    right = max(right, min(width, center + half + padding))
                bounds = (
                    left,
                    min(top_y, coordinate(max(0, ruby_y - 18), resolution)),
                    right,
                    bottom,
                )
            fill = "" if shade == DARK else shade.tags(show, hide, box_color)
            events.append(_draw_box(times, bounds, resolution, fill))
        for (center, _, clipped), (start, end, reading) in zip(
            ruby_placement, ruby_groups, strict=True
        ):
            content = tinted("RUBY") + _ruby_kara(reading, chars[start:end], show)
            if clipped:
                content = f"{{\\clip(0,0,{width},{height})}}" + content
            events.append(
                _event(
                    times,
                    "RUBY",
                    8,
                    center,
                    coordinate(ruby_y, resolution),
                    content,
                    ruby_size,
                    factor,
                    nominal=ruby_size,
                    font=ruby_font,
                    layer=1 if box else 0,
                )
            )
        for (style, text, nominal, _, offset, _), (size, _), font in zip(
            lines, fitted, line_fonts, strict=True
        ):
            if font is not None:
                # 줄 높이가 기본 글꼴보다 낮은 만큼 내려 기본 글꼴의 줄 가운데에 맞춘다.
                offset += (nominal if size is None else size) * (1 - font.scale) / 2
            if style == "JP":
                content = _kara(chars, show)
            elif style == "PRON":
                content = _kara(_pronunciation(unit, chars), show)
            else:
                content = _escape(text)
            events.append(
                _event(
                    times,
                    style,
                    anchor,
                    coordinate(x, resolution),
                    coordinate(y + offset, resolution),
                    tinted(style) + content,
                    size,
                    factor,
                    nominal=nominal,
                    font=font,
                    layer=1 if box else 0,
                )
            )
    return lyric_theme.recolor(header + "\n".join(events) + "\n", theme), overflow_count


def _box_bounds(
    anchor: int,
    x: float,
    y: float,
    lines: list[tuple[str, str, float, float, float, float]],
    fitted: list[tuple[float | None, bool]],
    resolution: Resolution,
    x_offsets: list[float] | None = None,
    x_scales: list[float] | None = None,
    y_scales: list[float] | None = None,
    faces: Faces | None = None,
    own: list[Metrics | None] | None = None,
) -> tuple[int, int, int, int]:
    # 720p 기준 좌우 24px, 상단 18px, 하단 22px 및 외곽선·그림자 여유.
    offsets = x_offsets if x_offsets is not None else [0.0] * len(lines)
    horizontal = x_scales if x_scales is not None else [1.0] * len(lines)
    vertical = y_scales if y_scales is not None else [1.0] * len(lines)
    metrics = own if own is not None else [None] * len(lines)
    widths = [
        max(
            (
                _box_width_factor(part, style, faces, advances) * (size if fit is None else fit)
                + max(len(part) - 1, 0) * spacing
            )
            * sx
            for part in text.split("\n")
        )
        + overhang * max(sx, sy)
        for (style, text, size, spacing, _, overhang), (fit, _), sx, sy, advances in zip(
            lines, fitted, horizontal, vertical, metrics, strict=True
        )
    ]
    left = min(
        x + dx - (width if anchor == 9 else 0) - 24
        for dx, width in zip(offsets, widths, strict=True)
    )
    right = max(
        x + dx + (width if anchor == 7 else 0) + 24
        for dx, width in zip(offsets, widths, strict=True)
    )
    bottom = max(
        offset + ((size if fit is None else fit) * 1.3 * len(text.split("\n")) + 6) * sy
        for (_, text, size, _, offset, _), (fit, _), sy in zip(lines, fitted, vertical, strict=True)
    )
    screen_w, screen_h = dimensions(resolution)
    x1 = min(screen_w, max(0, coordinate(max(left, 0), resolution)))
    x2 = min(screen_w, max(x1, coordinate(max(right, 0), resolution)))
    y1 = min(screen_h, max(0, coordinate(max(y - 18, 0), resolution)))
    y2 = min(screen_h, max(y1, coordinate(max(y + bottom + 22, 0), resolution)))
    return x1, y1, x2, y2


def _draw_box(
    times: str, bounds: tuple[int, int, int, int], resolution: Resolution, fill: str = ""
) -> str:
    x1, y1, x2, y2 = bounds
    w, h = x2 - x1, y2 - y1
    radius = min(coordinate(12, resolution), w // 2, h // 2)
    tangent = int(radius * 0.55228475 + 0.5)
    r, t = radius, tangent
    drawing = (
        f"m {r} 0 l {w - r} 0 b {w - r + t} 0 {w} {r - t} {w} {r} "
        f"l {w} {h - r} b {w} {h - r + t} {w - r + t} {h} {w - r} {h} "
        f"l {r} {h} b {r - t} {h} 0 {h - r + t} 0 {h - r} "
        f"l 0 {r} b 0 {r - t} {r - t} 0 {r} 0"
    )
    return f"Dialogue: 0,{times},BOX,,0,0,0,,{{\\an7\\pos({x1},{y1}){fill}\\p1}}{drawing}{{\\p0}}"


def _box_event(
    times: str,
    anchor: int,
    x: float,
    y: float,
    lines: list[tuple[str, str, float, float, float, float]],
    fitted: list[tuple[float | None, bool]],
    resolution: Resolution,
) -> str:
    return _draw_box(times, _box_bounds(anchor, x, y, lines, fitted, resolution), resolution)


def _event(
    times: str,
    style: str,
    anchor: int,
    x: int,
    y: int,
    content: str,
    size: float | None,
    factor: float,
    *,
    nominal: float,
    font: LineFont | None = None,
    layer: int = 0,
) -> str:
    """`size`는 스타일 크기(`nominal`)에서 줄였을 때만 있고, 둘 다 720p 기준이다."""
    if font is not None:
        height = (nominal if size is None else size) * font.scale * factor
        tags = f"{font.tag}\\fs{height:g}{font.plain}"
    else:
        tags = f"\\fs{size * factor:g}" if size is not None else ""
    return (
        f"Dialogue: {layer},{times},{style},,0,0,0,,{{\\an{anchor}\\pos({x},{y}){tags}}}{content}"
    )


def _dialogue_fields(line: str) -> list[str] | None:
    if not line.startswith("Dialogue:"):
        return None
    fields = line[9:].lstrip().split(",", 9)
    return fields if len(fields) == 10 else None


@dataclass
class _EditedLine:
    style: str
    start: int | None
    end: int | None
    anchor: int | None
    x: float | None
    y: float | None
    text: str
    font: float | None
    spacing: float
    overhang: float
    scale_x: float
    scale_y: float
    own: Metrics | None

    def position_valid(self) -> bool:
        return (
            self.anchor is not None
            and self.x is not None
            and math.isfinite(self.x)
            and self.x >= 0
            and self.y is not None
            and math.isfinite(self.y)
            and self.y >= 0
        )

    def valid(self) -> bool:
        return (
            self.position_valid()
            and self.start is not None
            and self.end is not None
            and self.start < self.end
            and self.font is not None
            and math.isfinite(self.font)
            and self.font > 0
            and math.isfinite(self.spacing)
            and math.isfinite(self.overhang)
            and math.isfinite(self.scale_x)
            and math.isfinite(self.scale_y)
            and self.scale_x > 0
            and self.scale_y > 0
        )


def _ass_time(value: str) -> int | None:
    match = re.fullmatch(r"\s*(\d+):([0-5]\d):([0-5]\d)\.(\d{2})\s*", value)
    if match is None:
        return None
    hours, minutes, seconds, centiseconds = map(int, match.groups())
    return ((hours * 60 + minutes) * 60 + seconds) * 100 + centiseconds


def _text_scale(content: str, tag: str, initial: float, number: str) -> float:
    """글자 구간마다 다른 배율은 가장 큰 값을 써 박스가 잘리지 않게 한다."""
    current = initial
    sizes: list[float] = []
    for part in re.split(r"(\{[^}]*\})", content):
        if part.startswith("{") and part.endswith("}"):
            for match in re.finditer(r"\\" + tag + "(" + number + ")", part):
                current = float(match[1]) / 100
        elif part:
            sizes.append(current)
    return max(sizes, default=current)


def _edited_line(
    fields: list[str],
    styles: dict[str, tuple[float, float, float, float, float, float]],
    factor: float,
) -> _EditedLine:
    style, content = fields[3].strip(), fields[9]
    number = r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)"
    position = re.search(r"\\pos\(\s*(" + number + r")\s*,\s*(" + number + r")\s*\)", content)
    alignment = re.search(r"\\an([1-9])", content)
    anchor = (
        int(alignment[1])
        if alignment and (alignment[1] in ("7", "9") or (style == "RUBY" and alignment[1] == "8"))
        else None
    )
    font: float | None = None
    spacing = outline = shadow = 0.0
    scale_x = scale_y = 1.0
    if style in styles:
        font, spacing, outline, shadow, scale_x, scale_y = styles[style]
        for tag in ("fsp", "bord", "shad"):
            match = re.search(r"\\" + tag + "(" + number + ")", content)
            if match:
                if tag == "fsp":
                    spacing = float(match[1])
                elif tag == "bord":
                    outline = float(match[1])
                else:
                    shadow = float(match[1])
        override = re.search(r"\\fs(" + number + ")", content)
        if override:
            font = float(override[1])
    family = re.search(r"\\fn([^\\}]+)", content)
    visible = re.sub(r"\{[^}]*\}", "", content).replace(r"\h", " ")
    visible = visible.replace(r"\N", "\n").replace(r"\n", "\n")
    return _EditedLine(
        style,
        _ass_time(fields[1]),
        _ass_time(fields[2]),
        anchor,
        float(position[1]) / factor if position else None,
        float(position[2]) / factor if position else None,
        visible,
        font / factor if font is not None else None,
        spacing / factor,
        max(outline, 0) / factor + max(shadow, 0) / factor,
        _text_scale(content, "fscx", scale_x, number),
        _text_scale(content, "fscy", scale_y, number),
        lyric_theme.named_metrics(family[1].strip(), style != "TRANS") if family else None,
    )


def _overlap(left: _EditedLine, right: _EditedLine) -> bool:
    if left.start is None or left.end is None or right.start is None or right.end is None:
        return False
    return left.start < right.end and right.start < left.end


def _edited_boxes(
    lines: list[str],
    styles: dict[str, tuple[float, float, float, float, float, float]],
    resolution: Resolution,
) -> tuple[list[tuple[int, int, tuple[int, int, int, int]]], int, int]:
    factor = scale(resolution)
    rows: list[_EditedLine] = []
    rubies: list[_EditedLine] = []
    skipped = 0
    for line in lines:
        fields = _dialogue_fields(line)
        if fields is None or fields[3].strip() == "BOX":
            continue
        if fields[3].strip() == "RUBY":
            rubies.append(_edited_line(fields, styles, factor))
            continue
        if fields[3].strip() not in ("JP", "PRON", "TRANS"):
            continue
        rows.append(_edited_line(fields, styles, factor))
    invalid = sum(not row.position_valid() for row in rows)
    groups = [[row] for row in rows if row.style == "JP"]
    ruby_groups: list[list[_EditedLine]] = [[] for _ in groups]
    for row in rubies:
        if not row.valid() or row.anchor != 8:
            skipped += 1
            continue
        ruby_candidates = [
            (abs((jp.y or 0) - (row.y or 0)), index)
            for index, (jp, *_) in enumerate(groups)
            if jp.position_valid()
            and _overlap(jp, row)
            and jp.y is not None
            and row.y is not None
            and -100 <= row.y - jp.y <= 0
        ]
        if ruby_candidates:
            ruby_groups[min(ruby_candidates)[1]].append(row)
        else:
            skipped += 1
    for row in (item for item in rows if item.style != "JP"):
        candidates: list[tuple[tuple[float, float, int], int]] = []
        for index, group in enumerate(groups):
            jp = group[0]
            if not _overlap(jp, row):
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
                and not -20 <= dy <= 180
            ):
                continue
            expected_y = 72 if row.style == "PRON" else 122
            distance_y = abs(dy - expected_y) if dy is not None else 180.0
            distance_x = abs(row.x - jp.x) if row.x is not None and jp.x is not None else 1280.0
            distance_t = abs((row.start or 0) - (jp.start or 0))
            candidates.append(((distance_y, distance_x, distance_t), index))
        if not candidates:
            skipped += 1
        else:
            groups[min(candidates)[1]].append(row)
    boxes: list[tuple[int, int, tuple[int, int, int, int]]] = []
    for group, group_rubies in zip(groups, ruby_groups, strict=True):
        if not all(row.valid() for row in group):
            skipped += len(group)
            continue
        jp = group[0]
        assert jp.anchor is not None and jp.x is not None
        y = min(row.y for row in group if row.y is not None)
        normalized: list[tuple[str, str, float, float, float, float]] = []
        x_offsets: list[float] = []
        x_scales: list[float] = []
        y_scales: list[float] = []
        starts: list[int] = []
        ends: list[int] = []
        for row in group:
            assert row.font is not None and row.x is not None and row.y is not None
            assert row.start is not None and row.end is not None
            normalized.append((row.style, row.text, row.font, row.spacing, row.y - y, row.overhang))
            x_offsets.append(row.x - jp.x)
            x_scales.append(row.scale_x)
            y_scales.append(row.scale_y)
            starts.append(row.start)
            ends.append(row.end)
        bounds = _box_bounds(
            jp.anchor,
            jp.x,
            y,
            normalized,
            [(None, False)] * len(group),
            resolution,
            x_offsets,
            x_scales,
            y_scales,
            own=[row.own for row in group],
        )
        left, top, right, bottom = bounds
        screen_width, screen_height = dimensions(resolution)
        for row in group_rubies:
            assert row.x is not None and row.y is not None and row.font is not None
            half = (
                _box_width_factor(row.text, "JP", own=row.own) * row.font
                + max(len(row.text) - 1, 0) * row.spacing
            ) * row.scale_x / 2 + row.overhang
            left = min(left, max(0, coordinate(max(0, row.x - half - 24), resolution)))
            right = max(right, min(screen_width, coordinate(row.x + half + 24, resolution)))
            top = min(top, max(0, coordinate(max(0, row.y - 18), resolution)))
            bottom = max(
                bottom, min(screen_height, coordinate(row.y + row.font * 1.3 + 22, resolution))
            )
        bounds = (left, top, right, bottom)
        boxes.append((min(starts), max(ends), bounds))
    return boxes, skipped, invalid


def _overlapping_boxes(boxes: list[tuple[int, int, tuple[int, int, int, int]]]) -> int:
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


def has_box_events(content: str) -> bool:
    return any(
        fields is not None and fields[3].strip() == "BOX"
        for fields in (_dialogue_fields(line) for line in content.splitlines())
    )


def configure_edited_ass(
    content: str,
    resolution: Resolution,
    box: bool | None,
    box_opacity: int | None,
    *,
    has_background: bool = False,
    on_skipped: Callable[[int], None] | None = None,
    on_overlapping: Callable[[int], None] | None = None,
) -> str:
    """기존 BOX는 명시한 설정만 바꾸며 편집한 원본 문자열을 보존한다."""
    width, height = dimensions(resolution)
    x_match = re.search(r"(?im)^\s*PlayResX\s*:\s*(\d+)\s*$", content)
    y_match = re.search(r"(?im)^\s*PlayResY\s*:\s*(\d+)\s*$", content)
    missing_res = x_match is None or y_match is None
    if not (missing_res and resolution == DEFAULT_RESOLUTION) and (
        not x_match or not y_match or (int(x_match[1]), int(y_match[1])) != (width, height)
    ):
        raise ValueError("ASS 스크립트 해상도와 선택한 영상 해상도가 다릅니다.")
    lines = content.splitlines()
    style_section = next(
        (i for i, line in enumerate(lines) if line.strip() == "[V4+ Styles]"), None
    )
    style_end = next(
        (
            i
            for i in range((style_section or 0) + 1, len(lines))
            if lines[i].strip().startswith("[")
        ),
        len(lines),
    )
    style_indices = (
        [i for i in range(style_section + 1, style_end) if lines[i].startswith("Style: ")]
        if style_section is not None
        else []
    )
    box_style = next(
        (i for i in style_indices if lines[i][7:].split(",", 1)[0].strip() == "BOX"), None
    )
    has_box = has_box_events(content)
    if box is None and box_opacity is None and (has_box or box_style is not None):
        return content
    if box is False:
        if not has_box:
            return content
        return (
            "\n".join(
                line
                for line in lines
                if (fields := _dialogue_fields(line)) is None or fields[3].strip() != "BOX"
            )
            + "\n"
        )

    desired = (
        box
        if box is not None
        else (has_box if has_box or box_style is not None else has_background)
    )
    if not desired:
        return content
    opacity = alpha(box_opacity if box_opacity is not None else 60)
    targets = [
        fields
        for fields in (_dialogue_fields(line) for line in lines)
        if fields is not None and fields[3].strip() in ("JP", "PRON", "TRANS")
    ]
    if not has_box and not targets:
        return content

    # 스크립트 해상도가 없으면 libass는 384x288로 해석하므로 720 좌표로 박스를 추측하지 않는다.
    event_format = "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
    event_format_ok = any(line.strip().lower() == event_format.lower() for line in lines)
    if desired and not has_box and (missing_res or not event_format_ok):
        if box is True:
            raise ValueError("박스를 만들려면 ASS 해상도와 표준 이벤트 형식이 필요합니다.")
        count = len(targets)
        if count and on_skipped is not None:
            on_skipped(count)
        return content
    styles: dict[str, tuple[float, float, float, float, float, float]] = {}
    for index in style_indices:
        fields = lines[index][7:].split(",")
        if len(fields) >= 18:
            try:
                styles[fields[0].strip()] = (
                    float(fields[2]),
                    float(fields[13]),
                    float(fields[16]),
                    float(fields[17]),
                    float(fields[11]) / 100,
                    float(fields[12]) / 100,
                )
            except ValueError:
                continue
    boxes: list[tuple[int, int, tuple[int, int, int, int]]] = []
    if desired and not has_box:
        boxes, skipped, invalid = _edited_boxes(lines, styles, resolution)
        if invalid and box is True:
            raise ValueError("JP·PRON·TRANS 자막의 위치를 읽을 수 없어 박스를 만들 수 없습니다.")
        if skipped and on_skipped is not None:
            on_skipped(skipped)
        if not boxes:
            return content
        overlaps = _overlapping_boxes(boxes)
        if overlaps and on_overlapping is not None:
            on_overlapping(overlaps)
    if desired and box_style is None and not style_indices:
        raise ValueError("ASS 스타일을 읽을 수 없어 박스를 만들 수 없습니다.")
    new_style = (
        f"Style: BOX,{fonts()[1]},1,&H{opacity:02X}000000,&H{opacity:02X}000000,"
        "&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1"
    )
    result: list[str] = []
    for index, line in enumerate(lines):
        if index == box_style and box_opacity is not None:
            fields = line.split(",")
            if len(fields) >= 5:
                for color_index in (3, 4):
                    color = re.fullmatch(r"(?i)&H([0-9a-f]{6,8})", fields[color_index].strip())
                    if color:
                        fields[color_index] = f"&H{opacity:02X}{color[1][-6:]}"
                line = ",".join(fields)
        result.append(line)
        if desired and box_style is None and index == style_indices[-1]:
            result.append(new_style)
        if desired and not has_box and line.strip().lower() == event_format.lower():
            for start, end, bounds in boxes:
                times = f"{timestamp(start / 100)},{timestamp(end / 100)}"
                result.append(_draw_box(times, bounds, resolution))
        fields = _dialogue_fields(line)
        if desired and not has_box and fields is not None:
            try:
                fields[0] = str(int(fields[0]) + 1)
            except ValueError as exc:
                raise ValueError("ASS 이벤트 레이어를 읽을 수 없습니다.") from exc
            result[-1] = "Dialogue: " + ",".join(fields)
        elif fields is not None and fields[3].strip() == "BOX" and box_opacity is not None:
            # 이벤트별 알파 재정의가 스타일보다 우선하므로 명시된 값으로 함께 바꾼다.
            fields[9] = re.sub(
                r"\\(alpha|1a)&H[0-9a-fA-F]{1,2}&",
                lambda match: f"\\{match[1]}&H{opacity:02X}&",
                fields[9],
            )
            result[-1] = "Dialogue: " + ",".join(fields)
    return "\n".join(result) + "\n"


def _backup(path: Path) -> Path:
    stamp = datetime.now().replace(microsecond=0)
    while True:
        candidate = path.with_name(f"{path.stem}.{stamp:%Y%m%d-%H%M%S}.ass.bak")
        try:
            fd = os.open(candidate, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            stamp += timedelta(seconds=1)
            continue
        os.close(fd)
        try:
            os.replace(path, candidate)
        except BaseException:
            candidate.unlink(missing_ok=True)
            raise
        return candidate


def write(
    path: Path,
    units: list[LyricUnit],
    alignment: Alignment,
    *,
    resolution: Resolution = DEFAULT_RESOLUTION,
    box: bool = False,
    box_opacity: int = 60,
    overrides: dict[int, list[tuple[float, float]]] | None = None,
    ruby: bool = False,
    title: str = "",
    artist: str | None = None,
    title_card: float | None = None,
    countdown: float | None = None,
    visualizer: Scene | None = None,
    shade: Shade = DARK,
    theme: VisualizerStyle = "smooth",
) -> tuple[Path | None, int]:
    content, overflow_count = generate_with_warnings(
        units,
        alignment,
        resolution=resolution,
        box=box,
        box_opacity=box_opacity,
        overrides=overrides,
        ruby=ruby,
        title=title,
        artist=artist,
        title_card=title_card,
        countdown=countdown,
        visualizer=visualizer,
        shade=shade,
        theme=theme,
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file() and path.read_bytes() == content.encode("utf-8"):
        return None, overflow_count
    tmp = output.temporary_file(path.parent, ".ass")
    backup: Path | None = None
    try:
        tmp.write_text(content, encoding="utf-8", newline="\n")
        if path.exists():
            backup = _backup(path)
        try:
            os.replace(tmp, path)
        except BaseException:
            if backup is not None:
                os.replace(backup, path)
            raise
    finally:
        tmp.unlink(missing_ok=True)
    return backup, overflow_count
