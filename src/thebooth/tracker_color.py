"""트래커를 그리는 색의 선택지."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Annotated, Literal, NotRequired, TypedDict, get_args

from pydantic import AfterValidator

# 네모 칸에만 트래커를 고를 수 있다.
type TrackerSlot = Literal["square", "second", "third", "fourth", "fifth", "sixth"]
TRACKER_SLOTS: tuple[TrackerSlot, ...] = get_args(TrackerSlot.__value__)
# 견본의 이름. 색 값은 앱의 `trackerColors.ts`에 밝기마다 있다.
# "auto"는 칸에 깐 사진이나 영상의 색을 따른다. 정하지 않으면 화면 테마의 색이다.
type TrackerColor = Literal[
    "auto", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"
]
type TrackerColors = dict[TrackerSlot, TrackerColor]


def _landscape_colors(colors: TrackerColors | None) -> TrackerColors | None:
    """빈 것은 정하지 않은 것과 같다. 여섯째 칸은 세로 화면에만 있다."""
    if colors and "sixth" in colors:
        raise ValueError("가로 화면에 없는 칸입니다.")
    return colors or None


LandscapeColors = Annotated[TrackerColors | None, AfterValidator(_landscape_colors)]


class BackdropPaint(TypedDict):
    """배경 위에 트래커를 그리는 법. 값마다 배경의 그 시각 것이고, 사진은 하나다."""

    # 배경을 누르는 바탕색의 진하기(0~1)
    veil: list[float]
    # 배경을 따라간 색과 박에 번쩍이는 상자의 색(#rrggbb). 배경에 색이 거의 없으면 없다
    ink: NotRequired[list[str]]
    strike: NotRequired[list[str]]


class SlotBackdrop(TypedDict):
    """트래커 뒤에 깐 사진이나 영상에서 잰 것. 영상은 되풀이되므로 끝 값이 첫 값으로 이어진다."""

    # 초당 값의 수
    rate: float
    dark: BackdropPaint
    light: BackdropPaint


@dataclass(frozen=True)
class TrackerPaint:
    """화면 하나의 트래커를 칠하는 데 쓰는 것. 트래커를 그리는 칸만 담는다."""

    colors: TrackerColors = field(default_factory=dict)
    # 뒤에 깐 파일에서 잰 것. 재지 못한 칸은 없다
    backdrops: dict[TrackerSlot, SlotBackdrop] = field(default_factory=dict)
    # MP4에서 뒤에 깐 파일이 한 번 도는 길이(초). 사진은 0이다
    loops: dict[TrackerSlot, float] = field(default_factory=dict)
