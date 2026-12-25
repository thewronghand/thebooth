"""강제 종료나 이전 버전이 곡 폴더에 남긴 파일을 지운다."""

from __future__ import annotations

import shutil
import time
from pathlib import Path

from thebooth.song import ID_RE

# 음원 바꾸기 임시 폴더 접두사(같은 접두사의 .source-audio-*.wav는 파일이라 구분된다)
SOURCE_TEMP_PREFIX = ".source-"


def sweep_source_temp(root: Path, max_age: float, now: float | None = None) -> int:
    """강제 종료로 곡 폴더에 남은 음원 바꾸기 임시 폴더(.source-*)를 지운다.

    다른 사이드카가 쓰는 중일 수 있어 max_age초보다 오래된 것만 지운다. 지운 개수를 돌려준다.
    """
    limit = (time.time() if now is None else now) - max_age
    removed = 0
    try:
        candidates = list(root.glob(f"*/{SOURCE_TEMP_PREFIX}*"))
    except OSError:
        return 0
    for path in candidates:
        try:
            if (
                ID_RE.fullmatch(path.parent.name)
                and path.is_dir()
                and not path.is_symlink()
                and path.stat().st_mtime < limit
            ):
                shutil.rmtree(path)
                removed += 1
        except OSError:
            continue
    return removed


def sweep_visualizer_previews(root: Path) -> int:
    """예전 버전이 곡 폴더에 남긴 비주얼라이저 미리보기 영상 폴더(preview/visualizer)를 지운다.

    지금은 앱 화면이 비주얼라이저를 직접 그려 이 영상을 쓰지 않는다. 지운 폴더 수를 돌려준다.
    """
    removed = 0
    try:
        candidates = list(root.glob("*/preview/visualizer"))
    except OSError:
        return 0
    for path in candidates:
        try:
            if (
                ID_RE.fullmatch(path.parent.parent.name)
                and path.is_dir()
                and path.resolve().is_relative_to(root.resolve())
                and not path.is_symlink()
            ):
                shutil.rmtree(path)
                removed += 1
        except OSError:
            continue
    return removed
