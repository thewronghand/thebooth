"""가사 박스와 음정 계기판의 바탕 색(어둡게·밝게·배경에 맞추기)."""

from __future__ import annotations

import os
import subprocess
import threading
from collections.abc import Callable
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Literal

import numpy as np

from thebooth.video_options import VIDEO_FFMPEG_MISSING, VIDEO_FORMAT_WHITELIST, VIDEO_UNREADABLE

Tone = Literal["dark", "light"]
ToneChoice = Literal["dark", "light", "auto"]
# (색 #RRGGBB, 투명도 0~255)
Paint = tuple[str, int]
Paints = dict[Tone, Paint]

_measuring = threading.Lock()
IMAGE_UNREADABLE = "배경 이미지를 읽을 수 없습니다. 다른 이미지를 골라 주세요."
SAMPLES_PER_SECOND = 4
GRID_WIDTH, GRID_HEIGHT = 64, 36
# 배경이 이보다 밝아지면 어두운 바탕으로, 이보다 어두워지면 밝은 바탕으로 바꾼다.
BRIGHT, DIM = 0.55, 0.42
SMOOTH_SECONDS = 2
HOLD_SECONDS = 6  # 이보다 짧게 지나가는 장면에서는 바꾸지 않는다
CHANGE_SECONDS = 0.8
# 바탕이 중간 회색일 때 글자도 회색이면 안 보이므로, 글자는 그 순간에 짧게 바꾼다.
TEXT_CHANGE_SECONDS = 0.16


def color(paint: Paint, channel: int = 1) -> str:
    value, alpha = paint
    red, green, blue = value[1:3], value[3:5], value[5:7]
    return f"\\{channel}c&H{blue}{green}{red}&\\{channel}a&H{alpha:02X}&"


@dataclass(frozen=True)
class Shade:
    """시간에 따른 바탕. `changes`는 (시각, 그때부터의 바탕)이고 첫 항목은 0초다."""

    changes: tuple[tuple[float, Tone], ...]

    def tags(
        self,
        start: float,
        end: float,
        paint: Callable[[Tone], str],
        seconds: float = CHANGE_SECONDS,
    ) -> str:
        """이벤트가 시작할 때의 색과, 이벤트가 보이는 동안 바뀌는 색."""
        current = self.changes[0][1]
        moves = ""
        for at, following in self.changes[1:]:
            begin, finish = at - seconds / 2, at + seconds / 2
            if finish <= start:
                current = following
            elif begin < end:
                # libass는 끝 시각 0을 이벤트 전체 길이로 읽는다.
                first, last = round((begin - start) * 1000), max(1, round((finish - start) * 1000))
                moves += f"\\t({first},{last},{paint(following)})"
        return paint(current) + moves


DARK = Shade(((0.0, "dark"),))
LIGHT = Shade(((0.0, "light"),))


def follow(levels: tuple[float, ...]) -> Shade:
    """배경 밝기(0~1)의 반대쪽 바탕을 고른다."""
    window = SMOOTH_SECONDS * SAMPLES_PER_SECOND
    padded = np.pad(np.asarray(levels), (window // 2, window - 1 - window // 2), mode="edge")
    smooth = np.convolve(padded, np.ones(window) / window, mode="valid")
    tone: Tone = "light" if smooth[0] < (BRIGHT + DIM) / 2 else "dark"
    runs: list[tuple[int, Tone]] = [(0, tone)]
    for index, level in enumerate(smooth):
        following: Tone = "dark" if level > BRIGHT else "light" if level < DIM else tone
        if following != tone:
            tone = following
            runs.append((index, tone))
    return Shade(tuple((at / SAMPLES_PER_SECOND, value) for at, value in _merge(runs, len(levels))))


def _merge(runs: list[tuple[int, Tone]], total: int) -> list[tuple[int, Tone]]:
    """짧은 구간부터 앞뒤 구간에 합친다."""
    while len(runs) > 1:
        ends = [start for start, _ in runs[1:]] + [total]
        lengths = [end - start for (start, _), end in zip(runs, ends, strict=True)]
        shortest = min(range(len(runs)), key=lengths.__getitem__)
        if lengths[shortest] >= HOLD_SECONDS * SAMPLES_PER_SECOND:
            break
        if shortest == 0:
            runs = [(0, runs[1][1]), *runs[2:]]
        else:
            # 앞뒤는 같은 바탕이므로 뒤 구간의 시작도 함께 없앤다.
            runs = runs[:shortest] + runs[shortest + 2 :]
    return runs


def background_levels(path: Path, ffmpeg: Path, *, still: bool) -> tuple[float, ...]:
    """화면에 보이는 부분의 평균 밝기. 이미지는 값이 하나다."""
    stat = path.stat()
    # 편집 중 이어지는 미리보기 요청이 같은 영상을 동시에 재지 않게 한다.
    with _measuring:
        return _levels(str(path.resolve()), stat.st_size, stat.st_mtime_ns, str(ffmpeg), still)


@lru_cache(maxsize=8)
def _levels(path: str, size: int, mtime_ns: int, ffmpeg: str, still: bool) -> tuple[float, ...]:
    source = (
        ["-f", "image2", "-pattern_type", "none"]
        if still
        else ["-format_whitelist", VIDEO_FORMAT_WHITELIST, "-protocol_whitelist", "file,pipe"]
    )
    grid = f"{GRID_WIDTH}:{GRID_HEIGHT}"
    filters = (
        f"{'' if still else f'fps={SAMPLES_PER_SECOND}:start_time=0,scale=iw*sar:ih,setsar=1,'}"
        f"scale={grid}:force_original_aspect_ratio=increase:flags=area,crop={grid},format=gray"
    )
    command = [ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", *source, "-i", path]
    command += ["-map", "0:V:0", *(["-frames:v", "1"] if still else []), "-vf", filters]
    unreadable = IMAGE_UNREADABLE if still else VIDEO_UNREADABLE
    try:
        result = subprocess.run(
            [*command, "-f", "rawvideo", "-"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env={
                key: value for key, value in os.environ.items() if key.upper() != "THEBOOTH_TOKEN"
            },
            timeout=10 * 60,
            check=False,
            creationflags=(subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0),  # type: ignore[attr-defined]
        )
    except OSError as exc:
        raise ValueError(VIDEO_FFMPEG_MISSING) from exc
    except subprocess.TimeoutExpired as exc:
        raise ValueError(unreadable) from exc
    pixels = GRID_WIDTH * GRID_HEIGHT
    frames = len(result.stdout) // pixels
    # 일부만 깨진 영상은 렌더도 읽은 만큼 쓰므로 여기서도 읽은 만큼 쓴다.
    if frames == 0:
        raise ValueError(unreadable)
    values = np.frombuffer(result.stdout, np.uint8, frames * pixels).reshape(frames, pixels)
    return tuple(float(value) for value in values.mean(axis=1) / 255)
