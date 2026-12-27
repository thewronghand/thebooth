"""비주얼라이저 장면과 내보내기 프레임 응답."""

from __future__ import annotations

from typing import TypedDict

from thebooth.server.contract.common import VocalNote
from thebooth.tone import Tone
from thebooth.visualizer.common import SquareView, VisualizerStyle, WideView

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
