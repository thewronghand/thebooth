"""작업과 작업 결과, 맛보기, 녹음 응답."""

from __future__ import annotations

from typing import Annotated, Any, Literal, NotRequired, TypedDict

from thebooth.jobs import JobStatus
from thebooth.server.contract.common import UNUSED, Gender, MrMethod, SongStatus

type JobStage = Literal[
    "load",
    "clean",
    "mix",
    "separate",
    "pitch",
    "align",
    "render",
    "write",
    "download",
    "export",
    "proxy",
]


class Suspect(TypedDict):
    block: int
    reason: Literal["silence", "unstable", "stretched", "quiet"]
    trimmed: NotRequired[float]
    voiced: NotRequired[float]
    silence_start: NotRequired[float]
    silence_end: NotRequired[float]


class AlignmentIssues(TypedDict):
    kind: Literal["alignment"]
    reason: str
    message: str
    suggestions: list[str]
    failed_blocks: list[int]
    short_blocks: list[int]
    suspects: list[Suspect]
    # 곡 정보에만 있고 작업의 실패 내용에는 없다.
    resolved_blocks: NotRequired[list[int]]
    log_path: str | None
    result: Annotated[str, UNUSED]
    block_count: Annotated[int, UNUSED]
    line_count: Annotated[int, UNUSED]
    failed_lines: Annotated[list[int], UNUSED]
    groups: Annotated[list[dict[str, Any]], UNUSED]
    short_words: Annotated[int, UNUSED]
    word_count: Annotated[int, UNUSED]
    short_line_numbers: Annotated[list[int], UNUSED]
    cramped_blocks: Annotated[list[int], UNUSED]
    blocks: Annotated[list[dict[str, Any]], UNUSED]
    warning_counts: Annotated[dict[str, int], UNUSED]
    restarts: Annotated[list[dict[str, Any]], UNUSED]


class MakeResult(TypedDict):
    song_id: str
    cache_hit: dict[str, bool]
    status: SongStatus
    warning: NotRequired[str]


class ExportedVariant(TypedDict):
    # 폰용 연습 파일에는 키가 없다.
    key: NotRequired[int]
    gender: NotRequired[Gender]
    label: str
    paths: dict[str, str]


class ExportResult(TypedDict):
    variants: list[ExportedVariant]


class PreviewVideoResult(TypedDict):
    song_id: str
    ready: Literal[True]


class TasteGains(TypedDict):
    mr: float
    vocals: float
    mix: float


class TasteResult(TypedDict):
    taste_id: str
    model_id: str
    start: float
    duration: float
    mr_method: MrMethod
    created_at: str
    gains: TasteGains
    valid: bool


class TasteJobResult(TasteResult):
    song_id: str


class RecordingAnalysis(TypedDict):
    start: float
    duration: float
    speaker: bool
    clean: bool
    backing_gain: float
    voice_gain: float


class RecordingFile(TypedDict):
    path: str


# 모델 받기의 결과는 폴더 경로다.
type JobResult = (
    MakeResult
    | ExportResult
    | PreviewVideoResult
    | TasteJobResult
    | RecordingAnalysis
    | RecordingFile
    | str
)


class JobSnapshot(TypedDict):
    id: str
    kind: Literal["make", "export", "pull", "proxy", "taste", "recording", "recording_export"]
    created_at: str
    status: JobStatus
    stage: JobStage | None
    progress: float | None
    message: str | None
    result: JobResult | None
    error: str | None
    detail: AlignmentIssues | None
    cancel_requested: bool
    partial: dict[str, str] | None


class JobStarted(TypedDict):
    job_id: str


class TasteStarted(TypedDict):
    taste_id: str
    job_id: str | None


class Tastes(TypedDict):
    items: list[TasteResult]
    mr_method: MrMethod


class RecordedPitch(TypedDict):
    hop: float
    f0: list[float]
