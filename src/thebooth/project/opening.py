"""프로젝트 파일을 열어 작업 공간을 이어 쓰거나 새로 만든다."""

from __future__ import annotations

import os
import shutil
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ValidationError

from thebooth.atomic_file import write_text
from thebooth.library import Library
from thebooth.project.file import (
    BROKEN_BACKGROUND,
    BROKEN_SLOT_MEDIA,
    SMALL_FILES,
    ProjectFile,
    SourceRef,
    digests_of,
    read,
    unpacked,
)
from thebooth.project.workspace import state, workspace_digests
from thebooth.slot_media import discard_colors, discard_unused
from thebooth.song import ID_RE, Background, ProjectLink, Song
from thebooth.song_source import ingest_source
from thebooth.video_options import IMAGE_EXTENSIONS, VIDEO_FFMPEG_MISSING, needs_missing_ffmpeg


class SourceMissing(ValueError):
    """프로젝트의 원곡을 찾지 못했다. 사용자가 다시 연결해야 한다."""

    def __init__(self, ref: SourceRef) -> None:
        super().__init__(f"원곡 파일을 찾을 수 없습니다: {ref.original_name}")
        self.ref = ref


class VideoDeferred(ValueError):
    """영상 원곡을 새로 넣어야 하는데 ffmpeg를 아직 받는 중이다. 아무것도 바꾸지 않았다."""

    def __init__(self, name: str) -> None:
        super().__init__(VIDEO_FFMPEG_MISSING)
        self.name = name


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


def _write_contents(folder: Path, project: ProjectFile) -> dict[str, object]:
    """파일을 쓰고, 곡 기록에 넣을 그림·영상의 기록을 준다."""
    for name in SMALL_FILES:
        path = folder / name
        if name in project.files:
            write_text(path, project.files[name])
        else:
            path.unlink(missing_ok=True)
    for suffix in IMAGE_EXTENSIONS:
        (folder / ("background" + suffix)).unlink(missing_ok=True)
    background = None
    if project.background is not None:
        background = Background(
            filename=project.background.filename, original_name=project.background.original_name
        )
        data = unpacked(project.background.data, BROKEN_BACKGROUND)
        (folder / background.filename).write_bytes(data)
    for media in (*project.slot_media.values(), *project.landscape_media.values()):
        (folder / media.filename).write_bytes(unpacked(media.data, BROKEN_SLOT_MEDIA))
    return {
        "background": background.model_dump() if background else None,
        **{
            name: {slot: media.record.model_dump() for slot, media in files.items()}
            for name, files in (
                ("slot_media", project.slot_media),
                ("landscape_media", project.landscape_media),
            )
        },
    }


def _song_from(project: ProjectFile, base: dict[str, object]) -> Song:
    try:
        return Song.model_validate(
            {**project.song, **base, "title": project.title, "artist": project.artist}
        )
    except ValidationError as exc:
        raise ValueError("프로젝트 파일의 곡 정보가 올바르지 않습니다.") from exc


@dataclass(frozen=True)
class _OpenedFile:
    """읽은 프로젝트 파일. `digests` 맨 앞이 이 버전이 기록하는 내용 해시다."""

    path: Path
    project: ProjectFile
    digests: tuple[str, ...]

    def link(self, project_id: str) -> ProjectLink:
        return ProjectLink(id=project_id, path=str(self.path), saved_digest=self.digests[0])


def _same_source(project: ProjectFile, song: Song) -> bool:
    if project.source is None or song.source is None:
        return project.source is None and song.source is None
    return project.source.sha256 == song.source.sha256


def _overwrite(lib: Library, existing: Song, file: _OpenedFile) -> OpenResult:
    pictures = _write_contents(lib.folder(existing.id), file.project)
    song = _song_from(
        file.project,
        {
            "id": existing.id,
            "added_at": existing.added_at,
            "source": existing.source.model_dump() if existing.source else None,
            **pictures,
            "project": file.link(file.project.project_id).model_dump(),
        },
    )
    lib.save(song)
    # 이름이 같아도 내용이 다를 수 있으므로 색을 다시 잰다.
    discard_colors(lib.folder(existing.id))
    discard_unused(lib.folder(existing.id), song.slot_media, song.landscape_media)
    return OpenResult(song_id=existing.id, restored=True)


def _continue_workspace(
    lib: Library,
    existing: Song,
    file: _OpenedFile,
    on_conflict: OnConflict | None,
    guard: Callable[[str], None] | None,
) -> OpenResult | None:
    """이 프로젝트의 작업 공간을 이어서 연다. 원곡이 달라 새로 만들어야 하면 None."""
    link = existing.project
    assert link is not None

    def connect() -> None:
        existing.project = file.link(link.id)
        lib.save(existing)

    if link.saved_digest in file.digests:
        connect()
        return OpenResult(song_id=existing.id, recovered=state(lib, existing)["dirty"])
    same_source = _same_source(file.project, existing)
    try:
        current = workspace_digests(lib, existing)
    except (OSError, ValueError):
        current = ()
    if same_source and file.digests[0] in current:
        # 작업 공간 내용이 이미 파일과 같다 → 연결만 맞춘다
        connect()
        return OpenResult(song_id=existing.id)
    # 원곡이 다른 작업 공간도 저장 안 한 변경이 있으면 끊기 전에 사용자가 고르게 한다
    if link.saved_digest not in current:
        if on_conflict is None:
            raise WorkspaceDirty(existing.id, other_source=not same_source)
        if on_conflict == "keep_workspace":
            # 작업 공간을 그대로 연다. 파일과 다르므로 저장 안 된 상태로 보인다.
            connect()
            return OpenResult(song_id=existing.id, recovered=True)
    if guard is not None:
        guard(existing.id)
    # 파일이 작업 공간과 다르다(다른 곳에서 고쳤거나 예전 사본) → 파일 내용으로 맞춘다
    return _overwrite(lib, existing, file) if same_source else None


def _disconnect(lib: Library, song_id: str, project_id: str) -> None:
    # 원곡이 다른 작업 공간은 새 작업 공간을 만든 뒤에 이 파일과 끊는다.
    # 제약: 끊긴 작업 공간(새 project id, path 없음)은 내용은 남지만
    # 최근 목록에도 /projects/legacy(링크 없는 곡만)에도 나오지 않아 UI로 다시 열 수 없다.
    # 정리·복구 목록은 4단계(파일 연결·복구·정리)에서 다룬다.
    with lib.lock:
        try:
            old = lib.read(song_id)
        except ValueError:
            old = None
        if old is not None and old.project is not None and old.project.id == project_id:
            old.project = ProjectLink(id=uuid.uuid4().hex)
            lib.save(old)


def _find_source(source: SourceRef, path: Path, relink: Path | None) -> Path:
    candidates = [relink] if relink is not None else []
    if source.path:
        candidates.append(Path(source.path))
    # 원곡을 프로젝트 파일 옆에 두는 경우(옮긴 폴더째 연 경우)
    candidates.append(path.parent / source.original_name)
    for candidate in candidates:
        if not candidate.is_absolute() or not candidate.is_file():
            continue
        # 다시 연결한 파일은 해시 검사에서 다른 파일이면 알려 준다
        if candidate == relink or candidate.stat().st_size == source.size:
            return candidate
    raise SourceMissing(source)


def _restore(lib: Library, file: _OpenedFile, relink: Path | None, defer_video: bool) -> OpenResult:
    """작업 공간을 파일 내용으로 새로 만든다."""
    project = file.project
    source_path = _find_source(project.source, file.path, relink) if project.source else None
    if (
        defer_video
        and source_path is not None
        and needs_missing_ffmpeg(source_path, lib.models_root)
    ):
        raise VideoDeferred(source_path.name)
    song_id, folder, incoming, deleted = lib._allocate()
    try:
        record = None
        if project.source is not None:
            assert source_path is not None
            record = ingest_source(lib, source_path, incoming, expected_sha=project.source.sha256)
        pictures = _write_contents(incoming, project)
        # 원곡 위치만 바뀌었어도 saved_digest는 파일 내용으로 둔다. 작업 공간에는 새 위치가
        # 기록돼 저장 안 된 상태로 보이고(저장하면 반영), 같은 파일을 다시 열면 덮어쓰지 않는다.
        song = _song_from(
            project,
            {
                "id": song_id,
                "added_at": datetime.now(UTC).isoformat(),
                "source": record.model_dump() if record else None,
                **pictures,
                "project": file.link(project.project_id).model_dump(),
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


def open_file(
    lib: Library,
    path: Path,
    relink: Path | None = None,
    on_conflict: OnConflict | None = None,
    guard: Callable[[str], None] | None = None,
    defer_video: bool = False,
) -> OpenResult:
    """프로젝트 파일을 연다. 작업 공간이 있으면 이어서 쓰고, 없으면 파일 내용으로 만든다.

    작업 공간에 저장 안 한 변경이 있는데 파일 내용과 다르면 덮어쓰지 않고 WorkspaceDirty를
    낸다. on_conflict로 작업 공간 유지(keep_workspace)·파일 내용 사용(use_file)을 고른다.
    use_file은 원곡이 같으면 작업 공간을 파일 내용으로 덮어쓰고, 원곡이 다르면 새 작업 공간을
    만들고 기존 작업 공간은 내용을 지우지 않은 채 파일과의 연결만 끊는다(other_source).
    defer_video면 영상 원곡을 새로 넣어야 하는데 ffmpeg가 없을 때 넣지 않고 VideoDeferred를 낸다.
    guard는 작업 공간 내용을 바꾸기 전에 그 곡 id로 부른다(작업 중이면 예외를 내게).
    """
    project = read(path)
    file = _OpenedFile(path, project, digests_of(project.model_dump(mode="json")))
    stale: str | None = None
    with lib.lock:
        existing = _find_workspace(lib, project.project_id)
        if existing is not None and existing.project is not None:
            result = _continue_workspace(lib, existing, file, on_conflict, guard)
            if result is not None:
                return result
            stale = existing.id
    result = _restore(lib, file, relink, defer_video)
    if stale is not None:
        _disconnect(lib, stale, project.project_id)
    return result
