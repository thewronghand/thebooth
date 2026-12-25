"""사람이 고친 ASS에서 박스 계산에 쓰는 값 읽기."""

from __future__ import annotations

import math
import re
from dataclasses import dataclass

from thebooth import lyric_theme
from thebooth.subtitles.typefaces import Metrics

# 스타일 이름 → (글꼴 크기, 자간, 외곽선, 그림자, 가로 배율, 세로 배율)
StyleValues = dict[str, tuple[float, float, float, float, float, float]]


@dataclass
class EditedLine:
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


def edited_line(
    fields: list[str],
    styles: StyleValues,
    factor: float,
) -> EditedLine:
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
    return EditedLine(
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


def overlap(left: EditedLine, right: EditedLine) -> bool:
    if left.start is None or left.end is None or right.start is None or right.end is None:
        return False
    return left.start < right.end and right.start < left.end
