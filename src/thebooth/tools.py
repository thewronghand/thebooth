"""manifest에 설치된 도구 또는 사용자가 명시한 실행 파일만 사용한다."""

import os
import re
import subprocess
from pathlib import Path

from thebooth import models


def ffmpeg_install_message() -> str:
    """CLI에서 현재 플랫폼에 맞는 ffmpeg 설치 방법을 안내한다."""
    specs = [
        s
        for s in models.load_manifest()
        if s.arch == "ffmpeg" and s.purpose == "tool" and models.supports_platform(s)
    ]
    if specs:
        message = f"ffmpeg가 없습니다. 먼저 `thebooth models pull {specs[0].id}`를 실행하세요."
        if "THEBOOTH_FFMPEG" in os.environ:
            message += " THEBOOTH_FFMPEG 경로도 확인하세요."
        return message
    return (
        "이 플랫폼의 ffmpeg가 manifest에 없습니다. THEBOOTH_FFMPEG에 실행 파일 경로를 지정하세요."
    )


def ffmpeg_path(models_root: Path) -> Path:
    explicit = os.environ.get("THEBOOTH_FFMPEG")
    if explicit is not None:
        explicit = explicit.strip().strip("\"'").strip()
        if not explicit:
            raise models.ModelNotInstalledError(
                "THEBOOTH_FFMPEG에 ffmpeg 실행 파일 경로를 지정하세요."
            )
        path = Path(explicit).expanduser().resolve()
        if not path.is_file():
            raise models.ModelNotInstalledError(f"THEBOOTH_FFMPEG 실행 파일이 없습니다: {path}")
        return path
    specs = [
        s
        for s in models.load_manifest()
        if s.arch == "ffmpeg" and s.purpose == "tool" and models.supports_platform(s)
    ]
    for spec in specs:
        if models.is_installed(spec, models_root):
            for file in spec.files:
                if file.extract is not None:
                    return (models.model_path(spec, models_root) / file.extract.name).resolve()
    if specs:
        raise models.ModelNotInstalledError(
            f"ffmpeg가 없습니다. 먼저 `thebooth models pull {specs[0].id}`를 실행하세요."
        )
    raise models.ModelNotInstalledError(
        "이 플랫폼의 ffmpeg가 manifest에 없습니다. THEBOOTH_FFMPEG에 실행 파일 경로를 지정하세요."
    )


def check_ass(ffmpeg: Path) -> None:
    try:
        result = subprocess.run(
            [str(ffmpeg), "-nostdin", "-hide_banner", "-filters"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
            shell=False,
            stdin=subprocess.DEVNULL,
            env={
                key: value for key, value in os.environ.items() if key.upper() != "THEBOOTH_TOKEN"
            },
            timeout=30,
            creationflags=(
                subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0  # type: ignore[attr-defined]
            ),
        )
    except subprocess.TimeoutExpired as e:
        raise ValueError("ffmpeg 필터 확인이 30초를 초과했습니다.") from e
    if result.returncode != 0:
        raise ValueError(
            "ffmpeg 필터 목록을 확인하지 못했습니다: " + "\n".join(result.stderr.splitlines()[-5:])
        )
    if not re.search(r"^\s*[.A-Z]+\s+ass\s", result.stdout, re.MULTILINE):
        raise ValueError("ffmpeg에 ass 필터(libass)가 없습니다. libass가 포함된 빌드를 지정하세요.")
