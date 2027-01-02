"""앱 시험과 함께 쓰는 작은 연습 파일. 소리·배경 자리에는 실제 음원이 아닌 짧은 바이트를 넣는다.

형식을 바꾸면 `uv run python -m tests.practice_fixture`로 다시 만든다.
"""

from __future__ import annotations

import struct
import tempfile
import zlib
from dataclasses import replace
from pathlib import Path

from tests.flat_options import subtitle_look
from tests.test_phone_subtitles import UNITS, aligned
from thebooth import phone_fonts, practice_file, subtitles
from thebooth.export_settings import PortraitSettings
from thebooth.melody import Note
from thebooth.portrait import portrait_slots
from thebooth.progress import NullProgress
from thebooth.screen_layout import DUO, FULL, PANEL, MediaSlot
from thebooth.tone import LIGHT
from thebooth.visualizer.common import LEVEL_RATE, VisualizerStyle
from thebooth.visualizer.payload import layout_payload, media_boxes, slot_boxes

FIXTURES = Path(__file__).resolve().parents[1] / "app" / "tests" / "fixtures"
FIXTURE = FIXTURES / "practice.boothplay"  # 세로 화면이 없던 때의 파일
PORTRAIT_FIXTURE = FIXTURES / "practice-portrait.boothplay"
MEDIA_FIXTURE = FIXTURES / "practice-media.boothplay"  # 세로 화면의 칸에 사진과 영상을 넣은 파일
THEMES: tuple[VisualizerStyle, ...] = ("smooth", "dots", "rpg")


def png(*extra: tuple[bytes, bytes]) -> bytes:
    """4×4 빨간 그림. `extra`는 그림 자료 앞에 넣을 조각이다."""

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    header = (b"IHDR", struct.pack(">IIBBBBB", 4, 4, 8, 2, 0, 0, 0))
    pixels = (b"IDAT", zlib.compress((b"\0" + b"\xff\0\0" * 4) * 4))
    chunks = (header, *extra, pixels, (b"IEND", b""))
    return b"\x89PNG\r\n\x1a\n" + b"".join(chunk(*item) for item in chunks)


def _portrait(
    media: dict[MediaSlot, practice_file.SlotFile] | None = None,
) -> practice_file.Portrait:
    layout, shade, media = DUO if media else PANEL, LIGHT, media or {}
    assert layout.split is not None
    chosen = portrait_slots(PortraitSettings(layout="duo" if media else None), layout, media)
    look = replace(
        subtitle_look(ruby=True),
        layout=layout,
        shade=shade,
        duration=12.0,
        media_slots=tuple(media),
    )
    return practice_file.Portrait(
        layout=layout_payload(layout.split, shade, media_boxes(layout, media)),
        subtitles={
            theme: subtitles.generate_with_warnings(
                UNITS[:2], aligned()[:2], replace(look, theme=theme), faces=phone_fonts.faces()
            )[0]
            for theme in THEMES
        },
        visualizer=practice_file.Visualizer(
            square=chosen.square,
            wide=chosen.wide,
            style="smooth",
            opacity=60,
            levels=[0.0, 0.5, 1.0],
            level_rate=LEVEL_RATE,
            shade=shade.changes,
            boxes=slot_boxes(layout, True),
            second=chosen.second,
            small=chosen.small,
        ),
        media=media,
    )


def build(output: Path, work: Path, *, portrait: bool = False, media: bool = False) -> None:
    sounds = {}
    for name, gain in (("mr", 1.25), ("vocals", 1.0)):
        path = work / f"{name}.m4a"
        path.write_bytes(f"{name} 자리".encode() * 50)
        sounds[name] = practice_file.Track(path, gain, 441000)
    picture = work / "사진.PNG"
    picture.write_bytes(png())
    clip = work / "칸.mp4"
    clip.write_bytes("영상 자리".encode() * 50)
    slot_files: dict[MediaSlot, practice_file.SlotFile] = {
        "third": practice_file.SlotFile("image", picture),
        "closeup": practice_file.SlotFile("video", clip),
    }
    texts: dict[VisualizerStyle, str] = {
        theme: subtitles.generate_with_warnings(
            UNITS[:2],
            aligned()[:2],
            subtitle_look(box=True, ruby=True, theme=theme),
            faces=phone_fonts.faces(),
        )[0]
        for theme in THEMES
    }
    content = practice_file.Content(
        project_id="0123456789abcdef" * 2,
        title="종이배 놀이",
        artist="Sample Band",
        semitones=-3,
        guide=True,
        guide_level_db=-7.5,
        resolution="1280x720",
        notes=[Note(6.0, 6.5, 60), Note(6.5, 7.25, 64)],
        subtitles=texts.pop("smooth"),
        theme_subtitles=texts,
        background=practice_file.Background("image", picture),
        visualizer=practice_file.Visualizer(
            square="radar",
            wide="bars",
            style="dots",
            opacity=60,
            levels=[0.0, 0.5, 1.0],
            level_rate=LEVEL_RATE,
            shade=((0.0, "dark"), (4.5, "light")),
            boxes=slot_boxes(FULL, True),
        ),
        portrait=_portrait(slot_files if media else None) if portrait else None,
    )
    practice_file.write(output, content, sounds["mr"], sounds["vocals"], NullProgress())


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        build(FIXTURE, Path(folder))
        build(PORTRAIT_FIXTURE, Path(folder), portrait=True)
        build(MEDIA_FIXTURE, Path(folder), portrait=True, media=True)
