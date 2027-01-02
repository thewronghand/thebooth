"""요청 본문 모델."""

from __future__ import annotations

from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from thebooth import library, make_options, playback, video_options
from thebooth.screen_layout import AnyLayout, MediaSlot, OutlineArea
from thebooth.stems import MR_ONLY, Track
from thebooth.timing_batch import TimingUpdate
from thebooth.tone import ToneChoice
from thebooth.visualizer.common import (
    SmallView,
    SoundSource,
    SquareView,
    VisualizerStyle,
    WideView,
)


class SongCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # 없으면 음원 없는 새 프로젝트
    source_path: Path | None = None
    title: str | None = None

    @field_validator("source_path")
    @classmethod
    def absolute_path(cls, value: Path | None) -> Path | None:
        if value is not None and not value.is_absolute():
            raise ValueError("경로는 절대 경로여야 합니다.")
        return value


class SourceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    path: Path

    @field_validator("path")
    @classmethod
    def absolute_path(cls, value: Path) -> Path:
        if not value.is_absolute():
            raise ValueError("경로는 절대 경로여야 합니다.")
        return value


class ProjectSaveRequest(SourceRequest):
    song_id: str


class ProjectOpenRequest(SourceRequest):
    # 원곡을 찾지 못했을 때 사용자가 고른 파일
    relink: Path | None = None
    # 저장 안 한 작업 공간과 파일 내용이 다를 때(workspace_dirty) 사용자가 고른 쪽
    on_conflict: Literal["keep_workspace", "use_file"] | None = None
    # ffmpeg를 받는 중이라, 영상 원곡을 새로 넣어야 하면 넣지 말고 알려 달라는 뜻
    defer_video: bool = False

    @field_validator("relink")
    @classmethod
    def absolute_relink(cls, value: Path | None) -> Path | None:
        if value is not None and not value.is_absolute():
            raise ValueError("경로는 절대 경로여야 합니다.")
        return value


class RecentRemoveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    path: str


class MigrateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    song_id: str
    directory: Path


class TakeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    frame: int = Field(ge=0)
    frames: int = Field(gt=0)
    position: float = Field(ge=0, allow_inf_nan=False)
    semitones: int = Field(ge=-playback.MAX_SEMITONES, le=playback.MAX_SEMITONES)


class RecordingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    takes: list[TakeRequest] = Field(min_length=1)
    mr_method: Literal["stems", "subtract"] = "stems"


class RecordingExportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    output_dir: Path
    voice_db: float = Field(ge=-24, le=24, allow_inf_nan=False)

    @field_validator("output_dir")
    @classmethod
    def absolute_path(cls, value: Path) -> Path:
        if not value.is_absolute():
            raise ValueError("경로는 절대 경로여야 합니다.")
        return value


class ProbeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    directory: Path


class MakeSettingsPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model_id: str | None = None
    pitch_extractor: Literal["fcpe", "rmvpe"] | None = None
    lyrics_lang: str | None = None


class SongPatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = None
    artist: str | None = Field(default=None, max_length=200)
    make_settings: MakeSettingsPatch | None = None
    export_defaults: library.ScreenSettings | None = None
    # 편집기 믹서의 키: 내보내기 키 목록의 첫 항목을 서버에서 바꾼다
    mixer_key: library.Variant | None = None


class BackgroundRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    image_path: Path

    @field_validator("image_path")
    @classmethod
    def absolute_path(cls, value: Path) -> Path:
        if not value.is_absolute():
            raise ValueError("배경 이미지 경로는 절대 경로여야 합니다.")
        return value


class SlotMediaRequest(SourceRequest):
    """세로 화면의 칸에 넣을 사진이나 영상."""


class LyricsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lyrics_path: Path
    lyrics_extra_path: Path | None = None
    lyrics_lang: str = "ja"

    @field_validator("lyrics_path", "lyrics_extra_path")
    @classmethod
    def absolute_paths(cls, value: Path | None) -> Path | None:
        if value is not None and not value.is_absolute():
            raise ValueError("경로는 절대 경로여야 합니다.")
        return value


class ParseLyricsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str
    language: Literal["ja", "ko", "en", "zh"]
    ruby: bool = False
    format: Literal["auto", "three_line", "lines"] = "auto"


class RubyDecision(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    ruby: list[int]


class EditorRequest(ParseLyricsRequest):
    blocks: list[RubyDecision]


class TimingBatchItem(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    index: int
    chars: list[list[float]] | None = None
    span: list[float] | None = None

    def update(self) -> TimingUpdate:
        return {"index": self.index, "chars": self.chars, "span": self.span}


class TimingBatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    blocks: list[TimingBatchItem]


class NotesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    # null이면 고친 음표를 버리고 자동 결과로 돌아간다.
    # JSON 배열은 list라 strict 모델이 tuple로 받지 않는다. 배열 자리만 느슨하게 받는다.
    notes: list[Annotated[tuple[float, float, int], Field(strict=False)]] | None


class FlattenRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    notes: list[Annotated[tuple[float, float, int], Field(strict=False)]]
    # null이면 곡 전체
    ranges: list[Annotated[tuple[float, float], Field(strict=False)]] | None
    strength: Literal["none", "light", "normal", "strong"]
    # (띄어쓰기를 포함한 줄, 공백이 아닌 글자마다의 시작 시각)
    lyrics: list[Annotated[tuple[str, list[float]], Field(strict=False)]]


class PreviewSubtitlesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    resolution: Literal["1280x720", "1920x1080"]
    box: bool
    box_opacity: int = Field(ge=10, le=100)
    draft: list[TimingBatchItem]
    ruby: bool | None = None
    title_card: library.TitleCard | None = None
    countdown: library.Countdown | None = None
    pitch_bars: bool | None = None
    square_view: SquareView | None = None
    wide_view: WideView | None = None
    box_tone: ToneChoice | None = None
    layout: AnyLayout | None = None
    second_view: SquareView | None = None
    third_view: SmallView | None = None
    fourth_view: SmallView | None = None
    fifth_view: SmallView | None = None
    sixth_view: SmallView | None = None
    lyric_scale: library.LyricScale = None
    outlines_off: list[OutlineArea] | None = None
    background: video_options.Background | None = None
    visualizer_style: VisualizerStyle = "smooth"
    screen_dots: bool | None = None
    media_slots: list[MediaSlot] | None = None
    # 내보내기 미리보기는 가사 없이 만들 화면이면 가사를 뺀다
    lyrics: bool = True


class VisualizerSceneQuery(BaseModel):
    square_source: SoundSource | None = None
    second_source: SoundSource | None = None
    third_source: SoundSource | None = None
    fourth_source: SoundSource | None = None
    fifth_source: SoundSource | None = None
    sixth_source: SoundSource | None = None
    square_view: SquareView | None = None
    wide_view: WideView | None = None
    box_tone: ToneChoice | None = None
    background: video_options.Background | None = None
    layout: AnyLayout | None = None
    second_view: SquareView | None = None
    third_view: SmallView | None = None
    fourth_view: SmallView | None = None
    fifth_view: SmallView | None = None
    sixth_view: SmallView | None = None


class VisualizerFailure(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str = Field(max_length=500)


class KeyPreviewRequest(library.StrictModel):
    semitones: int = Field(ge=-12, le=12)
    gender: Literal["m2f", "f2m"] | None = None
    start: float = Field(ge=0)
    duration: float = Field(default=20, gt=0, le=20)
    mr_method: Literal["stems", "subtract"] = "stems"
    tracks: list[Track] = Field(default_factory=lambda: list(MR_ONLY), min_length=1, max_length=2)
    guide: bool = False
    guide_db: float = Field(
        default=make_options.GUIDE_LEVEL_DEFAULT_DB,
        ge=make_options.GUIDE_LEVEL_MIN_DB,
        le=make_options.GUIDE_LEVEL_MAX_DB,
    )


class TasteRequest(library.StrictModel):
    model_id: str = Field(min_length=1, max_length=100)
    start: float = Field(ge=0, le=86400)
