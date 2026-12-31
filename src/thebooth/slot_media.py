"""칸에 비주얼라이저 대신, 또는 트래커 뒤에 넣은 사진과 영상의 기록.

세로 화면과 가로 화면의 파일은 따로 고르고, 가로 화면에서는 트래커의 배경으로만 쓴다.

파일은 곡 폴더에 두고, 이름에 칸 이름과 내용 해시를 넣는다. 내용이 바뀌면 이름도 바뀌어
앱 화면이 옛 파일을 다시 쓰지 않는다. 파일을 넣고 빼는 일은 `song_slot_media`가 한다.
"""

from __future__ import annotations

import re
from collections.abc import Collection
from contextlib import suppress
from pathlib import Path
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

from thebooth.screen_layout import MediaSlot
from thebooth.video_options import IMAGE_EXTENSIONS

type MediaKind = Literal["image", "video"]
type MediaScreen = Literal["portrait", "landscape"]
# 가로 화면에서 파일을 깔 수 있는 칸
LANDSCAPE_SLOTS: tuple[MediaSlot, ...] = ("square", "second", "third", "fourth", "fifth")
WRONG_SLOT = "가로 화면에서는 이 칸에 파일을 넣을 수 없습니다."
VIDEO_SUFFIX = ".mp4"
_COLOR_RECORD = ".colors.json"
_FILE_RE = re.compile(
    r"slot-(square|wide|second|third|fourth|fifth|sixth|closeup)-[0-9a-f]{16}(\.[a-z0-9]+)",
    re.ASCII,
)


class SlotMedia(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    filename: str
    original_name: str = Field(min_length=1)
    kind: MediaKind

    @model_validator(mode="after")
    def check_filename(self) -> SlotMedia:
        found = _FILE_RE.fullmatch(self.filename)
        allowed = {VIDEO_SUFFIX} if self.kind == "video" else IMAGE_EXTENSIONS
        if found is None or found[2] not in allowed:
            raise ValueError("칸에 넣은 파일 이름이 올바르지 않습니다.")
        return self


type SlotFiles = dict[MediaSlot, SlotMedia]


def media_filename(slot: MediaSlot, sha256: str, suffix: str) -> str:
    return f"slot-{slot}-{sha256[:16]}{suffix}"


def check_slots[Media: SlotMedia](files: dict[MediaSlot, Media]) -> dict[MediaSlot, Media]:
    """파일 이름의 칸이 그 칸과 같은지 확인한다."""
    for slot, media in files.items():
        if not media.filename.startswith(f"slot-{slot}-"):
            raise ValueError("칸에 넣은 파일 이름이 올바르지 않습니다.")
    return files


def check_landscape[Media: SlotMedia](files: dict[MediaSlot, Media]) -> dict[MediaSlot, Media]:
    if not set(files) <= set(LANDSCAPE_SLOTS):
        raise ValueError(WRONG_SLOT)
    return check_slots(files)


PortraitFiles = Annotated[SlotFiles, AfterValidator(check_slots)]
LandscapeFiles = Annotated[SlotFiles, AfterValidator(check_landscape)]


def color_record(folder: Path, filename: str, ratio: float) -> Path:
    """트래커 뒤에 깐 파일의 색을 칸 비율마다 남기는 곳."""
    return folder / "preview" / f"{filename}.{round(ratio * 1000)}{_COLOR_RECORD}"


def discard_colors(folder: Path, kept: Collection[str] = ()) -> None:
    """`kept`에 없는 파일의 색 기록을 비율과 관계없이 모두 지운다."""
    for record in (folder / "preview").glob(f"slot-*{_COLOR_RECORD}"):
        if ".".join(record.name.split(".")[:2]) not in kept:
            with suppress(OSError):
                record.unlink()


def discard_unused(folder: Path, *screens: SlotFiles) -> None:
    """어느 화면의 기록에도 없는 칸 파일과 그 색 기록을 지운다.

    재생 중이라 지우지 못한 파일은 다음에 지운다.
    """
    used = {media.filename for files in screens for media in files.values()}
    for path in folder.glob("slot-*"):
        if _FILE_RE.fullmatch(path.name) and path.name not in used:
            with suppress(OSError):
                path.unlink()
    discard_colors(folder, used)
