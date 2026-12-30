"""폰을 세워 부를 때의 화면. 정하지 않은 칸을 채우고, 내보낼 준비물로 묶는다."""

from __future__ import annotations

from dataclasses import dataclass
from typing import NamedTuple

from thebooth.screen_layout import (
    SMALL_AREAS,
    OutlineArea,
    PortraitChoice,
    ScreenLayout,
    choose_layout,
)
from thebooth.song import PortraitSettings
from thebooth.tone import DARK, LIGHT, Shade
from thebooth.video_options import Background
from thebooth.visualizer.common import (
    DEFAULT_SOURCE,
    Slots,
    SlotSources,
    SmallView,
    SquareView,
    WideView,
    slots,
)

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
    "poster": StartingViews("ring", "bars", "plexus", ("ridge", "wave", "vector", "spectrum")),
}

_NOTHING_CHOSEN = PortraitSettings()


@dataclass(frozen=True)
class PortraitScreen:
    """폰용 연습 파일에 담을 세로 화면. 음표가 없으면 비주얼라이저가 없다."""

    layout: ScreenLayout
    visualizer: Slots | None
    lyric_scale: int
    shade: Shade
    outlines_off: tuple[OutlineArea, ...] = ()


def portrait_slots(saved: PortraitSettings, layout: ScreenLayout) -> Slots:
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
    return slots(
        saved.square_view or start.square,
        saved.wide_view or start.wide,
        None,
        saved.second_view or start.second,
        layout,
        tuple(view or usual for view, usual in zip(small, start.small, strict=False)),
        sources._replace(**missing),
    )


def portrait_screen(
    saved: PortraitSettings | None, background: Background | None, *, notes: bool
) -> PortraitScreen:
    chosen = saved or _NOTHING_CHOSEN
    layout = choose_layout(chosen.layout or DEFAULT_LAYOUT, background)
    return PortraitScreen(
        layout,
        portrait_slots(chosen, layout) if notes else None,
        chosen.lyric_scale or 100,
        DARK if chosen.box_tone == "dark" else LIGHT,
        tuple(chosen.outlines_off or ()),
    )
