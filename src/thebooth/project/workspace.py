"""작업 공간을 프로젝트 파일로 저장하고 저장 안 된 변경을 알아낸다."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import TypedDict

from thebooth import write_access
from thebooth.atomic_file import write_text
from thebooth.library import Library
from thebooth.project.file import SMALL_FILES, build_payload, check_path, digest_of, digests_of
from thebooth.song import ProjectLink, Song

# 작업 공간 폴더 → (파일 상태 키, 내용 해시들). song_detail마다 전체를 다시 읽지 않게 한다.
_digest_cache: dict[Path, tuple[tuple[object, ...], tuple[str, ...]]] = {}


def _stat_key(path: Path, *, follow: bool) -> tuple[object, ...] | None:
    try:
        info = path.stat() if follow else path.lstat()
    except OSError:
        return None
    return (info.st_mode, info.st_size, info.st_mtime_ns, info.st_ino)


def workspace_digests(lib: Library, song: Song) -> tuple[str, ...]:
    """작업 공간 내용 해시들. song.json과 담는 파일의 크기·mtime이 같으면 캐시를 쓴다."""
    folder = lib.folder(song.id)
    key: tuple[object, ...] = (
        song.model_dump_json(),
        tuple(_stat_key(folder / name, follow=False) for name in SMALL_FILES),
        _stat_key(folder / song.background.filename, follow=True)
        if song.background is not None
        else None,
        tuple(
            _stat_key(folder / media.filename, follow=True)
            for media in (*song.slot_media.values(), *song.landscape_media.values())
        ),
    )
    cached = _digest_cache.get(folder)
    if cached is not None and cached[0] == key:
        return cached[1]
    digests = digests_of(build_payload(lib, song, embed_background=False))
    _digest_cache[folder] = (key, digests)
    return digests


class ProjectState(TypedDict):
    id: str | None
    path: str | None
    dirty: bool


def state(lib: Library, song: Song) -> ProjectState:
    """편집기에 보여 줄 프로젝트 상태(파일 위치·저장 안 된 변경)."""
    link = song.project
    if link is None:
        return {"id": None, "path": None, "dirty": True}
    try:
        dirty = link.saved_digest not in workspace_digests(lib, song)
    except (OSError, ValueError):
        dirty = True
    return {"id": link.id, "path": link.path, "dirty": dirty}


def save(lib: Library, song_id: str, path: Path) -> Song:
    """작업 공간을 프로젝트 파일로 저장한다. 다른 파일로 저장하면 새 프로젝트가 된다.

    곡 기록(project 링크)은 .booth 쓰기가 성공한 뒤에만 한 번 저장한다. 실패하면 곡 기록은
    이전 그대로다(링크 없는 이전 곡이 저장에 실패해도 이전 곡 목록에서 빠지지 않게).
    """
    check_path(path)
    if not path.parent.is_dir():
        raise ValueError("저장할 폴더가 없습니다.")
    with lib.lock:
        song = lib.read(song_id)
        link = song.project
        if link is None or (link.path is not None and Path(link.path) != path):
            # 처음 저장하거나 다른 이름으로 저장: 새 프로젝트(원래 파일은 원래 프로젝트로 남긴다)
            link = ProjectLink(id=uuid.uuid4().hex)
        # payload에는 project id만 쓴다. 디스크의 곡 기록은 아래 lib.save 전까지 바뀌지 않는다.
        song.project = ProjectLink(id=link.id)
        payload = build_payload(lib, song)
        digest = digest_of(payload)
        payload["saved_at"] = datetime.now(UTC).isoformat()
        with write_access.guard(path.parent):
            write_text(path, json.dumps(payload, ensure_ascii=False, indent=2))
        song.project = ProjectLink(id=link.id, path=str(path), saved_digest=digest)
        lib.save(song)
        return song
