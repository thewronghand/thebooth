"""앱 화면에 보내는 비주얼라이저 자료의 모양."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from typing import NotRequired, TypedDict

from thebooth.note import Note
from thebooth.screen_layout import (
    FULL,
    PORTRAIT,
    AnyLayout,
    MediaSlot,
    OutlineArea,
    ScreenLayout,
    Split,
)
from thebooth.tone import Shade, Tone
from thebooth.tracker_color import TRACKER_SLOTS, SlotBackdrop, TrackerColors, TrackerSlot
from thebooth.visualizer.common import (
    LEVEL_RATE,
    LyricWord,
    Slots,
    SmallView,
    SoundSource,
    SquareView,
    VisualizerStyle,
    WideView,
)
from thebooth.visualizer.sound import VisualizerSound

type VocalNote = tuple[float, float, float]
type LayerBox = tuple[float, float, float, float]

# 비주얼라이저 판의 색. 칸을 나눈 레이아웃의 바탕을 이 색으로 채워 판과 이어지게 한다.
# 앱의 `live/palette.ts`(`PANEL`과 테마별 표)와 같아야 한다.
PANEL_COLORS: dict[VisualizerStyle, dict[Tone, str]] = {
    "smooth": {"dark": "#0B0F18", "light": "#E9ECF2"},
    "dots": {"dark": "#0C0A07", "light": "#F7F6F3"},
    "rpg": {"dark": "#0D1338", "light": "#E6ECFB"},
    "synth": {"dark": "#120F2E", "light": "#F8E9EF"},
    "dither": {"dark": "#19171B", "light": "#F1EDF8"},
    "akira": {"dark": "#1B181A", "light": "#F6F0F1"},
    "jelly": {"dark": "#181516", "light": "#FAF7F6"},
    "riso": {"dark": "#1C1B30", "light": "#E9EBEF"},
}


class StyleColors(TypedDict):
    smooth: str
    dots: str
    rpg: str
    synth: str
    dither: str
    akira: str
    jelly: str
    riso: str


class PictureCloseup(TypedDict):
    box: LayerBox
    zoom: float
    focus: tuple[float, float]


class SceneLayout(TypedDict):
    """칸을 나눈 레이아웃. 전체 배경이면 보내지 않는다."""

    name: AnyLayout
    # 그림 칸. 폰을 세운 화면에서 배경이 단색이면 없다
    picture: NotRequired[LayerBox]
    # 그림체마다의 바탕 색(#RRGGBB)
    canvas: StyleColors
    # 쉬는 구간에도 칸의 판과 테두리를 남기는지
    panels_stay: bool
    # 같은 그림을 확대해 한 번 더 놓는 칸
    closeup: NotRequired[PictureCloseup]
    # 사진·영상을 넣은 칸. 세로 화면에만 있다. 트래커를 그리는 칸에서는 그 뒤에 깐다
    media: NotRequired[dict[MediaSlot, LayerBox]]
    # 비주얼라이저 세 칸의 테두리를 모두 뺄지. 칸 사이의 줄은 자막이 긋는다
    ruled: NotRequired[bool]
    # 그림을 흑백으로 바꾸고 대비를 키우는 배율
    gray_contrast: NotRequired[float]


class PreviewAreas(TypedDict):
    """미리보기에서 눌러 고르는 가사와 배경의 자리. 연습 파일에는 담지 않는다."""

    lyrics: LayerBox
    # 전체 배경이면 화면 전체, 칸을 나눴으면 그림 칸과 확대한 그림 칸
    pictures: list[LayerBox]
    # 비주얼라이저 자료를 기다리는 동안 채워 보일 칸
    slots: VisualizerBoxes


class VisualizerBoxes(TypedDict):
    square: LayerBox
    wide: LayerBox
    second: NotRequired[LayerBox]
    third: NotRequired[LayerBox]
    fourth: NotRequired[LayerBox]
    fifth: NotRequired[LayerBox]
    sixth: NotRequired[LayerBox]


class VisualizerScene(TypedDict):
    notes: list[VocalNote]
    levels: list[float]
    level_rate: float
    shade: list[tuple[float, Tone]]
    boxes: VisualizerBoxes
    layout: NotRequired[SceneLayout]
    # 반주에서 잰 값. 그것을 그리는 스타일을 골랐을 때만 보낸다
    sound: NotRequired[VisualizerSound]
    # 가사 글자를 그리는 스타일을 골랐을 때만 보낸다
    words: NotRequired[list[LyricWord]]
    # 사진·영상 위에 트래커를 그릴 때만 보낸다
    backdrops: NotRequired[dict[TrackerSlot, SlotBackdrop]]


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


class SplitSlots(TypedDict):
    """그 칸이 있는 레이아웃에서만 보낸다."""

    second_view: NotRequired[SquareView]
    third_view: NotRequired[SmallView]
    fourth_view: NotRequired[SmallView]
    fifth_view: NotRequired[SmallView]
    sixth_view: NotRequired[SmallView]
    sixth_source: NotRequired[SoundSource]


class VisualizerFrameSpec(VisualizerScene, SplitSlots):
    id: str
    square_source: SoundSource
    second_source: SoundSource
    third_source: SoundSource
    fourth_source: SoundSource
    fifth_source: SoundSource
    square_view: SquareView
    wide_view: WideView
    style: VisualizerStyle
    dots: bool
    opacity: int
    outlines_off: list[OutlineArea]
    factor: float
    layer: VisualizerLayer
    frames: int
    fps: int
    batch: int
    # 트래커를 그리는 칸에서 고른 색
    tracker_colors: NotRequired[TrackerColors]
    # 트래커 뒤에 파일을 깐 칸마다 그 영상이 한 번 도는 길이(초). 사진은 0이다
    backdrop_loops: NotRequired[dict[TrackerSlot, float]]


class PendingVisualizerRequest(TypedDict):
    id: str
    frames: int


class VisualizerRequests(TypedDict):
    version: int
    requests: list[PendingVisualizerRequest]


def note_rows(notes: Sequence[Note]) -> list[VocalNote]:
    return [(note.start, note.end, note.midi) for note in notes]


def layout_payload(
    split: Split, shade: Shade, media: dict[MediaSlot, LayerBox] | None = None
) -> SceneLayout:
    tone = shade.first
    payload: SceneLayout = {
        "name": split.name,
        "canvas": {
            "smooth": PANEL_COLORS["smooth"][tone],
            "dots": PANEL_COLORS["dots"][tone],
            "rpg": PANEL_COLORS["rpg"][tone],
            "synth": PANEL_COLORS["synth"][tone],
            "dither": PANEL_COLORS["dither"][tone],
            "akira": PANEL_COLORS["akira"][tone],
            "jelly": PANEL_COLORS["jelly"][tone],
            "riso": PANEL_COLORS["riso"][tone],
        },
        "panels_stay": True,
    }
    if split.picture is not None:
        payload["picture"] = split.picture
    if split.closeup is not None:
        closeup = split.closeup
        payload["closeup"] = {"box": closeup.box, "zoom": closeup.zoom, "focus": closeup.focus}
    if media:
        payload["media"] = media
    if split.ruled:
        payload["ruled"] = True
    if split.gray_contrast is not None:
        payload["gray_contrast"] = split.gray_contrast
    return payload


def picture_areas(layout: ScreenLayout) -> list[LayerBox]:
    split = layout.split
    if split is None:
        width, height = layout.size
        return [(0.0, 0.0, float(width), float(height))]
    pictures = [split.picture] if split.picture is not None else []
    return pictures + ([split.closeup.box] if split.closeup is not None else [])


def slot_boxes(layout: ScreenLayout, square: bool) -> VisualizerBoxes:
    boxes: VisualizerBoxes = {"square": layout.square, "wide": layout.wide_box(square)}
    if layout.split is not None:
        if layout.split.second is not None:
            boxes["second"] = layout.split.second
        small = layout.split.small
        if small:
            boxes["third"], boxes["fourth"] = small[:2]
        if len(small) > 2:
            boxes["fifth"] = small[2]
        if len(small) > 3:
            boxes["sixth"] = small[3]
    return boxes


def media_boxes(layout: ScreenLayout, filled: Iterable[MediaSlot]) -> dict[MediaSlot, LayerBox]:
    """파일을 넣은 칸(`filled`) 중 이 화면에 있는 칸의 자리. 가로 화면에는 넣지 않는다."""
    if layout.size != PORTRAIT or layout.split is None:
        return {}
    slots = slot_boxes(layout, square=True)
    boxes: dict[MediaSlot, LayerBox | None] = {
        "square": slots["square"],
        "wide": slots["wide"],
        "second": slots.get("second"),
        "third": slots.get("third"),
        "fourth": slots.get("fourth"),
        "fifth": slots.get("fifth"),
        "sixth": slots.get("sixth"),
        "closeup": layout.split.closeup.box if layout.split.closeup is not None else None,
    }
    chosen = set(filled)
    return {slot: box for slot, box in boxes.items() if box is not None and slot in chosen}


def tracker_boxes(layout: ScreenLayout) -> dict[MediaSlot, LayerBox]:
    """가로 화면에서 트래커 뒤에 파일을 깔 수 있는 칸의 자리."""
    boxes = slot_boxes(layout, square=True)
    return {slot: box for slot in TRACKER_SLOTS if (box := boxes.get(slot)) is not None}


def split_views(slots: Slots, split: Split) -> SplitSlots:
    views: SplitSlots = {}
    if split.second is not None:
        views["second_view"] = slots.second or "off"
    if split.small:
        views["third_view"] = slots.third or "off"
        views["fourth_view"] = slots.fourth or "off"
    if len(split.small) > 2:
        views["fifth_view"] = slots.fifth or "off"
    if len(split.small) > 3:
        views["sixth_view"] = slots.sixth or "off"
        views["sixth_source"] = slots.sources.sixth
    return views


def scene_payload(
    notes: Sequence[Note],
    levels: Sequence[float],
    shade: Shade,
    *,
    square: bool,
    layout: ScreenLayout = FULL,
    sound: VisualizerSound | None = None,
    words: Sequence[LyricWord] = (),
) -> VisualizerScene:
    """칸 자리는 자막 배치와 같은 값이다. `square`는 네모난 칸을 쓰는지다."""
    scene: VisualizerScene = {
        "notes": note_rows(notes),
        "levels": list(levels),
        "level_rate": LEVEL_RATE,
        "shade": list(shade.changes),
        "boxes": slot_boxes(layout, square),
    }
    if layout.split is not None:
        scene["layout"] = layout_payload(layout.split, shade)
    if sound:
        scene["sound"] = sound
    if words:
        scene["words"] = list(words)
    return scene
