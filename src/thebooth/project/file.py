"""프로젝트 파일(.booth)의 형식과 내용 해시."""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
from pathlib import Path
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, ValidationError

from thebooth.export_settings import LAYOUT_FIELDS, ExportSettings, without_legacy_style
from thebooth.library import NOTE_EDITS, Library
from thebooth.screen_layout import MediaSlot
from thebooth.slot_media import SlotFiles, SlotMedia, check_landscape, check_slots
from thebooth.song import PROJECT_ID_RE, SHA_RE, Song
from thebooth.stems import MR_ONLY
from thebooth.video_options import MAX_IMAGE_BYTES
from thebooth.visualizer.common import SMALL_STYLES

FORMAT = "thebooth-project"
VERSION = 4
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
MAX_BACKGROUND = MAX_IMAGE_BYTES
BROKEN_BACKGROUND = "프로젝트의 배경 이미지를 읽을 수 없습니다."
BROKEN_SLOT_MEDIA = "프로젝트에 담긴 칸의 사진이나 영상을 읽을 수 없습니다."
# 작업 공간마다 따로 두고 프로젝트 파일에는 담지 않는 곡 기록
_MEDIA_FIELDS = ("slot_media", "landscape_media")
_WORKSPACE_FIELDS = {
    "id",
    "added_at",
    "source",
    "project",
    "background",
    "sound_only",
    *_MEDIA_FIELDS,
}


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


class SlotMediaData(SlotMedia):
    model_config = ConfigDict(extra="ignore")

    data: str

    @property
    def record(self) -> SlotMedia:
        return SlotMedia.model_validate(self.model_dump(exclude={"data"}))


class ProjectFile(_Model):
    format: Literal["thebooth-project"]
    version: int = Field(ge=1)
    project_id: str = Field(pattern=PROJECT_ID_RE.pattern)
    saved_at: str | None = None
    title: str = Field(min_length=1)
    artist: str | None = None
    source: SourceRef | None = None
    background: BackgroundData | None = None
    # 세로 화면의 칸에 넣은 사진과 영상. 넣지 않은 파일의 내용 해시는 이 필드가 없던 때와 같다.
    slot_media: Annotated[dict[MediaSlot, SlotMediaData], AfterValidator(check_slots)] = Field(
        default_factory=dict, exclude_if=lambda files: not files
    )
    # 가로 화면의 트래커 뒤에 깐 사진과 영상. 규칙은 위와 같다.
    landscape_media: Annotated[dict[MediaSlot, SlotMediaData], AfterValidator(check_landscape)] = (
        Field(default_factory=dict, exclude_if=lambda files: not files)
    )
    song: dict[str, object]
    files: dict[str, str] = Field(default_factory=dict)


def check_path(path: Path) -> Path:
    if not path.is_absolute():
        raise ValueError("프로젝트 파일 경로는 절대 경로여야 합니다.")
    if path.suffix.lower() != SUFFIX:
        raise ValueError(f"프로젝트 파일은 {SUFFIX} 확장자여야 합니다.")
    return path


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


def _version(song: Song, files: dict[str, str]) -> int:
    """담은 내용을 모르는 앱이 그것을 버리지 않게, 담았을 때만 버전을 올린다."""
    defaults = song.export_defaults
    if isinstance(defaults, ExportSettings) and defaults.tracks != list(MR_ONLY):
        return 4
    if song.slot_media or song.landscape_media:
        return 3
    if defaults is not None and (
        defaults.square_view in SMALL_STYLES
        or any(getattr(defaults, name) is not None for name in LAYOUT_FIELDS)
    ):
        return 3
    return 2 if NOTE_EDITS in files else 1


def _packed(path: Path, record: BaseModel, too_large: str, *, embed: bool) -> dict[str, object]:
    """그림이나 영상의 기록과 내용. `embed`가 False면 바이트 대신 sha256을 담는다."""
    data = path.read_bytes()
    if len(data) > MAX_BACKGROUND:
        raise ValueError(too_large)
    packed = record.model_dump(mode="json")
    if embed:
        return {**packed, "data": base64.b64encode(data).decode("ascii")}
    return {**packed, "sha256": hashlib.sha256(data).hexdigest()}


def _packed_slots(folder: Path, files: SlotFiles, *, embed: bool) -> dict[str, object]:
    return {
        slot: _packed(
            folder / media.filename,
            media,
            f"칸에 넣은 파일이 너무 커서 프로젝트에 담을 수 없습니다: {media.original_name}",
            embed=embed,
        )
        for slot, media in files.items()
    }


def build_payload(lib: Library, song: Song, *, embed_background: bool = True) -> dict[str, object]:
    """저장할 내용. saved_at은 넣지 않는다(내용 해시에서 빼기 위해).

    embed_background=False면 배경과 칸에 넣은 파일을 바이트 대신 sha256으로 담는다(내용 해시 전용).
    """
    folder = lib.folder(song.id)
    files: dict[str, str] = {}
    for name in SMALL_FILES:
        path = folder / name
        if path.is_file() and not path.is_symlink():
            if path.stat().st_size > MAX_SMALL_FILE:
                raise ValueError(f"프로젝트에 담기에는 너무 큰 파일입니다: {name}")
            files[name] = path.read_text(encoding="utf-8")
    background: dict[str, object] | None = None
    if song.background is not None:
        background = _packed(
            folder / song.background.filename,
            song.background,
            "배경 이미지가 너무 커서 프로젝트에 담을 수 없습니다.",
            embed=embed_background,
        )
    slots = {
        "slot_media": _packed_slots(folder, song.slot_media, embed=embed_background),
        "landscape_media": _packed_slots(folder, song.landscape_media, embed=embed_background),
    }
    source: dict[str, object] | None = None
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
        "version": _version(song, files),
        "project_id": song.project.id,
        "title": song.title,
        "artist": song.artist,
        "source": source,
        "background": background,
        **{name: files for name, files in slots.items() if files},
        "song": song.model_dump(mode="json", exclude=_WORKSPACE_FIELDS),
        "files": files,
    }


def unpacked(data: str, broken: str) -> bytes:
    try:
        return base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError(broken) from exc


def _hashed(packed: object, broken: str) -> object:
    if not isinstance(packed, dict) or "data" not in packed:
        return packed
    return {
        **{k: v for k, v in packed.items() if k != "data"},
        "sha256": hashlib.sha256(unpacked(packed["data"], broken)).hexdigest(),
    }


def _hash_pictures(payload: dict[str, object]) -> dict[str, object]:
    """배경과 칸에 넣은 파일을 바이트 대신 sha256으로 넣은 payload."""
    hashed = {**payload, "background": _hashed(payload.get("background"), BROKEN_BACKGROUND)}
    for name in _MEDIA_FIELDS:
        slots = payload.get(name)
        if isinstance(slots, dict):
            hashed[name] = {
                slot: _hashed(packed, BROKEN_SLOT_MEDIA) for slot, packed in slots.items()
            }
    return hashed


def digest_of(payload: dict[str, object]) -> str:
    """저장 여부 판정용 내용 해시."""
    body = {k: v for k, v in _hash_pictures(payload).items() if k != "saved_at"}
    text = json.dumps(body, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def digests_of(payload: dict[str, object]) -> tuple[str, ...]:
    """내용 해시와, 그림체(`visualizer_style`)를 곡마다 저장하던 버전이 같은 내용에 남긴 해시.

    그림체는 이제 읽을 때 버리므로 그 버전이 기록한 해시와 달라진다. 그것만으로 저장 안 된
    변경이 있다고 보이지 않게 한다. 새로 기록하는 해시는 맨 앞 것이다.
    """
    payload = _hash_pictures(payload)
    song = payload["song"]
    defaults = song.get("export_defaults") if isinstance(song, dict) else None
    if not isinstance(song, dict) or not isinstance(defaults, dict):
        return (digest_of(payload),)
    plain = without_legacy_style(defaults)
    return tuple(
        digest_of({**payload, "song": {**song, "export_defaults": {**plain, **style}}})
        for style in ({}, {"visualizer_style": "smooth"}, {"visualizer_style": "dots"})
    )
