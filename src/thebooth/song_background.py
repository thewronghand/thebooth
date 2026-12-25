"""곡의 배경 이미지를 넣고 지운다."""

from __future__ import annotations

import os
import shutil
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

from thebooth import models
from thebooth.song import Background, Song
from thebooth.video_options import (
    validate_background,
    validate_image_content,
    validate_image_signature,
)

if TYPE_CHECKING:
    from thebooth.library import Library


@dataclass(frozen=True)
class PreparedBackground:
    staged: Path
    filename: str
    original_name: str


@contextmanager
def prepare_background(lib: Library, source: Path) -> Iterator[PreparedBackground]:
    if not source.is_absolute():
        raise ValueError("배경 이미지 경로는 절대 경로여야 합니다.")
    validate_background(source)
    validate_image_signature(source)
    with tempfile.TemporaryDirectory(dir=lib.root, prefix=".background-") as work:
        staged = Path(work) / ("new" + source.suffix.lower())
        with source.open("rb") as src, staged.open("wb") as dst:
            shutil.copyfileobj(src, dst)
            dst.flush()
            os.fsync(dst.fileno())
        from thebooth import tools

        try:
            ffmpeg = tools.ffmpeg_path(lib.models_root)
        except models.ModelNotInstalledError:
            ffmpeg = None
        validate_image_content(staged, ffmpeg)
        yield PreparedBackground(staged, "background" + source.suffix.lower(), source.name)


def install_background(lib: Library, song_id: str, prepared: PreparedBackground) -> Song:
    """호출자는 작업 충돌 검사부터 파일·메타데이터 교체까지 락을 유지한다."""
    song = lib.read(song_id)
    folder = lib.folder(song_id)
    destination = folder / prepared.filename
    old = folder / song.background.filename if song.background else None
    backup = prepared.staged.parent / "old"
    if destination.exists():
        try:
            os.link(destination, backup)
        except OSError:
            # 하드 링크가 없는 파일 시스템에서도 실패 시 이전 파일을 복원한다.
            os.replace(destination, backup)
    try:
        os.replace(prepared.staged, destination)
        song.background = Background(
            filename=prepared.filename, original_name=prepared.original_name
        )
        lib.save(song)
    except BaseException:
        if backup.exists():
            os.replace(backup, destination)
        else:
            destination.unlink(missing_ok=True)
        raise
    if old is not None and old != destination:
        old.unlink(missing_ok=True)
    return song


def set_background(lib: Library, song_id: str, source: Path) -> Song:
    with lib.lock:
        lib.read(song_id)
    with lib.prepare_background(source) as prepared, lib.lock:
        return lib.install_background(song_id, prepared)


def delete_background(lib: Library, song_id: str) -> Song:
    with lib.lock:
        song = lib.read(song_id)
        old = lib.folder(song_id) / song.background.filename if song.background else None
        song.background = None
        if song.export_defaults is not None and song.export_defaults.background == "image":
            song.export_defaults.background = None
        lib.save(song)
        if old is not None:
            old.unlink(missing_ok=True)
        return song
