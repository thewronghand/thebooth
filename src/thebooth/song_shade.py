"""자막 박스와 음정 계기판의 바탕을 배경 밝기에서 정한다."""

from __future__ import annotations

import json
import threading
from contextlib import suppress
from pathlib import Path

from thebooth import atomic_file
from thebooth.screen_layout import FULL, ScreenLayout
from thebooth.tone import (
    BRIGHTNESS_VERSION,
    DARK,
    LIGHT,
    Shade,
    ToneChoice,
    background_levels,
    follow,
)
from thebooth.video_options import VIDEO_FFMPEG_MISSING

_measuring = threading.Lock()


def _saved_levels(background: Path, ffmpeg: Path, *, still: bool) -> tuple[float, ...]:
    """배경 밝기. 긴 영상은 몇 초 걸리므로 곡 폴더에 남겨 한 번만 잰다."""
    record = background.parent / "preview" / f"{background.name}.brightness.json"
    # 편집 중 이어지는 미리보기 요청이 같은 영상을 동시에 재지 않게 한다.
    with _measuring:
        stat = background.stat()
        identity = [BRIGHTNESS_VERSION, stat.st_size, stat.st_mtime_ns]
        with suppress(OSError, ValueError, KeyError, TypeError):
            saved = json.loads(record.read_text(encoding="utf-8"))
            levels = tuple(float(level) for level in saved["levels"])
            if saved["identity"] == identity and levels:
                return levels
        levels = background_levels(background, ffmpeg, still=still)
        with suppress(OSError):
            # 재는 동안 지운 곡의 폴더를 되살리지 않는다.
            record.parent.mkdir(exist_ok=True)
            atomic_file.write_text(record, json.dumps({"identity": identity, "levels": levels}))
        return levels


def choose_shade(
    choice: ToneChoice | None,
    background: Path | None,
    ffmpeg: Path | None,
    *,
    still: bool = False,
    layout: ScreenLayout = FULL,
) -> Shade:
    """자막 박스와 계기판의 바탕. 배경 파일이 없는 단색 배경은 어두워서 밝은 바탕을 쓴다.

    칸을 나눈 레이아웃은 배경이 글자 뒤에 없으므로 맞출 것이 없어 밝은 바탕을 쓴다.
    """
    if choice != "auto":
        return LIGHT if choice == "light" else DARK
    if background is None or layout.split is not None:
        return LIGHT
    if ffmpeg is None:
        raise ValueError(VIDEO_FFMPEG_MISSING)
    return follow(_saved_levels(background, ffmpeg, still=still))
