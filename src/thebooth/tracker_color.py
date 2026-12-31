"""트래커를 그리는 색의 선택지."""

from __future__ import annotations

from typing import Literal, get_args

# 네모 칸에만 트래커를 고를 수 있다.
type TrackerSlot = Literal["square", "second", "third", "fourth", "fifth", "sixth"]
TRACKER_SLOTS: tuple[TrackerSlot, ...] = get_args(TrackerSlot.__value__)
# 견본의 이름. 색 값은 앱의 `trackerColors.ts`에 밝기마다 있다.
# "auto"는 칸에 깐 사진이나 영상의 색을 따른다. 정하지 않으면 화면 테마의 색이다.
type TrackerColor = Literal[
    "auto", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"
]
type TrackerColors = dict[TrackerSlot, TrackerColor]
