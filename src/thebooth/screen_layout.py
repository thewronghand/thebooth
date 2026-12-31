"""화면 레이아웃: 그림·가사·비주얼라이저 칸의 자리.

좌표는 720p 기준이고 여기에만 둔다. 자막 배치·프레임 조각·ffmpeg 명령·앱에 보내는 자료가 모두
이 정의를 읽는다. 1080p에서도 칸이 픽셀에 맞게 짝수로 잡는다.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import Literal, get_args

from thebooth.video_options import Background, Closeup

# (왼쪽, 위, 오른쪽, 아래)
Box = tuple[float, float, float, float]
LayoutChoice = Literal["tall", "sheet", "collage", "strip", "gauge", "scene"]
# 폰을 세운 화면의 레이아웃. 폰용 연습 파일과 세로 MP4에 쓴다.
PortraitChoice = Literal["panel", "cinema", "poster", "duo", "twin", "pillar"]
type AnyLayout = LayoutChoice | PortraitChoice
# 외곽선을 따로 끄는 영역. 「배경」은 그림 칸과 확대한 그림 칸을 함께 가리킨다.
LandscapeArea = Literal[
    "background", "lyrics", "wide", "square", "second", "third", "fourth", "fifth"
]
OutlineArea = Literal[LandscapeArea, "sixth"]
# 세로 화면에서 비주얼라이저 대신 사진이나 영상을 넣는 칸. `closeup`은 확대한 그림 칸이다.
type MediaSlot = Literal["square", "wide", "second", "third", "fourth", "fifth", "sixth", "closeup"]
# `Split.small`과 같은 순서
SMALL_AREAS: tuple[OutlineArea, ...] = ("third", "fourth", "fifth", "sixth")
OUTLINE_AREAS: tuple[OutlineArea, ...] = get_args(OutlineArea)
LANDSCAPE = (1280, 720)
PORTRAIT = (720, 1560)


@dataclass(frozen=True)
class Split:
    """배경을 뒤에 깔지 않고 단색 바탕 위에 칸을 나눈 레이아웃에만 있는 자리.

    `lyrics`는 글자가 놓이는 자리이고, `frame`은 글자와 옆 칸에 붙지 않게 그 둘레에 그리는
    테두리다. `next_top`이 있으면 그 위를 지금 부르는 가사가 다 쓰고 아래에 다음 가사를 작게
    놓는다. 없으면 두 가사가 위아래 절반을 번갈아 쓴다. `closeup`은 같은 그림을 확대해 한 번 더
    놓는 칸이다. `ruled`면 칸들이 서로 맞닿고, 칸마다 테두리를 그리는 대신 모든 칸 사이에 줄을
    하나씩만 긋는다. `gray_contrast`가 있으면 그림을 흑백으로 바꿔 이 배율로 대비를 키우고 그
    위에 추적선을 그린다. `small`은 작은 칸들이고, 그 칸을 쓰는 배치에만 있다. `second`가
    None이면 둘째 네모 칸이 없다. `caption`이면 가사가 화면 아래의 낮은 칸에 자막처럼 놓인다.
    가운데를 맞추고, 다음 가사는 원문만 보인다. `flush_left`면 그 가사를 왼쪽에 맞춘다.
    `picture`가 None이면 그림 칸이 없다. `most_rows`는 긴 가사 한 줄을 몇 줄까지 나누는지다.
    """

    name: AnyLayout
    picture: Box | None
    lyrics: Box
    frame: Box
    second: Box | None
    footer: Box
    lyric_size: float  # 원문의 기본 글자 크기
    next_top: float | None = None
    closeup: Closeup | None = None
    ruled: bool = False
    gray_contrast: float | None = None
    small: tuple[Box, ...] = ()
    caption: bool = False
    flush_left: bool = False
    most_rows: Literal[2, 3] = 2


@dataclass(frozen=True)
class ScreenLayout:
    """`wide`는 네모난 칸과 함께 쓸 때, `wide_alone`은 혼자 쓸 때의 길쭉한 칸이다.

    `size`는 720p일 때의 화면 폭과 높이다.
    """

    square: Box
    wide: Box
    wide_alone: Box
    split: Split | None = None
    size: tuple[int, int] = LANDSCAPE

    def wide_box(self, square: bool) -> Box:
        return self.wide if square else self.wide_alone


# 세 줄 가사의 아래쪽 자막 박스가 589에서 끝나므로 길쭉한 칸은 그 아래에 둔다.
# 네모난 칸은 왼쪽 아래에서 가사 옆으로 올라간다.
FULL = ScreenLayout(
    square=(40.0, 448.0, 300.0, 708.0),
    wide=(316.0, 598.0, 1240.0, 708.0),
    wide_alone=(40.0, 598.0, 1240.0, 708.0),
)
_TALL_WIDE: Box = (296.0, 420.0, 934.0, 636.0)
TALL = ScreenLayout(
    square=(962.0, 28.0, 1252.0, 318.0),
    wide=_TALL_WIDE,
    wide_alone=_TALL_WIDE,
    split=Split(
        name="tall",
        picture=(28.0, 28.0, 268.0, 636.0),
        lyrics=(310.0, 36.0, 920.0, 384.0),
        frame=(296.0, 28.0, 934.0, 392.0),
        second=(962.0, 346.0, 1252.0, 636.0),
        footer=(28.0, 664.0, 1252.0, 692.0),
        lyric_size=84.0,
    ),
)
_SHEET_WIDE: Box = (424.0, 456.0, 920.0, 636.0)
SHEET = ScreenLayout(
    square=(948.0, 268.0, 1252.0, 636.0),
    wide=_SHEET_WIDE,
    wide_alone=_SHEET_WIDE,
    split=Split(
        name="sheet",
        picture=(948.0, 28.0, 1252.0, 240.0),
        lyrics=(56.0, 42.0, 892.0, 414.0),
        frame=(28.0, 28.0, 920.0, 428.0),
        second=(28.0, 456.0, 396.0, 636.0),
        footer=(28.0, 664.0, 1252.0, 692.0),
        lyric_size=100.0,
        next_top=328.0,
    ),
)
_COLLAGE_WIDE: Box = (176.0, 420.0, 960.0, 636.0)
COLLAGE = ScreenLayout(
    square=(988.0, 28.0, 1252.0, 260.0),
    wide=_COLLAGE_WIDE,
    wide_alone=_COLLAGE_WIDE,
    split=Split(
        name="collage",
        picture=(28.0, 28.0, 268.0, 240.0),
        lyrics=(310.0, 36.0, 946.0, 384.0),
        frame=(296.0, 28.0, 960.0, 392.0),
        second=(988.0, 288.0, 1252.0, 636.0),
        footer=(28.0, 664.0, 1252.0, 692.0),
        lyric_size=88.0,
        next_top=306.0,
        closeup=Closeup((28.0, 268.0, 148.0, 636.0), zoom=1.7, focus=(0.8, 0.85)),
    ),
)
assert COLLAGE.split is not None and COLLAGE.split.closeup is not None
_COLLAGE_SMALL_WIDE: Box = (296.0, 420.0, 960.0, 636.0)
COLLAGE_SMALL = replace(
    COLLAGE,
    wide=_COLLAGE_SMALL_WIDE,
    wide_alone=_COLLAGE_SMALL_WIDE,
    split=replace(
        COLLAGE.split,
        closeup=replace(COLLAGE.split.closeup, box=(160.0, 268.0, 268.0, 636.0)),
        small=((28.0, 268.0, 132.0, 438.0), (28.0, 466.0, 132.0, 636.0)),
    ),
)
_STRIP_WIDE: Box = (28.0, 28.0, 1252.0, 148.0)
STRIP = ScreenLayout(
    square=(836.0, 500.0, 1252.0, 636.0),
    wide=_STRIP_WIDE,
    wide_alone=_STRIP_WIDE,
    split=Split(
        name="strip",
        picture=(836.0, 148.0, 1252.0, 500.0),
        lyrics=(56.0, 162.0, 808.0, 486.0),
        frame=(28.0, 148.0, 836.0, 500.0),
        second=(28.0, 500.0, 836.0, 636.0),
        footer=(28.0, 664.0, 1252.0, 692.0),
        lyric_size=88.0,
        next_top=400.0,
        ruled=True,
        gray_contrast=1.15,
    ),
)
assert STRIP.split is not None
STRIP_SMALL = replace(
    STRIP,
    split=replace(
        STRIP.split,
        second=(500.0, 500.0, 836.0, 636.0),
        small=((28.0, 500.0, 288.0, 636.0), (288.0, 500.0, 500.0, 636.0)),
    ),
)
_GAUGE_WIDE: Box = (296.0, 28.0, 816.0, 196.0)
GAUGE = ScreenLayout(
    square=(964.0, 224.0, 1252.0, 432.0),
    wide=_GAUGE_WIDE,
    wide_alone=_GAUGE_WIDE,
    split=Split(
        name="gauge",
        picture=(28.0, 28.0, 268.0, 432.0),
        lyrics=(42.0, 452.0, 1238.0, 644.0),
        frame=(28.0, 442.0, 1252.0, 654.0),
        second=(296.0, 224.0, 644.0, 432.0),
        footer=(28.0, 664.0, 1252.0, 692.0),
        lyric_size=44.0,
        next_top=608.0,
        small=(
            (844.0, 28.0, 1024.0, 196.0),
            (1052.0, 28.0, 1252.0, 196.0),
            (672.0, 224.0, 936.0, 432.0),
        ),
        caption=True,
    ),
)
_SCENE_WIDE: Box = (876.0, 260.0, 1252.0, 428.0)
SCENE = ScreenLayout(
    square=(876.0, 28.0, 1252.0, 232.0),
    wide=_SCENE_WIDE,
    wide_alone=_SCENE_WIDE,
    split=Split(
        name="scene",
        picture=(28.0, 28.0, 848.0, 448.0),
        lyrics=(42.0, 464.0, 834.0, 644.0),
        frame=(28.0, 456.0, 848.0, 654.0),
        second=None,
        footer=(28.0, 664.0, 1252.0, 692.0),
        lyric_size=50.0,
        next_top=608.0,
        small=((876.0, 456.0, 1050.0, 654.0), (1078.0, 456.0, 1252.0, 654.0)),
        caption=True,
    ),
)
_PANEL_WIDE: Box = (28.0, 664.0, 692.0, 944.0)
PANEL = ScreenLayout(
    square=(28.0, 94.0, 292.0, 404.0),
    wide=_PANEL_WIDE,
    wide_alone=_PANEL_WIDE,
    split=Split(
        name="panel",
        picture=(312.0, 94.0, 692.0, 404.0),
        lyrics=(42.0, 428.0, 678.0, 648.0),
        frame=(28.0, 416.0, 692.0, 656.0),
        second=(352.0, 964.0, 692.0, 1180.0),
        footer=(28.0, 1444.0, 692.0, 1472.0),
        lyric_size=44.0,
        next_top=604.0,
        small=(
            (28.0, 964.0, 332.0, 1180.0),
            (28.0, 1200.0, 236.0, 1420.0),
            (256.0, 1200.0, 464.0, 1420.0),
            (484.0, 1200.0, 692.0, 1420.0),
        ),
        caption=True,
        flush_left=True,
    ),
    size=PORTRAIT,
)
assert PANEL.split is not None
# 단색 배경에는 칸에 넣을 그림이 없어 옆 칸이 그 자리까지 쓴다.
PANEL_PLAIN = replace(
    PANEL, square=(28.0, 94.0, 692.0, 404.0), split=replace(PANEL.split, picture=None)
)
_CINEMA_WIDE: Box = (28.0, 722.0, 692.0, 976.0)
CINEMA = ScreenLayout(
    square=(28.0, 996.0, 350.0, 1198.0),
    wide=_CINEMA_WIDE,
    wide_alone=_CINEMA_WIDE,
    split=Split(
        name="cinema",
        picture=(0.0, 82.0, 720.0, 488.0),
        lyrics=(42.0, 516.0, 678.0, 698.0),
        frame=(28.0, 504.0, 692.0, 706.0),
        second=(28.0, 1218.0, 350.0, 1420.0),
        footer=(28.0, 1444.0, 692.0, 1472.0),
        lyric_size=44.0,
        next_top=654.0,
        small=((370.0, 996.0, 692.0, 1198.0), (370.0, 1218.0, 692.0, 1420.0)),
        caption=True,
    ),
    size=PORTRAIT,
)
assert CINEMA.split is not None
_CINEMA_PLAIN_WIDE: Box = (28.0, 94.0, 692.0, 488.0)
CINEMA_PLAIN = replace(
    CINEMA,
    square=(28.0, 722.0, 350.0, 1062.0),
    wide=_CINEMA_PLAIN_WIDE,
    wide_alone=_CINEMA_PLAIN_WIDE,
    split=replace(
        CINEMA.split,
        picture=None,
        second=(28.0, 1082.0, 350.0, 1420.0),
        small=((370.0, 722.0, 692.0, 1062.0), (370.0, 1082.0, 692.0, 1420.0)),
    ),
)
_POSTER_WIDE: Box = (28.0, 1032.0, 692.0, 1236.0)
_POSTER_BOTTOM: tuple[Box, ...] = (
    (28.0, 1256.0, 236.0, 1420.0),
    (256.0, 1256.0, 464.0, 1420.0),
    (484.0, 1256.0, 692.0, 1420.0),
)
POSTER = ScreenLayout(
    square=(380.0, 94.0, 692.0, 320.0),
    wide=_POSTER_WIDE,
    wide_alone=_POSTER_WIDE,
    split=Split(
        name="poster",
        picture=(28.0, 94.0, 360.0, 812.0),
        lyrics=(42.0, 836.0, 678.0, 1016.0),
        frame=(28.0, 824.0, 692.0, 1024.0),
        second=(380.0, 340.0, 692.0, 566.0),
        footer=(28.0, 1444.0, 692.0, 1472.0),
        lyric_size=44.0,
        next_top=972.0,
        small=((380.0, 586.0, 692.0, 812.0), *_POSTER_BOTTOM),
        caption=True,
        flush_left=True,
    ),
    size=PORTRAIT,
)
assert POSTER.split is not None
POSTER_PLAIN = replace(
    POSTER,
    square=(28.0, 94.0, 692.0, 320.0),
    split=replace(
        POSTER.split,
        picture=None,
        second=(28.0, 340.0, 692.0, 566.0),
        small=((28.0, 586.0, 692.0, 812.0), *_POSTER_BOTTOM),
    ),
)
_DUO_WIDE: Box = (28.0, 672.0, 692.0, 900.0)
DUO = ScreenLayout(
    square=(28.0, 920.0, 352.0, 1200.0),
    wide=_DUO_WIDE,
    wide_alone=_DUO_WIDE,
    split=Split(
        name="duo",
        picture=(28.0, 94.0, 430.0, 446.0),
        lyrics=(42.0, 470.0, 678.0, 650.0),
        frame=(28.0, 458.0, 692.0, 658.0),
        second=(372.0, 1220.0, 692.0, 1420.0),
        footer=(28.0, 1444.0, 692.0, 1472.0),
        lyric_size=44.0,
        next_top=606.0,
        closeup=Closeup((372.0, 920.0, 692.0, 1200.0), zoom=1.6, focus=(0.5, 0.5)),
        small=(
            (454.0, 94.0, 692.0, 290.0),
            (454.0, 310.0, 692.0, 446.0),
            (28.0, 1220.0, 352.0, 1420.0),
        ),
        caption=True,
        flush_left=True,
    ),
    size=PORTRAIT,
)
assert DUO.split is not None
DUO_PLAIN = replace(
    DUO,
    square=(28.0, 920.0, 692.0, 1200.0),
    split=replace(
        DUO.split,
        picture=None,
        closeup=None,
        small=((28.0, 94.0, 350.0, 446.0), (370.0, 94.0, 692.0, 446.0), DUO.split.small[2]),
    ),
)
_TWIN_WIDE: Box = (268.0, 94.0, 692.0, 300.0)
TWIN = ScreenLayout(
    square=(268.0, 320.0, 692.0, 646.0),
    wide=_TWIN_WIDE,
    wide_alone=_TWIN_WIDE,
    split=Split(
        name="twin",
        picture=(28.0, 94.0, 248.0, 646.0),
        lyrics=(42.0, 670.0, 678.0, 850.0),
        frame=(28.0, 658.0, 692.0, 858.0),
        second=(268.0, 870.0, 692.0, 1150.0),
        footer=(28.0, 1444.0, 692.0, 1472.0),
        lyric_size=44.0,
        next_top=806.0,
        closeup=Closeup((28.0, 870.0, 248.0, 1420.0), zoom=1.6, focus=(0.5, 0.5)),
        small=((268.0, 1170.0, 470.0, 1420.0), (490.0, 1170.0, 692.0, 1420.0)),
        caption=True,
        flush_left=True,
    ),
    size=PORTRAIT,
)
assert TWIN.split is not None
_TWIN_PLAIN_WIDE: Box = (28.0, 94.0, 692.0, 300.0)
TWIN_PLAIN = replace(
    TWIN,
    square=(28.0, 320.0, 692.0, 646.0),
    wide=_TWIN_PLAIN_WIDE,
    wide_alone=_TWIN_PLAIN_WIDE,
    split=replace(
        TWIN.split,
        picture=None,
        closeup=None,
        second=(28.0, 870.0, 692.0, 1150.0),
        small=((28.0, 1170.0, 350.0, 1420.0), (370.0, 1170.0, 692.0, 1420.0)),
    ),
)
_PILLAR_WIDE: Box = (296.0, 94.0, 692.0, 280.0)
PILLAR = ScreenLayout(
    square=(296.0, 300.0, 692.0, 610.0),
    wide=_PILLAR_WIDE,
    wide_alone=_PILLAR_WIDE,
    split=Split(
        name="pillar",
        picture=(28.0, 94.0, 276.0, 1420.0),
        lyrics=(310.0, 1074.0, 678.0, 1408.0),
        frame=(296.0, 1060.0, 692.0, 1420.0),
        second=(296.0, 846.0, 692.0, 1040.0),
        footer=(28.0, 1444.0, 692.0, 1472.0),
        lyric_size=44.0,
        next_top=1318.0,
        small=((296.0, 630.0, 484.0, 826.0), (504.0, 630.0, 692.0, 826.0)),
        caption=True,
        flush_left=True,
        most_rows=3,
    ),
    size=PORTRAIT,
)
assert PILLAR.split is not None
_PILLAR_PLAIN_WIDE: Box = (28.0, 94.0, 692.0, 320.0)
PILLAR_PLAIN = replace(
    PILLAR,
    square=(28.0, 340.0, 692.0, 710.0),
    wide=_PILLAR_PLAIN_WIDE,
    wide_alone=_PILLAR_PLAIN_WIDE,
    split=replace(
        PILLAR.split,
        picture=None,
        lyrics=(42.0, 1192.0, 678.0, 1412.0),
        frame=(28.0, 1180.0, 692.0, 1420.0),
        second=(28.0, 950.0, 692.0, 1160.0),
        next_top=1360.0,
        small=((28.0, 730.0, 350.0, 930.0), (370.0, 730.0, 692.0, 930.0)),
    ),
)
# 세로 레이아웃마다 그림이 있을 때와 단색 배경일 때의 배치
_PORTRAITS: dict[AnyLayout | None, tuple[ScreenLayout, ScreenLayout]] = {
    "panel": (PANEL, PANEL_PLAIN),
    "cinema": (CINEMA, CINEMA_PLAIN),
    "poster": (POSTER, POSTER_PLAIN),
    "duo": (DUO, DUO_PLAIN),
    "twin": (TWIN, TWIN_PLAIN),
    "pillar": (PILLAR, PILLAR_PLAIN),
}
_SPLITS: dict[AnyLayout, ScreenLayout] = {
    "tall": TALL,
    "sheet": SHEET,
    "collage": COLLAGE,
    "strip": STRIP,
    "gauge": GAUGE,
    "scene": SCENE,
}
# 작은 두 칸을 하나라도 쓸 때의 배치. 쓰지 않으면 그 자리를 옆 칸이 넓게 쓴다.
_WITH_SMALL: dict[AnyLayout, ScreenLayout] = {"collage": COLLAGE_SMALL, "strip": STRIP_SMALL}


def is_portrait(choice: AnyLayout | None) -> bool:
    return choice in _PORTRAITS


def choose_layout(
    choice: AnyLayout | None, background: Background | None, *, small: bool = False
) -> ScreenLayout:
    """저장된 레이아웃 대신 실제로 그릴 레이아웃. 단색 배경에는 칸에 넣을 그림이 없다."""
    if (portrait := _PORTRAITS.get(choice)) is not None:
        pictured, plain = portrait
        return plain if background == "solid" else pictured
    if choice is None or background == "solid":
        return FULL
    return _WITH_SMALL.get(choice, _SPLITS[choice]) if small else _SPLITS[choice]
