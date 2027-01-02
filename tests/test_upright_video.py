"""세로 MP4: 9:16에 담는 자리, 준비하는 자료, 파일 이름, 실제 렌더, 미리보기."""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any, cast, get_args

import numpy as np
import pytest

from tests.test_landscape_backdrop import COLLAGE, lay
from tests.test_portrait_screen import UPRIGHT
from tests.test_practice_file import fake_encoder, opened, out
from tests.test_screen_layout import pictured
from tests.test_server import HEADERS, wait_for
from tests.test_slot_layers import LAVFI, ffmpeg, green, shot
from tests.test_slot_media import Pictured, photo, unchecked_pictures
from tests.test_song_library import make_library, options, renderer, song_client
from tests.test_video_source import run
from tests.test_visualizer_live import exporting
from thebooth import export_files, library, video
from thebooth.export_settings import ExportRequest, Variant
from thebooth.melody import Note
from thebooth.screen_layout import PORTRAIT, MediaSlot, ScreenLayout
from thebooth.song_export import Drawing
from thebooth.tone import DARK
from thebooth.upright_video import UPRIGHT_FRAME, fitting
from thebooth.video_options import Orientation, Resolution
from thebooth.visualizer.common import Scene, SlotSources
from thebooth.visualizer.live import FrameRequest, FrameRequests
from thebooth.visualizer.payload import PANEL_COLORS, media_boxes

__all__ = ["exporting", "fake_encoder", "ffmpeg", "pictured", "unchecked_pictures"]

LAYOUTS = [layout for pair in UPRIGHT.values() for layout in pair]


@pytest.mark.parametrize("layout", LAYOUTS)
def test_only_empty_margins_are_cut_from_the_upright_screen(layout: ScreenLayout) -> None:
    split = layout.split
    assert split is not None
    boxes = [*media_boxes(layout, get_args(MediaSlot.__value__)).values(), split.lyrics]
    if split.picture is not None:
        boxes.append(split.picture)
    _, top, _, bottom = UPRIGHT_FRAME["kept"]
    assert all(top < box[1] and box[3] < bottom for box in boxes)


def test_the_upright_screen_keeps_its_shape_in_the_video() -> None:
    kept, placed = UPRIGHT_FRAME["kept"], UPRIGHT_FRAME["placed"]
    across = (placed[2] - placed[0]) / (kept[2] - kept[0])
    down = (placed[3] - placed[1]) / (kept[3] - kept[1])
    assert across == pytest.approx(down, rel=0.003)
    assert (kept[0], kept[2]) == (0, PORTRAIT[0])
    width, height = UPRIGHT_FRAME["size"]
    assert width * 16 == height * 9
    assert placed[0] == width - placed[2] and placed[3] - placed[1] == height


def test_the_video_is_cut_shrunk_and_filled_with_the_screen_color() -> None:
    small, large = (
        fitting("1280x720", "0x101418"),
        fitting("1920x1080", ""),
    )
    assert "crop=720:1434:0:66,scale=644:1280" in small
    assert "pad=720:1280:38:0:color=0x101418,setsar=1,format=yuv420p" in small
    assert "crop=1080:2151:0:99,scale=966:1920" in large and "pad=1080:1920:57:0" in large


def test_only_the_upright_video_says_so_in_its_name(tmp_path: Path) -> None:
    folder, variant = out(tmp_path), Variant(key=0)
    before = export_files.available_paths(folder, "곡", variant)
    paths = export_files.available_paths(folder, "곡", variant, upright=True)
    assert paths["mp4"].name == "곡 - 원키 - 세로.mp4"
    assert paths["ass"].name == "곡 - 원키 - 세로.ass"
    assert {k: v for k, v in paths.items() if k not in ("mp4", "ass")} == {
        k: v for k, v in before.items() if k not in ("mp4", "ass")
    }
    paths["mp4"].write_bytes(b"")
    again = export_files.available_paths(folder, "곡", variant, upright=True)
    assert again["mp4"].name == "곡 - 원키 - 세로 (2).mp4"


def test_the_direction_is_not_kept_with_the_song(tmp_path: Path) -> None:
    values = options(out(tmp_path), formats=["mp4"]).model_dump()
    assert ExportRequest(**values).orientation == "landscape"
    chosen = ExportRequest(**values, orientation="portrait").settings()
    assert "orientation" not in chosen.model_dump()


def test_the_upright_video_needs_only_the_upright_files(
    tmp_path: Path, pictured: Pictured, unchecked_pictures: None
) -> None:
    lib, song = pictured
    song = lay(lib, song.id, "square", photo(tmp_path))
    song = lay(lib, song.id, "third", photo(tmp_path), "portrait")
    settings = options(out(tmp_path), formats=["mp4"], **COLLAGE, portrait={"layout": "duo"})
    (lib.folder(song.id) / song.landscape_media["square"].filename).unlink()

    ready = lib.prepare_export(song.id, settings, orientation="portrait")
    assert ready.upright_video and ready.backdrops == {} and ready.visualizer is None
    assert ready.portrait is not None and set(ready.portrait.media) == {"third"}
    # 방향은 MP4에만 쓴다.
    sound = settings.model_copy(update={"formats": ("mp3",)})
    without = lib.prepare_export(song.id, sound, orientation="portrait")
    assert not without.upright_video and without.portrait is None


def _made(lib: library.Library, song_id: str, folder: Path, way: Orientation, **values: Any) -> Any:
    folder.mkdir()
    settings = options(folder, **values)
    ready = lib.prepare_export(song_id, settings, orientation=way)
    result = lib.export(song_id, settings, ready, Drawing(video_renderer=renderer))
    return {kind: path for made in result.variants for kind, path in made["paths"].items()}


def test_the_phone_file_is_the_same_next_to_either_video(
    tmp_path: Path, pictured: Pictured, fake_encoder: None
) -> None:
    lib, song = pictured
    chosen = {"portrait": {"layout": "twin", "box_tone": "dark"}, **COLLAGE}
    formats = ["mp4", "mp3", "boothplay"]
    alone = _made(lib, song.id, tmp_path / "a", "landscape", **chosen, formats=["boothplay"])
    flat = _made(lib, song.id, tmp_path / "b", "landscape", **chosen, formats=formats)
    tall = _made(lib, song.id, tmp_path / "c", "portrait", **chosen, formats=formats)
    assert opened(flat["boothplay"]) == opened(tall["boothplay"]) == opened(alone["boothplay"])
    assert tall["mp3"].name == flat["mp3"].name
    assert tall["mp4"].name == flat["mp4"].name.replace(".mp4", " - 세로.mp4")
    assert "PlayResX: 720\n" in tall["ass"].read_text(encoding="utf-8")
    assert "PlayResX: 1280\n" in flat["ass"].read_text(encoding="utf-8")


def test_the_app_chooses_the_direction_for_each_export(tmp_path: Path, pictured: Pictured) -> None:
    _, song = pictured
    body: dict[str, Any] = {"formats": ["mp4"], "variants": [{"key": 0}], "background": "image"}
    body["output_dir"] = str(out(tmp_path))
    with song_client(tmp_path, video_renderer=renderer) as client:

        def made(**values: Any) -> Path:
            url = f"/songs/{song.id}/export"
            answer = client.post(url, headers=HEADERS, json={**body, **values})
            assert answer.status_code == 202, answer.text
            done = wait_for(client, answer.json()["job_id"], "done")
            return Path(done["result"]["variants"][0]["paths"]["ass"])

        upright = made(orientation="portrait")
        assert upright.name == "song - 원키 - 세로.ass"
        assert "PlayResX: 720\n" in upright.read_text(encoding="utf-8")
        # 다음 내보내기는 다시 가로다.
        assert "PlayResX: 1280\n" in made().read_text(encoding="utf-8")


def test_the_app_is_asked_for_all_seven_cells() -> None:
    layout = UPRIGHT["panel"][0]
    sources = SlotSources("vocals", "mr", "both", "vocals", "mr", "vocals")
    scene = Scene(
        [Note(0.1, 0.5, 60)],
        "radar",
        "bars",
        levels=(0.5,),
        sources=sources,
        layout=layout,
        second="graph",
        small=("ring", "wave", "vector", "spectrum"),
    )
    spec = FrameRequest(scene, shade=DARK, opacity=60, resolution="1280x720", duration=1.0).spec
    assert spec["sixth_view"] == "spectrum" and spec["sixth_source"] == "vocals"
    assert "sixth" in spec["boxes"]


def _exported(
    lib: library.Library, song_id: str, folder: Path, frames: FrameRequests | None, **values: Any
) -> Path:
    settings = options(folder, formats=["mp4"], **values)
    ready = lib.prepare_export(song_id, settings, orientation="portrait")
    result = lib.export(song_id, settings, ready, Drawing(live_frames=frames))
    path: Path = result.variants[0]["paths"]["mp4"]
    return path


def _spot(box: tuple[float, ...], factor: float) -> tuple[int, int]:
    """세로 화면의 칸 한가운데가 영상에서 보이는 (세로, 가로) 자리."""
    kept, placed = UPRIGHT_FRAME["kept"], UPRIGHT_FRAME["placed"]
    shrunk = (placed[3] - placed[1]) / (kept[3] - kept[1])
    x, y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    return round((y - kept[1]) * shrunk * factor), round((placed[0] + x * shrunk) * factor)


@pytest.mark.parametrize("resolution", ["1280x720", "1920x1080"])
@pytest.mark.parametrize("drawn", [True, False])
def test_the_upright_video_shows_the_files_in_their_cells(
    exporting: tuple[Any, str], tmp_path: Path, ffmpeg: Path, resolution: Resolution, drawn: bool
) -> None:
    """비주얼라이저가 하나도 없어도 칸에 넣은 파일은 나온다."""
    lib, song_id = make_library(tmp_path), exporting[1]
    lay(lib, song_id, "second", green(tmp_path, ffmpeg, "video").path, "portrait")
    lay(lib, song_id, "closeup", green(tmp_path, ffmpeg, "image").path, "portrait")
    red = tmp_path / "red.png"
    run(ffmpeg, *LAVFI, "color=0xC02020:s=320x180", "-frames:v", "1", str(red))
    lib.set_background(song_id, red)
    off = {f"{slot}_view": "off" for slot in ("square", "wide", "third", "fourth", "fifth")}
    screen = {"layout": "duo", "box_tone": "dark", **({} if drawn else off)}
    requests = FrameRequests()

    def app() -> None:
        waited = requests.wait(-1)
        while not waited["requests"]:
            waited = requests.wait(waited["version"])
        request = requests.get(waited["requests"][0]["id"])
        assert request is not None
        for seq in range(request.batches):
            request.write(seq, bytes(request.batch_bytes(seq)))

    if drawn:
        threading.Thread(target=app, daemon=True).start()
    path = _exported(
        lib,
        song_id,
        out(tmp_path),
        requests if drawn else None,
        background="image",
        lyrics=False,
        resolution=resolution,
        portrait=screen,
        **{key: value for key, value in COLLAGE.items() if key != "background"},
    )
    width, height = (int(side) for side in resolution.split("x"))
    frame = shot(ffmpeg, path, cast(Resolution, f"{height}x{width}"), 10)
    layout = UPRIGHT["duo"][0]
    split = layout.split
    assert split is not None and split.closeup is not None and split.picture is not None
    factor = height / 720
    for box, color in (
        (media_boxes(layout, ["second"])["second"], (32, 192, 96)),
        (split.closeup.box, (32, 192, 96)),
        (split.picture, (192, 32, 32)),
    ):
        assert box is not None
        assert np.abs(frame[_spot(box, factor)] - color).max() <= 8, (box, color)
    canvas = PANEL_COLORS["smooth"]["dark"].lstrip("#")
    ground = [int(canvas[at : at + 2], 16) for at in (0, 2, 4)]
    # 좌우 여백, 화면 가장자리, 칸 사이가 모두 바탕색이다.
    for x in (0, round(37 * factor), round(39 * factor), round(46 * factor), height - 1):
        assert np.abs(frame[width // 2, x] - ground).max() <= 4, x


def test_the_whole_song_is_in_the_upright_video(
    exporting: tuple[Any, str], tmp_path: Path, ffmpeg: Path
) -> None:
    lib, song_id = make_library(tmp_path), exporting[1]
    off = {f"{slot}_view": "off" for slot in ("square", "wide", "second", "third", "fourth")}
    chosen = {"portrait": {"layout": "cinema", **off}, "background": "solid", "lyrics": False}
    path = _exported(lib, song_id, out(tmp_path), None, **chosen)
    song = lib.folder(song_id) / "source.wav"
    assert video.audio_duration(path) == pytest.approx(video.audio_duration(song), abs=0.1)


def test_the_preview_tells_where_the_upright_video_is_cut(
    tmp_path: Path, pictured: Pictured
) -> None:
    lib, song = pictured
    body = {"resolution": "1280x720", "box": True, "box_opacity": 60, "draft": []}
    body |= {"background": "image"}
    with song_client(tmp_path) as client:

        def shown(**values: Any) -> dict[str, Any]:
            answer = client.post(
                f"/songs/{song.id}/preview/subtitles", headers=HEADERS, json={**body, **values}
            )
            assert answer.status_code == 200, answer.text
            preview: dict[str, Any] = answer.json()
            return preview

        assert "frame" not in shown() and "frame" not in shown(layout="tall")
        upright = shown(layout="panel", square_view="starwords")
        assert upright["frame"] == {
            key: list(cast(Any, value)) for key, value in UPRIGHT_FRAME.items()
        }
        assert upright["words"] and "\\k" in upright["ass"]
        silent = shown(layout="panel", square_view="starwords", lyrics=False)
        assert silent["words"] == [] and "\\k" not in silent["ass"]
