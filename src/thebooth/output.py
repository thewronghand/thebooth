"""최종 출력용 임시 파일을 umask가 적용되는 일반 권한으로 만든다."""

import os
import secrets
from pathlib import Path


def temporary_file(directory: Path, suffix: str) -> Path:
    while True:
        path = directory / f".thebooth-{secrets.token_hex(12)}{suffix}"
        try:
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o666)
        except FileExistsError:
            continue
        os.close(fd)
        return path
