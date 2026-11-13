"""영상 출력 설정의 공통 검증과 좌표 변환."""

import os
import subprocess
from pathlib import Path
from typing import Literal

Resolution = Literal["1280x720", "1920x1080"]
DEFAULT_RESOLUTION: Resolution = "1280x720"
IMAGE_EXTENSIONS = frozenset({".jpg", ".jpeg", ".png", ".webp"})


def dimensions(resolution: Resolution) -> tuple[int, int]:
    if resolution == "1280x720":
        return 1280, 720
    if resolution == "1920x1080":
        return 1920, 1080
    raise ValueError("해상도는 1280x720 또는 1920x1080이어야 합니다.")


def scale(resolution: Resolution) -> float:
    return dimensions(resolution)[1] / 720


def coordinate(value: float, resolution: Resolution) -> int:
    """양수 좌표는 0.5를 올려 정수로 반올림한다."""
    return int(value * scale(resolution) + 0.5)


def validate_background(path: Path) -> None:
    if path.suffix.lower() not in IMAGE_EXTENSIONS:
        raise ValueError("배경 이미지는 jpg, jpeg, png, webp 파일만 지원합니다.")
    if not path.is_file():
        raise ValueError("배경 이미지 파일이 없습니다.")


def validate_image_signature(path: Path) -> None:
    """확장자와 파일 서명이 일치하는지 확인한다."""
    validate_background(path)
    with path.open("rb") as source:
        header = source.read(12)
    suffix = path.suffix.lower()
    valid = (
        (suffix in (".jpg", ".jpeg") and header.startswith(b"\xff\xd8\xff"))
        or (suffix == ".png" and header.startswith(b"\x89PNG\r\n\x1a\n"))
        or (suffix == ".webp" and header[:4] == b"RIFF" and header[8:12] == b"WEBP")
    )
    if not valid:
        raise ValueError("배경 이미지 파일을 읽을 수 없습니다. 올바른 이미지 파일을 선택해 주세요.")


def validate_image_content(path: Path, ffmpeg: Path | None) -> None:
    """확장자에 맞는 서명 확인 후 도구가 있으면 한 프레임을 실제 디코딩한다."""
    validate_image_signature(path)
    if ffmpeg is None:
        return
    try:
        result = subprocess.run(
            [
                str(ffmpeg),
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-xerror",
                "-protocol_whitelist",
                "file,pipe",
                "-f",
                "image2",
                "-pattern_type",
                "none",
                "-i",
                str(path),
                "-map",
                "0:v:0",
                "-frames:v",
                "1",
                "-f",
                "null",
                "-",
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env={
                key: value for key, value in os.environ.items() if key.upper() != "THEBOOTH_TOKEN"
            },
            timeout=30,
            check=False,
            creationflags=(subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0),  # type: ignore[attr-defined]
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise ValueError("배경 이미지를 확인하지 못했습니다.") from exc
    if result.returncode:
        raise ValueError("배경 이미지 파일을 읽을 수 없습니다. 올바른 이미지 파일을 선택해 주세요.")


def alpha(opacity: int) -> int:
    if type(opacity) is not int or not 10 <= opacity <= 100:
        raise ValueError("박스 불투명도는 10~100 사이의 정수여야 합니다.")
    # ASS 알파는 0이 불투명. 0.5는 올림한다.
    return (255 * (100 - opacity) + 50) // 100
