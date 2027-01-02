"""곡과 프로젝트 응답."""

from __future__ import annotations

from typing import Annotated, Literal, NotRequired, TypedDict

from thebooth.screen_layout import (
    LandscapeArea,
    LayoutChoice,
    MediaSlot,
    OutlineArea,
    PortraitChoice,
)
from thebooth.server.contract.common import UNUSED, MrMethod, SongStatus, Variant
from thebooth.server.contract.jobs import AlignmentIssues, JobSnapshot
from thebooth.slot_media import MediaKind
from thebooth.stems import Track
from thebooth.tone import Tone, ToneChoice
from thebooth.tracker_color import TrackerColors
from thebooth.video_options import Background as VideoBackground
from thebooth.video_options import Resolution
from thebooth.visualizer.common import ScreenTheme, SmallView, SoundSource, SquareView, WideView

type ExportFormat = Literal["mp3", "mp4", "boothplay"]


class SongJob(TypedDict):
    job_id: str
    kind: Literal["make", "prepare", "export", "proxy"]
    status: Literal["queued", "running"]


class TitleCard(TypedDict):
    seconds: float


class Countdown(TypedDict):
    min_gap: float


class PortraitDefaults(TypedDict):
    """폰을 세워 부를 때의 화면. 정하지 않은 값은 보내지 않는다."""

    layout: NotRequired[PortraitChoice]
    square_view: NotRequired[SquareView]
    wide_view: NotRequired[WideView]
    second_view: NotRequired[SquareView]
    third_view: NotRequired[SmallView]
    fourth_view: NotRequired[SmallView]
    fifth_view: NotRequired[SmallView]
    sixth_view: NotRequired[SmallView]
    square_source: NotRequired[SoundSource]
    second_source: NotRequired[SoundSource]
    third_source: NotRequired[SoundSource]
    fourth_source: NotRequired[SoundSource]
    fifth_source: NotRequired[SoundSource]
    sixth_source: NotRequired[SoundSource]
    lyric_scale: NotRequired[int]
    outlines_off: NotRequired[list[OutlineArea]]
    box_tone: NotRequired[Tone]
    tracker_colors: NotRequired[TrackerColors]


class ExportDefaults(TypedDict):
    resolution: Resolution
    background: VideoBackground | None
    box: bool | None
    box_opacity: int
    ruby: bool | None
    title_card: TitleCard | None
    countdown: Countdown | None
    guide: bool
    guide_level_db: float
    variants: list[Variant] | None
    # 정하지 않으면 보내지 않는다.
    pitch_bars: NotRequired[bool]
    square_view: NotRequired[SquareView]
    wide_view: NotRequired[WideView]
    box_tone: NotRequired[ToneChoice]
    layout: NotRequired[LayoutChoice]
    second_view: NotRequired[SquareView]
    third_view: NotRequired[SmallView]
    fourth_view: NotRequired[SmallView]
    fifth_view: NotRequired[SmallView]
    square_source: NotRequired[SoundSource]
    second_source: NotRequired[SoundSource]
    third_source: NotRequired[SoundSource]
    fourth_source: NotRequired[SoundSource]
    fifth_source: NotRequired[SoundSource]
    lyric_scale: NotRequired[int]
    outlines_off: NotRequired[list[LandscapeArea]]
    screen_theme: NotRequired[ScreenTheme]
    screen_dots: NotRequired[bool]
    tracker_colors: NotRequired[TrackerColors]
    portrait: NotRequired[PortraitDefaults]
    # 내보낸 적이 있는 곡에만 있다.
    formats: NotRequired[list[ExportFormat]]
    mr_method: NotRequired[MrMethod]
    save_vocals: NotRequired[bool]
    tracks: NotRequired[list[Track]]
    output_dir: NotRequired[str]
    output_dir_picked: NotRequired[bool]
    file_name: NotRequired[str]
    lyrics: NotRequired[bool | None]


class SongSource(TypedDict):
    filename: str
    original_name: str
    sha256: str
    size: int
    video: bool
    mtime_ns: Annotated[int | None, UNUSED]
    audio_size: Annotated[int | None, UNUSED]
    audio_mtime_ns: Annotated[int | None, UNUSED]
    audio_sha256: Annotated[str | None, UNUSED]
    origin_path: Annotated[str | None, UNUSED]


class SongBackground(TypedDict):
    filename: str
    original_name: str


class SlotMedia(TypedDict):
    filename: str
    original_name: str
    kind: MediaKind


class MakeSettings(TypedDict):
    model_id: str
    pitch_extractor: Literal["fcpe", "rmvpe"]
    lyrics_lang: str


class SongResults(TypedDict):
    separation: dict[str, str | int] | None
    notes: dict[str, str | int] | None
    alignment: Annotated[dict[str, str | int] | None, UNUSED]


class ProjectState(TypedDict):
    id: str | None
    path: str | None
    dirty: bool


class SongSummary(TypedDict):
    id: str
    title: str
    artist: str | None
    added_at: str
    status: SongStatus
    has_lyrics: bool
    has_lyrics_extra: bool
    has_ruby: bool
    unreadable: Literal[False]
    job: SongJob | None
    alignment_issues: AlignmentIssues | None
    results: SongResults
    # 분리와 음표만 먼저 만들고 만들기는 아직 하지 않은 곡
    sound_only: bool
    background: SongBackground | None
    # 세로 화면의 칸에 넣은 사진과 영상
    slot_media: dict[MediaSlot, SlotMedia]
    # 가로 화면의 트래커 뒤에 깐 사진과 영상
    landscape_media: dict[MediaSlot, SlotMedia]
    source: SongSource | None
    make_settings: MakeSettings
    export_defaults: ExportDefaults | None
    preview_video: Literal["none", "ready", "stale"] | None
    timing_modified_blocks: int
    lyrics_block_count: int
    lyrics_revision: str | None
    last_alignment_log: str | None
    last_alignment_result: Literal["success", "partial", "failure"] | None
    version: Annotated[int, UNUSED]
    project: Annotated[dict[str, str | None] | None, UNUSED]


class Song(SongSummary):
    note_count: int
    playback_revision: str | None
    guide_playback_revision: str | None
    last_job: JobSnapshot | None
    last_proxy_job: JobSnapshot | None
    project_state: ProjectState


class UnreadableSong(TypedDict):
    id: str
    title: str
    added_at: None
    status: SongStatus
    has_lyrics: Literal[False]
    unreadable: Literal[True]
    job: None


class DeletedSong(TypedDict):
    deleted_path: str


class OpenProjectResult(TypedDict):
    song: Song
    recovered: bool
    restored: bool


class RecentProject(TypedDict):
    path: str
    title: str
    artist: str | None
    opened_at: str
    exists: bool


class ProjectPath(TypedDict):
    path: str
