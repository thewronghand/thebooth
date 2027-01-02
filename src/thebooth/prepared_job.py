"""작업을 줄 세우기 전에 확인한 파일과, 시작할 때 그대로인지 다시 보기."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING

from thebooth import models, video_options
from thebooth.portrait import PortraitScreen
from thebooth.screen_layout import FULL, OutlineArea, ScreenLayout
from thebooth.slot_media import SlotFiles
from thebooth.song import MakeSettings
from thebooth.tone import DARK, Shade
from thebooth.tracker_color import TrackerColors
from thebooth.visualizer.common import Slots

if TYPE_CHECKING:
    from thebooth.library import Library


SLOT_FILE_MISSING = "칸에 넣은 사진이나 영상 파일이 없습니다."
SLOT_FILE_CHANGED = "준비된 칸의 사진이나 영상이 변경되었습니다."


@dataclass(frozen=True)
class PreparedJob:
    files: tuple[tuple[Path, int], ...]
    model_id: str | None = None
    pitch_checkpoint: Path | None = None
    align_checkpoint: Path | None = None
    # 곡의 설정이 도중에 바뀌어도 이 설정으로 만든다. None이면 시작할 때의 설정을 쓴다
    make_settings: MakeSettings | None = None
    ffmpeg: Path | None = None
    source_snapshot: tuple[Path, int, int] | None = None
    background: video_options.Background | None = None
    background_image: Path | None = None
    background_mtime_ns: int | None = None
    visualizer: Slots | None = None
    layout: ScreenLayout = FULL
    outlines_off: tuple[OutlineArea, ...] = ()
    shade: Shade = DARK
    # 가로 화면의 트래커에 깐 파일과 고른 색. 트래커를 그리는 칸만 있다
    backdrops: SlotFiles = field(default_factory=dict)
    colors: TrackerColors = field(default_factory=dict)
    # 폰용 연습 파일이나 세로 MP4를 만들 때만 있다
    portrait: PortraitScreen | None = None
    # MP4를 폰을 세운 화면으로 만드는지. 위의 가로 화면 자료는 연습 파일에만 쓴다
    upright_video: bool = False
    # 칸에 넣은 사진·영상과 그 수정 시각
    slot_files: tuple[tuple[Path, int], ...] = ()


def _recheck_slot_files(prepared: PreparedJob) -> None:
    for path, before in prepared.slot_files:
        try:
            mtime_ns = path.stat().st_mtime_ns
        except OSError as exc:
            raise ValueError(SLOT_FILE_MISSING) from exc
        if mtime_ns != before:
            raise ValueError(SLOT_FILE_CHANGED)


def recheck(lib: Library, prepared: PreparedJob) -> None:
    if prepared.model_id is not None:
        models.require_installed(prepared.model_id, lib.models_root)
    if prepared.ffmpeg is not None:
        from thebooth import tools

        if tools.ffmpeg_path(lib.models_root) != prepared.ffmpeg:
            raise ValueError("준비된 ffmpeg 경로가 바뀌었습니다.")
    _recheck_slot_files(prepared)
    for path, size in prepared.files:
        try:
            valid = path.is_file() and path.stat().st_size == size
        except OSError as exc:
            if path == prepared.background_image:
                raise ValueError("배경 이미지 파일을 확인할 수 없습니다.") from exc
            raise ValueError("준비된 파일을 확인할 수 없습니다. 먼저 만들기를 하세요.") from exc
        if not valid:
            if path == prepared.background_image and not path.is_file():
                raise ValueError("배경 이미지 파일이 없습니다.")
            raise ValueError(f"준비된 파일이 없거나 크기가 바뀌었습니다: {path}")
    if prepared.source_snapshot is not None:
        path, size, mtime_ns = prepared.source_snapshot
        try:
            stat = path.stat()
        except OSError as exc:
            raise ValueError("준비된 원곡을 확인할 수 없습니다. 먼저 만들기를 하세요.") from exc
        if (stat.st_size, stat.st_mtime_ns) != (size, mtime_ns):
            raise ValueError("준비된 원곡이 변경되었습니다.")
    if prepared.background_image is not None:
        try:
            mtime_ns = prepared.background_image.stat().st_mtime_ns
        except OSError as exc:
            raise ValueError("배경 이미지 파일이 없습니다.") from exc
        if mtime_ns != prepared.background_mtime_ns:
            raise ValueError("준비된 배경 이미지가 변경되었습니다.")
