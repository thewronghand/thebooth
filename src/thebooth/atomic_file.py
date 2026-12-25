"""중간에 끊겨도 옛 내용이나 새 내용 중 하나만 남게 글을 저장한다."""

from __future__ import annotations

import os
import tempfile
from pathlib import Path


def write_text(path: Path, value: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent, suffix=".tmp", delete=False
        ) as fp:
            tmp = Path(fp.name)
            fp.write(value)
            fp.flush()
            os.fsync(fp.fileno())
        os.replace(tmp, path)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)
