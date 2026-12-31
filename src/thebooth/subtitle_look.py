"""자막 모양 설정. 만들기·미리보기·내보내기가 같은 객체를 자막 생성까지 넘긴다."""

from __future__ import annotations

from dataclasses import dataclass

from thebooth.screen_layout import FULL, MediaSlot, OutlineArea, ScreenLayout
from thebooth.tone import DARK, Shade
from thebooth.video_options import DEFAULT_RESOLUTION, Resolution, coordinate, scale
from thebooth.visualizer.common import VisualizerStyle


@dataclass(frozen=True)
class SubtitleExtras:
    """가사 말고 더 그리는 것. 제목과 가수는 제목 카드(`title_card`)가 있을 때만 쓴다."""

    ruby: bool = False
    title: str = ""
    artist: str | None = None
    # 제목 카드를 보이는 시간(초)
    title_card: float | None = None
    # 앞이 이만큼(초) 비어 있는 줄에 카운트다운을 붙인다
    countdown: float | None = None


@dataclass(frozen=True)
class SubtitleLook:
    resolution: Resolution = DEFAULT_RESOLUTION
    box: bool = False
    box_opacity: int = 60
    shade: Shade = DARK
    theme: VisualizerStyle = "smooth"
    dots: bool = False  # 비주얼라이저를 도트로 그리는지
    extras: SubtitleExtras = SubtitleExtras()
    layout: ScreenLayout = FULL
    lyric_scale: int = 100  # 가사 크기(%)
    outlines_off: tuple[OutlineArea, ...] = ()  # 외곽선을 끈 영역
    media_slots: tuple[MediaSlot, ...] = ()  # 사진이나 영상이 그림을 대신하는 칸
    # 영상 길이(초). 아랫줄이 있는 레이아웃에서만 쓰고, 모르면 아랫줄을 그리지 않는다.
    duration: float | None = None

    @property
    def outline_width(self) -> int:
        """비주얼라이저 칸과 같은 외곽선 굵기. `\\p2`에 쓰는 반 픽셀 단위다."""
        thickness = 2 if self.dots else 1  # 도트 비주얼라이저는 한 점이 2px다
        return round(thickness * scale(self.resolution) * 2)

    @property
    def screen(self) -> tuple[int, int]:
        """자막이 놓이는 화면의 폭과 높이(픽셀)."""
        width, height = self.layout.size
        return coordinate(width, self.resolution), coordinate(height, self.resolution)


DEFAULT_LOOK = SubtitleLook()
