"""트래커 뒤에 깐 사진과 영상에서, 트래커가 묻히지 않는 색과 배경을 누르는 정도를 정한다.

밝은 화면에서는 배경을 밝게 누르고 어두운 색으로, 어두운 화면에서는 그 반대로 그린다. 상자 이름을
바탕색으로 쓰기 때문이다. 배경 평균과의 대비는 화면 테마 세 가지의 바탕색 모두에서 지킨다. 검은 띠를
두른 파일은 띠와 안쪽 모두에서 지킨다.
"""

from __future__ import annotations

import math
import re
import subprocess
import threading
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from numpy.typing import NDArray

from thebooth import tool_process
from thebooth.slot_media import MediaKind
from thebooth.tone import Tone
from thebooth.tracker_color import BackdropPaint, SlotBackdrop
from thebooth.video_command import CLIP_SECONDS
from thebooth.video_options import VIDEO_FORMAT_WHITELIST
from thebooth.visualizer.common import VisualizerStyle
from thebooth.visualizer.payload import PANEL_COLORS, LayerBox

type Floats = NDArray[np.float64]

UNREADABLE = "칸에 넣은 사진이나 영상의 색을 읽을 수 없습니다."
# 배경을 누를 때 재는 바탕. 다른 테마는 앱이 사진 위에서만 이 범위 안의 바탕을 쓴다
# (`artPainter.ts`의 overPicture). 그래서 테마를 더해도 이미 쓰던 테마의 색은 그대로다.
PRESSED_ON: tuple[VisualizerStyle, ...] = ("smooth", "dots", "rpg")
RATE = 2  # 영상에서 1초에 읽는 장면 수(한 바퀴를 고르게 나누려고 조금 늘어난다)
TIMEOUT = 2 * 60
GRID = 48
# 가장 많이 보이는 색상만의 채도(OKLab)를 화면 전체로 나눈 값. 이보다 낮으면 색이 없는 장면이다.
GRAY = 0.012
BLACK = 0.06  # 검은 띠로 보는 점의 가장 밝은 값
COLORED = 0.03  # 색으로 세는 점의 채도
HUES = 24
# 앱에서 이웃한 두 값 사이(0.5초)를 이어 그리므로 색은 2초에 걸쳐 바뀐다.
SMOOTH = 3
CONTRAST = 4.5
MARGIN = 0.04  # 두 색의 중간을 정수로 맞춘 색에서도 모자라지 않게 더하는 대비
MOMENTS = np.linspace(0, 1, 9)  # 이웃한 두 장면 사이에서 확인하는 시각


@dataclass(frozen=True)
class _Way:
    """밝기마다 칠하는 법. 밝기는 WCAG 상대 휘도, `start`는 OKLab 밝기다."""

    veil: float  # 배경을 누르는 가장 옅은 값
    limit: float  # 누른 배경의 평균이 넘지 않아야 하는 밝기
    start: float
    step: float
    chroma: float
    strike_chroma: float


_WAYS: dict[Tone, _Way] = {
    "dark": _Way(0.28, 0.11, 0.84, 0.01, 0.12, 0.14),
    "light": _Way(0.25, 0.30, 0.46, -0.01, 0.10, 0.17),
}

_TO_LMS = np.array(
    [
        [0.4122214708, 0.5363325363, 0.0514459929],
        [0.2119034982, 0.6806995451, 0.1073969566],
        [0.0883024619, 0.2817188376, 0.6299787005],
    ]
)
_TO_LAB = np.array(
    [
        [0.2104542553, 0.7936177850, -0.0040720468],
        [1.9779984951, -2.4285922050, 0.4505937099],
        [0.0259040371, 0.7827717662, -0.8086757660],
    ]
)
_FROM_LAB, _FROM_LMS = np.linalg.inv(_TO_LAB), np.linalg.inv(_TO_LMS)
_LUMINANCE = np.array([0.2126, 0.7152, 0.0722])


def _linear(rgb: Floats) -> Floats:
    return np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)


def _encoded(rgb: Floats) -> Floats:
    low = np.clip(rgb, 0, 1)
    return np.where(low <= 0.0031308, low * 12.92, 1.055 * low ** (1 / 2.4) - 0.055)


def _oklab(rgb: Floats) -> Floats:
    lab: Floats = np.cbrt(_linear(rgb) @ _TO_LMS.T) @ _TO_LAB.T
    return lab


def luminance(rgb: Floats) -> Floats:
    light: Floats = _linear(rgb) @ _LUMINANCE
    return light


def contrast(one: Floats, other: Floats) -> Floats:
    """밝기 두 개의 WCAG 대비."""
    return (np.maximum(one, other) + 0.05) / (np.minimum(one, other) + 0.05)


def _rgb(color: str) -> Floats:
    return np.array([int(color[at : at + 2], 16) for at in (1, 3, 5)]) / 255


def _painted(lightness: float, chroma: Floats) -> Floats:
    """OKLab 색. 화면이 내지 못하는 색은 밝기와 색상을 두고 채도만 낮춘다."""
    for strength in np.linspace(1, 0, 41):
        lab = np.array([lightness, *(chroma * strength)])
        linear = (lab @ _FROM_LAB.T) ** 3 @ _FROM_LMS.T
        if linear.min() >= -1e-4 and linear.max() <= 1 + 1e-4:
            break
    return np.round(_encoded(linear) * 255) / 255


def _hue(pixels: Floats) -> Floats | None:
    """장면에서 가장 많이 보이는 색상의 방향. 색이 거의 없으면 None."""
    a, b = _oklab(pixels)[:, 1:].T
    chroma = np.hypot(a, b)
    colored = chroma > COLORED
    weights = np.where(colored, chroma, 0)
    places = np.arctan2(b, a) / (2 * np.pi) * HUES % HUES
    counts = np.bincount(places.astype(int) % HUES, weights, HUES)
    peak = int(np.argmax(counts + (np.roll(counts, 1) + np.roll(counts, -1)) / 2))
    near = np.abs((places - peak - 0.5 + HUES / 2) % HUES - HUES / 2) <= 1.5
    total = np.array([(a * near * colored).sum(), (b * near * colored).sum()])
    length = float(np.hypot(*total))
    return total / length if length >= GRAY * len(pixels) else None


def _beside(lines: NDArray[np.bool_]) -> NDArray[np.bool_]:
    """고른 줄과 그 바로 옆줄."""
    beside: NDArray[np.bool_] = np.append(lines[1:], False) | np.append(False, lines[:-1])
    return lines | beside


def _parts(frame: Floats) -> tuple[Floats, Floats]:
    """정사각형으로 놓인 점들의 안쪽과, 한 줄이 모두 검은 띠. 없는 쪽은 비어 있다."""
    side = math.isqrt(len(frame))
    dark = (frame.max(axis=1) < BLACK).reshape(side, side)
    columns, rows = dark.all(axis=0), dark.all(axis=1)
    margin = (columns[None, :] | rows[:, None]).ravel()
    # 줄이면서 띠와 섞인 경계 줄은 빼야 안쪽 평균이 어두워지지 않는다.
    mixed = (_beside(columns)[None, :] | _beside(rows)[:, None]).ravel()
    return frame[~margin if mixed.all() else ~mixed], frame[margin]


def _around(values: Floats, reach: int = SMOOTH // 2) -> Floats:
    """값마다 앞뒤 `reach`개를 더한 묶음. 끝과 처음은 이어지고, 짧으면 한 바퀴를 한 번만 담는다."""
    size = min(len(values), 2 * reach + 1)
    shifts = range(-(size // 2), size - size // 2)
    return np.stack([np.roll(values, shift, axis=0) for shift in shifts])


def _held(hues: list[Floats | None]) -> Floats | None:
    """색이 없는 장면은 앞 장면의 색을 이어 쓴다. 모두 없으면 None."""
    known = [index for index, hue in enumerate(hues) if hue is not None]
    if not known:
        return None
    kept, last = [], hues[known[-1]]
    for hue in hues:
        last = hue if hue is not None else last
        kept.append(last)
    return np.array(kept)


def _worst(light: Floats, tone: Tone, axis: int | tuple[int, ...]) -> Floats:
    """트래커와 가장 가까운 배경의 밝기."""
    found: Floats = light.max(axis=axis) if tone == "dark" else light.min(axis=axis)
    return found


def _pressed(averages: Floats, veils: Floats, tone: Tone) -> Floats:
    """부분마다의 평균(…, 부분, RGB)을 누른 뒤, 트래커와 가장 가까운 테마와 부분의 밝기."""
    grounds = np.array([_rgb(PANEL_COLORS[style][tone]) for style in PRESSED_ON])
    amount = veils[..., None, None, None]
    light = luminance(averages[..., None, :] * (1 - amount) + grounds * amount)
    return _worst(light, tone, (-2, -1))


def _veils(parts: Floats, tone: Tone) -> Floats:
    """장면마다 배경을 누르는 정도."""
    way = _WAYS[tone]
    steps = np.linspace(way.veil, 1, 100)
    light = _pressed(parts[:, None], steps[None], tone)
    enough = light <= way.limit if tone == "dark" else light >= way.limit
    needed = steps[np.argmax(enough, axis=1)]
    # 앞뒤 장면이 이 장면의 값으로 눌려 보일 때도 모자라지 않게, 한 칸 더 넓게 잡은 뒤에 고른다.
    veils = _around(_around(needed, SMOOTH // 2 + 1).max(axis=0)).mean(axis=0)
    # 남기는 자릿수로 먼저 맞춰, 색을 화면에 칠할 그 배경에서 고른다.
    return np.round(veils, 3)


def _between(values: Floats) -> Floats:
    """장면마다 다음 장면까지 이어 그리는 동안의 값(시각, 장면, …). 끝은 처음으로 이어진다."""
    share = MOMENTS.reshape(-1, *[1] * values.ndim)
    mixed: Floats = values * (1 - share) + np.roll(values, -1, axis=0) * share
    return mixed


def _behind(parts: Floats, veils: Floats, tone: Tone) -> Floats:
    """장면마다 다음 장면까지 보일 수 있는 배경 중 가장 불리한 밝기.

    영상이 바뀌는 시각은 모르므로, 두 장면과 그 중간이 어느 시각의 누름과도 만난다고 본다.
    """
    light = _pressed(_between(parts)[:, None], _between(veils)[None], tone)
    return _worst(light, tone, (0, 1))


def _colors(hues: Floats, behind: Floats, tone: Tone, chroma: float) -> list[str]:
    """이어 그리는 동안에도 누른 배경과의 대비가 지켜지는 색."""
    way = _WAYS[tone]
    near = _worst(np.stack([behind, np.roll(behind, 1)]), tone, 0)

    def solved(index: int, start: float) -> tuple[float, Floats]:
        lightness = start
        while True:
            color = _painted(lightness, hues[index] * chroma)
            enough = contrast(luminance(color), near[index]) >= CONTRAST + MARGIN
            if enough or not 0 < lightness < 1:
                return lightness, color
            lightness = float(np.clip(lightness + way.step, 0, 1))

    needed = _around(np.array([solved(index, way.start)[0] for index in range(len(hues))]))
    steady = _around(needed.max(axis=0) if way.step > 0 else needed.min(axis=0)).mean(axis=0)
    colors = (solved(index, float(start))[1] for index, start in enumerate(steady))
    return ["#" + "".join(f"{round(part * 255):02x}" for part in color) for color in colors]


def _paint(parts: Floats, hues: Floats | None, tone: Tone) -> BackdropPaint:
    way = _WAYS[tone]
    veils = _veils(parts, tone)
    paint: BackdropPaint = {"veil": [float(veil) for veil in veils]}
    if hues is not None:
        behind = _behind(parts, veils, tone)
        paint["ink"] = _colors(hues, behind, tone, way.chroma)
        paint["strike"] = _colors(-hues, behind, tone, way.strike_chroma)
    return paint


def _process(command: list[str], *, stdout: int, stderr: int) -> subprocess.Popen[bytes]:
    return subprocess.Popen(
        command,
        stdin=subprocess.DEVNULL,
        stdout=stdout,
        stderr=stderr,
        env=tool_process.environment(),
        creationflags=tool_process.creation_flags(),
    )


def _output(command: list[str], limit: int, *, errors: bool = False) -> bytes:
    """명령이 낸 것을 `limit` 바이트까지만 읽는다. 더 내거나 오래 걸리면 끝낸다."""
    silent, pipe = subprocess.DEVNULL, subprocess.PIPE
    with _process(
        command, stdout=silent if errors else pipe, stderr=pipe if errors else silent
    ) as process:
        timer = threading.Timer(TIMEOUT, process.kill)
        timer.start()
        try:
            stream = process.stderr if errors else process.stdout
            assert stream is not None
            return stream.read(limit)
        finally:
            timer.cancel()
            process.kill()


def _input(path: Path, ffmpeg: Path) -> list[str]:
    return [
        *(str(ffmpeg), "-nostdin", "-hide_banner"),
        *("-format_whitelist", VIDEO_FORMAT_WHITELIST, "-protocol_whitelist", "file,pipe"),
        *("-t", f"{CLIP_SECONDS:g}", "-i", str(path.resolve())),
    ]


def _length(path: Path, ffmpeg: Path) -> float:
    """영상이 한 번 도는 길이(초)."""
    told = _output(_input(path, ffmpeg), 1 << 20, errors=True)
    found = re.search(rb"^  Duration: (\d+):(\d+):(\d+\.\d+)", told, re.MULTILINE)
    seconds = 0.0
    if found is not None:
        seconds = int(found[1]) * 3600 + int(found[2]) * 60 + float(found[3])
    if seconds <= 0:
        raise ValueError(UNREADABLE)
    return seconds


def _crop(box: LayerBox, shape: str) -> str:
    """앱 화면처럼 칸의 비율로 가운데만 남긴다. `shape`는 점 하나의 가로세로 비율이다."""
    ratio = f"({box[2] - box[0]}/{box[3] - box[1]}/{shape})"
    return f"crop=w='max(1,min(iw,ih*{ratio}))':h='max(1,min(ih,iw/{ratio}))':exact=1"


def _frames(path: Path, ffmpeg: Path, kind: MediaKind, box: LayerBox) -> tuple[Floats, float]:
    """작게 줄인 장면들(장면, 점, RGB 0~1)과 초당 장면 수. 사진은 하나다."""
    small = f"scale={GRID}:{GRID}:flags=area,format=rgb24"
    if kind == "image":
        count, rate = 1, float(RATE)
        command = [str(ffmpeg), "-nostdin", "-f", "image2", "-pattern_type", "none"]
        command += ["-i", str(path.resolve())]
        graph = f"{_crop(box, '1')},{small}"
    else:
        # 장면들이 한 바퀴를 고르게 나눠야 끝에서 처음으로 넘어갈 때도 같은 빠르기로 이어진다.
        seconds = min(_length(path, ffmpeg), CLIP_SECONDS)
        count = math.ceil(seconds * RATE)
        rate = count / seconds
        command = _input(path, ffmpeg)
        graph = (
            f"fps={count * 100}/{round(seconds * 100)}:start_time=0:round=up,"
            f"tpad=stop_mode=clone:stop=-1,{_crop(box, 'sar')},{small}"
        )
    size = GRID * GRID * 3
    command += ["-map", "0:V:0", "-frames:v", str(count), "-vf", graph, "-f", "rawvideo", "-"]
    data = _output(command, count * size)
    if len(data) != count * size:
        raise ValueError(UNREADABLE)
    frames: Floats = np.frombuffer(data, np.uint8).reshape(count, GRID * GRID, 3) / 255
    return frames, rate


def follow(frames: Floats, rate: float = RATE) -> SlotBackdrop:
    """장면(장면, 점, RGB 0~1)마다 트래커의 색과 배경을 누르는 정도."""
    split = [[part for part in _parts(frame) if len(part)] for frame in frames]
    # 띠가 없는 장면은 같은 평균을 두 번 넣어 모양을 맞춘다.
    parts = np.array([[found[0].mean(axis=0), found[-1].mean(axis=0)] for found in split])
    hues = _held([_hue(found[0]) for found in split])
    if hues is not None:
        # 반대쪽 색으로 넘어갈 때는 색상환을 돌지 않고 옅어졌다가 바뀐다.
        hues = _around(hues).mean(axis=0)
    return {
        "rate": rate,
        "dark": _paint(parts, hues, "dark"),
        "light": _paint(parts, hues, "light"),
    }


def measure(path: Path, ffmpeg: Path, kind: MediaKind, box: LayerBox) -> SlotBackdrop:
    """`box`에 채워 보이는 부분만 잰다. ffmpeg를 띄우지 못하면 OSError다."""
    return follow(*_frames(path, ffmpeg, kind, box))
