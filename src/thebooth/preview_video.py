"""원본 영상의 로컬 편집용 사본."""

from __future__ import annotations

import json
import math
import os
import tempfile
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any

from thebooth import cache, tools, video
from thebooth.progress import Progress
from thebooth.video_options import VIDEO_FORMAT_WHITELIST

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


def identity(folder: Path, song: Song) -> dict[str, Any]:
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
    duration = video._audio_duration(library.source_audio_path(song), progress=reporter)
    frames = math.ceil(math.nextafter(duration * 30, -math.inf))
    directory = folder / "preview"
    directory.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix=".video-", suffix=".mp4", dir=directory)
    os.close(fd)
    temporary = Path(name)
    metadata: Path | None = None
    try:
        filters = (
            f"[0:V:0]fps=30:start_time=0,scale=iw*sar:ih,setsar=1,"
            f"scale=-2:540,setsar=1,format=yuv420p,tpad=stop_mode=clone:stop=-1,"
            f"trim=end_frame={frames}[v]"
        )
        command = [
            str(ffmpeg),
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-format_whitelist",
            VIDEO_FORMAT_WHITELIST,
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            str(source.resolve()),
            "-filter_complex",
            filters,
            "-map",
            "[v]",
            "-map_metadata",
            "-1",
            "-map_chapters",
            "-1",
            "-an",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "20",
            "-pix_fmt",
            "yuv420p",
            "-g",
            "30",
            "-keyint_min",
            "30",
            "-sc_threshold",
            "0",
            "-movflags",
            "+faststart",
            "-progress",
            "pipe:1",
            str(temporary),
        ]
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
