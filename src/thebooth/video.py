"""ASS와 MR 오디오를 ffmpeg로 MP4에 렌더한다."""

import os
import queue
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from pedalboard.io import AudioFile

from thebooth import output as output_files
from thebooth import tools
from thebooth.progress import NullProgress, Progress

RENDER_MESSAGE = "가사 영상 렌더 중..."
RENDER_TIMEOUT = 2 * 60 * 60
TERMINATE_TIMEOUT = 3


class RenderError(ValueError):
    def __init__(self, code: int, detail: str) -> None:
        self.code = code
        super().__init__("ffmpeg 렌더 실패: " + detail)


def _audio_duration(audio: Path, *, progress: Progress | None = None) -> float:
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


def _run_ffmpeg(command: list[str], work: str, reporter: Progress, duration: float | None) -> None:
    """파이프를 별도 스레드에서 읽어 출력이 없어도 취소·시간 제한을 확인한다."""
    lines: queue.Queue[str | None] = queue.Queue()
    reporter.check_cancelled()
    with tempfile.TemporaryFile(mode="w+t", encoding="utf-8", errors="replace") as errors:
        process = subprocess.Popen(
            command,
            cwd=work,
            stdin=subprocess.DEVNULL,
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

        def read_progress() -> None:
            try:
                assert process.stdout is not None
                for line in process.stdout:
                    lines.put(line)
            finally:
                lines.put(None)

        reader = threading.Thread(target=read_progress, daemon=True)
        reader.start()
        deadline = time.monotonic() + RENDER_TIMEOUT
        total = int(duration * 1_000_000) if duration is not None and duration > 0 else None
        determinate = False
        try:
            while True:
                reporter.check_cancelled()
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
                if time.monotonic() >= deadline:
                    raise ValueError("ffmpeg 렌더가 2시간을 초과했습니다.")
                time.sleep(0.1)
            reporter.check_cancelled()
            if process.returncode:
                errors.seek(0)
                raise RenderError(process.returncode, "\n".join(errors.read().splitlines()[-5:]))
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
    ass: Path,
    audio: Path,
    output: Path,
    ffmpeg: Path,
    *,
    progress: Progress | None = None,
) -> None:
    if output.suffix.lower() != ".mp4":
        raise ValueError("영상 출력은 .mp4만 지원합니다.")
    ass, audio, output, ffmpeg = (path.resolve() for path in (ass, audio, output, ffmpeg))
    if output in (ass, audio):
        raise ValueError("영상 출력 경로가 ASS 또는 오디오 입력과 같습니다.")
    reporter = progress if progress is not None else NullProgress()
    reporter.check_cancelled()
    reporter.stage("render")
    reporter.message(RENDER_MESSAGE)
    duration = _audio_duration(audio, progress=reporter)
    output.parent.mkdir(parents=True, exist_ok=True)
    tmp = output_files.temporary_file(output.parent, ".mp4")
    try:
        with tempfile.TemporaryDirectory(prefix="thebooth-ass-") as work:
            shutil.copyfile(ass, Path(work) / "subtitle.ass")
            command = [
                str(ffmpeg),
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                f"color=c=0x101418:s=1280x720:r=30:d={duration:.12f}",
                "-i",
                str(audio),
                "-vf",
                "ass=subtitle.ass",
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
            _run_ffmpeg(command, work, reporter, duration)
        reporter.check_cancelled()
        os.replace(tmp, output)
    finally:
        tmp.unlink(missing_ok=True)


def render_with_installed_tool(
    ass: Path, audio: Path, output: Path, models_root: Path, *, progress: Progress | None = None
) -> None:
    ffmpeg = tools.ffmpeg_path(models_root)
    tools.check_ass(ffmpeg)
    render(ass, audio, output, ffmpeg, progress=progress)
