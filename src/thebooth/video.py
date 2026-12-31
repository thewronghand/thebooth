"""ASS와 MR 오디오를 ffmpeg로 MP4에 렌더한다."""

from __future__ import annotations

import os
import queue
import shutil
import subprocess
import tempfile
import threading
import time
from contextlib import suppress
from dataclasses import replace
from pathlib import Path
from typing import IO, TextIO, cast

from pedalboard.io import AudioFile

from thebooth import lyric_theme, tool_process, tools
from thebooth import output as output_files
from thebooth.progress import NullProgress, Progress
from thebooth.video_command import LiveLayer, render_command
from thebooth.video_options import (
    DEFAULT_BACKDROP,
    Backdrop,
    dimensions,
    names_color_matrix,
    validate_background,
)

RENDER_MESSAGE = "가사 영상 렌더 중..."
RENDER_TIMEOUT = 2 * 60 * 60
_FONTS = "fonts"  # 작업 폴더 안의 글꼴 폴더. 필터 문법에 걸리지 않게 상대 경로로 넘긴다.
TERMINATE_TIMEOUT = 3
EXIT_GRACE = 1.0  # 레이어가 막혔을 때 ffmpeg 종료 결과를 기다리는 시간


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


class _Encoder:
    """돌고 있는 ffmpeg. 출력은 별도 스레드에서 읽어 줄이 없어도 취소·시간 제한을 확인한다."""

    def __init__(
        self,
        process: subprocess.Popen[str],
        errors: IO[str],
        reporter: Progress,
        live: LiveLayer | None,
    ) -> None:
        self.process = process
        self.errors = errors
        self.reporter = reporter
        self.live = live
        self.lines: queue.Queue[str | None] = queue.Queue()
        self.reader = threading.Thread(target=self._read, daemon=True)
        self.reader.start()
        self.deadline = time.monotonic() + RENDER_TIMEOUT

    def _read(self) -> None:
        try:
            assert self.process.stdout is not None
            for line in self.process.stdout:
                self.lines.put(line)
        finally:
            self.lines.put(None)

    def _raise_if_failed(self) -> None:
        if self.process.returncode:
            self.errors.seek(0)
            detail = "\n".join(self.errors.read().splitlines()[-5:])
            raise RenderError(self.process.returncode, detail)

    def _check_live(self) -> None:
        if self.live is None:
            return
        try:
            self.live.check()
        except ValueError:
            # 레이어가 막힌 이유가 ffmpeg 오류 종료라면 그 오류를 알린다.
            with suppress(subprocess.TimeoutExpired):
                self.process.wait(timeout=EXIT_GRACE)
            self._raise_if_failed()
            raise

    def _check(self) -> None:
        self.reporter.check_cancelled()
        self._check_live()
        if time.monotonic() >= self.deadline:
            raise ValueError("ffmpeg 렌더가 2시간을 초과했습니다.")

    def _follow(self, total: int | None) -> None:
        """출력이 끝날 때까지 진행을 알린다. `total`은 마이크로초이고 모르면 None이다."""
        determinate = False
        while True:
            self._check()
            try:
                line = self.lines.get(timeout=0.1)
            except queue.Empty:
                continue
            if line is None:
                return
            name, sep, value = line.strip().partition("=")
            if name != "out_time_us" or not sep or total is None:
                continue
            try:
                done = int(value)
            except ValueError:
                if determinate:
                    self.reporter.stage("render")
                    determinate = False
                total = None
                continue
            if done < 0:
                continue
            if not determinate:
                self.reporter.stage("render", total)
                determinate = True
            self.reporter.advance(min(done, total))

    def wait(self, duration: float | None) -> None:
        self._follow(int(duration * 1_000_000) if duration is not None and duration > 0 else None)
        while self.process.poll() is None:
            self._check()
            time.sleep(0.1)
        self.reporter.check_cancelled()
        self._raise_if_failed()
        if self.live is not None:
            self.live.check_complete()

    def close(self) -> None:
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=TERMINATE_TIMEOUT)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
        self.reader.join(timeout=1)
        assert self.process.stdout is not None
        self.process.stdout.close()


def _run_ffmpeg(
    command: list[str],
    work: str,
    reporter: Progress,
    duration: float | None,
    live: LiveLayer | None = None,
) -> None:
    """`live`가 있으면 표준 입력을 열어 넘기고, 기다리는 동안 그 레이어가 멈췄는지도 확인한다."""
    reporter.check_cancelled()
    with tempfile.TemporaryFile(mode="w+t", encoding="utf-8", errors="replace") as errors:
        process = subprocess.Popen(
            command,
            cwd=work,
            stdin=subprocess.PIPE if live is not None else subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=errors,
            env=tool_process.environment(),
            text=True,
            encoding="utf-8",
            errors="replace",
            shell=False,
            creationflags=tool_process.creation_flags(),
        )
        assert process.stdout is not None
        if live is not None:
            assert process.stdin is not None
            live.attach(cast(TextIO, process.stdin).buffer)
        encoder = _Encoder(process, errors, reporter, live)
        try:
            encoder.wait(duration)
        finally:
            encoder.close()


def _checked_backdrop(backdrop: Backdrop, ffmpeg: Path) -> Backdrop:
    """절대 경로로 바꾸고, 흑백으로 바꿀 원본 영상의 색 정보를 확인한 배경."""
    dimensions(backdrop.resolution)
    image, source_video = backdrop.image, backdrop.source_video
    if image is not None and source_video is not None:
        raise ValueError("배경 이미지와 원본 영상은 함께 지정할 수 없습니다.")
    if image is not None:
        validate_background(image)
        image = image.resolve()
    if source_video is not None:
        if not source_video.is_file():
            raise ValueError("원본 영상 파일이 없습니다.")
        source_video = source_video.resolve()
    gray = backdrop.inset is not None and backdrop.inset.gray_contrast is not None
    luma_only = gray and source_video is not None and not names_color_matrix(source_video, ffmpeg)
    return replace(backdrop, image=image, source_video=source_video, luma_only=luma_only)


def _subtitle_filter(ass: Path | None, work: Path) -> str | None:
    """자막과 테마 글꼴을 작업 폴더에 복사하고, 그것을 읽는 필터를 돌려준다."""
    if ass is None:
        return None
    shutil.copyfile(ass, work / "subtitle.ass")
    if lyric_theme.copy_used(ass.read_text("utf-8-sig", "replace"), work / _FONTS):
        return f"ass=subtitle.ass:fontsdir={_FONTS}"
    return "ass=subtitle.ass"


def render(
    ass: Path | None,
    audio: Path,
    output: Path,
    ffmpeg: Path,
    backdrop: Backdrop = DEFAULT_BACKDROP,
    *,
    progress: Progress | None = None,
    live: LiveLayer | None = None,
) -> None:
    """`live`(앱이 그려 보내는 비주얼라이저 레이어)는 배경 위, 자막 아래에 겹친다."""
    backdrop = _checked_backdrop(backdrop, ffmpeg)
    if output.suffix.lower() != ".mp4":
        raise ValueError("영상 출력은 .mp4만 지원합니다.")
    ass = ass.resolve() if ass is not None else None
    audio, output, ffmpeg = (path.resolve() for path in (audio, output, ffmpeg))
    if output == backdrop.image:
        raise ValueError("영상 출력 경로가 배경 이미지와 같습니다.")
    if output == backdrop.source_video:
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
            subtitle = _subtitle_filter(ass, Path(work))
            command = render_command(ffmpeg, backdrop, audio, tmp, duration, subtitle, live)
            _run_ffmpeg(command, work, reporter, duration, live)
        reporter.check_cancelled()
        os.replace(tmp, output)
    finally:
        tmp.unlink(missing_ok=True)


def render_with_installed_tool(
    ass: Path,
    audio: Path,
    output: Path,
    models_root: Path,
    backdrop: Backdrop = DEFAULT_BACKDROP,
    *,
    progress: Progress | None = None,
) -> None:
    ffmpeg = tools.ffmpeg_path(models_root)
    tools.check_ass(ffmpeg)
    render(ass, audio, output, ffmpeg, backdrop, progress=progress)
