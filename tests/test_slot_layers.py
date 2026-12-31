"""MP4에서 트래커 뒤에 까는 사진과 영상(`video_slots`)."""

from __future__ import annotations

import json
import subprocess
import threading
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tests.test_image_metadata import tiff
from tests.test_landscape_backdrop import COLLAGE, lay
from tests.test_practice_file import out
from tests.test_song_library import make_library, options
from tests.test_video_source import run
from tests.test_visualizer import _real_ffmpeg
from tests.test_visualizer_live import exporting
from thebooth import tools, video, video_slots
from thebooth.melody import Note
from thebooth.progress import NullProgress
from thebooth.screen_layout import Box, MediaSlot
from thebooth.slot_media import MediaKind
from thebooth.song_export import Drawing
from thebooth.tone import DARK
from thebooth.tracker_color import TrackerPaint
from thebooth.video_command import LayerTile, render_command
from thebooth.video_options import Backdrop, Closeup, Inset, Resolution, SlotLayer
from thebooth.video_slots import SlotFile
from thebooth.visualizer.common import Scene
from thebooth.visualizer.live import FrameRequest, FrameRequests

__all__ = ["exporting"]

COMMANDS = Path(__file__).parent / "fixtures" / "renderCommands.json"
LAVFI = ("-f", "lavfi", "-i")
BOX: Box = (963.0, 29.0, 1252.0, 318.0)
GROUND = (0x10, 0x14, 0x18)
GREEN = (32, 192, 96)


@pytest.fixture(scope="module")
def ffmpeg() -> Path:
    return _real_ffmpeg()


class Tiles:
    size = (470, 290)
    offset = (960, 28)
    tiles: tuple[LayerTile, ...] = (
        LayerTile(0, 0, 290, 290, 2, 0),
        LayerTile(290, 0, 180, 20, 0, 300),
    )
    fps = 30
    duration = 2.0


class One(Tiles):
    tiles = (LayerTile(0, 0, 470, 290, 0, 0),)


def test_videos_without_files_are_made_with_the_same_commands() -> None:
    """칸에 까는 파일이 생기기 전의 명령을 그대로 적어 둔 것과 비교한다."""
    closeup = Closeup((300.0, 28.0, 500.0, 200.0), 2.0, (0.5, 0.4))
    inset = Inset((28.0, 28.0, 268.0, 636.0), "#0B0F18", closeup, 1.2)
    backdrops = {
        "solid": Backdrop(),
        "image": Backdrop("1920x1080", image=Path("/b.png")),
        "video": Backdrop(source_video=Path("/b.mp4"), inset=inset),
    }
    made: dict[str, list[str]] = {}
    layers: dict[str, Any] = {"none": None, "one": One(), "tiles": Tiles()}
    for name, backdrop in backdrops.items():
        for kind, live in layers.items():
            for subtitle in (None, "ass=subtitle.ass"):
                made[f"{name}-{kind}-{subtitle}"] = render_command(
                    Path("/ffmpeg"),
                    backdrop,
                    Path("/a.wav"),
                    Path("/o.mp4"),
                    2.0,
                    subtitle,
                    live,
                )
    assert made == json.loads(COMMANDS.read_text(encoding="utf-8"))


def request_for(
    resolution: Resolution, seconds: float, layer: SlotLayer | None = None
) -> FrameRequest:
    loops = {} if layer is None else {"square": layer.seconds}
    scene = Scene(
        [Note(0.1, 0.5, 60)],
        "radar",
        None,
        levels=(0.5,),
        trackers=TrackerPaint(loops=loops),  # type: ignore[arg-type]
    )
    return FrameRequest(scene, shade=DARK, opacity=60, resolution=resolution, duration=seconds)


def rendered(
    tmp_path: Path,
    ffmpeg: Path,
    file: SlotFile,
    resolution: Resolution = "1280x720",
    seconds: float = 1.0,
) -> tuple[Path, SlotLayer]:
    """앱이 투명한 레이어만 보낸 것처럼 `file`을 깐 영상을 만든다."""
    sound, target = tmp_path / "sound.wav", tmp_path / "out.mp4"
    run(ffmpeg, *LAVFI, "anullsrc=r=44100:cl=mono", "-t", str(seconds), str(sound))
    work = tmp_path / "work"
    work.mkdir(exist_ok=True)
    files: dict[MediaSlot, SlotFile] = {"square": file}
    layer = video_slots.prepare(files, resolution, ffmpeg, work, NullProgress())["square"]
    request = request_for(resolution, seconds)

    def send() -> None:
        for seq in range(request.batches):
            request.write(seq, bytes(request.batch_bytes(seq)))

    sender = threading.Thread(target=send, daemon=True)
    sender.start()
    backdrop = Backdrop(resolution, slots=(layer,))
    video.render(None, sound, target, ffmpeg, backdrop, live=request)
    sender.join(5)
    return target, layer


def shot(ffmpeg: Path, path: Path, resolution: Resolution, index: int) -> np.ndarray:
    return _picture(ffmpeg, path, resolution, index, "format=rgb24", 3)


def brightness(ffmpeg: Path, path: Path, resolution: Resolution, index: int) -> np.ndarray:
    """밝기만. 색 정보는 두 픽셀에 하나라 칸의 가장자리 한 줄은 옆 색과 섞인다."""
    return _picture(ffmpeg, path, resolution, index, "extractplanes=y", 1)[..., 0]


def _picture(
    ffmpeg: Path, path: Path, resolution: Resolution, index: int, picked: str, depth: int
) -> np.ndarray:
    width, height = (int(side) for side in resolution.split("x"))
    data = subprocess.run(
        [str(ffmpeg), "-v", "error", "-i", str(path), "-vf", f"select=eq(n\\,{index}),{picked}"]
        + ["-frames:v", "1", "-f", "rawvideo", "-"],
        capture_output=True,
        check=True,
    ).stdout
    return np.frombuffer(data, np.uint8).reshape(height, width, depth).astype(int)


def green(tmp_path: Path, ffmpeg: Path, kind: str) -> SlotFile:
    path = tmp_path / ("a.png" if kind == "image" else "a.mp4")
    size: tuple[str, ...] = ("-frames:v", "1") if kind == "image" else ()
    tagged = "color=0x20C060:s=640x360:r=30:d=1"
    if kind != "image":
        tagged += ",scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"
        size = (*size, "-colorspace", "bt709", "-color_range", "tv")
    if kind == "unnamed":
        # 색 변환 방식을 적지 않은 영상. 미리보기(Chromium)는 BT.709로 읽는다.
        tagged += ",setparams=colorspace=unknown:color_primaries=unknown:color_trc=unknown"
        size = ()
    run(ffmpeg, *LAVFI, tagged, *size, str(path))
    return SlotFile(path, "image" if kind == "image" else "video", BOX)


@pytest.mark.parametrize("kind", ["image", "video", "unnamed"])
@pytest.mark.parametrize("resolution", ["1280x720", "1920x1080"])
def test_the_file_fills_exactly_its_cell_at_odd_places(
    tmp_path: Path, ffmpeg: Path, kind: str, resolution: Resolution
) -> None:
    target, _ = rendered(tmp_path, ffmpeg, green(tmp_path, ffmpeg, kind), resolution)
    frame = shot(ffmpeg, target, resolution, 15)
    gray = brightness(ffmpeg, target, resolution, 15)
    scale = frame.shape[0] / 720
    left, top, right, bottom = (int(side * scale + 0.5) for side in BOX)
    middle, center = (top + bottom) // 2, (left + right) // 2
    # 칸의 첫 줄과 마지막 줄까지 파일이고, 그 바로 바깥은 바탕이다.
    for y, x in ((middle, left), (middle, right - 1), (top, center), (bottom - 1, center)):
        assert abs(gray[y, x] - gray[middle, center]) <= 8, (y, x)
    assert np.abs(frame[middle, center] - GREEN).max() <= 6
    for y, x in ((middle, left - 1), (middle, right), (top - 1, center), (bottom, center)):
        assert abs(gray[y, x] - gray[0, 0]) <= 8, (y, x)
    for y, x in ((middle, left - 4), (middle, right + 3), (top - 4, center), (bottom + 3, center)):
        assert np.abs(frame[y, x] - GROUND).max() <= 6


@pytest.mark.parametrize(("rate", "count"), [("30", 30), ("24", 25), ("30000/1001", 37)])
def test_the_loop_does_not_drift_over_a_whole_song(
    tmp_path: Path, ffmpeg: Path, rate: str, count: int
) -> None:
    """5분 동안 되풀이해도, 앱이 고르는 시각의 장면에서 한 프레임 넘게 벗어나지 않는다."""
    clip = tmp_path / "clip.mp4"
    drawn = f"color=black:s=320x320:r={rate}"
    numbered = ("-vf", "geq=lum='16+N*5':cb=128:cr=128", "-frames:v", str(count))
    run(ffmpeg, *LAVFI, drawn, *numbered, "-pix_fmt", "yuv420p", "-crf", "1", str(clip))
    target, layer = rendered(tmp_path, ffmpeg, SlotFile(clip, "video", BOX), seconds=300)
    top, bottom = (part for part in map(float, (*rate.split("/"), "1")[:2]))
    fps = top / bottom
    assert layer.seconds == pytest.approx(count / fps, abs=1e-4)
    data = subprocess.run(
        [str(ffmpeg), "-v", "error", "-i", str(target), "-vf"]
        + ["crop=16:16:1100:170,scale=1:1:flags=area,format=gray", "-f", "rawvideo", "-"],
        capture_output=True,
        check=True,
    ).stdout
    seen = np.round(np.frombuffer(data, np.uint8).astype(float) * 219 / 255 / 5)
    assert len(seen) == 9000
    place = (np.arange(len(seen)) / 30) % layer.seconds * fps
    gap = (seen + 0.5 - place + count / 2) % count - count / 2
    # 한 장면의 가운데를 기준으로 재므로 0.5는 같은 장면, 1.5는 바로 옆 장면이다.
    assert np.abs(gap).max() <= 1.6
    assert np.abs(gap[-300:]).max() <= np.abs(gap[:300]).max() + 0.1


@pytest.mark.parametrize(("rate", "count"), [(1000, 1), (1000, 3), (120, 1)])
def test_a_clip_shorter_than_a_frame_is_still_shown(
    tmp_path: Path, ffmpeg: Path, rate: int, count: int
) -> None:
    """`.booth`에 든 영상은 다시 만들지 않으므로 한 프레임보다 짧을 수 있다."""
    clip = tmp_path / "clip.mp4"
    shape = f"color=0x20C060:s=320x320:r={rate},scale=out_color_matrix=bt709,format=yuv420p"
    run(ffmpeg, *LAVFI, shape, "-frames:v", str(count), "-colorspace", "bt709", str(clip))
    target, _ = rendered(tmp_path, ffmpeg, SlotFile(clip, "video", BOX))
    assert np.abs(shot(ffmpeg, target, "1280x720", 15)[170, 1100] - GREEN).max() <= 6


def test_a_turned_photo_is_shown_upright_and_cut_in_the_middle(
    tmp_path: Path, ffmpeg: Path
) -> None:
    plain, turned = tmp_path / "a.jpg", tmp_path / "b.jpg"
    drawn = "color=0xC02020:s=640x160,drawbox=x=240:w=160:h=160:color=0x2040C0:t=fill"
    run(ffmpeg, *LAVFI, drawn, "-frames:v", "1", str(plain))
    data, exif = plain.read_bytes(), b"Exif\0\0" + tiff(">", 6)
    turned.write_bytes(
        data[:2] + b"\xff\xe1" + (len(exif) + 2).to_bytes(2, "big") + exif + data[2:]
    )
    target, _ = rendered(tmp_path, ffmpeg, SlotFile(turned, "image", (900, 60, 1000, 460)))
    column = shot(ffmpeg, target, "1280x720", 3)[:, 950]
    # 돌리면 위아래 끝이 빨강, 가운데가 파랑인 세로 사진이다.
    assert column[80][0] > 150 and column[440][0] > 150 and column[260][2] > 150


def test_untrusted_files_are_read_with_the_same_limits(tmp_path: Path, ffmpeg: Path) -> None:
    """`.booth`에 든 영상이 다른 파일이나 주소를 읽게 하지 못한다."""
    listing = tmp_path / "slot.mp4"
    inner = green(tmp_path, ffmpeg, "video").path
    listing.write_text(f"ffconcat version 1.0\nfile '{inner.name}'\n", encoding="utf-8")
    work = tmp_path / "work"
    work.mkdir()
    kinds: tuple[MediaKind, ...] = ("video", "image")
    for kind in kinds:
        file = SlotFile(listing, kind, BOX)
        with pytest.raises(ValueError, match=video_slots.UNREADABLE):
            files: dict[MediaSlot, SlotFile] = {"square": file}
            video_slots.prepare(files, "1280x720", ffmpeg, work, NullProgress())
    command = video_slots._clip_command(
        ffmpeg, inner, work / "a.mkv", video_slots._frame(BOX, "1280x720"), 30, named=True
    )
    at = command.index("-format_whitelist")
    assert at < command.index("-i") and "-protocol_whitelist" in command[: command.index("-i")]


def test_the_app_is_told_how_long_a_turn_is() -> None:
    layer = SlotLayer(Path("a.mkv"), (0, 0), (2, 2), 30, 90_000)
    assert request_for("1280x720", 1.0, layer).spec["backdrop_loops"] == {"square": 1.0}
    plain = request_for("1280x720", 1.0).spec
    for name in ("backdrop_loops", "backdrops", "tracker_colors"):
        assert name not in plain


def test_an_exported_video_has_the_files_under_the_layer(
    exporting: tuple[Any, str], tmp_path: Path, ffmpeg: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song_id = make_library(tmp_path), exporting[1]
    lay(lib, song_id, "square", green(tmp_path, ffmpeg, "video").path)
    lay(lib, song_id, "third", green(tmp_path, ffmpeg, "image").path)
    red = tmp_path / "red.png"
    run(ffmpeg, *LAVFI, "color=0xC02020:s=320x180", "-frames:v", "1", str(red))
    lib.set_background(song_id, red)
    prepared_times: list[int] = []
    prepare = video_slots.prepare

    def counted(*args: Any) -> Any:
        prepared_times.append(len(args[0]))
        return prepare(*args)

    monkeypatch.setattr(video_slots, "prepare", counted)
    colors = {"square": "auto", "third": "blue"}
    chosen = {**COLLAGE, "layout": "gauge", "lyrics": False}
    settings = options(
        out(tmp_path),
        formats=["mp4"],
        variants=[{"key": 0}, {"key": 1}],
        tracker_colors=colors,
        **chosen,
    )
    requests = FrameRequests()
    specs: list[Any] = []

    def app() -> None:
        version, seen = -1, set[str]()
        while len(seen) < len(settings.variants):
            waited = requests.wait(version)
            version = waited["version"]
            fresh = [item["id"] for item in waited["requests"] if item["id"] not in seen]
            if not fresh or (request := requests.get(fresh[0])) is None:
                continue
            seen.add(fresh[0])
            specs.append(request.spec)
            for seq in range(request.batches):
                request.write(seq, bytes(request.batch_bytes(seq)))

    sender = threading.Thread(target=app, daemon=True)
    sender.start()
    ready = lib.prepare_export(song_id, settings)
    result = lib.export(song_id, settings, ready, Drawing(live_frames=requests))
    sender.join(10)
    assert prepared_times == [2] and len(specs) == 2
    for spec in specs:
        assert spec["backdrop_loops"] == {"square": 1.0, "third": 0}
        assert spec["tracker_colors"] == colors and set(spec["backdrops"]) == {"square", "third"}
    for variant in result.variants:
        frame = shot(tools.ffmpeg_path(Path()), variant["paths"]["mp4"], "1280x720", 10)
        for slot in ("square", "third"):
            left, top, right, bottom = specs[0]["boxes"][slot]
            seen = frame[int(top + bottom) // 2, int(left + right) // 2]
            assert np.abs(seen - GREEN).max() <= 6, (slot, seen)
