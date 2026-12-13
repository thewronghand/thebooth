"""ASS와 MR 오디오를 ffmpeg로 MP4에 렌더한다."""

from __future__ import annotations

import math
import os
import queue
import shutil
import subprocess
import tempfile
import threading
import time
from contextlib import suppress
from pathlib import Path
from typing import IO, TYPE_CHECKING, Protocol, TextIO, cast

from pedalboard.io import AudioFile

from thebooth import output as output_files
from thebooth import tools
from thebooth.progress import NullProgress, Progress, SpanProgress
from thebooth.video_options import (
    DEFAULT_RESOLUTION,
    VIDEO_FORMAT_WHITELIST,
    Resolution,
    dimensions,
    validate_background,
)

if TYPE_CHECKING:
    from thebooth.visualizer.frames import Overlay

RENDER_MESSAGE = "가사 영상 렌더 중..."
OVERLAY_FILE = "visualizer.mov"
RENDER_TIMEOUT = 2 * 60 * 60
TERMINATE_TIMEOUT = 3
EXIT_GRACE = 1.0  # 레이어가 막혔을 때 ffmpeg 종료 결과를 기다리는 시간
RENDER_UNITS = 1000
LAYER_UNITS = 400  # 비주얼라이저가 있을 때 레이어 그리기 몫(나머지는 최종 인코딩)


class LiveLayer(Protocol):
    """앱이 그려 보내는 비주얼라이저 레이어. ffmpeg 표준 입력으로 프레임을 받는다."""

    size: tuple[int, int]
    offset: tuple[int, int]
    fps: int
    duration: float

    def attach(self, stdin: IO[bytes]) -> None: ...

    def check(self) -> None: ...

    def check_complete(self) -> None: ...


class RenderError(ValueError):
    def __init__(self, code: int, detail: str) -> None:
        self.code = code
        super().__init__("ffmpeg 렌더 실패: " + detail)


def audio_duration(audio: Path, *, progress: Progress | None = None) -> float:
    try:
        with AudioFile(str(audio)) as source:
            samplerate = source.samplerate
            if getattr(source, "exact_duration_known", True):
                frames = source.frames
            else:
                frames = 0
                while True:
                    if progress is not None:
                        progress.check_cancelled()
                    count = source.read(65536).shape[1]
                    if count == 0:
                        break
                    frames += count
    except (OSError, RuntimeError, ValueError) as exc:
        raise ValueError("오디오 길이를 확인할 수 없습니다.") from exc
    if frames <= 0 or samplerate <= 0:
        raise ValueError("오디오 길이를 확인할 수 없습니다.")
    return float(frames / samplerate)


def _run_ffmpeg(
    command: list[str],
    work: str,
    reporter: Progress,
    duration: float | None,
    live: LiveLayer | None = None,
) -> None:
    """파이프를 별도 스레드에서 읽어 출력이 없어도 취소·시간 제한을 확인한다.

    `live`가 있으면 표준 입력을 열어 넘기고, 기다리는 동안 그 레이어가 멈췄는지도 확인한다.
    """
    lines: queue.Queue[str | None] = queue.Queue()
    reporter.check_cancelled()
    with tempfile.TemporaryFile(mode="w+t", encoding="utf-8", errors="replace") as errors:
        process = subprocess.Popen(
            command,
            cwd=work,
            stdin=subprocess.PIPE if live is not None else subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=errors,
            env={
                key: value for key, value in os.environ.items() if key.upper() != "THEBOOTH_TOKEN"
            },
            text=True,
            encoding="utf-8",
            errors="replace",
            shell=False,
            creationflags=(
                subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0  # type: ignore[attr-defined]
            ),
        )
        assert process.stdout is not None
        if live is not None:
            assert process.stdin is not None
            live.attach(cast(TextIO, process.stdin).buffer)

        def read_progress() -> None:
            try:
                assert process.stdout is not None
                for line in process.stdout:
                    lines.put(line)
            finally:
                lines.put(None)

        def raise_if_failed() -> None:
            if process.returncode:
                errors.seek(0)
                raise RenderError(process.returncode, "\n".join(errors.read().splitlines()[-5:]))

        def check_live() -> None:
            if live is None:
                return
            try:
                live.check()
            except ValueError:
                # 레이어가 막힌 이유가 ffmpeg 오류 종료라면 그 오류를 알린다.
                with suppress(subprocess.TimeoutExpired):
                    process.wait(timeout=EXIT_GRACE)
                raise_if_failed()
                raise

        reader = threading.Thread(target=read_progress, daemon=True)
        reader.start()
        deadline = time.monotonic() + RENDER_TIMEOUT
        total = int(duration * 1_000_000) if duration is not None and duration > 0 else None
        determinate = False
        try:
            while True:
                reporter.check_cancelled()
                check_live()
                if time.monotonic() >= deadline:
                    raise ValueError("ffmpeg 렌더가 2시간을 초과했습니다.")
                try:
                    line = lines.get(timeout=0.1)
                except queue.Empty:
                    continue
                if line is None:
                    break
                name, sep, value = line.strip().partition("=")
                if name != "out_time_us" or not sep or total is None:
                    continue
                try:
                    done = int(value)
                except ValueError:
                    if determinate:
                        reporter.stage("render")
                        determinate = False
                    total = None
                    continue
                if done < 0:
                    continue
                if not determinate:
                    reporter.stage("render", total)
                    determinate = True
                reporter.advance(min(done, total))
            while process.poll() is None:
                reporter.check_cancelled()
                check_live()
                if time.monotonic() >= deadline:
                    raise ValueError("ffmpeg 렌더가 2시간을 초과했습니다.")
                time.sleep(0.1)
            reporter.check_cancelled()
            raise_if_failed()
            if live is not None:
                live.check_complete()
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=TERMINATE_TIMEOUT)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
            reader.join(timeout=1)
            process.stdout.close()


def render(
    ass: Path | None,
    audio: Path,
    output: Path,
    ffmpeg: Path,
    *,
    progress: Progress | None = None,
    background: Path | None = None,
    source_video: Path | None = None,
    resolution: Resolution = DEFAULT_RESOLUTION,
    overlay: Overlay | None = None,
    live: LiveLayer | None = None,
) -> None:
    """`overlay`(비주얼라이저)는 배경 위, 자막 아래에 겹친다.

    `live`는 앱이 그려 보내는 비주얼라이저 레이어다. `overlay`와 함께 줄 수 없다.
    """
    if overlay is not None and live is not None:
        raise ValueError("비주얼라이저 레이어는 하나만 줄 수 있습니다.")
    width, height = dimensions(resolution)
    if background is not None and source_video is not None:
        raise ValueError("배경 이미지와 원본 영상은 함께 지정할 수 없습니다.")
    if background is not None:
        validate_background(background)
        background = background.resolve()
    if source_video is not None:
        if not source_video.is_file():
            raise ValueError("원본 영상 파일이 없습니다.")
        source_video = source_video.resolve()
    if output.suffix.lower() != ".mp4":
        raise ValueError("영상 출력은 .mp4만 지원합니다.")
    ass = ass.resolve() if ass is not None else None
    audio, output, ffmpeg = (path.resolve() for path in (audio, output, ffmpeg))
    if output == background:
        raise ValueError("영상 출력 경로가 배경 이미지와 같습니다.")
    if output == source_video:
        raise ValueError("영상 출력 경로가 원본 영상과 같습니다.")
    if output in (ass, audio):
        raise ValueError("영상 출력 경로가 ASS 또는 오디오 입력과 같습니다.")
    reporter = progress if progress is not None else NullProgress()
    reporter.check_cancelled()
    reporter.stage("render")
    reporter.message(RENDER_MESSAGE)
    duration = live.duration if live is not None else audio_duration(audio, progress=reporter)
    output.parent.mkdir(parents=True, exist_ok=True)
    tmp = output_files.temporary_file(output.parent, ".mp4")
    try:
        with tempfile.TemporaryDirectory(prefix="thebooth-ass-") as work:
            if ass is not None:
                shutil.copyfile(ass, Path(work) / "subtitle.ass")
            encoding: Progress = reporter
            placement: tuple[int, int] | None = None
            if overlay is not None:
                reporter.stage("render", RENDER_UNITS)
                drawing = SpanProgress(reporter, 0, LAYER_UNITS)
                encoding = SpanProgress(reporter, LAYER_UNITS, RENDER_UNITS - LAYER_UNITS)
                placement = _write_overlay(
                    overlay, Path(work) / OVERLAY_FILE, ffmpeg, duration, drawing
                )
            layer_input = ["-i", OVERLAY_FILE]
            if live is not None:
                placement = live.offset
                width_px, height_px = live.size
                layer_input = [
                    "-f",
                    "rawvideo",
                    "-pix_fmt",
                    "rgba",
                    "-s",
                    f"{width_px}x{height_px}",
                    "-r",
                    str(live.fps),
                    "-i",
                    "pipe:0",
                ]
            video_input = (
                ["-f", "lavfi", "-i", f"color=c=0x101418:s={width}x{height}:r=30:d={duration:.12f}"]
                if background is None
                else [
                    "-f",
                    "image2",
                    "-framerate",
                    "30",
                    "-pattern_type",
                    "none",
                    "-i",
                    str(background),
                ]
            )
            still = (
                None
                if background is None
                else (
                    f"scale={width}:{height}:force_original_aspect_ratio=increase:out_range=tv,"
                    f"crop={width}:{height},setsar=1,format=yuv420p,"
                    f"loop=loop={max(0, math.ceil(math.nextafter(duration * 30, -math.inf)) - 1)}:"
                    "size=1:start=0"
                )
            )
            subtitle = "ass=subtitle.ass" if ass is not None else None
            filters = ",".join(step for step in (still, subtitle) if step) or "null"
            command = [
                str(ffmpeg),
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                *video_input,
                "-i",
                str(audio),
                "-vf",
                filters,
                "-map",
                "0:v",
                "-map",
                "1:a",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "20",
                "-pix_fmt",
                "yuv420p",
                *(["-color_range", "tv"] if background is not None else []),
                "-profile:v",
                "high",
                "-level",
                "4.0",
                "-c:a",
                "aac",
                "-b:a",
                "256k",
                "-ar",
                "44100",
                "-movflags",
                "+faststart",
                "-progress",
                "pipe:1",
                str(tmp),
            ]
            if source_video is not None:
                frames = math.ceil(math.nextafter(duration * 30, -math.inf))
                video_filter = (
                    f"[0:V:0]fps=30:start_time=0,"
                    "scale=iw*sar:ih,setsar=1,"
                    f"scale={width}:{height}:force_original_aspect_ratio=increase:out_range=tv,"
                    f"crop={width}:{height},setsar=1,format=yuv420p,"
                    f"tpad=stop_mode=clone:stop=-1,trim=end_frame={frames}"
                )
                video_filter += _layers(placement, subtitle)
                command = [
                    str(ffmpeg),
                    "-nostdin",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-y",
                    "-format_whitelist",
                    VIDEO_FORMAT_WHITELIST,
                    "-protocol_whitelist",
                    "file,pipe",
                    "-i",
                    str(source_video),
                    "-i",
                    str(audio),
                    "-filter_complex",
                    video_filter,
                    "-map",
                    "[v]",
                    "-map",
                    "1:a:0",
                    "-map_metadata",
                    "-1",
                    "-map_chapters",
                    "-1",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-crf",
                    "20",
                    "-pix_fmt",
                    "yuv420p",
                    "-color_range",
                    "tv",
                    "-profile:v",
                    "high",
                    "-level",
                    "4.0",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "256k",
                    "-ar",
                    "44100",
                    "-movflags",
                    "+faststart",
                    "-progress",
                    "pipe:1",
                    str(tmp),
                ]
            if placement is not None:
                command = _with_overlay(command, still or "null", placement, subtitle, layer_input)
            if live is not None:
                command.remove("-nostdin")
            _run_ffmpeg(command, work, encoding, duration, live)
        reporter.check_cancelled()
        os.replace(tmp, output)
    finally:
        tmp.unlink(missing_ok=True)


def _write_overlay(
    overlay: Overlay, path: Path, ffmpeg: Path, duration: float, reporter: Progress
) -> tuple[int, int]:
    """비주얼라이저 레이어를 무손실 알파 영상으로 만들고 놓을 자리(px)를 돌려준다."""
    from thebooth.visualizer import frames

    layer = frames.encode(overlay, path, ffmpeg, "mov", end=duration, progress=reporter)
    return layer.offset


def _layers(placement: tuple[int, int] | None, subtitle: str | None) -> str:
    """배경 다음에 이어 붙일 필터: 비주얼라이저 레이어(세 번째 입력), 그 위에 자막."""
    steps = ""
    if placement is not None:
        x, y = placement
        steps = f"[base];[base][2:v]overlay=x={x}:y={y}:eof_action=pass"
    if subtitle is not None:
        steps += "," + subtitle
    return steps + "[v]"


def _with_overlay(
    command: list[str],
    background: str,
    placement: tuple[int, int],
    subtitle: str | None,
    layer_input: list[str],
) -> list[str]:
    """레이어 입력(세 번째)을 더하고, 단색·이미지 배경이면 -vf를 -filter_complex로 바꾼다."""
    audio = command.index("-i", command.index("-i") + 1)
    command = [*command[: audio + 2], *layer_input, *command[audio + 2 :]]
    if "-vf" in command:
        at = command.index("-vf")
        graph = f"[0:v]{background}" + _layers(placement, subtitle)
        command[at : at + 2] = ["-filter_complex", graph]
        command[command.index("0:v")] = "[v]"
    return command


def render_with_installed_tool(
    ass: Path,
    audio: Path,
    output: Path,
    models_root: Path,
    *,
    progress: Progress | None = None,
    background: Path | None = None,
    source_video: Path | None = None,
    resolution: Resolution = DEFAULT_RESOLUTION,
) -> None:
    ffmpeg = tools.ffmpeg_path(models_root)
    tools.check_ass(ffmpeg)
    render(
        ass,
        audio,
        output,
        ffmpeg,
        progress=progress,
        background=background,
        source_video=source_video,
        resolution=resolution,
    )
