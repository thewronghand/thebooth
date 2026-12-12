"""비주얼라이저를 구간으로 나눠 여러 프로세스가 그리는 경로와 알파 변환."""

import multiprocessing
import os
import signal
import subprocess
import sys
import tempfile
import threading
import time
from collections.abc import Iterator, Sequence
from contextlib import suppress
from dataclasses import replace
from multiprocessing.context import SpawnProcess
from pathlib import Path

import numpy as np
import pytest
import skia

from tests.test_visualizer import LEVELS, _melody, _real_ffmpeg
from thebooth.progress import JobCancelled, NullProgress
from thebooth.tone import DARK
from thebooth.video_options import Resolution
from thebooth.visualizer import frames
from thebooth.visualizer.common import Scene, SquareStyle, WideStyle
from thebooth.visualizer.frames import FPS, Layer, Overlay, SlotPainter

# 그래프는 지난 음표로 상태(배치·배율)를 쌓으므로 중간부터 그리기가 가장 어렵다.
STATEFUL = Overlay(Scene(_melody(), "graph", "heat", LEVELS), "1280x720", DARK, 60)


class Recorder(NullProgress):
    def __init__(self, cancel_after: int | None = None) -> None:
        self.stages: list[tuple[str, int | None]] = []
        self.done: list[int] = []
        self.checks = 0
        self.cancel_after = cancel_after

    def stage(self, name: str, total: int | None = None) -> None:
        self.stages.append((name, total))

    def advance(self, done: int) -> None:
        self.done.append(done)

    def check_cancelled(self) -> None:
        self.checks += 1
        if self.cancel_after is not None and self.checks > self.cancel_after:
            raise JobCancelled()


@pytest.fixture
def split(monkeypatch: pytest.MonkeyPatch) -> None:
    """짧은 곡도 네 구간으로 나눠 그리게 한다."""
    monkeypatch.setattr(frames, "MIN_PART_FRAMES", 30)
    monkeypatch.setattr(os, "cpu_count", lambda: 5)


def _decoded(ffmpeg: Path, path: Path, layer: Layer) -> list[bytes]:
    width, height = layer.size
    command = [str(ffmpeg), "-v", "error"]
    if path.suffix == ".webm":
        # ffmpeg 내장 VP9 디코더는 알파를 버리므로 libvpx로 읽는다.
        command += ["-c:v", "libvpx-vp9"]
    command += ["-i", str(path), "-f", "rawvideo", "-pix_fmt", "rgba", "-"]
    raw = subprocess.run(command, capture_output=True, check=True).stdout
    size = width * height * 4
    return [raw[index : index + size] for index in range(0, len(raw), size)]


def test_straight_alpha_matches_skia() -> None:
    generator = np.random.default_rng(7)
    alpha = generator.integers(0, 256, (64, 96), dtype=np.uint8)
    pixels = np.empty((64, 96, 4), np.uint8)
    pixels[..., 3] = alpha
    pixels[..., :3] = generator.integers(0, 256, (64, 96, 3)) * alpha[..., None] // 255
    surface = skia.Surface.MakeRaster(
        skia.ImageInfo.Make(96, 64, skia.kRGBA_8888_ColorType, skia.kPremul_AlphaType)
    )
    surface.writePixels(skia.Pixmap(surface.imageInfo(), pixels.tobytes(), 96 * 4))
    expected = bytearray(96 * 64 * 4)
    unpremul = skia.ImageInfo.Make(96, 64, skia.kRGBA_8888_ColorType, skia.kUnpremul_AlphaType)
    surface.readPixels(unpremul, expected, 96 * 4)
    assert frames.straight_alpha(pixels) == bytes(expected)


def _skia_frames(layer: Layer, painters: Sequence[SlotPainter], count: int) -> Iterator[bytes]:
    """예전 방식: skia가 프레임 전체를 알파를 곱하지 않은 값으로 읽는다."""
    width, height = layer.size
    surface = skia.Surface.MakeRaster(
        skia.ImageInfo.Make(width, height, skia.kRGBA_8888_ColorType, skia.kPremul_AlphaType)
    )
    unpremul = skia.ImageInfo.Make(
        width, height, skia.kRGBA_8888_ColorType, skia.kUnpremul_AlphaType
    )
    buffer = bytearray(width * height * 4)
    canvas = surface.getCanvas()
    for index in range(count):
        moment = index / FPS
        for painter in painters:
            painter.advance(moment)
        active = [painter for painter in painters if frames._showing(painter.spans, moment)]
        if not active:
            yield bytes(width * height * 4)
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


@pytest.mark.parametrize(
    ("square", "wide", "resolution", "ratio"),
    [
        ("graph", "heat", "1280x720", 1.0),
        ("trail", "bars", "1920x1080", 1.0),
        ("radar", "rhythm", "1920x1080", 0.5),
        (None, "bars", "1280x720", 0.5),
        ("radar", None, "1920x1080", 1.0),
    ],
)
def test_converting_only_the_slots_matches_skia_on_the_whole_frame(
    square: SquareStyle | None, wide: WideStyle | None, resolution: Resolution, ratio: float
) -> None:
    overlay = Overlay(Scene(_melody(), square, wide, LEVELS), resolution, DARK, 60)
    base = overlay.layer()
    layer = replace(base, factor=base.factor * ratio)
    end = 8.0
    count = frames.frame_count(end)
    expected = list(_skia_frames(layer, overlay.painters(), count))
    drawn = list(frames.frames(layer, overlay.painters(), end))
    assert [index for index in range(count) if drawn[index] != expected[index]] == []


def test_drawing_from_the_middle_matches_one_pass() -> None:
    layer = STATEFUL.layer()
    end = 10.0
    whole = list(frames.frames(layer, STATEFUL.painters(), end))
    edges = [0, 97, 160, 301, len(whole)]
    pieces: list[bytes] = []
    for first, stop in zip(edges, edges[1:], strict=False):
        pieces += frames._draw(layer, STATEFUL.painters(), first, stop, NullProgress())
    assert len(pieces) == len(whole)
    assert [index for index, frame in enumerate(pieces) if frame != whole[index]] == []


def test_parts_cover_every_frame_once(split: None) -> None:
    bounds = frames._part_bounds(1000)
    assert len(bounds) == 4
    assert bounds[0][0] == 0 and bounds[-1][1] == 1000
    assert all(a[1] == b[0] for a, b in zip(bounds, bounds[1:], strict=False))


def test_short_songs_and_small_machines_draw_in_one_process(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    short = frames.MIN_PART_FRAMES * 2 - 1
    assert frames._part_bounds(short) == [(0, short)]
    monkeypatch.setattr(os, "cpu_count", lambda: 1)
    assert len(frames._part_bounds(100_000)) == 1
    monkeypatch.setattr(os, "cpu_count", lambda: 64)
    assert len(frames._part_bounds(100_000)) == frames.MAX_WORKERS


def test_parts_joined_match_one_pass(split: None, tmp_path: Path) -> None:
    ffmpeg = _real_ffmpeg()
    end = 13.0
    out = tmp_path / "layer.mov"
    progress = Recorder()
    layer = frames.encode(STATEFUL, out, ffmpeg, "mov", end=end, progress=progress)
    whole = list(frames.frames(layer, STATEFUL.painters(), end))
    decoded = _decoded(ffmpeg, out, layer)
    assert len(decoded) == len(whole)
    assert [index for index, frame in enumerate(decoded) if frame != whole[index]] == []
    assert progress.stages == [("render", len(whole))]
    assert progress.done == sorted(progress.done) and progress.done[-1] == len(whole)
    assert not multiprocessing.active_children()


def test_preview_parts_keep_alpha_at_half_size(split: None, tmp_path: Path) -> None:
    ffmpeg = _real_ffmpeg()
    end = 13.0
    out = tmp_path / "layer.webm"
    layer = frames.encode(STATEFUL, out, ffmpeg, "webm", end=end, pixel_ratio=0.5)
    full = STATEFUL.layer()
    assert layer.size == (full.size[0] // 2, full.size[1] // 2)
    decoded = _decoded(ffmpeg, out, layer)
    assert len(decoded) == frames.frame_count(end)
    width, height = layer.size
    for index in (30, 200, 380):
        alpha = np.frombuffer(decoded[index], np.uint8).reshape(height, width, 4)[..., 3]
        # 칸 바탕은 85% 넘게 불투명하고, 칸이 없는 곳은 투명하다.
        assert alpha[height - 10, width // 2] > 200
        assert alpha[5, width - 5] < 10


def test_cancelling_stops_every_part(
    split: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    ffmpeg = _real_ffmpeg()
    out = tmp_path / "layer.mov"
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(scratch))
    with pytest.raises(JobCancelled):
        frames.encode(STATEFUL, out, ffmpeg, "mov", end=60.0, progress=Recorder(cancel_after=2))
    assert not multiprocessing.active_children()
    assert not out.exists()
    assert list(scratch.glob("thebooth-visualizer-*")) == []


def test_a_failing_part_fails_the_whole_layer(split: None, tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="^비주얼라이저 영상을 만들지 못했습니다: "):
        frames.encode(STATEFUL, tmp_path / "out.mov", tmp_path / "no-ffmpeg", "mov", end=13.0)
    assert not multiprocessing.active_children()


def _join_starters() -> None:
    for thread in threading.enumerate():
        if thread.name == "thebooth-visualizer-start":
            thread.join(10)


@pytest.fixture
def fresh_stall(monkeypatch: pytest.MonkeyPatch) -> threading.Event:
    stalled = threading.Event()
    monkeypatch.setattr(frames, "_STALLED", stalled)
    return stalled


def test_parts_that_never_start_fall_back_and_stay_in_one_process(
    split: None,
    fresh_stall: threading.Event,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    ffmpeg = _real_ffmpeg()
    release = threading.Event()
    calls: list[SpawnProcess] = []

    def stuck(process: SpawnProcess) -> None:
        calls.append(process)
        release.wait()

    monkeypatch.setattr(SpawnProcess, "start", stuck)
    monkeypatch.setattr(frames, "START_SECONDS", 0.5)
    end = 13.0
    try:
        out = tmp_path / "layer.mov"
        layer = frames.encode(STATEFUL, out, ffmpeg, "mov", end=end)
        assert _decoded(ffmpeg, out, layer) == list(frames.frames(layer, STATEFUL.painters(), end))
        assert "한 프로세스로 그립니다" in capsys.readouterr().err
        assert fresh_stall.is_set()
        frames.encode(STATEFUL, tmp_path / "again.mov", ffmpeg, "mov", end=end)
        assert len(calls) == 1
    finally:
        release.set()
        _join_starters()
    assert not multiprocessing.active_children()


def test_slow_parts_fall_back_once_and_are_tried_again(
    split: None,
    fresh_stall: threading.Event,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ffmpeg = _real_ffmpeg()
    start = SpawnProcess.start
    calls: list[SpawnProcess] = []

    def slow(process: SpawnProcess) -> None:
        calls.append(process)
        time.sleep(1.5)
        start(process)

    monkeypatch.setattr(SpawnProcess, "start", slow)
    monkeypatch.setattr(frames, "START_SECONDS", 0.3)
    end = 13.0
    out = tmp_path / "layer.mov"
    layer = frames.encode(STATEFUL, out, ffmpeg, "mov", end=end)
    _join_starters()
    # 늦은 시작 뒤 남은 구간은 띄우지 않고, 띄운 것은 정리한다.
    assert len(calls) == 1
    assert not multiprocessing.active_children()
    assert not fresh_stall.is_set()
    assert _decoded(ffmpeg, out, layer) == list(frames.frames(layer, STATEFUL.painters(), end))
    frames.encode(STATEFUL, tmp_path / "again.mov", ffmpeg, "mov", end=end)
    _join_starters()
    assert len(calls) == 2


def test_a_part_that_cannot_be_started_is_an_error(
    split: None,
    fresh_stall: threading.Event,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    def broken(process: SpawnProcess) -> None:
        raise RuntimeError("피클할 수 없음")

    monkeypatch.setattr(SpawnProcess, "start", broken)
    with pytest.raises(
        ValueError, match="^비주얼라이저 영상을 만들지 못했습니다: .*피클할 수 없음"
    ):
        frames.encode(STATEFUL, tmp_path / "out.mov", tmp_path / "ffmpeg", "mov", end=13.0)
    assert "한 프로세스로 그립니다" not in capsys.readouterr().err
    assert not fresh_stall.is_set()


def test_a_part_that_ends_before_starting_is_an_error(
    split: None,
    fresh_stall: threading.Event,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    start = SpawnProcess.start

    def dying(process: SpawnProcess) -> None:
        process._target = os._exit  # type: ignore[attr-defined]
        process._args = (3,)  # type: ignore[attr-defined]
        start(process)

    monkeypatch.setattr(SpawnProcess, "start", dying)
    began = time.monotonic()
    with pytest.raises(ValueError, match=f"^{frames.FAILED}.*종료 코드 3"):
        frames.encode(STATEFUL, tmp_path / "out.mov", tmp_path / "ffmpeg", "mov", end=13.0)
    assert time.monotonic() - began < frames.START_SECONDS
    assert not multiprocessing.active_children()


def test_a_part_started_after_cleanup_began_is_stopped_by_the_starter(
    split: None,
    fresh_stall: threading.Event,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ffmpeg = _real_ffmpeg()
    start = SpawnProcess.start
    launched: list[SpawnProcess] = []

    def late(process: SpawnProcess) -> None:
        # 기다리는 쪽이 정리를 끝낸 뒤에야 띄우기가 돌아오고, 뜬 프로세스는 취소를 보지 않는다.
        time.sleep(1.0)
        process._target = time.sleep  # type: ignore[attr-defined]
        process._args = (30,)  # type: ignore[attr-defined]
        start(process)
        launched.append(process)

    monkeypatch.setattr(SpawnProcess, "start", late)
    monkeypatch.setattr(frames, "START_SECONDS", 0.1)
    monkeypatch.setattr(frames, "TERMINATE_TIMEOUT", 0.3)
    try:
        frames.encode(STATEFUL, tmp_path / "layer.mov", ffmpeg, "mov", end=13.0)
        assert fresh_stall.is_set()
        _join_starters()
        assert len(launched) == 1
        assert not launched[0].is_alive()
    finally:
        for process in launched:
            process.kill()
            process.join(5)
    assert not multiprocessing.active_children()


def test_waiting_for_ffmpeg_to_finish_notices_cancel() -> None:
    command = [sys.executable, "-c", "import sys, time; sys.stdin.read(); time.sleep(20)"]
    began = time.monotonic()
    with pytest.raises(JobCancelled):
        frames._pipe(command, iter(()), Recorder(cancel_after=2))
    assert time.monotonic() - began < 5


def _sleeping_child(path: Path) -> tuple[str, ...]:
    """표준 입력을 읽지 않고 pid만 남기는 ffmpeg 자리. 구간 프로세스는 쓰기에서 막힌다."""
    script = f"import os, time; open({str(path)!r}, 'w').write(str(os.getpid())); time.sleep(60)"
    return (sys.executable, "-c", script)


@pytest.mark.skipif(os.name == "nt", reason="SIGTERM으로 끝내라고 하는 것은 POSIX만이다")
def test_a_part_stopped_by_force_still_ends_its_ffmpeg(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    marker = tmp_path / "child.pid"
    part = frames._Part(STATEFUL, STATEFUL.layer(), 0, 300, _sleeping_child(marker))
    context = multiprocessing.get_context("spawn")
    cancel = context.Event()
    started = context.Array("b", 1)
    done = context.Array("q", 1)
    failures: multiprocessing.Queue[str] = context.Queue()
    process = context.Process(
        target=frames._render_part, args=(part, 0, cancel, started, done, failures), daemon=True
    )
    process.start()
    child = None
    try:
        deadline = time.monotonic() + 30
        while child is None and time.monotonic() < deadline:
            text = marker.read_text() if marker.exists() else ""
            child = int(text) if text else None
            time.sleep(0.05)
        assert child is not None
        cancel.set()
        monkeypatch.setattr(frames, "TERMINATE_TIMEOUT", 1)
        frames._stop([process])
        assert not process.is_alive()
        with pytest.raises(ProcessLookupError):
            os.kill(child, 0)
    finally:
        if process.is_alive():
            process.kill()
        if child is not None:
            with suppress(ProcessLookupError):
                os.kill(child, signal.SIGKILL)
        failures.close()


def test_stop_ends_processes_that_ignore_terminate_together(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    context = multiprocessing.get_context("spawn")
    processes = [context.Process(target=_ignore_terminate_and_sleep, daemon=True) for _ in range(3)]
    for process in processes:
        process.start()
    time.sleep(1.5)
    monkeypatch.setattr(frames, "TERMINATE_TIMEOUT", 0.5)
    began = time.monotonic()
    frames._stop(processes)
    assert not any(process.is_alive() for process in processes)
    assert time.monotonic() - began < 0.5 * 3 + 1


def _ignore_terminate_and_sleep() -> None:
    if os.name != "nt":
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
    time.sleep(30)
