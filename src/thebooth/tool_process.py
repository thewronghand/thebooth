"""외부 도구(ffmpeg)를 하위 프로세스로 띄울 때 함께 쓰는 설정."""

import os
import subprocess


def environment() -> dict[str, str]:
    """앱과 연결하는 토큰을 뺀 환경 변수."""
    return {key: value for key, value in os.environ.items() if key.upper() != "THEBOOTH_TOKEN"}


def creation_flags() -> int:
    """Windows에서 콘솔 창을 띄우지 않는 플래그."""
    return subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0  # type: ignore[attr-defined]
