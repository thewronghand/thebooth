"""폰을 세워 부를 때의 화면. 정하지 않은 칸을 채우고, 내보낼 준비물로 묶는다."""

from __future__ import annotations

from dataclasses import dataclass

from thebooth.screen_layout import OutlineArea, ScreenLayout, choose_layout
from thebooth.song import PortraitSettings
from thebooth.tone import DARK, LIGHT, Shade
from thebooth.video_options import Background
from thebooth.visualizer.common import Slots, SlotSources, SmallView, SquareView, WideView, slots

# 곡에서 고르지 않은 칸에 넣는 그림. 앱의 `portraitSettings.ts`(`PORTRAIT_VIEWS`)와 같아야 한다.
SQUARE: SquareView = "radar"
WIDE: WideView = "bars"
SECOND: SquareView = "graph"
SMALL: tuple[SmallView, ...] = ("ring", "wave", "vector", "spectrum")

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
    small = (saved.third_view, saved.fourth_view, saved.fifth_view, saved.sixth_view)
    return slots(
        saved.square_view or SQUARE,
        saved.wide_view or WIDE,
        None,
        saved.second_view or SECOND,
        layout,
        tuple(view or usual for view, usual in zip(small, SMALL, strict=True)),
        SlotSources.chosen(
            saved.square_source,
            saved.second_source,
            saved.third_source,
            saved.fourth_source,
            saved.fifth_source,
            saved.sixth_source,
        ),
    )


def portrait_screen(
    saved: PortraitSettings | None, background: Background | None, *, notes: bool
) -> PortraitScreen:
    chosen = saved or _NOTHING_CHOSEN
    layout = choose_layout("panel", background)
    return PortraitScreen(
        layout,
        portrait_slots(chosen, layout) if notes else None,
        chosen.lyric_scale or 100,
        DARK if chosen.box_tone == "dark" else LIGHT,
        tuple(chosen.outlines_off or ()),
    )
