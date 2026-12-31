"""가사, 글자 타이밍, 파형, 음표, 미리보기 응답."""

from __future__ import annotations

from typing import Annotated, Literal, NotRequired, TypedDict

from thebooth.lyrics_editor import ParsedLyrics as ParsedLyrics
from thebooth.server.contract.common import UNUSED
from thebooth.song_lyrics import LyricsEditorState as LyricsEditorState
from thebooth.timing import TimedCharacter
from thebooth.timing_batch import TimingProblem
from thebooth.upright_video import VideoFrame
from thebooth.visualizer.common import LyricWord
from thebooth.visualizer.payload import PreviewAreas, SceneLayout, VocalNote
from thebooth.waveform import WaveformRange as WaveformRange


class LyricsText(TypedDict):
    text: str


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


class SongNotes(TypedDict):
    notes: list[VocalNote]
    auto: list[VocalNote]
    edited: bool


class FlattenedNotes(TypedDict):
    notes: list[VocalNote]
    picked: list[int]


class PreviewPeak(TypedDict):
    reduction_db: float


class PlaybackKeys(TypedDict):
    semitones: list[int]


class PreviewSubtitles(TypedDict):
    ass: str
    overflow: int
    areas: PreviewAreas
    # 실제로 그리는 레이아웃. 전체 배경이면 보내지 않는다.
    layout: NotRequired[SceneLayout]
    # 세로 화면에만 보낸다. 세로 MP4가 화면에서 남기는 자리와 놓는 자리다.
    frame: NotRequired[VideoFrame]
    # 가사를 그리는 비주얼라이저가 있을 때만 보낸다. 저장하지 않은 타이밍까지 넣은 값이다.
    words: NotRequired[list[LyricWord]]


class PreviewVideoReady(TypedDict):
    ready: Literal[True]
