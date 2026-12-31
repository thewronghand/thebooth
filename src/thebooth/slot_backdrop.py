"""트래커 뒤에 깐 사진과 영상의 색을 칸 비율마다 한 번만 재서 곡 폴더에 남긴다."""

from __future__ import annotations

import json
import threading
from collections.abc import Mapping
from contextlib import suppress
from pathlib import Path

from pydantic import TypeAdapter

from thebooth import atomic_file, backdrop_color, failures
from thebooth.screen_layout import MediaSlot
from thebooth.slot_media import SlotFiles, SlotMedia, color_record
from thebooth.tracker_color import TrackerSlot
from thebooth.visualizer.common import Slots, tracker_slots
from thebooth.visualizer.payload import LayerBox, SlotBackdrop

VERSION = 1  # 재는 방법을 바꾸면 올린다(곡 폴더에 남긴 값을 다시 잰다)
_RECORD = TypeAdapter(SlotBackdrop)
_measuring = threading.Lock()

type _Seen = tuple[Path, int, int]
# 앱이 켜진 동안 재지 못한 파일. 내용이 바뀌면 다시 잰다.
_failed: set[_Seen] = set()


def _seen(path: Path) -> _Seen | None:
    try:
        info = path.stat()
    except OSError:
        return None
    return (path, info.st_size, info.st_mtime_ns)


def _saved(record: Path) -> SlotBackdrop | None:
    with suppress(OSError, ValueError, KeyError, TypeError):
        saved = json.loads(record.read_text(encoding="utf-8"))
        if saved["version"] == VERSION:
            return _RECORD.validate_python(saved["backdrop"])
    return None


def _measured(folder: Path, media: SlotMedia, box: LayerBox, ffmpeg: Path) -> SlotBackdrop | None:
    path = folder / media.filename
    record = color_record(folder, media.filename, (box[2] - box[0]) / (box[3] - box[1]))
    # 남긴 값은 다른 파일을 재는 동안에도 바로 준다.
    if (saved := _saved(record)) is not None:
        return saved
    # 편집 중 이어지는 요청이 같은 파일을 동시에 재지 않게 한다.
    with _measuring:
        if (saved := _saved(record)) is not None:
            return saved
        before = _seen(path)
        if before is None or before in _failed:
            return None
        try:
            backdrop = backdrop_color.measure(path, ffmpeg, media.kind, box)
        except (ValueError, OSError) as exc:
            # 재는 사이 파일을 빼거나 바꿨거나 ffmpeg가 없어진 것은 이 파일의 잘못이 아니다.
            if _seen(path) != before or not ffmpeg.is_file():
                return None
            if isinstance(exc, ValueError):
                _failed.add(before)
            failures.log_unexpected(exc, "warning")
            return None
        # 재는 사이 바뀐 파일의 기록이나 지운 곡의 폴더를 되살리지 않는다.
        if _seen(path) == before:
            with suppress(OSError):
                record.parent.mkdir(exist_ok=True)
                text = json.dumps({"version": VERSION, "backdrop": backdrop})
                atomic_file.write_text(record, text)
        return backdrop


def backdrops(
    folder: Path,
    files: SlotFiles,
    boxes: Mapping[MediaSlot, LayerBox],
    slots: Slots | None,
    ffmpeg: Path | None,
) -> dict[TrackerSlot, SlotBackdrop]:
    """트래커를 그리는 칸마다 뒤에 깐 파일의 색. 재지 못한 칸은 빼고, 그 칸은 테마 색으로 그린다."""
    found: dict[TrackerSlot, SlotBackdrop] = {}
    if ffmpeg is None:
        return found
    for slot in tracker_slots(slots):
        media, box = files.get(slot), boxes.get(slot)
        if media is None or box is None:
            continue
        backdrop = _measured(folder, media, box, ffmpeg)
        if backdrop is not None:
            found[slot] = backdrop
    return found
