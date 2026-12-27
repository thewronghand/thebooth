"""가사, 글자 타이밍, 파형, 음표, 미리보기 응답."""

from __future__ import annotations

from typing import Annotated, Literal, NotRequired, TypedDict

from thebooth.lyrics_editor import LyricsFormat
from thebooth.server.contract.common import UNUSED, VocalNote


class RubyGroup(TypedDict):
    kanji_start: int
    kanji_end: int
    start: int
    end: int
    candidates: list[int]
    selected: int
    uncertain: bool
    reading: int


class LyricsBlock(TypedDict):
    number: int
    original: str
    pronunciation: str
    translation: str | None
    ruby: list[RubyGroup]
    syllables: int
    pronunciation_syllables: int
    error: str | None


class ParsedLyrics(TypedDict):
    blocks: list[LyricsBlock]
    removed_sections: int
    removed_notes: int
    format: Literal["three_line", "lines"]
    ruby: bool


class LyricsText(TypedDict):
    text: str


class LyricsEditorBlock(TypedDict):
    ruby: list[int]


class LyricsEditorState(TypedDict):
    version: NotRequired[int]
    text: str
    language: str
    ruby: bool
    format: LyricsFormat
    blocks: list[LyricsEditorBlock]


class TimedCharacter(TypedDict):
    text: str
    start: float
    end: float


class TimingBlock(TypedDict):
    index: int
    key: str
    occurrence: int
    text: str
    show: float
    hide: float
    modified: bool
    chars: list[TimedCharacter]
    output_start: float
    output_end: float
    auto_start: float
    auto_end: float
    issue: Literal["failed", "suspect"] | None
    resolved: bool
    span: tuple[float, float] | None
    save_issue: NotRequired[str]
    allowed_start: float
    allowed_end: float


class TimingProblem(TypedDict):
    index: int
    level: Literal["error", "warning"]
    code: str
    message: str
    seconds: NotRequired[float]


class Timing(TypedDict):
    blocks: list[TimingBlock]


class SavedTiming(TypedDict):
    blocks: list[TimingBlock]
    problems: list[TimingProblem]


class Waveform(TypedDict):
    duration: float
    points: int
    values: list[tuple[float, float]]
    version: Annotated[NotRequired[int], UNUSED]
    key: Annotated[NotRequired[str], UNUSED]


class WaveformRange(TypedDict):
    duration: float
    points: int
    values: list[tuple[float, float]]
    start: float
    end: float


class SongNotes(TypedDict):
    notes: list[VocalNote]
    auto: list[VocalNote]
    edited: bool


class PreviewPeak(TypedDict):
    reduction_db: float


class PlaybackKeys(TypedDict):
    semitones: list[int]


class PreviewSubtitles(TypedDict):
    ass: str
    overflow: int


class PreviewVideoReady(TypedDict):
    ready: Literal[True]
