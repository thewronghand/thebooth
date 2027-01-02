"""화면 레이아웃의 칸, 프레임 조각, ffmpeg 명령, 저장과 응답."""

from __future__ import annotations

import itertools
import json
import re
import subprocess
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from pydantic import ValidationError

from tests.practice_fixture import png
from tests.test_practice_file import fake_encoder, made, opened, out, save
from tests.test_server import HEADERS
from tests.test_song_library import options, renderer, song_client
from tests.test_visualizer import _real_ffmpeg
from thebooth import library, project, song_background, tools, video, video_command
from thebooth.export_settings import LAYOUT_FIELDS, ExportSettings, ScreenSettings
from thebooth.note import Note
from thebooth.screen_layout import (
    COLLAGE,
    COLLAGE_SMALL,
    FULL,
    GAUGE,
    SCENE,
    SHEET,
    STRIP,
    STRIP_SMALL,
    TALL,
    Box,
    ScreenLayout,
    Split,
    choose_layout,
)
from thebooth.song_export import Drawing
from thebooth.song_preview import PreviewScreen
from thebooth.subtitle_look import SubtitleLook
from thebooth.subtitles.frame import frame_events
from thebooth.tone import LIGHT, Shade
from thebooth.video_options import Backdrop, Inset, Resolution, dimensions
from thebooth.visualizer import live
from thebooth.visualizer.common import Scene, Slots, slots
from thebooth.visualizer.payload import PANEL_COLORS, scene_payload

__all__ = ["fake_encoder"]

RESOLUTIONS: tuple[Resolution, ...] = ("1280x720", "1920x1080")
assert TALL.split is not None
SPLIT = TALL.split
TALL_VALUES = {"layout": "tall", "square_view": "radar", "wide_view": "bars"}

CSS_LUMA = (0.2126, 0.7152, 0.0722)


def picture_of(split: Split) -> Box:
    assert split.picture is not None
    return split.picture


def test_a_plain_background_falls_back_to_the_whole_screen() -> None:
    assert choose_layout("tall", "image") is TALL and choose_layout("tall", "source") is TALL
    assert choose_layout("sheet", "image") is SHEET and choose_layout("sheet", "solid") is FULL
    assert choose_layout("tall", "solid") is FULL and choose_layout(None, "image") is FULL


@pytest.mark.parametrize(
    "layout", [TALL, SHEET, COLLAGE, STRIP, COLLAGE_SMALL, STRIP_SMALL, GAUGE, SCENE]
)
def test_every_slot_lands_on_even_pixels_and_none_overlap(layout: ScreenLayout) -> None:
    split = layout.split
    assert split is not None
    lyrics = split.frame or split.lyrics
    boxes = [picture_of(split), lyrics, layout.wide, layout.square, split.footer]
    boxes += [split.second] if split.second else []
    pictures = [picture_of(split)] + ([split.closeup.box] if split.closeup else [])
    boxes += pictures[1:] + list(split.small)
    # 그림 칸은 yuv420에 바로 놓으므로 1080p에서도 짝수여야 한다.
    for picture in pictures:
        assert all((value * factor) % 2 == 0 for value in picture for factor in (1, 1.5))
    assert lyrics[0] <= split.lyrics[0] and split.lyrics[2] <= lyrics[2]
    assert lyrics[1] <= split.lyrics[1] and split.lyrics[3] <= lyrics[3]
    for one, two in itertools.combinations(boxes, 2):
        assert one[2] <= two[0] or two[2] <= one[0] or one[3] <= two[1] or two[3] <= one[1]


def test_small_slots_change_the_layout_only_when_one_is_on() -> None:
    assert choose_layout("collage", "image", small=True) is COLLAGE_SMALL
    assert choose_layout("strip", "source", small=True) is STRIP_SMALL
    assert choose_layout("collage", "image") is COLLAGE and choose_layout("strip", "image") is STRIP
    assert choose_layout("tall", "image", small=True) is TALL
    assert choose_layout("strip", "solid", small=True) is FULL
    for plain, small in ((COLLAGE, COLLAGE_SMALL), (STRIP, STRIP_SMALL)):
        assert plain.split is not None and small.split is not None
        assert small.square == plain.square
        assert picture_of(small.split) == picture_of(plain.split)
        assert small.split.lyrics == plain.split.lyrics
    for used in (True, False):
        assert choose_layout("gauge", "image", small=used) is GAUGE
        assert choose_layout("scene", "image", small=used) is SCENE
    both: Any = ("wave", "off", "ring")
    assert slots("ring", "bars", None, "trail", COLLAGE_SMALL, both) == Slots(
        "ring", "bars", "trail", "wave", None
    )
    assert slots("ring", "bars", None, "trail", COLLAGE, both) == Slots("ring", "bars", "trail")
    assert slots("ring", "bars", None, "trail", GAUGE, both) == Slots(
        "ring", "bars", "trail", "wave", None, "ring"
    )
    assert slots("ring", "bars", None, "trail", SCENE, both) == Slots("ring", "bars", None, "wave")


def test_the_second_slot_only_exists_in_the_split_layout() -> None:
    assert slots("graph", "bars", None, "radar", TALL) == Slots("graph", "bars", "radar")
    assert slots("graph", "bars", None, "radar", FULL) == Slots("graph", "bars", None)
    assert slots("graph", "bars", None, None, TALL).second is None
    assert slots("off", "off", None, "off", TALL).used is False
    assert Slots(None, None, "radar").needs_levels and not Slots("graph", "bars").needs_levels


@pytest.mark.parametrize("resolution", RESOLUTIONS)
@pytest.mark.parametrize(
    "layout", [FULL, TALL, SHEET, COLLAGE, STRIP, COLLAGE_SMALL, STRIP_SMALL, GAUGE, SCENE]
)
def test_tiles_put_every_slot_back_where_it_belongs(resolution: Resolution, layout: Any) -> None:
    split = layout.split
    seconds = ("graph", None) if split and split.second else (None,)
    places = len(split.small) if split else 0
    smalls = [
        (*picked, *(None,) * (3 - places))
        for picked in itertools.product(("wave", None), repeat=places)
    ]
    combinations = itertools.product(("radar", None), ("bars", None), seconds, smalls)
    for square, wide, second, small in combinations:
        if not (square or wide or second or any(small)):
            continue
        notes = [Note(0, 1, 60)]
        scene = Scene(notes, square, wide, (), second, layout, small)  # type: ignore[arg-type]
        request = live.FrameRequest(
            scene, shade=LIGHT, opacity=60, resolution=resolution, duration=1.0
        )
        spec, factor = request.spec["layer"], request.factor
        sent = np.zeros(request.size[::-1], int)
        rebuilt = np.zeros((spec["height"], spec["width"]), int)
        for tile in request.tiles:
            assert tile.x + tile.width <= request.size[0]
            assert tile.y + tile.height <= request.size[1]
            sent[tile.y : tile.y + tile.height, tile.x : tile.x + tile.width] += 1
            rebuilt[tile.to_y : tile.to_y + tile.height, tile.to_x : tile.to_x + tile.width] += 1
        assert sent.max() == 1 and rebuilt.max() == 1
        expected = np.zeros_like(rebuilt)
        boxes = [layout.square] * bool(square) + [layout.wide_box(bool(square))] * bool(wide)
        boxes += [split.second] if split and second else []
        if split and split.small:
            boxes += [box for box, on in zip(split.small, small, strict=False) if on]
        for box in boxes:
            x1, x2 = (round((box[i] - request.box[0]) * factor) for i in (0, 2))
            y1, y2 = (round((box[i] - request.box[1]) * factor) for i in (1, 3))
            expected[y1:y2, x1:x2] = 1
        if len(boxes) > 1:
            assert (rebuilt == expected).all()
            # 크기가 많이 다른 칸을 나란히 놓으면 빈 곳이 는다
            uneven = layout is COLLAGE or (layout is SHEET and wide is None)
            floor = 0.35 if places else 0.72 if uneven else 0.78
            assert sent.mean() > floor, (square, wide, second, small)  # 빈 곳을 적게 보낸다
        else:
            assert (rebuilt >= expected).all()
        if split:
            assert all(value % 2 == 0 for value in request.offset)


def test_the_whole_screen_payload_has_no_new_keys_and_tall_adds_the_layout() -> None:
    notes = [Note(0, 1, 60)]
    plain = scene_payload(notes, (), LIGHT, square=True)
    assert set(plain) == {"notes", "levels", "level_rate", "shade", "boxes"}
    assert plain["boxes"] == {
        "square": (40.0, 448.0, 300.0, 708.0),
        "wide": (316.0, 598.0, 1240.0, 708.0),
    }
    tall = scene_payload(notes, (), LIGHT, square=False, layout=TALL)
    assert tall["boxes"] == {
        "square": (962.0, 28.0, 1252.0, 318.0),
        "wide": (296.0, 420.0, 934.0, 636.0),
        "second": (962.0, 346.0, 1252.0, 636.0),
    }
    assert tall["layout"] == {
        "name": "tall",
        "picture": (28.0, 28.0, 268.0, 636.0),
        "canvas": {style: colors["light"] for style, colors in PANEL_COLORS.items()},
        "panels_stay": True,
    }


def test_the_whole_screen_command_stays_and_the_picture_goes_into_its_slot() -> None:
    def filters(backdrop: Backdrop) -> str:
        command = video_command.render_command(
            Path("/f"), backdrop, Path("/a.wav"), Path("/o.mp4"), 2.0, None, None
        )
        return next(part for part in command if "scale=" in part)

    fill = "force_original_aspect_ratio=increase:out_range=tv,crop="
    assert filters(Backdrop("1920x1080", image=Path("/b.png"))) == (
        f"scale=1920:1080:{fill}1920:1080,setsar=1,format=yuv420p,loop=loop=59:size=1:start=0"
    )
    inset = Inset(picture_of(SPLIT), "#E9ECF2")
    assert filters(Backdrop("1920x1080", image=Path("/b.png"), inset=inset)) == (
        f"scale=360:912:{fill}360:912,setsar=1,format=yuv420p,"
        "pad=1920:1080:42:42:color=0xE9ECF2,loop=loop=59:size=1:start=0"
    )
    assert (
        f"scale=240:608:{fill}240:608,setsar=1,format=yuv420p,pad=1280:720:28:28:color=0xE9ECF2,tpad"
        in filters(Backdrop(source_video=Path("/b.mp4"), inset=inset))
    )


@pytest.mark.parametrize("resolution", RESOLUTIONS)
def test_the_rendered_picture_fills_its_slot_and_the_rest_is_the_canvas(
    tmp_path: Path, resolution: Resolution
) -> None:
    ffmpeg = _real_ffmpeg()
    picture = tmp_path / "red.png"
    subprocess.run(
        [str(ffmpeg), "-loglevel", "error", "-f", "lavfi", "-i", "color=red:s=900x300"]
        + ["-frames:v", "1", str(picture)],
        check=True,
    )
    graph = video_command._fill(Backdrop(resolution, inset=Inset(picture_of(SPLIT), "#0D1338")))
    raw = subprocess.run(
        [str(ffmpeg), "-loglevel", "error", "-i", str(picture), "-vf", graph]
        + ["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        check=True,
        capture_output=True,
    ).stdout
    width, height = dimensions(resolution)
    frame = np.frombuffer(raw, np.uint8).reshape(height, width, 3).astype(int)
    left, top, right, bottom = (round(value * height / 720) for value in picture_of(SPLIT))
    red = frame[:, :, 0] > 150
    assert red[top:bottom, left:right].all() and red.sum() == (bottom - top) * (right - left)
    assert np.abs(frame[-5, -5] - (0x0D, 0x13, 0x38)).max() <= 3


@pytest.mark.parametrize("resolution", RESOLUTIONS)
@pytest.mark.parametrize("shape", [(1600, 900), (900, 1600)])
def test_the_closeup_cuts_where_css_would(
    tmp_path: Path, resolution: Resolution, shape: tuple[int, int]
) -> None:
    split = COLLAGE.split
    assert split is not None and split.closeup is not None
    ffmpeg, closeup, factor = _real_ffmpeg(), split.closeup, dimensions(resolution)[1] / 720
    box = [round(value * factor) for value in closeup.box]
    sizes = (box[2] - box[0], box[3] - box[1])
    cover = max(size / whole for size, whole in zip(sizes, shape, strict=True))
    # CSS: 칸에 꽉 채워 가운데를 자른 뒤 focus를 붙들고 zoom배로 키운다.
    # 칸 한가운데에 올 점을 구한다.
    x, y = (
        whole / 2 + (focus + (0.5 - focus) / closeup.zoom - 0.5) * size / cover
        for whole, size, focus in zip(shape, sizes, closeup.focus, strict=True)
    )
    picture = tmp_path / "corner.png"
    corner = f"255*clip(X+1-{x},0,1)*clip(Y+1-{y},0,1)"
    subprocess.run(
        [str(ffmpeg), "-loglevel", "error", "-f", "lavfi", "-i"]
        + [f"nullsrc=s={shape[0]}x{shape[1]},format=gray,geq=lum='{corner}'"]
        + ["-frames:v", "1", str(picture)],
        check=True,
    )
    inset = Inset(picture_of(split), "#0D1338", closeup)
    raw = subprocess.run(
        [str(ffmpeg), "-loglevel", "error", "-i", str(picture)]
        + ["-vf", video_command._fill(Backdrop(resolution, inset=inset))]
        + ["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        check=True,
        capture_output=True,
    ).stdout
    width, height = dimensions(resolution)
    frame = np.frombuffer(raw, np.uint8).reshape(height, width, 3) / 255
    seen = frame[box[1] : box[3], box[0] : box[2], 1]
    assert seen[-10].sum() == pytest.approx(sizes[0] / 2, abs=0.8)
    assert seen[:, -10].sum() == pytest.approx(sizes[1] / 2, abs=0.8)
    outside = frame[(box[1] + box[3]) // 2, (box[0] - 4, box[2] + 4)] * 255
    assert np.abs(outside - (0x0D, 0x13, 0x38)).max() <= 3


def test_only_the_collage_sends_a_closeup() -> None:
    for layout in (TALL, SHEET):
        sent = scene_payload([], (), LIGHT, square=True, layout=layout)["layout"]
        assert "closeup" not in sent
    collage = scene_payload([], (), LIGHT, square=True, layout=COLLAGE)["layout"]
    assert collage["closeup"] == {
        "box": (28.0, 268.0, 148.0, 636.0),
        "zoom": 1.7,
        "focus": (0.8, 0.85),
    }


def test_only_the_strip_sends_ruled_slots_and_a_gray_picture() -> None:
    def sent(layout: ScreenLayout) -> Any:
        return scene_payload([], (), LIGHT, square=True, layout=layout)["layout"]

    for layout in (TALL, SHEET, COLLAGE):
        assert not {"ruled", "gray_contrast"} & set(sent(layout))
    strip = sent(STRIP)
    assert (strip["ruled"], strip["gray_contrast"]) == (True, 1.15)
    assert "closeup" not in strip


@pytest.mark.parametrize("layout", [STRIP, STRIP_SMALL])
def test_the_strip_cells_tile_the_screen_without_gaps(layout: ScreenLayout) -> None:
    split = layout.split
    assert split is not None and split.frame is not None and split.second is not None
    cells = [layout.wide, split.frame, picture_of(split), split.second, layout.square]
    cells += split.small
    covered = np.zeros((720, 1280), int)
    for left, top, right, bottom in (tuple(map(int, cell)) for cell in cells):
        covered[top:bottom, left:right] += 1
    assert (covered[28:636, 28:1252] == 1).all() and covered.sum() == 608 * 1224


@pytest.mark.parametrize("resolution", RESOLUTIONS)
@pytest.mark.parametrize("contrast", [None, 1.15])
def test_the_gray_picture_matches_css(
    tmp_path: Path, resolution: Resolution, contrast: float | None
) -> None:
    split = STRIP.split
    assert split is not None
    ffmpeg, factor = _real_ffmpeg(), dimensions(resolution)[1] / 720
    for color in ((255, 0, 0), (0, 160, 40), (20, 60, 220), (250, 250, 250), (12, 8, 20)):
        picture = tmp_path / "plain.png"
        subprocess.run(
            [str(ffmpeg), "-loglevel", "error", "-y", "-f", "lavfi", "-i"]
            + ["color=0x{:02X}{:02X}{:02X}:s=320x180,format=rgb24".format(*color)]
            + ["-frames:v", "1", str(picture)],
            check=True,
        )
        inset = Inset(picture_of(split), "#0D1338", gray_contrast=contrast)
        raw = subprocess.run(
            [str(ffmpeg), "-loglevel", "error", "-i", str(picture)]
            + ["-vf", video_command._fill(Backdrop(resolution, inset=inset))]
            + ["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
            check=True,
            capture_output=True,
        ).stdout
        width, height = dimensions(resolution)
        frame = np.frombuffer(raw, np.uint8).reshape(height, width, 3).astype(int)
        left, top, right, bottom = (round(value * factor) for value in picture_of(split))
        luma = sum(w * c for w, c in zip((0.2126, 0.7152, 0.0722), color, strict=True))
        gray = min(max((luma - 127.5) * 1.15 + 127.5, 0), 255)
        expected = color if contrast is None else (gray,) * 3
        assert np.abs(frame[top + 4 : bottom - 4, left + 4 : right - 4] - expected).max() <= 4
        assert np.abs(frame[top - 4, left - 4] - (0x0D, 0x13, 0x38)).max() <= 3


@pytest.mark.parametrize("matrix", ["unknown", "bt709", "smpte170m"])
def test_the_gray_video_matches_css(tmp_path: Path, matrix: str) -> None:
    split = STRIP.split
    assert split is not None
    ffmpeg = _real_ffmpeg()
    red, _green, blue = (0.299, 0.587, 0.114) if matrix == "smpte170m" else CSS_LUMA
    left, top, right, bottom = (int(value) for value in picture_of(split))
    for color in ((255, 0, 0), (0, 160, 40), (20, 60, 220), (224, 172, 140)):
        light = red * color[0] + (1 - red - blue) * color[1] + blue * color[2]
        y = round(16 + light * 219 / 255)
        u = round(128 + (color[2] - light) * 224 / 255 / (2 * (1 - blue)))
        v = round(128 + (color[0] - light) * 224 / 255 / (2 * (1 - red)))
        source = tmp_path / "source.mp4"
        plane = f"nullsrc=s=320x180:d=0.1,format=yuv420p,geq=lum={y}:cb={u}:cr={v}"
        subprocess.run(
            [str(ffmpeg), "-loglevel", "error", "-y", "-f", "lavfi", "-i", plane]
            + ["-vf", f"setparams=colorspace={matrix}:range=tv", "-qp", "1", str(source)],
            check=True,
        )
        inset = Inset(picture_of(split), "#0D1338", gray_contrast=1.15)
        backdrop = video._checked_backdrop(Backdrop(source_video=source, inset=inset), ffmpeg)
        raw = subprocess.run(
            [str(ffmpeg), "-loglevel", "error", "-i", str(source)]
            + ["-vf", video_command._fill(backdrop)]
            + ["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"],
            check=True,
            capture_output=True,
        ).stdout
        luma = np.frombuffer(raw, np.uint8)[: 1280 * 720].reshape(720, 1280).astype(int)
        css = sum(part * value for part, value in zip(CSS_LUMA, color, strict=True))
        expected = 16 + min(max((css - 127.5) * 1.15 + 127.5, 0), 255) * 219 / 255
        seen = luma[top + 4 : bottom - 4, left + 4 : right - 4]
        assert np.abs(seen - expected).max() <= 3


@pytest.mark.parametrize("resolution", RESOLUTIONS)
def test_both_ways_of_graying_cut_the_same_part(resolution: Resolution) -> None:
    split = STRIP.split
    assert split is not None
    width, height = dimensions(resolution)
    pictures = []
    for luma_only in (True, False):
        inset = Inset(picture_of(split), "#0D1338", gray_contrast=1.15)
        backdrop = Backdrop(
            resolution, source_video=Path("source.mp4"), inset=inset, luma_only=luma_only
        )
        stripes = "nullsrc=s=1920x1080:d=1,format=yuv420p,geq=lum='16+219*mod(floor(X/9),2)':cb=128"
        raw = subprocess.run(
            [str(_real_ffmpeg()), "-loglevel", "error", "-f", "lavfi", "-i", stripes]
            + ["-vf", f"setparams=colorspace=bt709:range=tv,{video_command._fill(backdrop)}"]
            + ["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"],
            check=True,
            capture_output=True,
        ).stdout
        pictures.append(np.frombuffer(raw, np.uint8).reshape(height, width).astype(int))
    assert np.abs(pictures[0] - pictures[1]).mean() < 1


@pytest.mark.parametrize("dots", [False, True])
@pytest.mark.parametrize("resolution", RESOLUTIONS)
def test_touching_cells_share_one_line(resolution: Resolution, dots: bool) -> None:
    look = SubtitleLook(resolution=resolution, layout=STRIP, duration=10.0, dots=dots)
    tracking, lines = frame_events(look)
    assert "FOOT" in tracking and "FOOT" in lines
    corner = re.search(r"\\pos\((\d+),(\d+)\)", lines)
    assert corner is not None
    shapes = [
        [int(value) for value in shape.replace("l ", "").split()]
        for shape in lines.split("\\p2}")[1].split("{")[0].split("m ")[1:]
    ]
    factor = dimensions(resolution)[1] / 720
    line = round((2 if dots else 1) * factor * 2)
    drawn = np.zeros((round(620 * factor * 2), round(1240 * factor * 2)), bool)
    for x1, y1, _, _, x2, y2, _, _ in shapes:
        drawn[y1:y2, x1:x2] = True
    # 가사 칸을 세로로, 그림 칸과 가사 칸을 가로로 지나며 만나는 줄은 저마다 굵기가 같다.
    inside = round(100 * factor * 2)
    down = np.flatnonzero(np.diff(drawn[:, inside].astype(int), prepend=0))
    across = np.flatnonzero(np.diff(drawn[round(300 * factor * 2)].astype(int), prepend=0))
    starts = [round(value * factor * 2) for value in (0, 120, 472, 608)]
    assert down.tolist() == [edge for start in starts for edge in (start, start + line)]
    sides = [round(value * factor * 2) for value in (0, 808, 1224)]
    assert across.tolist() == [edge for start in sides for edge in (start, start + line)]


@pytest.mark.parametrize("layout", [FULL, TALL, COLLAGE, SHEET, GAUGE, SCENE])
def test_only_the_strip_draws_tracking_lines(layout: ScreenLayout) -> None:
    assert len(frame_events(SubtitleLook(layout=layout, duration=10.0))) == (layout is not FULL)


def test_new_settings_are_left_out_until_chosen() -> None:
    base = {"formats": ["mp4"], "variants": [{"key": 0}], "output_dir": "/x"}
    names = set(LAYOUT_FIELDS)
    assert not names & set(ExportSettings.model_validate(base).model_dump())
    assert not names & set(ScreenSettings().model_dump())
    assert ScreenSettings(lyric_scale=100).model_dump() == ScreenSettings().model_dump()
    chosen: dict[str, Any] = {"layout": "tall", "second_view": "off", "lyric_scale": 130}
    chosen |= {"outlines_off": ["background", "wide"]}
    chosen |= {"portrait": {"sixth_view": "ridge", "outlines_off": ["sixth"]}}
    chosen |= {"third_view": "wave", "fourth_view": "off", "third_source": "vocals"}
    chosen |= {"fifth_view": "ridge", "fifth_source": "mr"}
    chosen |= {"screen_theme": "terminal", "screen_dots": False}
    chosen |= {"tracker_colors": {"square": "blue", "third": "auto"}}
    chosen |= {"square_source": "mr", "second_source": "mr", "fourth_source": "vocals"}
    assert ScreenSettings(third_source="both").model_dump() == ScreenSettings().model_dump()
    dumped = ExportSettings.model_validate({**base, **chosen}).model_dump()
    assert {name: dumped[name] for name in names} == chosen
    for wrong in (
        {"lyric_scale": 59},
        {"lyric_scale": 181},
        {"layout": "wide"},
        {"third_view": "radar"},
        {"third_source": "drums"},
        {"screen_theme": "smooth"},
        {"screen_dots": 1},
    ):
        with pytest.raises(ValidationError):
            ScreenSettings.model_validate(wrong)


@pytest.fixture
def pictured(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> tuple[library.Library, library.Song]:
    monkeypatch.setattr(song_background, "validate_image_content", lambda *_args: None)
    lib, song = made(tmp_path)
    picture = tmp_path / "picture.png"
    picture.write_bytes(png())
    lib.set_background(song.id, picture)
    tool = tmp_path / "ffmpeg"
    tool.write_bytes(b"tool")
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: tool)
    monkeypatch.setattr(tools, "check_ass", lambda _path: None)
    return lib, lib.read(song.id)


def test_the_server_keeps_clears_and_reports_the_layout(
    tmp_path: Path, pictured: tuple[library.Library, library.Song]
) -> None:
    lib, song = pictured
    base = f"/songs/{song.id}"
    screen = {"resolution": "1280x720", "box": True, "box_opacity": 60, "draft": []}
    with song_client(tmp_path) as client:
        assert client.get(base, headers=HEADERS).status_code == 200, lib.root

        def patch(**values: object) -> dict[str, Any]:
            answer = client.patch(base, headers=HEADERS, json={"export_defaults": values})
            assert answer.status_code == 200, answer.text
            defaults: dict[str, Any] = answer.json()["export_defaults"]
            return defaults

        saved = patch(layout="tall", second_view="graph", lyric_scale=140)
        assert (saved["layout"], saved["second_view"], saved["lyric_scale"]) == (
            "tall",
            "graph",
            140,
        )
        assert patch(box=True)["layout"] == "tall"
        assert "lyric_scale" not in patch(lyric_scale=100)
        assert not {"layout", "second_view"} & set(patch(layout=None, second_view=None))

        themed = patch(screen_theme="rpg", screen_dots=False)
        assert (themed["screen_theme"], themed["screen_dots"]) == ("rpg", False)
        assert patch(box=True)["screen_theme"] == "rpg"
        cleared = patch(screen_theme=None, screen_dots=None)
        assert not {"screen_theme", "screen_dots"} & set(cleared)

        def preview(**values: object) -> dict[str, Any]:
            url = f"{base}/preview/subtitles"
            answer = client.post(url, headers=HEADERS, json={**screen, **values})
            assert answer.status_code == 200, answer.text
            body: dict[str, Any] = answer.json()
            return body

        assert "layout" not in preview()
        lettered = client.get(f"{base}/visualizer?square_view=scatter", headers=HEADERS).json()
        assert preview(square_view="scatter")["words"] == lettered["words"] != []
        assert "words" not in preview(square_view="keys")
        assert "layout" not in preview(layout="tall", background="solid")
        assert preview(layout="tall", background="solid") == preview(background="solid")
        ruled = {"layout": "sheet", "background": "image", "visualizer_style": "dots"}
        for chosen, line in (({}, 4), ({"screen_dots": True}, 4), ({"screen_dots": False}, 2)):
            assert f"m 0 0 l 1784 0 1784 {line} 0 {line}" in preview(**ruled, **chosen)["ass"]
        shown = preview(layout="tall", background="image", box_tone="light")
        assert shown["layout"]["canvas"]["smooth"] == "#E9ECF2"
        assert "Style: BOX" not in shown["ass"] and "Style: FOOT" in shown["ass"]
        query = "square_view=radar&wide_view=bars&second_view=graph&background="
        tall = client.get(f"{base}/visualizer?{query}image&layout=tall", headers=HEADERS).json()
        assert tall["layout"]["name"] == "tall" and "second" in tall["boxes"]
        plain = client.get(f"{base}/visualizer?{query}solid&layout=tall", headers=HEADERS).json()
        assert plain == client.get(f"{base}/visualizer?{query}solid", headers=HEADERS).json()


@pytest.mark.parametrize(
    ("values", "version"),
    [
        ({"box": True}, 1),
        ({"lyric_scale": 100}, 1),
        ({"lyric_scale": 90}, 3),
        ({"portrait": {"lyric_scale": 100}}, 1),
        ({"portrait": {"lyric_scale": 90}}, 3),
        ({"portrait": {"layout": "panel"}}, 1),
        ({"portrait": {"layout": "cinema"}}, 3),
        ({"portrait": {"layout": "duo"}}, 3),
        ({"portrait": {"layout": "twin"}}, 3),
        ({"portrait": {"layout": "pillar"}}, 3),
        ({"layout": "tall"}, 3),
        ({"layout": "sheet"}, 3),
        ({"layout": "collage"}, 3),
        ({"layout": "strip"}, 3),
        ({"second_view": "off"}, 3),
        ({"layout": "strip", "third_view": "wave"}, 3),
        ({"square_view": "radar"}, 1),
        ({"outlines_off": []}, 1),
        ({"outlines_off": ["square"]}, 3),
        ({"portrait": {"outlines_off": ["sixth"]}}, 3),
        ({"square_view": "spectrum"}, 3),
        ({"square_source": "both"}, 1),
        ({"square_source": "vocals"}, 3),
    ],
)
def test_only_songs_with_new_settings_get_the_new_project_version(
    tmp_path: Path, values: dict[str, Any], version: int
) -> None:
    lib, song = made(tmp_path)
    lib.update(song.id, screen=ScreenSettings.model_validate(values).model_dump(exclude_unset=True))
    target = tmp_path / "song.booth"
    project.save(lib, song.id, target)
    payload = json.loads(target.read_text(encoding="utf-8"))
    assert payload["version"] == version
    assert project.read(target).version == version


def _preview(lib: library.Library, song_id: str, **values: Any) -> str:
    screen = PreviewScreen("1280x720", True, 60, background="image", **values)
    return lib.preview_subtitles(song_id, screen, [])[0]


@pytest.mark.parametrize("name", ["tall", "sheet", "collage", "strip", "gauge", "scene"])
@pytest.mark.parametrize("lyrics", [True, False])
def test_preview_and_export_draw_the_same_split_subtitles(
    tmp_path: Path, pictured: tuple[library.Library, library.Song], lyrics: bool, name: str
) -> None:
    lib, song = pictured
    values = {**TALL_VALUES, "layout": name}
    settings = options(
        out(tmp_path), formats=["mp4"], background="image", lyrics=lyrics, box=True,
        box_tone="auto", second_view="graph", lyric_scale=130, **values,
    )  # fmt: skip
    prepared = lib.prepare_export(song.id, settings)
    # 배경이 글자 뒤에 없으므로 배경 밝기를 재지 않고 밝게 그린다.
    second: Any = None if name == "scene" else "graph"
    assert prepared.shade == LIGHT and prepared.visualizer == Slots("radar", "bars", second)
    result = lib.export(song.id, settings, prepared, Drawing(video_renderer=renderer))
    ass = result.variants[0]["paths"]["ass"].read_text(encoding="utf-8")
    assert "0:00 / " not in ass and "/ 0:02" in ass and "Style: BOX" not in ass
    assert (",JP," in ass) == lyrics
    if lyrics:
        assert ass == _preview(
            lib, song.id, box_tone="auto", second_view="graph", lyric_scale=130, **values
        )


def test_a_plain_background_exports_the_whole_screen_even_when_tall_is_saved(
    tmp_path: Path, pictured: tuple[library.Library, library.Song]
) -> None:
    lib, song = pictured

    def ass(folder: str, **values: Any) -> str:
        target = tmp_path / folder
        target.mkdir()
        settings = options(target, formats=["mp4"], background="solid", box=True, **values)
        prepared = lib.prepare_export(song.id, settings)
        result = lib.export(song.id, settings, prepared, Drawing(video_renderer=renderer))
        text: str = result.variants[0]["paths"]["ass"].read_text(encoding="utf-8")
        return text

    assert ass("tall", layout="tall", second_view="radar") == ass("plain")


def test_the_phone_file_carries_the_layout_only_when_it_is_split(
    tmp_path: Path, fake_encoder: None, pictured: tuple[library.Library, library.Song]
) -> None:
    lib, song = pictured

    def saved(**values: Any) -> tuple[dict[str, Any], dict[str, bytes]]:
        settings = options(out(tmp_path), formats=["boothplay"], **values)
        return opened(save(lib, song, settings).variants[0]["paths"]["boothplay"])

    manifest, files = saved(background="image", second_view="graph", **TALL_VALUES)
    screen, drawn = manifest["screen"], json.loads(files["visualizer.json"])
    assert manifest["version"] == 2
    assert screen["layout"]["name"] == "tall" and screen["layout"]["panels_stay"] is True
    assert screen["layout"]["picture"] == list(picture_of(SPLIT))
    assert screen["visualizer"]["second"] == "graph"
    assert SPLIT.second is not None and drawn["boxes"]["second"] == list(SPLIT.second)
    ass = files[screen["subtitles"]].decode()
    assert "Style: FOOT" in ass and "/ 0:02" in ass

    sheet, _ = saved(background="image", **{**TALL_VALUES, "layout": "sheet"})
    assert (sheet["version"], sheet["screen"]["layout"]["name"]) == (2, "sheet")
    collage, _ = saved(background="image", **{**TALL_VALUES, "layout": "collage"})
    assert collage["version"] == 2 and collage["screen"]["layout"]["closeup"]["zoom"] == 1.7
    strip, _ = saved(background="image", **{**TALL_VALUES, "layout": "strip"})
    assert strip["version"] == 2 and strip["screen"]["layout"]["gray_contrast"] == 1.15

    manifest, files = saved(background="solid", lyric_scale=150, second_view="graph", **TALL_VALUES)
    assert manifest["version"] == 1 and "layout" not in manifest["screen"]
    assert "second" not in manifest["screen"]["visualizer"]
    assert set(json.loads(files["visualizer.json"])["boxes"]) == {"square", "wide"}


def test_the_canvas_follows_the_first_tone() -> None:
    dark = Shade(((0.0, "dark"),))
    layout = scene_payload([], (), dark, square=True, layout=TALL)["layout"]
    assert layout["canvas"]["rpg"] == PANEL_COLORS["rpg"]["dark"]
