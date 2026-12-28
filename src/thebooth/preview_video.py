"""원본 영상의 로컬 편집용 사본."""

from __future__ import annotations

import json
import os
import tempfile
import time
from pathlib import Path
from typing import TYPE_CHECKING

from thebooth import cache, tools, video
from thebooth.progress import Progress
from thebooth.video_command import proxy_command

if TYPE_CHECKING:
    from thebooth.library import Library, Song

VERSION = 1
REPLACE_ATTEMPTS = 5
REPLACE_DELAY_SECONDS = 0.1


def _replace(source: Path, target: Path, reporter: Progress) -> None:
    for attempt in range(REPLACE_ATTEMPTS):
        reporter.check_cancelled()
        try:
            os.replace(source, target)
            return
        except PermissionError as exc:
            if attempt == REPLACE_ATTEMPTS - 1:
                raise ValueError(
                    "미리보기 영상 파일을 교체하지 못했습니다. 다시 시도하세요."
                ) from exc
            time.sleep(REPLACE_DELAY_SECONDS)


def identity(folder: Path, song: Song) -> dict[str, str | int]:
    source = song.source
    if source is None:
        raise ValueError("음원이 없습니다.")
    stat = (folder / source.filename).stat()
    return {
        "version": VERSION,
        "sha256": source.sha256,
        "size": stat.st_size,
        "mtime_ns": stat.st_mtime_ns,
    }


def status(folder: Path, song: Song) -> str | None:
    if song.source is None or not song.source.video:
        return None
    target = folder / "preview" / "video.mp4"
    if not target.is_file():
        return "none"
    try:
        data = json.loads((folder / "preview" / "video.json").read_text(encoding="utf-8"))
        return "ready" if data == identity(folder, song) else "stale"
    except (OSError, ValueError):
        return "stale"


class _ProxyProgress:
    def __init__(self, outer: Progress) -> None:
        self.outer = outer

    def stage(self, name: str, total: int | None = None) -> None:
        self.outer.stage("proxy", total)

    def advance(self, done: int) -> None:
        self.outer.advance(done)

    def message(self, text: str) -> None:
        self.outer.message(text)

    def saved(self, name: str, path: Path) -> None:
        self.outer.saved(name, path)

    def check_cancelled(self) -> None:
        self.outer.check_cancelled()


def create(library: Library, song: Song, reporter: Progress) -> None:
    folder = library.folder(song.id)
    origin = song.source
    if origin is None or not origin.video:
        raise ValueError("영상 원본 곡에서만 미리보기 영상을 만들 수 있습니다.")
    source = folder / origin.filename
    before = identity(folder, song)
    if before["size"] != origin.size or cache.file_sha256(source) != origin.sha256:
        raise ValueError("보관된 원본 영상이 변경되었습니다.")
    ffmpeg = tools.ffmpeg_path(library.models_root)
    duration = video.audio_duration(library.source_audio_path(song), progress=reporter)
    directory = folder / "preview"
    directory.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix=".video-", suffix=".mp4", dir=directory)
    os.close(fd)
    temporary = Path(name)
    metadata: Path | None = None
    try:
        command = proxy_command(ffmpeg, source.resolve(), temporary, duration)
        reporter.stage("proxy")
        reporter.message("미리보기 영상 만드는 중")
        video._run_ffmpeg(command, str(directory), _ProxyProgress(reporter), duration)
        reporter.check_cancelled()
        if identity(folder, song) != before:
            raise ValueError("사본을 만드는 동안 원본 영상이 변경되었습니다.")
        fd, name = tempfile.mkstemp(prefix=".video-", suffix=".json", dir=directory)
        metadata = Path(name)
        with os.fdopen(fd, "w", encoding="utf-8") as output:
            json.dump(before, output)
        _replace(temporary, directory / "video.mp4", reporter)
        _replace(metadata, directory / "video.json", reporter)
    finally:
        temporary.unlink(missing_ok=True)
        if metadata is not None:
            metadata.unlink(missing_ok=True)
