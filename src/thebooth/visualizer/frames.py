"""칸들을 프레임마다 하나의 RGBA 레이어에 그리고, 그 레이어를 영상 파일로 만든다.

레이어는 켜진 칸들을 모두 덮는 사각형(720p 기준 좌표를 출력 해상도로 늘린 것)이다. 내보내기는
레이어를 무손실 알파 영상(qtrle .mov)으로 만들어 ffmpeg overlay로 합성하고, 편집기 미리보기는
투명 VP9 webm으로 만들어 미리보기 위에 겹친다. 같은 입력이면 언제나 같은 프레임이 나온다
(상태는 0초부터 30fps로 이어 간다).

긴 곡은 구간을 나눠 여러 프로세스가 동시에 그리고, 구간 영상을 이어 붙인다. 중간 구간을 맡은
프로세스는 앞 프레임의 `advance`만 돌려 상태를 맞춘 뒤 그리므로 한 번에 그린 것과 같은
프레임이 나온다.
"""

from __future__ import annotations

import errno
import math
import multiprocessing
import os
import queue
import signal
import subprocess
import sys
import tempfile
import threading
import time
from collections.abc import Iterator, Sequence
from contextlib import suppress
from dataclasses import dataclass, replace
from functools import lru_cache
from multiprocessing.connection import wait
from multiprocessing.context import SpawnProcess
from multiprocessing.sharedctypes import SynchronizedArray
from multiprocessing.synchronize import Event
from pathlib import Path
from types import FrameType
from typing import Literal, Protocol

import numpy as np
import skia

from thebooth.progress import JobCancelled, NullProgress, Progress
from thebooth.tone import Shade
from thebooth.video_options import Resolution, scale
from thebooth.visualizer import bars, graph, heat, radar, rhythm, trail
from thebooth.visualizer.common import SQUARE, Box, Scene, Span, wide_box
from thebooth.visualizer.draw import Look

FPS = 30
PROGRESS_FRAMES = FPS
TERMINATE_TIMEOUT = 3
MAX_WORKERS = 8
MIN_PART_FRAMES = 20 * FPS  # 이보다 짧은 구간은 프로세스를 띄우는 비용이 더 크다
POLL_SECONDS = 0.2
START_SECONDS = 20.0  # 구간 프로세스가 이 안에 시작하지 못하면 한 프로세스로 그린다
FAILED = "비주얼라이저 영상을 만들지 못했습니다: "
Codec = Literal["mov", "webm"]
Region = tuple[slice, slice]
_STALLED = (
    threading.Event()
)  # 프로세스 띄우기가 돌아오지 않은 사이드카는 그 뒤로 나눠 그리지 않는다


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
    count = frame_count(end)
    reporter.stage("render", count)
    yield from _draw(layer, painters, 0, count, reporter)
    reporter.advance(count)


def _draw(
    layer: Layer, painters: Sequence[SlotPainter], first: int, stop: int, reporter: Progress
) -> Iterator[bytes]:
    """`first`번째부터 `stop`번째 앞까지의 프레임. 그 앞 프레임은 `advance`만 돌려 상태를 맞춘다.

    `reporter.advance`에는 이 구간에서 그린 프레임 수를 넘긴다.
    """
    width, height = layer.size
    surface = skia.Surface.MakeRaster(
        skia.ImageInfo.Make(width, height, skia.kRGBA_8888_ColorType, skia.kPremul_AlphaType)
    )
    premul = surface.imageInfo()
    blank = bytes(width * height * 4)
    buffer = bytearray(width * height * 4)
    pixels = np.frombuffer(buffer, np.uint8).reshape(height, width, 4)
    canvas = surface.getCanvas()
    regions = [_region(layer, painter.box) for painter in painters]
    for index in range(first):
        if index % PROGRESS_FRAMES == 0:
            reporter.check_cancelled()
        for painter in painters:
            painter.advance(index / FPS)
    for index in range(first, stop):
        if (index - first) % PROGRESS_FRAMES == 0:
            reporter.check_cancelled()
            reporter.advance(index - first)
        moment = index / FPS
        for painter in painters:
            painter.advance(moment)
        active = [order for order, slot in enumerate(painters) if _showing(slot.spans, moment)]
        if not active:
            yield blank
            continue
        canvas.clear(skia.ColorTRANSPARENT)
        canvas.save()
        canvas.scale(layer.factor, layer.factor)
        canvas.translate(-layer.box[0], -layer.box[1])
        for order in active:
            painters[order].draw(canvas, moment)
        canvas.restore()
        surface.readPixels(premul, buffer, width * 4)
        yield straight_alpha(pixels, [regions[order] for order in active])


def _region(layer: Layer, box: Box) -> Region:
    """칸이 차지하는 레이어 픽셀 범위. 칸은 제 자리 밖을 잘라 내므로 그 밖은 투명하다.

    반올림으로 경계 픽셀을 놓치지 않게 1px씩 넓힌다.
    """
    width, height = layer.size
    left, top, right, bottom = (
        (value - layer.box[index % 2]) * layer.factor for index, value in enumerate(box)
    )
    return (
        slice(max(0, math.floor(top) - 1), min(height, math.ceil(bottom) + 1)),
        slice(max(0, math.floor(left) - 1), min(width, math.ceil(right) + 1)),
    )


def straight_alpha(pixels: np.ndarray, regions: Sequence[Region] | None = None) -> bytes:
    """알파를 곱한 RGBA(높이, 폭, 4)를 곱하지 않은 값으로 바꾼다. skia의 변환과 같은 값이 나온다.

    `regions`를 주면 그 범위만 바꾼다(밖은 투명해서 바꿀 것이 없다).
    """
    result = pixels.copy()
    table = _unpremul_table()
    for rows, columns in regions if regions is not None else [(slice(None), slice(None))]:
        source, target = pixels[rows, columns], result[rows, columns]
        alpha = source[..., 3].astype(np.intp) << 8
        for channel in range(3):
            target[..., channel] = table[alpha + source[..., channel]]
    return result.tobytes()


@lru_cache(maxsize=1)
def _unpremul_table() -> np.ndarray:
    """(알파 << 8 | 색) → 알파를 곱하지 않은 색. skia에 모든 조합을 변환시켜 만든다.

    skia의 변환은 Windows 휠에서 SIMD 없이 돌아 아주 느리므로 프레임마다 쓰지 않고 표로 옮긴다.
    """
    levels = np.arange(256, dtype=np.uint8)
    pixels = np.empty((256, 256, 4), np.uint8)
    pixels[..., 3] = levels[:, None]
    pixels[..., :3] = np.minimum(levels[None, :], levels[:, None])[..., None]
    surface = skia.Surface.MakeRaster(
        skia.ImageInfo.Make(256, 256, skia.kRGBA_8888_ColorType, skia.kPremul_AlphaType)
    )
    surface.writePixels(skia.Pixmap(surface.imageInfo(), pixels.tobytes(), 256 * 4))
    # 외부 제약: ffmpeg rawvideo rgba는 알파를 곱하지 않은 값으로 읽는다.
    unpremul = skia.ImageInfo.Make(256, 256, skia.kRGBA_8888_ColorType, skia.kUnpremul_AlphaType)
    converted = bytearray(256 * 256 * 4)
    surface.readPixels(unpremul, converted, 256 * 4)
    return np.frombuffer(converted, np.uint8).reshape(256, 256, 4)[..., 0].reshape(-1).copy()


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
    pixel_ratio: float = 1.0,
) -> Layer:
    """레이어 영상을 만든다. `end`(보통 곡 길이)가 없으면 마지막 칸이 사라질 때까지 그린다.

    `pixel_ratio`는 출력 해상도 대비 레이어 픽셀 배율이다(미리보기는 절반으로 그린다).
    """
    reporter = progress if progress is not None else NullProgress()
    base = overlay.layer()
    layer = replace(base, factor=base.factor * pixel_ratio)
    last = overlay.end() if end is None else end
    count = frame_count(last)
    bounds = _part_bounds(count)
    if len(bounds) > 1 and not _STALLED.is_set():
        try:
            _encode_parts(overlay, layer, bounds, out, ffmpeg, codec, reporter)
            return layer
        except _Stalled as exc:
            print(f"비주얼라이저를 한 프로세스로 그립니다: {exc}", file=sys.stderr, flush=True)
    command = _command(ffmpeg, layer, codec, out)
    _pipe(command, frames(layer, overlay.painters(), last, reporter), reporter)
    return layer


def _encode_parts(
    overlay: Overlay,
    layer: Layer,
    bounds: list[tuple[int, int]],
    out: Path,
    ffmpeg: Path,
    codec: Codec,
    reporter: Progress,
) -> None:
    """구간마다 프로세스가 그린 영상을 이어 붙인다. 프로세스가 제때 뜨지 않으면 `_Stalled`."""
    count = bounds[-1][1]
    reporter.stage("render", count)
    with tempfile.TemporaryDirectory(
        prefix="thebooth-visualizer-", ignore_cleanup_errors=True
    ) as work:
        folder = Path(work)
        names = [f"part-{index}.{codec}" for index in range(len(bounds))]
        parts = [
            _Part(overlay, layer, first, stop, tuple(_command(ffmpeg, layer, codec, folder / name)))
            for (first, stop), name in zip(bounds, names, strict=True)
        ]
        _render_parts(parts, reporter)
        listing = folder / "parts.txt"
        listing.write_text("".join(f"file '{name}'\n" for name in names), encoding="utf-8")
        joined = [
            *_ffmpeg_head(ffmpeg),
            "-f",
            "concat",
            "-i",
            str(listing),
            "-c",
            "copy",
            "-f",
            codec,
            str(out),
        ]
        _pipe(joined, iter(()), reporter)
    reporter.advance(count)


class _Stalled(Exception):
    """구간 프로세스가 `START_SECONDS` 안에 그리기를 시작하지 못했다(늦었거나 멈췄다)."""


def _ffmpeg_head(ffmpeg: Path) -> list[str]:
    return [str(ffmpeg), "-nostdin", "-hide_banner", "-loglevel", "error", "-y"]


def _command(ffmpeg: Path, layer: Layer, codec: Codec, out: Path) -> list[str]:
    width, height = layer.size
    return [
        *_ffmpeg_head(ffmpeg),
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


def _part_bounds(count: int) -> list[tuple[int, int]]:
    """프레임을 나눠 그릴 구간들. 한 프로세스는 (코어 수 - 1)개, 최대 `MAX_WORKERS`개다."""
    workers = max(1, min(MAX_WORKERS, (os.cpu_count() or 1) - 1, count // MIN_PART_FRAMES))
    edges = [count * index // workers for index in range(workers + 1)]
    return list(zip(edges, edges[1:], strict=False))


@dataclass(frozen=True)
class _Part:
    """한 프로세스가 그려 `command`(ffmpeg)에 넣을 구간. 다른 프로세스로 넘기므로 피클할 수 있다."""

    overlay: Overlay
    layer: Layer
    first: int
    stop: int
    command: tuple[str, ...]


class _PartProgress(NullProgress):
    """구간 프로세스의 진행·취소. 진행은 공유 배열의 자기 칸에 쓰고, 취소는 공유 이벤트로 받는다."""

    def __init__(self, cancel: Event, done: SynchronizedArray[int], index: int) -> None:
        self.cancel = cancel
        self.done = done
        self.index = index

    def advance(self, done: int) -> None:
        self.done[self.index] = done

    def check_cancelled(self) -> None:
        if self.cancel.is_set():
            raise JobCancelled()


def _render_part(
    part: _Part,
    index: int,
    cancel: Event,
    started: SynchronizedArray[int],
    done: SynchronizedArray[int],
    failures: multiprocessing.Queue[str],
) -> None:
    """구간 프로세스의 본체. 실패하면 이유를 `failures`에 넣고 종료 코드 1로 끝난다.

    POSIX에서는 강제 종료(SIGTERM)도 취소로 받아, 띄운 ffmpeg를 정리하고 끝난다.
    윈도우의 강제 종료는 처리기를 거치지 않으므로, 워커가 정리 대기 안에 취소를 보지
    못하면 ffmpeg와 임시 폴더가 남을 수 있다(실시간 그리기로 이 경로를 없앨 때까지의 한계).
    """
    if os.name != "nt":
        signal.signal(signal.SIGTERM, _cancel_on_terminate)
    started[index] = 1
    progress = _PartProgress(cancel, done, index)
    try:
        stream = _draw(part.layer, part.overlay.painters(), part.first, part.stop, progress)
        _pipe(list(part.command), stream, progress)
        progress.advance(part.stop - part.first)
    except JobCancelled:
        return
    except Exception as exc:
        reason = str(exc) if isinstance(exc, ValueError) else f"{type(exc).__name__}: {exc}"
        failures.put(reason)
        raise SystemExit(1) from exc


def _cancel_on_terminate(signum: int, frame: FrameType | None) -> None:
    raise JobCancelled()


def _render_parts(parts: list[_Part], reporter: Progress) -> None:
    """구간마다 프로세스를 띄워 그린다. 취소되거나 하나라도 실패하면 모두 멈춘다."""
    context = multiprocessing.get_context("spawn")
    cancel = context.Event()
    started = context.Array("b", len(parts))
    done = context.Array("q", len(parts))
    failures: multiprocessing.Queue[str] = context.Queue()
    processes = [
        context.Process(
            target=_render_part,
            args=(part, index, cancel, started, done, failures),
            daemon=True,
        )
        for index, part in enumerate(parts)
    ]
    errors: list[BaseException] = []
    abort = threading.Event()
    handover = _Handover()
    starter = threading.Thread(
        target=_start,
        args=(processes, abort, handover, errors),
        name="thebooth-visualizer-start",
        daemon=True,
    )
    try:
        starter.start()
        _await_start(processes, starter, started, errors, failures, reporter)
        _watch(processes, done, failures, reporter)
    finally:
        abort.set()
        cancel.set()
        starter.join(TERMINATE_TIMEOUT)
        _stop(handover.take(processes))
        failures.close()
        if starter.is_alive():
            # start()가 돌아오지 않았다: 이 프로세스에서는 나눠 그리기가 막혀 있다.
            _STALLED.set()


class _Handover:
    """띄우는 쪽과 정리하는 쪽의 경계. 정리할 몫을 정한 뒤에 뜬 프로세스는 띄운 쪽이 정리한다."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.taken: list[SpawnProcess] | None = None

    def take(self, processes: list[SpawnProcess]) -> list[SpawnProcess]:
        """지금까지 뜬 프로세스를 정리할 몫으로 가져간다."""
        with self.lock:
            self.taken = [process for process in processes if process.pid is not None]
            return self.taken

    def missed(self, process: SpawnProcess) -> bool:
        """정리하는 쪽이 이미 몫을 가져갔는데 거기에 빠진 프로세스인가."""
        with self.lock:
            return self.taken is not None and process not in self.taken


def _start(
    processes: list[SpawnProcess],
    abort: threading.Event,
    handover: _Handover,
    errors: list[BaseException],
) -> None:
    """프로세스를 차례로 띄운다. 띄우기가 막혀도 그리기를 기다리는 쪽이 멈추지 않게 따로 돈다.

    `abort`가 서면 남은 프로세스는 띄우지 않는다. 정리하는 쪽이 기다리다 먼저 정리를 시작한 뒤에야
    뜬 프로세스는 여기서 정리한다.
    """
    try:
        for process in processes:
            if abort.is_set():
                return
            process.start()
            if handover.missed(process):
                _stop([process])
                return
    except BaseException as exc:
        errors.append(exc)


def _await_start(
    processes: list[SpawnProcess],
    starter: threading.Thread,
    started: SynchronizedArray[int],
    errors: list[BaseException],
    failures: multiprocessing.Queue[str],
    reporter: Progress,
) -> None:
    """모든 구간 프로세스가 그리기를 시작할 때까지 기다린다.

    띄우기가 실패하거나 시작 전에 끝난 프로세스가 있으면 오류다. `START_SECONDS` 안에 시작하지
    못한 것만 `_Stalled`(한 프로세스로 되돌릴 일)다.
    """
    deadline = time.monotonic() + START_SECONDS
    while starter.is_alive() or not all(started[:]):
        reporter.check_cancelled()
        if errors:
            raise ValueError(f"{FAILED}프로세스를 띄우지 못했습니다: {errors[0]!r}")
        ended = [
            process.exitcode
            for index, process in enumerate(processes)
            if process.pid is not None
            and process.exitcode is not None
            and (process.exitcode != 0 or not started[index])
        ]
        if ended:
            _raise_failure(failures, f"그리는 프로세스가 끝났습니다(종료 코드 {ended[0]}).")
        if time.monotonic() > deadline:
            raise _Stalled(f"{START_SECONDS}초 안에 그리기를 시작하지 못했습니다.")
        time.sleep(POLL_SECONDS)


def _raise_failure(failures: multiprocessing.Queue[str], fallback: str) -> None:
    try:
        reason = failures.get(timeout=TERMINATE_TIMEOUT)
    except queue.Empty:
        reason = fallback
    raise ValueError(reason if reason.startswith(FAILED) else FAILED + reason)


def _watch(
    processes: list[SpawnProcess],
    done: SynchronizedArray[int],
    failures: multiprocessing.Queue[str],
    reporter: Progress,
) -> None:
    running = list(processes)
    while running:
        reporter.check_cancelled()
        reporter.advance(sum(done[:]))
        wait([process.sentinel for process in running], timeout=POLL_SECONDS)
        if any(process.exitcode not in (None, 0) for process in running):
            break
        running = [process for process in running if process.exitcode is None]
    reporter.check_cancelled()
    if any(process.exitcode != 0 for process in processes):
        _raise_failure(failures, "그리는 프로세스가 비정상 종료했습니다.")


def _stop(processes: list[SpawnProcess]) -> None:
    """구간 프로세스가 스스로 끝나기를 잠시 기다린 뒤, 남은 것은 모두 함께 끝내라고 하고(SIGTERM),
    그래도 남으면 죽인다."""
    alive = _join_all([process for process in processes if process.pid is not None])
    for process in alive:
        process.terminate()
    alive = _join_all(alive)
    for process in alive:
        process.kill()
    _join_all(alive)


def _join_all(processes: list[SpawnProcess]) -> list[SpawnProcess]:
    """`TERMINATE_TIMEOUT` 동안 함께 기다리고, 그때까지 끝나지 않은 프로세스를 돌려준다."""
    deadline = time.monotonic() + TERMINATE_TIMEOUT
    for process in processes:
        process.join(max(0.0, deadline - time.monotonic()))
    return [process for process in processes if process.is_alive()]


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
    reporter.check_cancelled()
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
            code = _finish(process, reporter)
            reporter.check_cancelled()
            if code != 0:
                errors.seek(0)
                detail = errors.read().decode("utf-8", "replace").splitlines()[-5:]
                raise ValueError(FAILED + "\n".join(detail))
        finally:
            if process.poll() is None:
                process.kill()
                process.wait(timeout=TERMINATE_TIMEOUT)
            with suppress(OSError):
                process.stdin.close()


def _finish(process: subprocess.Popen[bytes], reporter: Progress) -> int:
    """ffmpeg가 끝나기를 기다린다. 기다리는 사이 취소되면 `JobCancelled`.

    ffmpeg는 부른 쪽(`_pipe`)이 끝낸다.
    """
    while True:
        reporter.check_cancelled()
        with suppress(subprocess.TimeoutExpired):
            return process.wait(timeout=POLL_SECONDS)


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
