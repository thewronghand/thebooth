"""자막 파일 저장. 이미 있는 다른 내용은 백업으로 남긴다."""

from __future__ import annotations

import os
from datetime import datetime, timedelta
from pathlib import Path
from typing import TYPE_CHECKING

from thebooth import output
from thebooth.lyrics import LyricUnit
from thebooth.subtitle_look import DEFAULT_LOOK, SubtitleLook
from thebooth.subtitles.compose import CharTimes, generate_with_warnings

if TYPE_CHECKING:
    from thebooth.align import Alignment
    from thebooth.visualizer import Scene


def _backup(path: Path) -> Path:
    stamp = datetime.now().replace(microsecond=0)
    while True:
        candidate = path.with_name(f"{path.stem}.{stamp:%Y%m%d-%H%M%S}.ass.bak")
        try:
            fd = os.open(candidate, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            stamp += timedelta(seconds=1)
            continue
        os.close(fd)
        try:
            os.replace(path, candidate)
        except BaseException:
            candidate.unlink(missing_ok=True)
            raise
        return candidate


def write(
    path: Path,
    units: list[LyricUnit],
    alignment: Alignment,
    look: SubtitleLook = DEFAULT_LOOK,
    *,
    overrides: CharTimes | None = None,
    visualizer: Scene | None = None,
) -> tuple[Path | None, int]:
    content, overflow_count = generate_with_warnings(
        units, alignment, look, overrides=overrides, visualizer=visualizer
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file() and path.read_bytes() == content.encode("utf-8"):
        return None, overflow_count
    tmp = output.temporary_file(path.parent, ".ass")
    backup: Path | None = None
    try:
        tmp.write_text(content, encoding="utf-8", newline="\n")
        if path.exists():
            backup = _backup(path)
        try:
            os.replace(tmp, path)
        except BaseException:
            if backup is not None:
                os.replace(backup, path)
            raise
    finally:
        tmp.unlink(missing_ok=True)
    return backup, overflow_count
