"""앱 화면에 보내는 비주얼라이저 자료의 모양."""

from __future__ import annotations

from collections.abc import Sequence
from typing import TypedDict

from thebooth.note import Note
from thebooth.tone import Shade, Tone
from thebooth.visualizer.common import (
    LEVEL_RATE,
    SQUARE,
    SquareView,
    VisualizerStyle,
    WideView,
    wide_box,
)

type VocalNote = tuple[float, float, float]
type LayerBox = tuple[float, float, float, float]


class VisualizerBoxes(TypedDict):
    square: LayerBox
    wide: LayerBox


class VisualizerScene(TypedDict):
    notes: list[VocalNote]
    levels: list[float]
    level_rate: float
    shade: list[tuple[float, Tone]]
    boxes: VisualizerBoxes


class LayerTile(TypedDict):
    x: int
    y: int
    width: int
    height: int
    to_x: int
    to_y: int


class VisualizerLayer(TypedDict):
    box: LayerBox
    width: int
    height: int
    frame: tuple[int, int]
    tiles: list[LayerTile]


class VisualizerFrameSpec(VisualizerScene):
    id: str
    square_view: SquareView
    wide_view: WideView
    style: VisualizerStyle
    opacity: int
    factor: float
    layer: VisualizerLayer
    frames: int
    fps: int
    batch: int


class PendingVisualizerRequest(TypedDict):
    id: str
    frames: int


class VisualizerRequests(TypedDict):
    version: int
    requests: list[PendingVisualizerRequest]


def note_rows(notes: Sequence[Note]) -> list[VocalNote]:
    return [(note.start, note.end, note.midi) for note in notes]


def scene_payload(
    notes: Sequence[Note], levels: Sequence[float], shade: Shade, *, square: bool
) -> VisualizerScene:
    """칸 자리는 자막 배치와 같은 값이다. `square`는 네모난 칸을 쓰는지다."""
    return {
        "notes": note_rows(notes),
        "levels": list(levels),
        "level_rate": LEVEL_RATE,
        "shade": list(shade.changes),
        "boxes": {"square": SQUARE, "wide": wide_box(square)},
    }
