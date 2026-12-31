"""트래커 뒤에 깐 파일을 재는 범위와, 잰 값을 남기고 버리는 때."""

from __future__ import annotations

import base64
import json
import sys
import threading
import time
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tests.test_image_metadata import tiff
from tests.test_pipeline import _song
from tests.test_slot_media import _converted, clip, fake_clip, ffmpeg, put
from tests.test_song_library import make_library
from tests.test_tracker_backdrop import MEASURED, WHOLE, record_of, rgb
from tests.test_video_source import run
from thebooth import backdrop_color, failures, project, slot_backdrop, song_slot_media
from thebooth.backdrop_color import contrast, luminance, measure
from thebooth.screen_layout import DUO
from thebooth.slot_media import SlotMedia
from thebooth.tone import Tone
from thebooth.tracker_color import SlotBackdrop
from thebooth.video_command import CLIP_SECONDS
from thebooth.visualizer.common import Slots
from thebooth.visualizer.payload import PANEL_COLORS, LayerBox, media_boxes

__all__ = ["fake_clip", "ffmpeg"]

FIXTURE = Path(__file__).parents[1] / "app/tests/fixtures/trackerBackdrops.json"
LAVFI = ("-f", "lavfi", "-i")
THIRD = Slots(None, None, None, "tracker")
BOXES = media_boxes(DUO, ("third",))
THEME_INKS = {
    "smooth": {"dark": "#f2f6ff", "light": "#20242e"},
    "dots": {"dark": "#fff0cf", "light": "#1c1b19"},
    "rpg": {"dark": "#ffffff", "light": "#161d4a"},
}


@pytest.fixture
def logged(monkeypatch: pytest.MonkeyPatch) -> list[BaseException]:
    seen: list[BaseException] = []
    monkeypatch.setattr(failures, "log_unexpected", lambda exc, _level: seen.append(exc))
    return seen


@pytest.fixture
def tool(tmp_path: Path) -> Path:
    path = tmp_path / "ffmpeg"
    path.write_bytes(b"tool")
    return path


def file_in(folder: Path, name: str = "slot-third-0123456789abcdef.png") -> SlotMedia:
    folder.mkdir(exist_ok=True)
    (folder / name).write_bytes(b"picture")
    return SlotMedia(filename=name, original_name="사진.png", kind="image")


def found(folder: Path, media: SlotMedia, tool: Path) -> dict[Any, SlotBackdrop]:
    return slot_backdrop.backdrops(folder, {"third": media}, BOXES, THIRD, tool)


def test_a_ten_hour_video_is_measured_like_a_minute(tmp_path: Path, ffmpeg: Path) -> None:
    path = tmp_path / "long.mp4"
    run(ffmpeg, *LAVFI, "color=0xC04020:s=16x16:r=1/600:d=36000", str(path))
    began = time.monotonic()
    paint = measure(path, ffmpeg, "video", WHOLE)
    assert time.monotonic() - began < 10
    assert len(paint["dark"]["veil"]) == CLIP_SECONDS * backdrop_color.RATE
    assert paint["rate"] == backdrop_color.RATE


def test_no_more_than_the_wanted_bytes_are_read(monkeypatch: pytest.MonkeyPatch) -> None:
    much = "import sys\nfor _ in range(1000): sys.stdout.buffer.write(bytes(65536))"
    began = time.monotonic()
    assert len(backdrop_color._output([sys.executable, "-c", much], 100_000)) == 100_000
    assert time.monotonic() - began < 10
    # 아무것도 내지 않고 멈춘 것도 기다리지 않는다.
    monkeypatch.setattr(backdrop_color, "TIMEOUT", 0.5)
    stuck = [sys.executable, "-c", "import time; time.sleep(60)"]
    assert backdrop_color._output(stuck, 100) == b""
    assert time.monotonic() - began < 20


@pytest.mark.parametrize("kind", ["image", "video"])
@pytest.mark.parametrize("box", [(0, 0, 170, 320), (0, 0, 238, 196), (0, 0, 320, 180)])
@pytest.mark.parametrize("color", ["#f0c8b4", "#7a3020", "#f4f8ff"])
def test_a_tracker_shows_on_a_tall_picture_wrapped_in_black(
    tmp_path: Path, ffmpeg: Path, kind: Any, box: LayerBox, color: str
) -> None:
    """세로로 찍은 것을 16:9 검은 바탕으로 감싼 파일. 넓은 칸에는 띠도 보인다."""
    path = tmp_path / ("a.png" if kind == "image" else "a.mp4")
    size = ("-frames:v", "1") if kind == "image" else ()
    bars = f"color=0x{color[1:]}:s=180x320:r=10:d=1,pad=568:320:(ow-iw)/2:0:black"
    run(ffmpeg, *LAVFI, bars, *size, str(path))
    seen = backdrop_color._frames(path, ffmpeg, kind, box)[0][0].reshape(48, 48, 3)
    shown = [seen[24, 24]] if box[2] == 170 else [seen[24, 24], seen[24, 0], seen[24, -1]]
    assert np.abs(shown[0] - rgb(color)).max() < 0.03
    assert all(float(edge.max()) < 0.03 for edge in shown[1:])
    paints = measure(path, ffmpeg, kind, box)
    tones: tuple[Tone, ...] = ("dark", "light")
    for tone in tones:
        paint = paints[tone]
        for style, grounds in PANEL_COLORS.items():
            # 배경에 색이 없으면 테마 색(`artPainter.ts`의 ink)으로 그린다.
            ink = paint.get("ink", [THEME_INKS[style][tone]])[0]
            ground, veil = rgb(grounds[tone]), paint["veil"][0]
            for part in shown:
                behind = luminance(part * (1 - veil) + ground * veil)
                assert contrast(luminance(rgb(ink)), behind) >= 4.5, (tone, part)


@pytest.mark.parametrize("kind", ["image", "video"])
def test_only_the_shown_part_is_measured(tmp_path: Path, ffmpeg: Path, kind: Any) -> None:
    path = tmp_path / ("a.png" if kind == "image" else "a.mp4")
    size = ("-frames:v", "1") if kind == "image" else ()
    drawn = "color=0xF0F0F0:s=568x320:r=10:d=1,drawbox=x=194:w=180:h=320:color=0xA03020:t=fill"
    run(ffmpeg, *LAVFI, drawn, *size, str(path))
    shown = measure(path, ffmpeg, kind, (0, 0, 170, 320))["dark"]
    whole = measure(path, ffmpeg, kind, (0, 0, 568, 320))["dark"]
    assert shown["veil"][0] == 0.28 < whole["veil"][0]


def test_a_turned_photo_is_cut_the_way_it_is_shown(tmp_path: Path, ffmpeg: Path) -> None:
    """회전 값이 있는 사진(폰 사진)은 돌려서 보인다."""
    plain, turned = tmp_path / "a.jpg", tmp_path / "b.jpg"
    # 저장된 그림은 가로로 길고 양 끝이 빨강이다. 90도 돌리면 위아래 끝이 빨강인 세로 사진이 된다.
    drawn = "color=0xC02020:s=640x160,drawbox=x=240:w=160:h=160:color=0x2040C0:t=fill"
    run(ffmpeg, *LAVFI, drawn, "-frames:v", "1", str(plain))
    data, exif = plain.read_bytes(), b"Exif\0\0" + tiff(">", 6)
    head = b"\xff\xe1" + (len(exif) + 2).to_bytes(2, "big") + exif
    turned.write_bytes(data[:2] + head + data[2:])
    for box, blue in ((WHOLE, True), ((0, 0, 160, 640), False)):
        ink = rgb(measure(turned, ffmpeg, "image", box)["dark"]["ink"][0])
        assert bool(ink[2] > ink[0]) is blue


def test_the_samples_share_one_turn_evenly(tmp_path: Path, ffmpeg: Path) -> None:
    """앱 시험(`trackerTint.test.ts`)이 이 값으로 이음매의 색을 확인한다."""
    kept = json.loads(FIXTURE.read_text(encoding="utf-8"))
    assert [item["seconds"] for item in kept] == [1.7, 2.2, 5.2]
    for index, item in enumerate(kept):
        seconds = item["seconds"]
        name, pixels = ("a.gif", "bgr8") if seconds == 2.2 else ("a.mp4", "yuv420p")
        half = f"s=64x64:r=10:d={seconds / 2}"
        two = f"color=0xC04020:{half}[a];color=0x9030C0:{half}[b];[a][b]concat,format={pixels}"
        work = tmp_path / str(index)
        work.mkdir()
        path, _ = _converted(work, ffmpeg, "-filter_complex", two, "-t", str(seconds), name=name)
        backdrop = measure(path, ffmpeg, "video", WHOLE)
        assert len(backdrop["dark"]["veil"]) / backdrop["rate"] == pytest.approx(seconds, abs=0.02)
        assert backdrop["rate"] == pytest.approx(item["backdrop"]["rate"])
        for tone in ("dark", "light"):
            made, saved = backdrop[tone], item["backdrop"][tone]
            assert made["veil"] == pytest.approx(saved["veil"], abs=0.02)
            for key in ("ink", "strike"):
                assert len(made[key]) == len(saved[key])
                for one, other in zip(made[key], saved[key], strict=True):
                    assert np.abs(rgb(one) - rgb(other)).max() < 0.04


def test_each_shape_has_its_own_record(
    tmp_path: Path, tool: Path, monkeypatch: pytest.MonkeyPatch, fake_clip: None
) -> None:
    boxes: list[LayerBox] = []

    def measured(_path: Path, _ffmpeg: Path, _kind: str, box: LayerBox) -> SlotBackdrop:
        boxes.append(box)
        return MEASURED

    monkeypatch.setattr(backdrop_color, "measure", measured)
    lib = make_library(tmp_path)
    song = put(lib, lib.create(_song(tmp_path)).id, "third", clip(tmp_path))
    folder = lib.folder(song.id)
    shapes: list[LayerBox] = [(0, 0, 100, 100), (0, 0, 320, 180), (10, 10, 170, 100)]
    for box in [*shapes, *shapes]:
        shown = slot_backdrop.backdrops(folder, song.slot_media, {"third": box}, THIRD, tool)
        assert shown == {"third": MEASURED}
    assert boxes == shapes[:2]  # 셋째는 둘째와 비율이 같다.
    assert len(list((folder / "preview").glob("*.colors.json"))) == 2
    song_slot_media.delete(lib, song.id, "third")
    assert not list((folder / "preview").glob("*.colors.json"))


def test_a_kept_record_does_not_wait_for_another_file(
    tmp_path: Path, tool: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    kept, slow = file_in(tmp_path / "a"), file_in(tmp_path / "b")
    started, release = threading.Event(), threading.Event()

    def measured(path: Path, *_args: object) -> SlotBackdrop:
        if path.parent.name == "b":
            started.set()
            assert release.wait(20)
        return MEASURED

    monkeypatch.setattr(backdrop_color, "measure", measured)
    assert found(tmp_path / "a", kept, tool)
    other = threading.Thread(target=found, args=(tmp_path / "b", slow, tool))
    answers: list[object] = []
    reader = threading.Thread(target=lambda: answers.append(found(tmp_path / "a", kept, tool)))
    other.start()
    try:
        assert started.wait(10)
        reader.start()
        reader.join(5)
        assert answers == [{"third": MEASURED}]
    finally:
        release.set()
        other.join()
        reader.join()


def test_a_file_that_failed_is_not_tried_again_until_it_changes(
    tmp_path: Path, tool: Path, monkeypatch: pytest.MonkeyPatch, logged: list[BaseException]
) -> None:
    folder = tmp_path / "song"
    media = file_in(folder)
    tried: list[Path] = []

    def broken(path: Path, *_args: object) -> SlotBackdrop:
        tried.append(path)
        raise ValueError(backdrop_color.UNREADABLE)

    monkeypatch.setattr(backdrop_color, "measure", broken)
    assert [found(folder, media, tool) for _ in range(3)] == [{}, {}, {}]
    assert (len(tried), len(logged)) == (1, 1)
    (folder / media.filename).write_bytes(b"another picture")
    monkeypatch.setattr(backdrop_color, "measure", lambda *_args: MEASURED)
    assert found(folder, media, tool) == {"third": MEASURED}


@pytest.mark.parametrize("gone", ["file", "tool"])
def test_a_missing_file_or_tool_is_not_a_failure_of_the_file(
    tmp_path: Path,
    tool: Path,
    monkeypatch: pytest.MonkeyPatch,
    logged: list[BaseException],
    gone: str,
) -> None:
    folder = tmp_path / "song"
    media = file_in(folder)

    def vanish(path: Path, ffmpeg: Path, *_args: object) -> SlotBackdrop:
        if gone == "file":
            path.unlink()
            raise ValueError(backdrop_color.UNREADABLE)
        ffmpeg.unlink()
        raise FileNotFoundError(ffmpeg)

    monkeypatch.setattr(backdrop_color, "measure", vanish)
    assert found(folder, media, tool) == {} and logged == []
    file_in(folder)
    tool.write_bytes(b"tool")
    monkeypatch.setattr(backdrop_color, "measure", lambda *_args: MEASURED)
    assert found(folder, media, tool) == {"third": MEASURED}


def test_a_file_changed_while_it_is_measured_leaves_no_record(
    tmp_path: Path, tool: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    folder = tmp_path / "song"
    media = file_in(folder)

    def change(path: Path, *_args: object) -> SlotBackdrop:
        path.write_bytes(b"changed while measuring")
        return MEASURED

    monkeypatch.setattr(backdrop_color, "measure", change)
    assert found(folder, media, tool) == {"third": MEASURED}
    assert not (folder / "preview" / record_of(media.filename)).exists()


def test_a_project_with_the_same_name_and_new_content_is_measured_again(
    tmp_path: Path, tool: Path, monkeypatch: pytest.MonkeyPatch, fake_clip: None
) -> None:
    lib = make_library(tmp_path)
    song = put(lib, lib.create(_song(tmp_path), "곡").id, "third", clip(tmp_path))
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)
    folder, media = lib.folder(song.id), song.slot_media["third"]
    monkeypatch.setattr(
        backdrop_color,
        "measure",
        lambda path, *_args: {**MEASURED, "rate": len(path.read_bytes())},
    )
    before = found(folder, media, tool)["third"]["rate"]
    data = json.loads(target.read_text(encoding="utf-8"))
    data["slot_media"]["third"]["data"] = base64.b64encode(b"other content").decode()
    data["song"]["title"] = "고침"
    target.write_text(json.dumps(data), encoding="utf-8")
    project.open_file(lib, target, on_conflict="use_file")
    assert lib.read(song.id).slot_media["third"].filename == media.filename
    assert found(folder, media, tool)["third"]["rate"] == len(b"other content") != before


def test_a_tool_that_does_not_start_is_not_held_against_the_file(
    tmp_path: Path, tool: Path, monkeypatch: pytest.MonkeyPatch, logged: list[BaseException]
) -> None:
    folder = tmp_path / "song"
    media = file_in(folder)

    def refused(*_args: object) -> SlotBackdrop:
        raise PermissionError(tool)

    monkeypatch.setattr(backdrop_color, "measure", refused)
    assert found(folder, media, tool) == {} and len(logged) == 1
    monkeypatch.setattr(backdrop_color, "measure", lambda *_args: MEASURED)
    assert found(folder, media, tool) == {"third": MEASURED}
