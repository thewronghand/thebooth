"""MP4에서 트래커 뒤에 까는 사진과 영상을 칸 크기로 미리 만든다.

영상은 칸 크기의 30fps 프레임으로 바꿔 두고, 렌더할 때 프레임 번호로 시각을 매겨 되풀이한다.
한 바퀴의 길이를 정수 눈금(1/90000초)으로 더하므로 몇 바퀴를 돌아도 오차가 쌓이지 않는다.
앱은 같은 길이(`SlotLayer.seconds`)로 그 시각의 색과 누름을 고른다.
"""

from __future__ import annotations

import math
import re
import subprocess
import sys
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

from thebooth import tool_process, video
from thebooth.progress import Progress, SpanProgress
from thebooth.screen_layout import Box, MediaSlot
from thebooth.slot_media import MediaKind
from thebooth.video_command import CLIP_SECONDS
from thebooth.video_options import (
    VIDEO_FORMAT_WHITELIST,
    Resolution,
    SlotLayer,
    coordinate,
    names_color_matrix,
)

UNREADABLE = "칸에 넣은 사진이나 영상을 읽을 수 없습니다."
TIMEOUT = 2 * 60


@dataclass(frozen=True)
class SlotFile:
    """트래커를 그리는 칸 하나에 깐 파일. `box`는 720p 기준 자리다."""

    path: Path
    kind: MediaKind
    box: Box


@dataclass(frozen=True)
class _Frame:
    """칸을 감싸는 짝수 자리의 틀. 틀 안에서 칸은 (`left`, `top`)에서 시작한다.

    영상의 색 정보는 가로세로 두 픽셀에 하나라, 홀수 자리에 그대로 겹치면 한 픽셀 밀린다.
    """

    x: int
    y: int
    width: int
    height: int
    left: int
    top: int
    cell_width: int
    cell_height: int

    @property
    def snug(self) -> bool:
        return (self.width, self.height) == (self.cell_width, self.cell_height)

    @property
    def filled(self) -> str:
        """칸을 꽉 채우고 넘치는 곳을 가운데 맞춤으로 자르는 필터(CSS의 `object-fit: cover`)."""
        size = f"{self.cell_width}:{self.cell_height}"
        return f"scale={size}:force_original_aspect_ratio=increase:flags=bicubic,crop={size}"

    @property
    def bordered(self) -> str:
        """틀의 남는 줄에 칸의 가장자리를 늘여 채우는 필터. 색 정보가 옆 색과 섞이지 않는다."""
        if self.snug:
            return ""
        right = self.width - self.left - self.cell_width
        bottom = self.height - self.top - self.cell_height
        return (
            f",pad={self.width}:{self.height}:{self.left}:{self.top},fillborders="
            f"left={self.left}:right={right}:top={self.top}:bottom={bottom}:mode=smear"
        )

    @property
    def window(self) -> str:
        """틀 안에서 칸이면 1인 식."""
        across = f"between(X,{self.left},{self.left + self.cell_width - 1})"
        return f"{across}*between(Y,{self.top},{self.top + self.cell_height - 1})"


def _frame(box: Box, resolution: Resolution) -> _Frame:
    left, top, right, bottom = (coordinate(value, resolution) for value in box)
    x, y = left // 2 * 2, top // 2 * 2
    width, height = (right - x + 1) // 2 * 2, (bottom - y + 1) // 2 * 2
    return _Frame(x, y, width, height, left - x, top - y, right - left, bottom - top)


def _quiet(ffmpeg: Path) -> list[str]:
    return [str(ffmpeg), "-nostdin", "-hide_banner", "-loglevel", "error", "-y"]


def _clip_input(path: Path) -> list[str]:
    return [
        *("-format_whitelist", VIDEO_FORMAT_WHITELIST, "-protocol_whitelist", "file,pipe"),
        *("-t", f"{CLIP_SECONDS:g}", "-i", str(path.resolve()), "-map", "0:V:0"),
    ]


def _ticks(path: Path, ffmpeg: Path) -> int:
    """영상이 한 번 도는 길이(1/90000초). 파일에 적힌 길이는 0.01초까지만 나와 직접 잰다."""
    command = [*_quiet(ffmpeg), *_clip_input(path), "-progress", "pipe:1", "-f", "null", "-"]
    try:
        told = subprocess.run(
            command,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=tool_process.environment(),
            timeout=TIMEOUT,
            check=True,
            creationflags=tool_process.creation_flags(),
        ).stdout
    except (subprocess.SubprocessError, OSError) as exc:
        raise ValueError(UNREADABLE) from exc
    found = re.findall(rb"^out_time_us=(\d+)", told, re.MULTILINE)
    ticks = round(int(found[-1]) * SlotLayer.TICKS / 1_000_000) if found else 0
    if ticks <= 0:
        raise ValueError(UNREADABLE)
    return ticks


def _still_command(ffmpeg: Path, source: Path, target: Path, frame: _Frame) -> list[str]:
    graph = f"format=gbrap,{frame.filled}{frame.bordered}"
    if not frame.snug:
        graph += f",geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*{frame.window}'"
    return [
        *(*_quiet(ffmpeg), "-f", "image2", "-pattern_type", "none", "-i", str(source.resolve())),
        *("-vf", f"{graph},format=rgba", "-frames:v", "1", "-map_metadata", "-1"),
        *("-progress", "pipe:1", str(target)),
    ]


def _clip_command(
    ffmpeg: Path, source: Path, target: Path, frame: _Frame, frames: int, *, named: bool
) -> list[str]:
    # 색 변환 방식을 적지 않은 영상을 ffmpeg는 BT.601로, 미리보기는 BT.709로 읽는다.
    read = "" if named else ":in_color_matrix=bt709"
    # eof_action이 없으면 60분의 1초보다 짧은 영상에서 장면이 하나도 나오지 않는다.
    graph = (
        "fps=30:start_time=0:eof_action=pass,scale=iw*sar:ih,setsar=1,"
        f"{frame.filled.replace(',', read + ',', 1)},format=gbrp{frame.bordered},"
        f"tpad=stop_mode=clone:stop=-1,trim=end_frame={frames},"
        "scale=out_color_matrix=bt601:out_range=tv,format=yuv444p,"
        "setparams=colorspace=unknown:color_primaries=unknown:color_trc=unknown"
    )
    return [
        *(*_quiet(ffmpeg), *_clip_input(source), "-an", "-vf", graph),
        *("-map_metadata", "-1", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "8"),
        *("-bf", "0", "-progress", "pipe:1", str(target)),
    ]


def prepare[Slot: MediaSlot](
    files: Mapping[Slot, SlotFile],
    resolution: Resolution,
    ffmpeg: Path,
    work: Path,
    progress: Progress,
) -> dict[Slot, SlotLayer]:
    """칸마다 파일을 `work`에 칸 크기로 만들어 둔다."""
    layers: dict[Slot, SlotLayer] = {}
    for slot, file in files.items():
        progress.check_cancelled()
        frame = _frame(file.box, resolution)
        ticks = _ticks(file.path, ffmpeg) if file.kind == "video" else 0
        frames = math.ceil(ticks / SlotLayer.FRAME)
        target = work / f"slot-{slot}.{'mkv' if ticks else 'png'}"
        command = (
            _clip_command(
                ffmpeg,
                file.path,
                target,
                frame,
                frames,
                named=names_color_matrix(file.path, ffmpeg),
            )
            if ticks
            else _still_command(ffmpeg, file.path, target, frame)
        )
        try:
            video._run_ffmpeg(command, str(work), SpanProgress(progress, 0, 0), None)
        except video.RenderError as exc:
            # 공간 부족처럼 파일 탓이 아닌 원인은 사이드카 로그로만 가릴 수 있다.
            detail = " ".join(str(exc).splitlines())
            print(f"[export] 칸 파일 준비 실패: {detail}", file=sys.stderr, flush=True)
            raise ValueError(UNREADABLE) from exc
        mask = "" if frame.snug or not ticks else frame.window
        size = (frame.width, frame.height)
        layers[slot] = SlotLayer(target, (frame.x, frame.y), size, frames, ticks, mask)
    return layers
