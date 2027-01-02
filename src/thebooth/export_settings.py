"""곡마다 저장하는 내보내기·화면 설정과 내보내기 요청."""

from __future__ import annotations

from pathlib import Path
from typing import Annotated, Literal

from pydantic import AfterValidator, Field, field_validator, model_validator

from thebooth import keys, make_options, video_options
from thebooth.screen_layout import (
    OUTLINE_AREAS,
    LandscapeArea,
    LayoutChoice,
    OutlineArea,
    PortraitChoice,
)
from thebooth.stems import MR_ONLY, TRACKS, Track
from thebooth.strict_model import StrictModel
from thebooth.tone import Tone, ToneChoice
from thebooth.tracker_color import LandscapeColors, TrackerColors
from thebooth.video_options import Orientation, Resolution
from thebooth.visualizer.common import (
    DEFAULT_SOURCE,
    ScreenTheme,
    SmallView,
    SoundSource,
    SquareView,
    VisualizerStyle,
    WideView,
)


class Variant(StrictModel):
    key: int = Field(ge=-12, le=12, strict=True)
    gender: Literal["m2f", "f2m"] | None = None

    @model_validator(mode="after")
    def check_total(self) -> Variant:
        keys.total_semitones(self.gender, self.key)
        return self


class TitleCard(StrictModel):
    seconds: float = Field(ge=2, le=15)


class Countdown(StrictModel):
    min_gap: float = Field(ge=3, le=60)


# 가사 크기(%). 100은 정하지 않은 것과 같아서 None으로 바꾼다.
LyricScale = Annotated[
    int | None, Field(ge=60, le=180), AfterValidator(lambda value: None if value == 100 else value)
]
# 따라갈 소리. 기본값은 정하지 않은 것과 같아서 None으로 바꾼다.
SlotSource = Annotated[
    SoundSource | None,
    AfterValidator(lambda value: None if value == DEFAULT_SOURCE else value),
]
# 세로 레이아웃. 기본값은 정하지 않은 것과 같다.
PortraitLayout = Annotated[
    PortraitChoice | None, AfterValidator(lambda value: None if value == "panel" else value)
]
# 세로 화면의 바탕. 밝은 것이 기본이라 정하지 않은 것과 같다.
PortraitTone = Annotated[
    Tone | None, AfterValidator(lambda value: None if value == "light" else value)
]


def _ordered_areas[Area: OutlineArea](areas: list[Area] | None) -> list[Area] | None:
    """고른 순서와 되풀이한 값이 달라도 같은 설정이 된다. 아무것도 끄지 않은 것은 None이다."""
    return sorted(set(areas), key=OUTLINE_AREAS.index) if areas else None


OutlinesOff = Annotated[list[LandscapeArea] | None, AfterValidator(_ordered_areas)]
PortraitOutlinesOff = Annotated[list[OutlineArea] | None, AfterValidator(_ordered_areas)]
SOURCE_FIELDS = ("square_source", "second_source", "third_source", "fourth_source", "fifth_source")
# 하나라도 정한 곡은 이 값들을 모르는 앱이 열지 못하게 프로젝트 파일 버전을 올린다.
LAYOUT_FIELDS = (
    "layout",
    "second_view",
    "third_view",
    "fourth_view",
    "fifth_view",
    *SOURCE_FIELDS,
    "lyric_scale",
    "outlines_off",
    "screen_theme",
    "screen_dots",
    "tracker_colors",
    "portrait",
)


def _ordered_tracks(tracks: list[Track]) -> list[Track]:
    """고른 순서가 달라도 같은 설정이 된다."""
    return sorted(tracks, key=TRACKS.index)


class PortraitSettings(StrictModel):
    """폰을 세워 부를 때의 화면. 정하지 않은 칸은 `portrait.py`의 기본 구성을 쓴다."""

    layout: PortraitLayout = Field(default=None, exclude_if=lambda value: value is None)
    square_view: SquareView | None = Field(default=None, exclude_if=lambda value: value is None)
    wide_view: WideView | None = Field(default=None, exclude_if=lambda value: value is None)
    second_view: SquareView | None = Field(default=None, exclude_if=lambda value: value is None)
    third_view: SmallView | None = Field(default=None, exclude_if=lambda value: value is None)
    fourth_view: SmallView | None = Field(default=None, exclude_if=lambda value: value is None)
    fifth_view: SmallView | None = Field(default=None, exclude_if=lambda value: value is None)
    sixth_view: SmallView | None = Field(default=None, exclude_if=lambda value: value is None)
    square_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    second_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    third_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    fourth_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    fifth_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    sixth_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    lyric_scale: LyricScale = Field(default=None, exclude_if=lambda value: value is None)
    # 외곽선을 끈 영역. 정하지 않으면 모든 영역에 있다.
    outlines_off: PortraitOutlinesOff = Field(default=None, exclude_if=lambda value: value is None)
    box_tone: PortraitTone = Field(default=None, exclude_if=lambda value: value is None)
    # 트래커를 그린 칸의 색. 빈 것은 정하지 않은 것과 같다.
    tracker_colors: TrackerColors | None = Field(default=None, exclude_if=lambda value: not value)


def _chosen_portrait(value: PortraitSettings | None) -> PortraitSettings | None:
    return value if value is not None and value.model_dump() else None


# 아무것도 정하지 않은 것은 없는 것과 같다.
Portrait = Annotated[PortraitSettings | None, AfterValidator(_chosen_portrait)]


class ExportSettings(StrictModel):
    formats: list[Literal["mp3", "mp4", "boothplay"]] = Field(min_length=1, max_length=3)
    variants: list[Variant] = Field(min_length=1, max_length=12)
    guide: bool = False
    guide_level_db: float = Field(
        default=make_options.GUIDE_LEVEL_DEFAULT_DB,
        ge=make_options.GUIDE_LEVEL_MIN_DB,
        le=make_options.GUIDE_LEVEL_MAX_DB,
    )
    # MP3와 MP4에 넣을 소리. 둘 다면 더한 소리로 파일 하나를 만든다.
    # 기본값은 직렬화하지 않는다. 이 필드가 없던 때 저장한 프로젝트의 내용 해시가 바뀌지 않게 한다.
    tracks: Annotated[list[Track], AfterValidator(_ordered_tracks)] = Field(
        default_factory=lambda: list(MR_ONLY),
        min_length=1,
        max_length=2,
        exclude_if=lambda tracks: tracks == list(MR_ONLY),
    )
    # 전 버전이 저장한 값. 프로젝트의 내용 해시를 지키려고 남기고, 소리를 만들 때는 쓰지 않는다.
    mr_method: Literal["stems", "subtract"] = "stems"
    save_vocals: bool = False
    output_dir: Path = Field(strict=False)
    # 이 곡에서 저장 폴더를 직접 골랐는지. 아니면 앱은 환경 설정의 내보내기 폴더를 따른다.
    # 기본값은 직렬화하지 않는다. 이 필드가 없던 때 저장한 프로젝트의 내용 해시가 바뀌지 않게 한다.
    output_dir_picked: bool = Field(default=False, exclude_if=lambda picked: not picked)
    # 내보낼 파일 이름의 앞부분(뒤에 키 이름이 붙는다). 비우면 곡 제목을 쓴다.
    # 기본값을 직렬화하지 않는 이유는 위와 같다.
    file_name: str | None = Field(default=None, exclude_if=lambda name: name is None)
    resolution: Resolution = "1280x720"
    background: video_options.Background | None = None
    box: bool | None = None
    box_opacity: int = Field(default=60, ge=10, le=100, strict=True)
    lyrics: bool | None = None
    ruby: bool | None = None
    title_card: TitleCard | None = None
    countdown: Countdown | None = None
    # 정하지 않은 값은 직렬화하지 않는다(이 필드가 없던 때 저장한 프로젝트의 해시 유지).
    pitch_bars: bool | None = Field(default=None, exclude_if=lambda value: value is None)
    # 비주얼라이저 칸별 스타일. 정하지 않으면 pitch_bars를 따른다(visualizer.common.slots).
    square_view: SquareView | None = Field(default=None, exclude_if=lambda value: value is None)
    wide_view: WideView | None = Field(default=None, exclude_if=lambda value: value is None)
    # 자막 박스와 음정 계기판의 바탕 색. 정하지 않으면 어둡게.
    box_tone: ToneChoice | None = Field(default=None, exclude_if=lambda value: value is None)
    # 화면 레이아웃. 정하지 않으면 전체 배경이다.
    layout: LayoutChoice | None = Field(default=None, exclude_if=lambda value: value is None)
    # 둘째 네모 칸. 그 칸이 있는 레이아웃에서만 쓰고, 정하지 않으면 끈다.
    second_view: SquareView | None = Field(default=None, exclude_if=lambda value: value is None)
    # 작은 칸들. 규칙은 둘째 네모 칸과 같다.
    third_view: SmallView | None = Field(default=None, exclude_if=lambda value: value is None)
    fourth_view: SmallView | None = Field(default=None, exclude_if=lambda value: value is None)
    fifth_view: SmallView | None = Field(default=None, exclude_if=lambda value: value is None)
    # 네모 칸마다 따라갈 소리. 정하지 않으면 보컬과 반주를 함께 따라간다.
    square_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    second_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    third_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    fourth_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    fifth_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    # 가사 크기(%). 정하지 않으면 100이다.
    lyric_scale: LyricScale = Field(default=None, exclude_if=lambda value: value is None)
    # 외곽선을 끈 영역. 정하지 않으면 모든 영역에 있다.
    outlines_off: OutlinesOff = Field(default=None, exclude_if=lambda value: value is None)
    # 화면 테마. 정하지 않으면 앱 테마를 따른다.
    screen_theme: ScreenTheme | None = Field(default=None, exclude_if=lambda value: value is None)
    # 비주얼라이저를 도트로 그릴지. 정하지 않으면 테마를 따른다.
    screen_dots: bool | None = Field(default=None, exclude_if=lambda value: value is None)
    # 가로 화면에서 트래커를 그린 칸의 색. 정하지 않으면 테마의 색이다.
    tracker_colors: LandscapeColors = Field(default=None, exclude_if=lambda value: not value)
    # 폰을 세워 부를 때의 화면. 정하지 않으면 기본 구성이다.
    portrait: Portrait = Field(default=None, exclude_if=lambda value: value is None)

    @field_validator("output_dir")
    @classmethod
    def absolute_output_dir(cls, value: Path) -> Path:
        if not value.is_absolute():
            raise ValueError("저장 폴더는 절대 경로여야 합니다.")
        return value

    @field_validator("file_name")
    @classmethod
    def blank_file_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None

    @model_validator(mode="after")
    def unique_items(self) -> ExportSettings:
        if len(set(self.formats)) != len(self.formats):
            raise ValueError("같은 출력 형식을 중복할 수 없습니다.")
        if len(set(self.tracks)) != len(self.tracks):
            raise ValueError("같은 소리를 중복할 수 없습니다.")
        if len({(v.gender, v.key) for v in self.variants}) != len(self.variants):
            raise ValueError("같은 키 변형을 중복할 수 없습니다.")
        return self


class ScreenSettings(StrictModel):
    """내보내기 이력이 없는 곡에도 저장할 수 있는 화면 설정."""

    resolution: Resolution = "1280x720"
    background: video_options.Background | None = None
    box: bool | None = None
    box_opacity: int = Field(default=60, ge=10, le=100, strict=True)
    ruby: bool | None = None
    title_card: TitleCard | None = None
    countdown: Countdown | None = None
    # 정하지 않은 값은 직렬화하지 않는다(이 필드가 없던 때 저장한 프로젝트의 해시 유지).
    pitch_bars: bool | None = Field(default=None, exclude_if=lambda value: value is None)
    # 비주얼라이저 칸별 스타일. 정하지 않으면 pitch_bars를 따른다(visualizer.common.slots).
    square_view: SquareView | None = Field(default=None, exclude_if=lambda value: value is None)
    wide_view: WideView | None = Field(default=None, exclude_if=lambda value: value is None)
    # 자막 박스와 음정 계기판의 바탕 색. 정하지 않으면 어둡게.
    box_tone: ToneChoice | None = Field(default=None, exclude_if=lambda value: value is None)
    # 화면 레이아웃. 정하지 않으면 전체 배경이다.
    layout: LayoutChoice | None = Field(default=None, exclude_if=lambda value: value is None)
    # 둘째 네모 칸. 그 칸이 있는 레이아웃에서만 쓰고, 정하지 않으면 끈다.
    second_view: SquareView | None = Field(default=None, exclude_if=lambda value: value is None)
    # 작은 칸들. 규칙은 둘째 네모 칸과 같다.
    third_view: SmallView | None = Field(default=None, exclude_if=lambda value: value is None)
    fourth_view: SmallView | None = Field(default=None, exclude_if=lambda value: value is None)
    fifth_view: SmallView | None = Field(default=None, exclude_if=lambda value: value is None)
    # 네모 칸마다 따라갈 소리. 정하지 않으면 보컬과 반주를 함께 따라간다.
    square_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    second_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    third_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    fourth_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    fifth_source: SlotSource = Field(default=None, exclude_if=lambda value: value is None)
    # 가사 크기(%). 정하지 않으면 100이다.
    lyric_scale: LyricScale = Field(default=None, exclude_if=lambda value: value is None)
    # 외곽선을 끈 영역. 정하지 않으면 모든 영역에 있다.
    outlines_off: OutlinesOff = Field(default=None, exclude_if=lambda value: value is None)
    # 화면 테마. 정하지 않으면 앱 테마를 따른다.
    screen_theme: ScreenTheme | None = Field(default=None, exclude_if=lambda value: value is None)
    # 비주얼라이저를 도트로 그릴지. 정하지 않으면 테마를 따른다.
    screen_dots: bool | None = Field(default=None, exclude_if=lambda value: value is None)
    # 가로 화면에서 트래커를 그린 칸의 색. 정하지 않으면 테마의 색이다.
    tracker_colors: LandscapeColors = Field(default=None, exclude_if=lambda value: not value)
    # 폰을 세워 부를 때의 화면. 정하지 않으면 기본 구성이다.
    portrait: Portrait = Field(default=None, exclude_if=lambda value: value is None)
    guide_level_db: float = Field(
        default=make_options.GUIDE_LEVEL_DEFAULT_DB,
        ge=make_options.GUIDE_LEVEL_MIN_DB,
        le=make_options.GUIDE_LEVEL_MAX_DB,
    )
    # 편집기 믹서에서 정한 가이드 켜기·키(첫 항목)를 내보내기 기본값으로 쓴다
    guide: bool = False
    variants: list[Variant] | None = Field(default=None, min_length=1, max_length=12)

    @model_validator(mode="after")
    def unique_variants(self) -> ScreenSettings:
        if self.variants is not None and len({(v.gender, v.key) for v in self.variants}) != len(
            self.variants
        ):
            raise ValueError("같은 키 변형을 중복할 수 없습니다.")
        return self


class ExportRequest(ExportSettings):
    """내보내기 요청. 앱이 테마에서 정한 그림체와 MP4의 방향은 곡에 저장하지 않는다.

    `mr_method`와 `save_vocals`는 받기만 하고 쓰지 않는다.
    """

    visualizer_style: VisualizerStyle = "smooth"
    orientation: Orientation = "landscape"

    def settings(self) -> ExportSettings:
        unused = {"visualizer_style", "orientation", "mr_method", "save_vocals"}
        chosen = self.model_dump(exclude=unused)
        return ExportSettings.model_validate(chosen)


def without_legacy_style(defaults: dict[str, object]) -> dict[str, object]:
    """그림체를 곡마다 고르던 버전이 저장한 `visualizer_style`을 뺀다."""
    return {name: value for name, value in defaults.items() if name != "visualizer_style"}


# 작업 중에도 편집기 믹서에서 바꿀 수 있고, 내보내기가 끝날 때 덮어쓰지 않는 값
MIXER_FIELDS = frozenset({"guide", "guide_level_db", "variants"})


def with_mixer_key(variants: list[Variant] | None, first: Variant) -> list[Variant]:
    """편집기 믹서의 키를 키 목록 첫 항목으로 둔다(뒤쪽의 같은 키는 지운다)."""
    rest = [v for v in (variants or [])[1:] if (v.key, v.gender) != (first.key, first.gender)]
    return [first, *rest]
