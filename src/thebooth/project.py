"""프로젝트 파일(.booth)과 작업 공간 사이의 저장·열기.

프로젝트 파일에는 사용자가 만든 것(제목·설정·가사·타이밍 수정·배경)과 원곡 위치만 담는다.
분리 음원 같은 무거운 결과는 작업 공간(Library의 곡 폴더)에 두고, 원곡 해시가 같으면 다시 쓴다.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import os
import shutil
import tempfile
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from thebooth import cache, write_access
from thebooth.atomic_file import write_text
from thebooth.export_files import safe_title
from thebooth.library import NOTE_EDITS, Library
from thebooth.song import (
    ID_RE,
    PROJECT_ID_RE,
    SHA_RE,
    Background,
    ProjectLink,
    Song,
    without_legacy_style,
)
from thebooth.song_source import ingest_source
from thebooth.video_options import IMAGE_EXTENSIONS

FORMAT = "thebooth-project"
VERSION = 2
SUFFIX = ".booth"
# 작업 공간에서 그대로 옮겨 담는 작은 파일. 처리 결과 중 작은 것(음표·정렬)도 담아
# 분리만 다시 하면 정렬을 다시 돌리지 않아도 되게 한다.
SMALL_FILES = (
    "lyrics/lyrics.txt",
    "lyrics/lyrics-extra.txt",
    "lyrics/editor.json",
    "char_timing.json",
    "alignment.json",
    "notes.json",
    NOTE_EDITS,
)
MAX_SMALL_FILE = 16 * 1024 * 1024
MAX_BACKGROUND = 32 * 1024 * 1024
# 작업 공간마다 따로 두고 프로젝트 파일에는 담지 않는 곡 기록
_WORKSPACE_FIELDS = {"id", "added_at", "source", "project", "background"}


class _Model(BaseModel):
    # 뒤 버전에서 늘어난 필드는 무시하고 읽는다(version으로 호환을 판단)
    model_config = ConfigDict(extra="ignore", allow_inf_nan=False)


class SourceRef(_Model):
    path: str | None = None
    original_name: str = Field(min_length=1)
    sha256: str = Field(pattern=SHA_RE.pattern)
    size: int = Field(ge=0)
    video: bool = False


class BackgroundData(_Model):
    filename: str
    original_name: str = Field(min_length=1)
    data: str


class ProjectFile(_Model):
    format: Literal["thebooth-project"]
    version: int = Field(ge=1)
    project_id: str = Field(pattern=PROJECT_ID_RE.pattern)
    saved_at: str | None = None
    title: str = Field(min_length=1)
    artist: str | None = None
    source: SourceRef | None = None
    background: BackgroundData | None = None
    song: dict[str, Any]
    files: dict[str, str] = Field(default_factory=dict)


class SourceMissing(ValueError):
    """프로젝트의 원곡을 찾지 못했다. 사용자가 다시 연결해야 한다."""

    def __init__(self, ref: SourceRef) -> None:
        super().__init__(f"원곡 파일을 찾을 수 없습니다: {ref.original_name}")
        self.ref = ref


class WorkspaceDirty(ValueError):
    """작업 공간에 저장 안 한 변경이 있는데 파일 내용이 다르다. 사용자가 고르게 한다."""

    def __init__(self, song_id: str, other_source: bool = False) -> None:
        super().__init__(
            "이 프로젝트의 작업 공간에 저장하지 않은 변경이 있고, 파일 내용과 다릅니다."
        )
        self.song_id = song_id
        # 파일의 원곡이 작업 공간과 다르면 use_file은 덮어쓰지 않고 새 작업 공간을 만든다
        self.other_source = other_source


# 작업 공간이 dirty인데 파일 내용이 다를 때 사용자의 선택
OnConflict = Literal["keep_workspace", "use_file"]


class OpenResult(BaseModel):
    song_id: str
    # 저장 안 된 작업 공간 변경을 그대로 이어서 연 경우
    recovered: bool = False
    # 작업 공간이 없어서 파일 내용으로 새로 채운 경우(분리 결과를 다시 써야 할 수 있다)
    restored: bool = False


def check_path(path: Path) -> Path:
    if not path.is_absolute():
        raise ValueError("프로젝트 파일 경로는 절대 경로여야 합니다.")
    if path.suffix.lower() != SUFFIX:
        raise ValueError(f"프로젝트 파일은 {SUFFIX} 확장자여야 합니다.")
    return path


def _payload(lib: Library, song: Song, *, embed_background: bool = True) -> dict[str, Any]:
    """저장할 내용. saved_at은 넣지 않는다(내용 해시에서 빼기 위해).

    embed_background=False면 배경을 바이트 대신 sha256으로 담는다(내용 해시 전용).
    """
    folder = lib.folder(song.id)
    files: dict[str, str] = {}
    for name in SMALL_FILES:
        path = folder / name
        if path.is_file() and not path.is_symlink():
            if path.stat().st_size > MAX_SMALL_FILE:
                raise ValueError(f"프로젝트에 담기에는 너무 큰 파일입니다: {name}")
            files[name] = path.read_text(encoding="utf-8")
    background: dict[str, Any] | None = None
    if song.background is not None:
        path = folder / song.background.filename
        data = path.read_bytes()
        if len(data) > MAX_BACKGROUND:
            raise ValueError("배경 이미지가 너무 커서 프로젝트에 담을 수 없습니다.")
        background = {
            "filename": song.background.filename,
            "original_name": song.background.original_name,
        }
        if embed_background:
            background["data"] = base64.b64encode(data).decode("ascii")
        else:
            background["sha256"] = hashlib.sha256(data).hexdigest()
    source: dict[str, Any] | None = None
    if song.source is not None:
        source = {
            "path": song.source.origin_path,
            "original_name": song.source.original_name,
            "sha256": song.source.sha256,
            "size": song.source.size,
            "video": song.source.video,
        }
    assert song.project is not None
    return {
        "format": FORMAT,
        # 고친 음표를 모르는 앱(version 1까지)이 버리지 않게, 담았을 때만 버전을 올린다
        "version": 2 if NOTE_EDITS in files else 1,
        "project_id": song.project.id,
        "title": song.title,
        "artist": song.artist,
        "source": source,
        "background": background,
        "song": song.model_dump(mode="json", exclude=_WORKSPACE_FIELDS),
        "files": files,
    }


def _hash_background(payload: dict[str, Any]) -> dict[str, Any]:
    """배경을 바이트 대신 sha256으로 넣은 payload."""
    background = payload.get("background")
    if not isinstance(background, dict) or "data" not in background:
        return payload
    try:
        data = base64.b64decode(background["data"], validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("프로젝트의 배경 이미지를 읽을 수 없습니다.") from exc
    hashed = {
        **{k: v for k, v in background.items() if k != "data"},
        "sha256": hashlib.sha256(data).hexdigest(),
    }
    return {**payload, "background": hashed}


def _digest(payload: dict[str, Any]) -> str:
    """저장 여부 판정용 내용 해시."""
    body = {k: v for k, v in _hash_background(payload).items() if k != "saved_at"}
    text = json.dumps(body, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _digests(payload: dict[str, Any]) -> tuple[str, ...]:
    """내용 해시와, 그림체(`visualizer_style`)를 곡마다 저장하던 버전이 같은 내용에 남긴 해시.

    그림체는 이제 읽을 때 버리므로 그 버전이 기록한 해시와 달라진다. 그것만으로 저장 안 된
    변경이 있다고 보이지 않게 한다. 새로 기록하는 해시는 맨 앞 것이다.
    """
    payload = _hash_background(payload)
    song = payload["song"]
    defaults = song.get("export_defaults")
    if not isinstance(defaults, dict):
        return (_digest(payload),)
    plain = without_legacy_style(defaults)
    return tuple(
        _digest({**payload, "song": {**song, "export_defaults": {**plain, **style}}})
        for style in ({}, {"visualizer_style": "smooth"}, {"visualizer_style": "dots"})
    )


# 작업 공간 폴더 → (파일 상태 키, 내용 해시들). song_detail마다 전체를 다시 읽지 않게 한다.
_digest_cache: dict[Path, tuple[tuple[object, ...], tuple[str, ...]]] = {}


def _stat_key(path: Path, *, follow: bool) -> tuple[object, ...] | None:
    try:
        info = path.stat() if follow else path.lstat()
    except OSError:
        return None
    return (info.st_mode, info.st_size, info.st_mtime_ns, info.st_ino)


def _workspace_digests(lib: Library, song: Song) -> tuple[str, ...]:
    """작업 공간 내용 해시(`_digests`). song.json과 담는 파일의 크기·mtime이 같으면 캐시를 쓴다."""
    folder = lib.folder(song.id)
    key: tuple[object, ...] = (
        song.model_dump_json(),
        tuple(_stat_key(folder / name, follow=False) for name in SMALL_FILES),
        _stat_key(folder / song.background.filename, follow=True)
        if song.background is not None
        else None,
    )
    cached = _digest_cache.get(folder)
    if cached is not None and cached[0] == key:
        return cached[1]
    digests = _digests(_payload(lib, song, embed_background=False))
    _digest_cache[folder] = (key, digests)
    return digests


def state(lib: Library, song: Song) -> dict[str, Any]:
    """편집기에 보여 줄 프로젝트 상태(파일 위치·저장 안 된 변경)."""
    link = song.project
    if link is None:
        return {"id": None, "path": None, "dirty": True}
    try:
        dirty = link.saved_digest not in _workspace_digests(lib, song)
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
        payload = _payload(lib, song)
        digest = _digest(payload)
        payload["saved_at"] = datetime.now(UTC).isoformat()
        with write_access.guard(path.parent):
            write_text(path, json.dumps(payload, ensure_ascii=False, indent=2))
        song.project = ProjectLink(id=link.id, path=str(path), saved_digest=digest)
        lib.save(song)
        return song


def read(path: Path) -> ProjectFile:
    check_path(path)
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise ValueError("프로젝트 파일을 찾을 수 없습니다.") from exc
    except (OSError, UnicodeError, ValueError) as exc:
        raise ValueError("프로젝트 파일을 읽을 수 없습니다.") from exc
    if isinstance(raw, dict) and raw.get("format") == FORMAT:
        version = raw.get("version")
        if type(version) is int and version > VERSION:
            raise ValueError(
                "더 새로운 버전의 앱에서 만든 프로젝트 파일입니다. 앱을 업데이트해 주세요."
            )
    try:
        project = ProjectFile.model_validate(raw)
    except ValidationError as exc:
        raise ValueError("올바른 프로젝트 파일이 아닙니다.") from exc
    for name in project.files:
        if name not in SMALL_FILES:
            raise ValueError("올바른 프로젝트 파일이 아닙니다.")
    return project


def _find_workspace(lib: Library, project_id: str) -> Song | None:
    if not lib.root.is_dir():
        return None
    for folder in sorted(lib.root.iterdir()):
        if folder.name.startswith(".") or not ID_RE.fullmatch(folder.name):
            continue
        try:
            song = lib.read(folder.name)
        except ValueError:
            continue
        if song.project is not None and song.project.id == project_id:
            return song
    return None


def _reusable_stems(lib: Library, song: Song, exclude: str) -> Path | None:
    """같은 원곡·같은 분리 설정의 분리 결과가 다른 작업 공간에 있으면 그 폴더."""
    if song.source is None or song.results.separation is None or not lib.root.is_dir():
        return None
    for folder in sorted(lib.root.iterdir()):
        if (
            folder.name == exclude
            or folder.name.startswith(".")
            or not ID_RE.fullmatch(folder.name)
        ):
            continue
        try:
            other = lib.read(folder.name)
        except ValueError:
            continue
        if (
            other.source is not None
            and other.source.sha256 == song.source.sha256
            and other.results.separation == song.results.separation
            and lib.status(other, check_notes=False)["separation"] == "ready"
        ):
            return lib.folder(other.id) / "stems"
    return None


def _copy_tree(source: Path, target: Path) -> None:
    def link_or_copy(src: str, dst: str) -> object:
        try:
            os.link(src, dst)
        except OSError:
            shutil.copy2(src, dst)
        return dst

    shutil.copytree(source, target, copy_function=link_or_copy)


def _write_contents(folder: Path, project: ProjectFile) -> Background | None:
    for name in SMALL_FILES:
        path = folder / name
        if name in project.files:
            write_text(path, project.files[name])
        else:
            path.unlink(missing_ok=True)
    for suffix in IMAGE_EXTENSIONS:
        (folder / ("background" + suffix)).unlink(missing_ok=True)
    if project.background is None:
        return None
    background = Background(
        filename=project.background.filename, original_name=project.background.original_name
    )
    try:
        data = base64.b64decode(project.background.data, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("프로젝트의 배경 이미지를 읽을 수 없습니다.") from exc
    (folder / background.filename).write_bytes(data)
    return background


def _song_from(project: ProjectFile, base: dict[str, Any]) -> Song:
    try:
        return Song.model_validate(
            {**project.song, **base, "title": project.title, "artist": project.artist}
        )
    except ValidationError as exc:
        raise ValueError("프로젝트 파일의 곡 정보가 올바르지 않습니다.") from exc


def open_file(
    lib: Library,
    path: Path,
    relink: Path | None = None,
    on_conflict: OnConflict | None = None,
    guard: Callable[[str], None] | None = None,
) -> OpenResult:
    """프로젝트 파일을 연다. 작업 공간이 있으면 이어서 쓰고, 없으면 파일 내용으로 만든다.

    작업 공간에 저장 안 한 변경이 있는데 파일 내용과 다르면 덮어쓰지 않고 WorkspaceDirty를
    낸다. on_conflict로 작업 공간 유지(keep_workspace)·파일 내용 사용(use_file)을 고른다.
    use_file은 원곡이 같으면 작업 공간을 파일 내용으로 덮어쓰고, 원곡이 다르면 새 작업 공간을
    만들고 기존 작업 공간은 내용을 지우지 않은 채 파일과의 연결만 끊는다(other_source).
    guard는 작업 공간 내용을 바꾸기 전에 그 곡 id로 부른다(작업 중이면 예외를 내게).
    """
    project = read(path)
    digests = _digests(project.model_dump(mode="json"))
    digest = digests[0]
    stale: str | None = None
    with lib.lock:
        existing = _find_workspace(lib, project.project_id)
        if existing is not None and existing.project is not None:
            link = existing.project
            if link.saved_digest in digests:
                existing.project = ProjectLink(id=link.id, path=str(path), saved_digest=digest)
                lib.save(existing)
                dirty = state(lib, existing)["dirty"]
                return OpenResult(song_id=existing.id, recovered=bool(dirty))
            same_source = (
                project.source is None
                and existing.source is None
                or project.source is not None
                and existing.source is not None
                and project.source.sha256 == existing.source.sha256
            )
            if same_source:
                try:
                    current = _workspace_digests(lib, existing)
                except (OSError, ValueError):
                    current = ()
                if digest in current:
                    # 작업 공간 내용이 이미 파일과 같다 → 연결만 맞춘다
                    existing.project = ProjectLink(id=link.id, path=str(path), saved_digest=digest)
                    lib.save(existing)
                    return OpenResult(song_id=existing.id)
                dirty = link.saved_digest not in current
                if dirty and on_conflict is None:
                    raise WorkspaceDirty(existing.id)
                if dirty and on_conflict == "keep_workspace":
                    # 작업 공간을 그대로 연다. 파일과 다르므로 저장 안 된 상태로 보인다.
                    existing.project = ProjectLink(id=link.id, path=str(path), saved_digest=digest)
                    lib.save(existing)
                    return OpenResult(song_id=existing.id, recovered=True)
                if guard is not None:
                    guard(existing.id)
                # 파일이 작업 공간과 다르다(다른 곳에서 고쳤거나 예전 사본) → 파일 내용으로 맞춘다
                folder = lib.folder(existing.id)
                background = _write_contents(folder, project)
                song = _song_from(
                    project,
                    {
                        "id": existing.id,
                        "added_at": existing.added_at,
                        "source": existing.source.model_dump() if existing.source else None,
                        "background": background.model_dump() if background else None,
                        "project": {
                            "id": project.project_id,
                            "path": str(path),
                            "saved_digest": digest,
                        },
                    },
                )
                lib.save(song)
                return OpenResult(song_id=existing.id, restored=True)
            # 원곡이 다른 작업 공간도 저장 안 한 변경이 있으면 끊기 전에 사용자가 고르게 한다
            try:
                other = _workspace_digests(lib, existing)
            except (OSError, ValueError):
                other = ()
            if link.saved_digest not in other:
                if on_conflict is None:
                    raise WorkspaceDirty(existing.id, other_source=True)
                if on_conflict == "keep_workspace":
                    existing.project = ProjectLink(id=link.id, path=str(path), saved_digest=digest)
                    lib.save(existing)
                    return OpenResult(song_id=existing.id, recovered=True)
            if guard is not None:
                guard(existing.id)
            stale = existing.id
    result = _restore(lib, project, path, digest, relink)
    if stale is not None:
        # 원곡이 다른 작업 공간은 새 작업 공간을 만든 뒤에 이 파일과 끊는다.
        # 제약: 끊긴 작업 공간(새 project id, path 없음)은 내용은 남지만
        # 최근 목록에도 /projects/legacy(링크 없는 곡만)에도 나오지 않아 UI로 다시 열 수 없다.
        # 정리·복구 목록은 4단계(파일 연결·복구·정리)에서 다룬다.
        with lib.lock:
            try:
                old = lib.read(stale)
            except ValueError:
                old = None
            if old is not None and old.project is not None and old.project.id == project.project_id:
                old.project = ProjectLink(id=uuid.uuid4().hex)
                lib.save(old)
    return result


def _restore(
    lib: Library, project: ProjectFile, path: Path, digest: str, relink: Path | None
) -> OpenResult:
    source_path: Path | None = None
    if project.source is not None:
        candidates = [relink] if relink is not None else []
        if project.source.path:
            candidates.append(Path(project.source.path))
        # 원곡을 프로젝트 파일 옆에 두는 경우(옮긴 폴더째 연 경우)
        candidates.append(path.parent / project.source.original_name)
        for candidate in candidates:
            if not candidate.is_absolute() or not candidate.is_file():
                continue
            # 다시 연결한 파일은 해시 검사에서 다른 파일이면 알려 준다
            if candidate == relink or candidate.stat().st_size == project.source.size:
                source_path = candidate
                break
        if source_path is None:
            raise SourceMissing(project.source)
    song_id, folder, incoming, deleted = lib._allocate()
    try:
        record = None
        if project.source is not None:
            assert source_path is not None
            record = ingest_source(lib, source_path, incoming, expected_sha=project.source.sha256)
        background = _write_contents(incoming, project)
        # 원곡 위치만 바뀌었어도 saved_digest는 파일 내용으로 둔다. 작업 공간에는 새 위치가
        # 기록돼 저장 안 된 상태로 보이고(저장하면 반영), 같은 파일을 다시 열면 덮어쓰지 않는다.
        song = _song_from(
            project,
            {
                "id": song_id,
                "added_at": datetime.now(UTC).isoformat(),
                "source": record.model_dump() if record else None,
                "background": background.model_dump() if background else None,
                "project": {"id": project.project_id, "path": str(path), "saved_digest": digest},
            },
        )
        stems = _reusable_stems(lib, song, exclude=song_id)
        if stems is not None:
            _copy_tree(stems, incoming / "stems")
        write_text(incoming / "song.json", song.model_dump_json(indent=2))
        lib._publish_incoming(incoming, folder, deleted)
    except BaseException:
        shutil.rmtree(incoming, ignore_errors=True)
        raise
    return OpenResult(song_id=song_id, restored=True)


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
            payload = _payload(lib, current)
            digest = _digest(payload)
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
