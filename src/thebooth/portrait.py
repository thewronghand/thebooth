"""폰을 세워 부를 때의 화면. 정하지 않은 칸을 채우고, 내보낼 준비물로 묶는다."""

from __future__ import annotations

from collections.abc import Collection, Iterable
from dataclasses import dataclass, field
from typing import NamedTuple

from thebooth.export_settings import PortraitSettings
from thebooth.screen_layout import (
    SMALL_AREAS,
    MediaSlot,
    OutlineArea,
    PortraitChoice,
    ScreenLayout,
    choose_layout,
)
from thebooth.slot_media import SlotFiles
from thebooth.tone import DARK, LIGHT, Shade
from thebooth.tracker_color import TrackerColors
from thebooth.video_options import Background
from thebooth.visualizer.common import (
    DEFAULT_SOURCE,
    Slots,
    SlotSources,
    SmallView,
    SquareView,
    WideView,
    slots,
    tracker_slots,
)
from thebooth.visualizer.payload import media_boxes

DEFAULT_LAYOUT: PortraitChoice = "panel"


class StartingViews(NamedTuple):
    square: SquareView
    wide: WideView
    second: SquareView
    small: tuple[SmallView, ...]


# 곡에서 고르지 않은 칸에 넣는 그림. 앱의 `portraitSettings.ts`(`UPRIGHT_VIEWS`)와 같아야 한다.
STARTING_VIEWS: dict[PortraitChoice, StartingViews] = {
    "panel": StartingViews("radar", "bars", "graph", ("ring", "wave", "vector", "spectrum")),
    "cinema": StartingViews("ridge", "bars", "graph", ("ring", "vector")),
    "poster": StartingViews("ring", "bars", "graph", ("ridge", "wave", "vector", "spectrum")),
    "duo": StartingViews("radar", "heat", "graph", ("ring", "wave", "score")),
    "twin": StartingViews("ridge", "bars", "graph", ("ring", "spectrum")),
    "pillar": StartingViews("ridge", "bars", "graph", ("ring", "wave")),
}

_NOTHING_CHOSEN = PortraitSettings()


@dataclass(frozen=True)
class PortraitScreen:
    """폰용 연습 파일과 세로 MP4에 쓸 화면. 음표가 없으면 비주얼라이저가 없다."""

    layout: ScreenLayout
    visualizer: Slots | None
    lyric_scale: int
    shade: Shade
    outlines_off: tuple[OutlineArea, ...] = ()
    # 이 화면에 보이는 칸에 넣은 사진과 영상
    media: SlotFiles = field(default_factory=dict)
    # 트래커를 그리는 칸에서 고른 색
    colors: TrackerColors = field(default_factory=dict)


def portrait_slots(
    saved: PortraitSettings, layout: ScreenLayout, filled: Collection[MediaSlot] = ()
) -> Slots:
    """칸마다 그릴 비주얼라이저.

    사진이나 영상을 넣은 칸(`filled`)은 그리지 않는다. 트래커는 그 파일을 배경으로 깔고 그린다.
    """
    start = STARTING_VIEWS[saved.layout or DEFAULT_LAYOUT]
    small = (saved.third_view, saved.fourth_view, saved.fifth_view, saved.sixth_view)
    # 이 레이아웃에 없는 칸에 저장된 값은 그리지 않는다.
    missing = dict.fromkeys(SMALL_AREAS[len(start.small) :], DEFAULT_SOURCE)
    sources = SlotSources.chosen(
        saved.square_source,
        saved.second_source,
        saved.third_source,
        saved.fourth_source,
        saved.fifth_source,
        saved.sixth_source,
    )
    chosen = slots(
        saved.square_view or start.square,
        saved.wide_view or start.wide,
        None,
        saved.second_view or start.second,
        layout,
        tuple(view or usual for view, usual in zip(small, start.small, strict=False)),
        sources._replace(**missing),
    )
    empty = [slot for slot in covered_slots(filled, chosen) if slot != "closeup"]
    return chosen._replace(
        **dict.fromkeys(empty),
        sources=chosen.sources._replace(
            **{slot: DEFAULT_SOURCE for slot in empty if slot != "wide"}
        ),
    )


def covered_slots(filled: Iterable[MediaSlot], drawn: Slots | None) -> tuple[MediaSlot, ...]:
    """파일을 넣은 칸 중 파일이 그림을 대신하는 칸. 나머지는 트래커의 배경이다."""
    backed = tracker_slots(drawn)
    return tuple(slot for slot in filled if slot not in backed)


def portrait_screen(
    saved: PortraitSettings | None,
    background: Background | None,
    files: SlotFiles,
    *,
    notes: bool,
) -> PortraitScreen:
    chosen = saved or _NOTHING_CHOSEN
    layout = choose_layout(chosen.layout or DEFAULT_LAYOUT, background)
    media = {slot: files[slot] for slot in media_boxes(layout, files)}
    drawn = portrait_slots(chosen, layout, media) if notes else None
    trackers = tracker_slots(drawn)
    return PortraitScreen(
        layout,
        drawn,
        chosen.lyric_scale or 100,
        DARK if chosen.box_tone == "dark" else LIGHT,
        tuple(chosen.outlines_off or ()),
        media,
        {slot: c for slot, c in (chosen.tracker_colors or {}).items() if slot in trackers},
    )
