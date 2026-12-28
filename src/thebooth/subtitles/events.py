"""ASS 이벤트 줄 쓰기와 읽기."""

from __future__ import annotations

from dataclasses import dataclass
from typing import NamedTuple

from thebooth.lyric_theme import LineFont


class Spot(NamedTuple):
    """화면에 놓는 자리. `x`·`y`는 영상 픽셀이다."""

    anchor: int
    x: int
    y: int


@dataclass(frozen=True)
class Lettering:
    """`size`는 스타일 크기(`nominal`)에서 줄였을 때만 있고, 둘 다 720p 기준이다."""

    nominal: float
    size: float | None = None
    font: LineFont | None = None
    extra: str = ""  # 뒤에 붙이는 태그

    def tags(self, factor: float) -> str:
        return self._size(factor) + self.extra

    def _size(self, factor: float) -> str:
        if self.font is not None:
            height = (self.nominal if self.size is None else self.size) * self.font.scale * factor
            return f"{self.font.tag}\\fs{height:g}{self.font.plain}"
        return f"\\fs{self.size * factor:g}" if self.size is not None else ""


def event(
    times: str,
    style: str,
    spot: Spot,
    content: str,
    lettering: Lettering,
    factor: float,
    layer: int = 0,
) -> str:
    anchor, x, y = spot
    tags = lettering.tags(factor)
    return (
        f"Dialogue: {layer},{times},{style},,0,0,0,,{{\\an{anchor}\\pos({x},{y}){tags}}}{content}"
    )


def dialogue_fields(line: str) -> list[str] | None:
    if not line.startswith("Dialogue:"):
        return None
    fields = line[9:].lstrip().split(",", 9)
    return fields if len(fields) == 10 else None
