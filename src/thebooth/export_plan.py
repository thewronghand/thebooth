"""내보내기 설정에서 정해지는 것: 만들 파일, 진행 몫, 화면 자료."""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import TYPE_CHECKING

from thebooth import lyrics, video_options
from thebooth.portrait import PortraitScreen, covered_slots
from thebooth.prepared_job import PreparedJob
from thebooth.screen_layout import ScreenLayout
from thebooth.song import ExportSettings, Song, subtitle_extras
from thebooth.subtitle_look import SubtitleLook
from thebooth.visualizer.common import Scene, VisualizerStyle, drawn_in_dots

if TYPE_CHECKING:
    from thebooth.align import Alignment
    from thebooth.note import Note

KEY_UNITS = 1000  # 내보내기 진행에서 키 하나의 몫
# 키 안 단계의 대략 걸리는 시간 비중. 있는 단계끼리 KEY_UNITS를 나눈다.
EXPORT_WEIGHTS = {"audio": 8, "vocals": 5, "subtitles": 1, "video": 86}
PRACTICE_LABEL = "폰용 연습 파일"


def shows_screen(options: ExportSettings) -> bool:
    """가사·배경·비주얼라이저가 있는 화면을 내보내는지."""
    return "mp4" in options.formats or "boothplay" in options.formats


def has_keys(options: ExportSettings) -> bool:
    """키마다 따로 만드는 파일이 있는지. 폰용 연습 파일은 곡마다 하나다."""
    return options.save_vocals or "mp3" in options.formats or "mp4" in options.formats


def subtitled(options: ExportSettings, layout: ScreenLayout) -> bool:
    """자막을 만드는지. 칸을 나눈 레이아웃은 가사가 없어도 아랫줄을 자막으로 그린다."""
    return options.lyrics is not False or options.title_card is not None or layout.split is not None


def boxed(options: ExportSettings, background: video_options.Background | None) -> bool:
    return options.box if options.box is not None else background != "solid"


def subtitle_look(
    song: Song,
    options: ExportSettings,
    prepared: PreparedJob,
    theme: VisualizerStyle,
    duration: float,
) -> SubtitleLook:
    return SubtitleLook(
        resolution=options.resolution,
        box=boxed(options, prepared.background),
        box_opacity=options.box_opacity,
        shade=prepared.shade,
        theme=theme,
        dots=drawn_in_dots(theme, options.screen_dots),
        extras=subtitle_extras(song, options.ruby, options.title_card, options.countdown),
        layout=prepared.layout,
        lyric_scale=options.lyric_scale or 100,
        outlines_off=prepared.outlines_off,
        duration=duration,
    )


def portrait_look(
    look: SubtitleLook, portrait: PortraitScreen, scene: Scene | None
) -> SubtitleLook:
    """같은 곡의 자막을 폰을 세운 화면에 놓을 때의 모양."""
    return replace(
        look,
        layout=portrait.layout,
        shade=portrait.shade,
        lyric_scale=portrait.lyric_scale,
        outlines_off=portrait.outlines_off,
        media_slots=covered_slots(portrait.media, scene.slots if scene is not None else None),
    )


def key_spans(options: ExportSettings, layout: ScreenLayout) -> dict[str, tuple[int, int]]:
    """키 하나 안에서 단계마다 차지하는 진행 구간(시작, 끝)."""
    steps = ["audio"]
    if options.save_vocals:
        steps.append("vocals")
    if "mp4" in options.formats:
        if subtitled(options, layout):
            steps.append("subtitles")
        steps.append("video")
    weight = sum(EXPORT_WEIGHTS[step] for step in steps)
    spans: dict[str, tuple[int, int]] = {}
    start = reached = 0
    for step in steps:
        reached += EXPORT_WEIGHTS[step]
        end = KEY_UNITS * reached // weight
        spans[step] = (start, end)
        start = end
    return spans


@dataclass(frozen=True)
class Screen:
    """MP4와 폰용 연습 파일의 화면에 올리는 자료."""

    units: list[lyrics.LyricUnit]
    aligned: Alignment
    overrides: dict[int, list[tuple[float, float]]]
    scene: Scene | None
    # 폰용 연습 파일에 담는 음표
    notes: list[Note]
    # 곡의 길이(초)
    duration: float
    # 폰을 세운 화면(연습 파일과 세로 MP4)에 그릴 비주얼라이저
    portrait_scene: Scene | None = None
