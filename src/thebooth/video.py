"""ASS와 MR 오디오를 ffmpeg로 MP4에 렌더한다."""

import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from thebooth import output as output_files
from thebooth import tools


def render(ass: Path, audio: Path, output: Path, ffmpeg: Path) -> None:
    if output.suffix.lower() != ".mp4":
        raise ValueError("영상 출력은 .mp4만 지원합니다.")
    ass, audio, output, ffmpeg = (path.resolve() for path in (ass, audio, output, ffmpeg))
    if output in (ass, audio):
        raise ValueError("영상 출력 경로가 ASS 또는 오디오 입력과 같습니다.")
    output.parent.mkdir(parents=True, exist_ok=True)
    tmp = output_files.temporary_file(output.parent, ".mp4")
    try:
        # 안전한 고정 파일명만 필터에 전달한다. 드라이브 문자와 경로 이스케이프를 피한다.
        with tempfile.TemporaryDirectory(prefix="thebooth-ass-") as work:
            shutil.copyfile(ass, Path(work) / "subtitle.ass")
            command = [
                str(ffmpeg),
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=0x101418:s=1280x720:r=30",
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
                "-shortest",
                str(tmp),
            ]
            try:
                result = subprocess.run(
                    command,
                    cwd=work,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    check=False,
                    shell=False,
                    timeout=2 * 60 * 60,
                )
            except subprocess.TimeoutExpired as e:
                raise ValueError("ffmpeg 렌더가 2시간을 초과했습니다.") from e
        if result.returncode:
            raise ValueError("ffmpeg 렌더 실패: " + "\n".join(result.stderr.splitlines()[-5:]))
        os.replace(tmp, output)
    finally:
        tmp.unlink(missing_ok=True)


def render_with_installed_tool(ass: Path, audio: Path, output: Path, models_root: Path) -> None:
    ffmpeg = tools.ffmpeg_path(models_root)
    tools.check_ass(ffmpeg)
    render(ass, audio, output, ffmpeg)
