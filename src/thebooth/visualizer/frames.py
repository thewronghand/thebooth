"""칸들을 프레임마다 하나의 RGBA 레이어에 그리고, 그 레이어를 영상 파일로 만든다.

레이어는 켜진 칸들을 모두 덮는 사각형(720p 기준 좌표를 출력 해상도로 늘린 것)이다. 내보내기는
레이어를 무손실 알파 영상(qtrle .mov)으로 만들어 ffmpeg overlay로 합성하고, 편집기 미리보기는
투명 VP9 webm으로 만들어 미리보기 위에 겹친다. 같은 입력이면 언제나 같은 프레임이 나온다
(상태는 0초부터 30fps로 이어 간다).
"""

from __future__ import annotations

import errno
import os
import subprocess
import tempfile
from collections.abc import Iterator, Sequence
from contextlib import suppress
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, Protocol

import skia

from thebooth.progress import NullProgress, Progress
from thebooth.tone import Shade
from thebooth.video_options import Resolution, scale
from thebooth.visualizer import bars, graph, heat, radar, rhythm, trail
from thebooth.visualizer.common import SQUARE, Box, Scene, Span, wide_box
from thebooth.visualizer.draw import Look

FPS = 30
PROGRESS_FRAMES = FPS
TERMINATE_TIMEOUT = 3
Codec = Literal["mov", "webm"]


class SlotPainter(Protocol):
    """칸 하나. 시각 순서대로 매 프레임 `advance`가 불린 뒤(그리지 않는 프레임에도) `draw`로 그린다.

    좌표는 720p 기준 화면 좌표이고, 해상도 배율과 레이어 위치는 캔버스 변환으로 들어온다.
    """

    box: Box
    spans: list[Span]

    def advance(self, moment: float) -> None: ...

    def draw(self, canvas: skia.Canvas, moment: float) -> None: ...


@dataclass(frozen=True)
class Layer:
    """출력 해상도의 레이어. `box`는 720p 기준 위치다."""

    box: Box
    factor: float

    @property
    def size(self) -> tuple[int, int]:
        left, top, right, bottom = self.box
        return round((right - left) * self.factor), round((bottom - top) * self.factor)

    @property
    def offset(self) -> tuple[int, int]:
        return round(self.box[0] * self.factor), round(self.box[1] * self.factor)


@dataclass(frozen=True)
class Overlay:
    """영상에 겹칠 비주얼라이저. `opacity`는 자막 박스 불투명도(%)다."""

    scene: Scene
    resolution: Resolution
    shade: Shade
    opacity: int

    def painters(self) -> list[SlotPainter]:
        look = Look(self.shade, self.opacity)
        result: list[SlotPainter] = []
        scene = self.scene
        if not scene.visible:
            return result
        if scene.square is not None:
            square = {"graph": graph.Graph, "trail": trail.Trail, "radar": radar.Radar}
            result.append(square[scene.square](scene, SQUARE, look))
        if scene.wide is not None:
            wide = {"bars": bars.Bars, "heat": heat.Heat, "rhythm": rhythm.Rhythm}
            result.append(wide[scene.wide](scene, wide_box(scene.square is not None), look))
        return result

    def layer(self) -> Layer:
        boxes = [painter.box for painter in self.painters()]
        if not boxes:
            raise ValueError("그릴 비주얼라이저가 없습니다.")
        return Layer(
            (
                min(box[0] for box in boxes),
                min(box[1] for box in boxes),
                max(box[2] for box in boxes),
                max(box[3] for box in boxes),
            ),
            scale(self.resolution),
        )

    def end(self) -> float:
        """마지막 칸이 사라지는 시각."""
        return max((span[1] for p in self.painters() for span in p.spans), default=0.0)


def frames(
    layer: Layer,
    painters: Sequence[SlotPainter],
    end: float,
    progress: Progress | None = None,
) -> Iterator[bytes]:
    """0초부터 `end`까지의 RGBA 프레임(알파를 곱하지 않은 값)."""
    reporter = progress if progress is not None else NullProgress()
    width, height = layer.size
    surface = skia.Surface.MakeRaster(
        skia.ImageInfo.Make(width, height, skia.kRGBA_8888_ColorType, skia.kPremul_AlphaType)
    )
    # 외부 제약: ffmpeg rawvideo rgba는 알파를 곱하지 않은 값으로 읽는다.
    unpremul = skia.ImageInfo.Make(
        width, height, skia.kRGBA_8888_ColorType, skia.kUnpremul_AlphaType
    )
    blank = bytes(width * height * 4)
    buffer = bytearray(width * height * 4)
    canvas = surface.getCanvas()
    count = frame_count(end)
    reporter.stage("render", count)
    for index in range(count):
        if index % PROGRESS_FRAMES == 0:
            reporter.check_cancelled()
            reporter.advance(index)
        moment = index / FPS
        for painter in painters:
            painter.advance(moment)
        active = [painter for painter in painters if _showing(painter.spans, moment)]
        if not active:
            yield blank
            continue
        canvas.clear(skia.ColorTRANSPARENT)
        canvas.save()
        canvas.scale(layer.factor, layer.factor)
        canvas.translate(-layer.box[0], -layer.box[1])
        for painter in active:
            painter.draw(canvas, moment)
        canvas.restore()
        surface.readPixels(unpremul, buffer, width * 4)
        yield bytes(buffer)
    reporter.advance(count)


def frame_count(end: float) -> int:
    return max(1, round(end * FPS) + 1)


def _showing(visible: list[Span], moment: float) -> bool:
    return any(start <= moment <= end for start, end in visible)


def encode(
    overlay: Overlay,
    out: Path,
    ffmpeg: Path,
    codec: Codec,
    *,
    end: float | None = None,
    progress: Progress | None = None,
) -> Layer:
    """레이어 영상을 만든다. `end`(보통 곡 길이)가 없으면 마지막 칸이 사라질 때까지 그린다."""
    reporter = progress if progress is not None else NullProgress()
    layer = overlay.layer()
    painters = overlay.painters()
    last = overlay.end() if end is None else end
    width, height = layer.size
    command = [
        str(ffmpeg),
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        f"{width}x{height}",
        "-r",
        str(FPS),
        "-i",
        "-",
        *_codec_options(codec),
        str(out),
    ]
    _pipe(command, frames(layer, painters, last, reporter), reporter)
    return layer


def _codec_options(codec: Codec) -> list[str]:
    if codec == "mov":
        return ["-c:v", "qtrle", "-pix_fmt", "argb", "-f", "mov"]
    return [
        "-c:v",
        "libvpx-vp9",
        "-pix_fmt",
        "yuva420p",
        "-b:v",
        "0",
        "-crf",
        "32",
        "-deadline",
        "realtime",
        "-cpu-used",
        "8",
        "-row-mt",
        "1",
        "-auto-alt-ref",
        "0",
        "-f",
        "webm",
    ]


def _pipe(command: list[str], stream: Iterator[bytes], reporter: Progress) -> None:
    with tempfile.TemporaryFile() as errors:
        process = subprocess.Popen(
            command,
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=errors,
            env={
                key: value for key, value in os.environ.items() if key.upper() != "THEBOOTH_TOKEN"
            },
            shell=False,
            creationflags=(
                subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0  # type: ignore[attr-defined]
            ),
        )
        assert process.stdin is not None
        try:
            _feed(process, stream)
            code = process.wait()
            reporter.check_cancelled()
            if code != 0:
                errors.seek(0)
                detail = errors.read().decode("utf-8", "replace").splitlines()[-5:]
                raise ValueError("비주얼라이저 영상을 만들지 못했습니다: " + "\n".join(detail))
        finally:
            if process.poll() is None:
                process.kill()
                process.wait(timeout=TERMINATE_TIMEOUT)
            with suppress(OSError):
                process.stdin.close()


def _feed(process: subprocess.Popen[bytes], stream: Iterator[bytes]) -> None:
    """프레임을 ffmpeg에 넣는다. ffmpeg가 먼저 끝나면 멈추고 그 오류 출력으로 넘어간다."""
    assert process.stdin is not None
    try:
        for frame in stream:
            process.stdin.write(frame)
        process.stdin.close()
    except OSError as exc:
        if not _ended_early(exc, process):
            raise


def _ended_early(exc: OSError, process: subprocess.Popen[bytes]) -> bool:
    if isinstance(exc, BrokenPipeError):
        return True
    # 외부 제약: Windows에서 끝난 프로세스의 파이프에 쓰면 BrokenPipeError 대신 EINVAL이 난다.
    if exc.errno != errno.EINVAL:
        return False
    try:
        process.wait(timeout=TERMINATE_TIMEOUT)
    except subprocess.TimeoutExpired:
        return False
    return True
