"""화면의 칸에 사진과 영상을 넣고 뺀다."""

from __future__ import annotations

import os
import shutil
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

from thebooth import cache, gif_timing, models, video
from thebooth.progress import NullProgress
from thebooth.screen_layout import MediaSlot
from thebooth.slot_media import (
    LANDSCAPE_SLOTS,
    VIDEO_SUFFIX,
    WRONG_SLOT,
    MediaKind,
    MediaScreen,
    SlotFiles,
    SlotMedia,
    discard_unused,
    media_filename,
)
from thebooth.video_command import CLIP_SECONDS, clip_command, gif_clip_command
from thebooth.video_options import (
    GIF_EXTENSION,
    GIF_FORMAT_WHITELIST,
    IMAGE_EXTENSIONS,
    MAX_IMAGE_BYTES,
    VIDEO_EXTENSIONS,
    VIDEO_FFMPEG_MISSING,
    VIDEO_UNREADABLE,
    has_picture,
    is_hdr,
    validate_image_content,
)

if TYPE_CHECKING:
    from thebooth.library import Library
    from thebooth.song import Song

WRONG_TYPE = (
    "칸에는 사진(jpg, jpeg, png, webp)과 영상(mp4, m4v, mov, mkv, webm), GIF만 넣을 수 있습니다."
)
IMAGE_UNREADABLE = "사진 파일을 읽을 수 없습니다. 올바른 사진 파일을 선택해 주세요."

GIF_UNREADABLE = "GIF 파일을 읽을 수 없습니다. 올바른 GIF 파일을 선택해 주세요."
GIF_FFMPEG_MISSING = "GIF를 쓰려면 먼저 환경 설정에서 ffmpeg를 받으세요."
IMAGE_TOO_LARGE = "사진 파일은 32MB까지 넣을 수 있습니다."


@dataclass(frozen=True)
class PreparedMedia:
    staged: Path
    slot: MediaSlot
    screen: MediaScreen
    media: SlotMedia


def _ffmpeg(lib: Library) -> Path | None:
    from thebooth import tools

    try:
        return tools.ffmpeg_path(lib.models_root)
    except models.ModelNotInstalledError:
        return None


def _stage_image(source: Path, staged: Path, ffmpeg: Path | None) -> None:
    if source.stat().st_size > MAX_IMAGE_BYTES:
        raise ValueError(IMAGE_TOO_LARGE)
    with source.open("rb") as src, staged.open("wb") as dst:
        shutil.copyfileobj(src, dst)
        dst.flush()
        os.fsync(dst.fileno())
    try:
        validate_image_content(staged, ffmpeg)
    except ValueError as exc:
        raise ValueError(IMAGE_UNREADABLE) from exc


def _stage_video(source: Path, staged: Path, ffmpeg: Path | None) -> None:
    if ffmpeg is None:
        raise ValueError(VIDEO_FFMPEG_MISSING)
    if not has_picture(source, ffmpeg):
        raise ValueError(VIDEO_UNREADABLE)
    command = clip_command(ffmpeg, source.resolve(), staged, hdr=is_hdr(source, ffmpeg))
    try:
        video._run_ffmpeg(command, str(staged.parent), NullProgress(), CLIP_SECONDS)
    except video.RenderError as exc:
        raise ValueError(VIDEO_UNREADABLE) from exc


def _stage_gif(source: Path, staged: Path, ffmpeg: Path | None) -> None:
    if ffmpeg is None:
        raise ValueError(GIF_FFMPEG_MISSING)
    try:
        with source.open("rb") as stream:
            timing = gif_timing.read(stream)
        if not has_picture(source, ffmpeg, GIF_FORMAT_WHITELIST):
            raise ValueError(GIF_UNREADABLE)
        command = gif_clip_command(ffmpeg, source.resolve(), staged, timing)
        video._run_ffmpeg(command, str(staged.parent), NullProgress(), CLIP_SECONDS)
    except ValueError as exc:
        raise ValueError(GIF_UNREADABLE) from exc


@contextmanager
def prepare(
    lib: Library, slot: MediaSlot, source: Path, screen: MediaScreen = "portrait"
) -> Iterator[PreparedMedia]:
    """넣을 파일을 검사하고 만든다. 오래 걸리므로 라이브러리 잠금 밖에서 부른다."""
    if screen == "landscape" and slot not in LANDSCAPE_SLOTS:
        raise ValueError(WRONG_SLOT)
    if not source.is_absolute():
        raise ValueError("파일 경로는 절대 경로여야 합니다.")
    suffix = source.suffix.lower()
    if suffix not in IMAGE_EXTENSIONS | VIDEO_EXTENSIONS | {GIF_EXTENSION}:
        raise ValueError(WRONG_TYPE)
    if not source.is_file():
        raise ValueError("칸에 넣을 파일이 없습니다.")
    kind: MediaKind = "image" if suffix in IMAGE_EXTENSIONS else "video"
    with tempfile.TemporaryDirectory(dir=lib.root, prefix=".slot-") as work:
        staged = Path(work) / ("new" + (suffix if kind == "image" else VIDEO_SUFFIX))
        stage = _stage_gif if suffix == GIF_EXTENSION else _stage_video
        (_stage_image if kind == "image" else stage)(source, staged, _ffmpeg(lib))
        filename = media_filename(slot, cache.file_sha256(staged), staged.suffix)
        media = SlotMedia(filename=filename, original_name=source.name, kind=kind)
        yield PreparedMedia(staged, slot, screen, media)


def _files(song: Song, screen: MediaScreen) -> SlotFiles:
    return song.slot_media if screen == "portrait" else song.landscape_media


def _record(song: Song, screen: MediaScreen, files: SlotFiles) -> None:
    if screen == "portrait":
        song.slot_media = files
    else:
        song.landscape_media = files


def install(lib: Library, song_id: str, prepared: PreparedMedia) -> Song:
    """호출자는 작업 충돌 검사부터 파일·메타데이터 교체까지 락을 유지한다."""
    song = lib.read(song_id)
    folder = lib.folder(song_id)
    target = folder / prepared.media.filename
    kept = target.name in {
        media.filename
        for files in (song.slot_media, song.landscape_media)
        for media in files.values()
    }
    # 윈도우에서는 재생 중인 파일을 바꿔 놓지 못하므로 같은 파일이면 그대로 둔다.
    if not target.is_file() or cache.file_sha256(target) != cache.file_sha256(prepared.staged):
        os.replace(prepared.staged, target)
    screen = prepared.screen
    _record(song, screen, {**_files(song, screen), prepared.slot: prepared.media})
    try:
        lib.save(song)
    except BaseException:
        if not kept:
            target.unlink(missing_ok=True)
        raise
    discard_unused(folder, song.slot_media, song.landscape_media)
    return song


def delete(lib: Library, song_id: str, slot: MediaSlot, screen: MediaScreen = "portrait") -> Song:
    """호출자가 락을 쥔다."""
    song = lib.read(song_id)
    files = _files(song, screen)
    if slot in files:
        _record(song, screen, {name: media for name, media in files.items() if name != slot})
        lib.save(song)
    discard_unused(lib.folder(song_id), song.slot_media, song.landscape_media)
    return song
