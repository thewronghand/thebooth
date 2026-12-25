"""예전 보관함 곡을 프로젝트 파일로 옮긴다."""

from __future__ import annotations

import json
import os
import shutil
import tempfile
import uuid
from datetime import UTC, datetime
from pathlib import Path

from thebooth import cache, write_access
from thebooth.atomic_file import write_text
from thebooth.export_files import safe_title
from thebooth.library import Library
from thebooth.project.file import SUFFIX, build_payload, check_path, digest_of
from thebooth.song import ProjectLink, Song

_ALREADY_MIGRATED = "이미 프로젝트 파일로 옮긴 곡입니다."


def export_legacy(lib: Library, song_id: str, directory: Path) -> Path:
    """예전 보관함 곡을 프로젝트 파일로 꺼낸다. 원곡 사본도 파일 옆에 둔다.

    모두 성공해야 곡 기록(project 링크·origin_path)을 바꾼다. 중간에 실패하면 곡 기록은
    그대로이고(이전 곡 목록에 남는다), 이번 시도에서 만든 원곡 사본·임시 파일·.booth는 지운다.
    이미 있던 파일은 건드리지 않는다.
    """
    if not directory.is_absolute() or not directory.is_dir():
        raise ValueError("저장할 폴더가 없습니다.")
    with lib.lock:
        song = lib.read(song_id)
    if song.project is not None:
        raise ValueError(_ALREADY_MIGRATED)
    base = _available_base(directory, song)
    target = check_path(directory / (base + SUFFIX))
    created: list[Path] = []
    try:
        if song.source is not None:
            origin = lib.folder(song.id) / song.source.filename
            suffix = Path(song.source.original_name).suffix or Path(song.source.filename).suffix
            copy = directory / f"{base} 원곡{suffix.lower()}"
            # 읽기 실패(보관된 원곡 없음)를 쓰기 차단과 구분한다. 쓰기 지점만 guard로 감싼다.
            if not origin.is_file():
                raise ValueError("보관된 원곡을 찾을 수 없어 옮길 수 없습니다.")
            with write_access.guard(directory):
                fd, tmp_name = tempfile.mkstemp(prefix=".booth-", dir=directory)
            os.close(fd)
            try:
                # 원곡은 guard 밖에서 먼저 연다 — 원본 열기 실패를 쓰기 차단으로 오인하지 않게.
                with (
                    origin.open("rb") as src,
                    write_access.guard(directory),
                    open(tmp_name, "wb") as dst,
                ):
                    shutil.copyfileobj(src, dst, 1024 * 1024)
                if cache.file_sha256(Path(tmp_name)) != song.source.sha256:
                    raise ValueError("보관된 원곡이 변경되어 옮길 수 없습니다.")
                if copy.exists():
                    raise ValueError("원곡 사본을 둘 이름이 이미 있습니다. 다시 시도해 주세요.")
                with write_access.guard(directory):
                    os.replace(tmp_name, copy)
                created.append(copy)
            finally:
                Path(tmp_name).unlink(missing_ok=True)
        with lib.lock:
            # 복사하는 동안 바뀐 기록(제목 등)을 반영하되 원곡이 바뀌었으면 멈춘다.
            current = lib.read(song_id)
            if current.project is not None:
                # 복사하는 동안 편집기에서 저장되는 등으로 이미 프로젝트 파일에 연결됐다.
                raise ValueError(_ALREADY_MIGRATED)
            if (current.source is None) != (song.source is None) or (
                current.source is not None
                and song.source is not None
                and current.source.sha256 != song.source.sha256
            ):
                raise ValueError("옮기는 중에 원곡이 바뀌었습니다. 다시 시도해 주세요.")
            if current.source is not None:
                current.source.origin_path = str(created[0])
            link = ProjectLink(id=uuid.uuid4().hex)
            current.project = ProjectLink(id=link.id)
            payload = build_payload(lib, current)
            digest = digest_of(payload)
            payload["saved_at"] = datetime.now(UTC).isoformat()
            if target.exists():
                raise ValueError("프로젝트 파일 이름이 이미 있습니다. 다시 시도해 주세요.")
            with write_access.guard(directory):
                write_text(target, json.dumps(payload, ensure_ascii=False, indent=2))
            created.append(target)
            current.project = ProjectLink(id=link.id, path=str(target), saved_digest=digest)
            lib.save(current)
    except BaseException:
        for path in created:
            path.unlink(missing_ok=True)
        raise
    return target


def _available_base(directory: Path, song: Song) -> str:
    base = safe_title(f"{song.title} - {song.artist}" if song.artist else song.title)
    number = 1
    while True:
        name = base if number == 1 else f"{base} ({number})"
        taken = (directory / (name + SUFFIX)).exists() or any(
            item.name.startswith(f"{name} 원곡.") for item in directory.iterdir()
        )
        if not taken:
            return name
        number += 1
