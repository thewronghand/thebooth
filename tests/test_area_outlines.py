"""영역별 외곽선: 자막이 그리는 칸, 박스 테두리, 저장, 미리보기·내보내기·연습 파일."""

from __future__ import annotations

import itertools
import re
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from pydantic import ValidationError

from tests.flat_options import subtitle_look
from tests.test_phone_subtitles import UNITS, aligned
from tests.test_practice_file import fake_encoder, opened, out, save
from tests.test_screen_layout import TALL_VALUES, pictured
from tests.test_server import HEADERS
from tests.test_song_library import options, renderer, song_client
from thebooth import library, subtitles
from thebooth.export_settings import ExportSettings, PortraitSettings, ScreenSettings
from thebooth.screen_layout import (
    CINEMA,
    CINEMA_PLAIN,
    COLLAGE_SMALL,
    DUO,
    DUO_PLAIN,
    GAUGE,
    OUTLINE_AREAS,
    PANEL,
    PANEL_PLAIN,
    PILLAR,
    PILLAR_PLAIN,
    POSTER,
    POSTER_PLAIN,
    SCENE,
    SHEET,
    STRIP,
    STRIP_SMALL,
    TALL,
    TWIN,
    TWIN_PLAIN,
    Box,
    OutlineArea,
    ScreenLayout,
    Split,
)
from thebooth.song_export import Drawing
from thebooth.song_preview import PreviewScreen
from thebooth.subtitle_look import SubtitleLook
from thebooth.subtitles.edited import configure_edited_ass
from thebooth.subtitles.frame import frame_events
from thebooth.tone import DARK, LIGHT, Shade
from thebooth.visualizer.live import FrameRequest, FrameRequests
from thebooth.visualizer.payload import VisualizerFrameSpec, slot_boxes

__all__ = ["fake_encoder", "pictured"]

SEPARATE = [
    TALL,
    SHEET,
    COLLAGE_SMALL,
    GAUGE,
    SCENE,
    PANEL,
    PANEL_PLAIN,
    CINEMA,
    CINEMA_PLAIN,
    POSTER,
    POSTER_PLAIN,
    DUO,
    DUO_PLAIN,
    TWIN,
    TWIN_PLAIN,
    PILLAR,
    PILLAR_PLAIN,
]
Pictured = tuple[library.Library, library.Song]


def _drawn(layout: ScreenLayout, off: tuple[OutlineArea, ...]) -> np.ndarray:
    """테두리가 칠한 곳(반 픽셀 격자). 값은 겹쳐 그린 횟수가 아니라 칠했는지다."""
    look = SubtitleLook(layout=layout, duration=10.0, outlines_off=off)
    grid = np.zeros((1570 * 2, 1290 * 2), bool)
    events = [event for event in frame_events(look) if "&HC4A08E&" in event]
    assert len(events) <= 1  # 한 번에 칠해 겹친 자리가 진해지지 않는다.
    for event in events:
        place = re.search(r"\\pos\((\d+),(\d+)\)", event)
        assert place is not None
        left, top = int(place[1]) * 2, int(place[2]) * 2
        for shape in event.split("\\p2}")[1].split("{")[0].split("m ")[1:]:
            x1, y1, _, _, x2, y2, _, _ = (int(v) for v in shape.replace("l ", "").split())
            grid[top + y1 : top + y2, left + x1 : left + x2] = True
    return grid


def _ring(box: Box, spread: int = 0) -> np.ndarray:
    left, top, right, bottom = (round(value * 2) for value in box)
    grid = np.zeros((1570 * 2, 1290 * 2), bool)
    grid[top : bottom + spread, left : right + spread] = True
    grid[top + 2 : bottom + spread - 2, left + 2 : right + spread - 2] = False
    return grid


def _asked(layout: ScreenLayout) -> dict[OutlineArea, list[Box]]:
    split = layout.split
    assert split is not None
    closeup = split.closeup.box if split.closeup is not None else None
    pictures = [box for box in (split.picture, closeup) if box is not None]
    return {"lyrics": [split.frame], "background": pictures}


@pytest.mark.parametrize("layout", SEPARATE)
@pytest.mark.parametrize("off", [(), ("lyrics",), ("background",), OUTLINE_AREAS])
def test_the_lyrics_and_the_pictures_are_framed_unless_turned_off(
    layout: ScreenLayout, off: tuple[OutlineArea, ...]
) -> None:
    expected = np.zeros((1570 * 2, 1290 * 2), bool)
    for area, boxes in _asked(layout).items():
        for box in boxes if area not in off else []:
            expected |= _ring(box)
    assert np.array_equal(_drawn(layout, off), expected)


@pytest.mark.parametrize("layout", SEPARATE)
def test_the_lyric_frame_keeps_clear_of_the_text_and_the_other_cells(layout: ScreenLayout) -> None:
    split = layout.split
    assert split is not None
    left, top, right, bottom = split.frame
    inner = split.lyrics
    assert left < inner[0] and top < inner[1] and right > inner[2] and bottom > inner[3]
    width, height = layout.size
    assert left >= 0 and top >= 0 and right <= width and bottom <= height
    slots = slot_boxes(layout, True)
    drawn = [slots["square"], slots["wide"], *split.small]
    drawn += [split.second] if split.second is not None else []
    for box in [*_asked(layout)["background"], *drawn]:
        apart = box[2] < left or box[0] > right or box[3] < top or box[1] > bottom
        assert apart, box


def _strip_cells(layout: ScreenLayout) -> dict[OutlineArea, Box]:
    split = layout.split
    assert split is not None and split.picture is not None and split.second is not None
    cells: dict[OutlineArea, Box] = {
        "background": split.picture,
        "lyrics": split.frame,
        "wide": layout.wide,
        "square": layout.square,
        "second": split.second,
    }
    names: tuple[OutlineArea, ...] = ("third", "fourth")
    return cells | dict(zip(names, split.small, strict=False))


@pytest.mark.parametrize("layout", [STRIP, STRIP_SMALL])
def test_a_line_between_two_strip_cells_goes_only_when_both_are_off(layout: ScreenLayout) -> None:
    cells = _strip_cells(layout)
    for count in range(len(cells) + 1):
        for off in itertools.combinations(cells, count):
            grid = _drawn(layout, off)
            for area, (left, top, right, bottom) in cells.items():
                middle = round(left + right), round(top + bottom)
                sides = {
                    "left": (round(left * 2), middle[1]),
                    "right": (round(right * 2), middle[1]),
                    "top": (middle[0], round(top * 2)),
                    "bottom": (middle[0], round(bottom * 2)),
                }
                for x, y in sides.values():
                    touching = {
                        name
                        for name, (x1, y1, x2, y2) in cells.items()
                        if x1 * 2 <= x <= x2 * 2 and y1 * 2 <= y <= y2 * 2
                    }
                    assert area in touching
                    assert grid[y, x] == bool(touching - set(off)), (off, area)


def test_a_strip_side_shared_with_two_cells_is_cut_where_they_meet() -> None:
    # 가사 칸의 아랫변은 두 작은 칸과 두 번째 칸에 걸친다.
    grid = _drawn(STRIP_SMALL, ("lyrics", "third"))
    cells = _strip_cells(STRIP_SMALL)
    y = round(cells["third"][1] * 2)
    third, fourth = cells["third"], cells["fourth"]
    assert not grid[y, round(third[0] * 2) + 4 : round(third[2] * 2)].any()
    assert grid[y, round(fourth[0] * 2) : round(fourth[2] * 2)].all()


@pytest.mark.parametrize("off", [(), ("square",), ("wide", "third"), ("lyrics", "background")])
def test_strip_corners_have_no_gaps(off: tuple[OutlineArea, ...]) -> None:
    grid = _drawn(STRIP_SMALL, off)
    expected = np.zeros_like(grid)
    for area, box in _strip_cells(STRIP_SMALL).items():
        if area not in off:
            expected |= _ring(box, spread=2)
    assert np.array_equal(grid, expected)


def _boxes(ass: str) -> tuple[list[str], list[str]]:
    rows = [line for line in ass.splitlines() if line.startswith("Dialogue") and ",BOX," in line]
    return [row for row in rows if "\\p1" in row], [row for row in rows if "\\p2" in row]


@pytest.mark.parametrize(("dots", "line"), [(False, 2), (True, 4)])
@pytest.mark.parametrize("shade", [DARK, LIGHT, Shade(((0.0, "dark"), (8.0, "light")))])
def test_the_full_screen_box_has_a_border_that_lives_with_it(
    shade: Shade, dots: bool, line: int
) -> None:
    values: dict[str, Any] = {"box": True, "shade": shade, "dots": dots}
    fills, edges = _boxes(subtitles.generate(UNITS, aligned(), subtitle_look(**values)))
    assert len(fills) == len(edges) == len(UNITS)
    for fill, edge in zip(fills, edges, strict=True):
        assert fill.split(",")[:3] == edge.split(",")[:3]
        assert re.findall(r"\\pos\(\d+,\d+\)", fill) == re.findall(r"\\pos\(\d+,\d+\)", edge)
        size = [max(map(int, re.findall(r"-?\d+", row.split("}")[1]))) for row in (fill, edge)]
        assert size[1] == size[0] * 2
        inner = re.search(r" m \d+ (\d+) b", edge)
        assert inner is not None and int(inner[1]) == line
        assert "\\1c&HC4A08E&\\1a&HB0&" in edge or "\\1c&HA69187&\\1a&H40&" in edge
    off = subtitles.generate(UNITS, aligned(), subtitle_look(**values, outlines_off=("lyrics",)))
    assert _boxes(off) == (fills, [])
    bare = subtitles.generate(UNITS, aligned(), subtitle_look(shade=shade, dots=dots))
    assert _boxes(bare) == ([], [])


def test_changing_the_box_of_edited_subtitles_keeps_the_border() -> None:
    ass = subtitles.generate(UNITS, aligned(), subtitle_look(box=True, box_opacity=60, shade=LIGHT))
    _, edges = _boxes(ass)
    fills, kept = _boxes(configure_edited_ass(ass, "1280x720", True, 30))
    assert kept == edges and fills != _boxes(ass)[0]
    assert _boxes(configure_edited_ass(ass, "1280x720", False, None)) == ([], [])


def test_the_same_choice_is_saved_the_same_way() -> None:
    plain = ScreenSettings().model_dump()
    assert ScreenSettings.model_validate({"outlines_off": []}).model_dump() == plain
    for model in (ScreenSettings, PortraitSettings):
        mixed = model.model_validate({"outlines_off": ["square", "lyrics", "square"]})
        assert mixed.model_dump()["outlines_off"] == ["lyrics", "square"]
    upright = PortraitSettings.model_validate({"outlines_off": ["sixth"]})
    assert upright.model_dump() == {"outlines_off": ["sixth"]}
    for wrong in (["sixth"], ["title"], "lyrics"):
        with pytest.raises(ValidationError):
            ScreenSettings.model_validate({"outlines_off": wrong})
    base = {"formats": ["mp4"], "variants": [{"key": 0}], "output_dir": "/x"}
    assert "outlines_off" not in ExportSettings.model_validate(base).model_dump()


def test_the_server_saves_the_two_screens_separately(tmp_path: Path, pictured: Pictured) -> None:
    _, song = pictured
    base = f"/songs/{song.id}"
    with song_client(tmp_path) as client:

        def patch(**values: object) -> dict[str, Any]:
            answer = client.patch(base, headers=HEADERS, json={"export_defaults": values})
            assert answer.status_code == 200, answer.text
            defaults: dict[str, Any] = answer.json()["export_defaults"]
            return defaults

        assert patch(outlines_off=["wide", "background"])["outlines_off"] == ["background", "wide"]
        both = patch(portrait={"outlines_off": ["sixth", "lyrics"]})
        assert both["portrait"] == {"outlines_off": ["lyrics", "sixth"]}
        assert both["outlines_off"] == ["background", "wide"]
        cleared = patch(outlines_off=None)
        assert "outlines_off" not in cleared and cleared["portrait"] == both["portrait"]


class _Stop(Exception):
    pass


class _Asked(FrameRequests):
    """앱에 보낼 그리기 요청만 받아 두고 내보내기를 멈춘다."""

    spec: VisualizerFrameSpec

    def open(self, request: FrameRequest) -> Any:
        self.spec = request.spec
        raise _Stop


@pytest.mark.parametrize("name", [None, "tall", "strip"])
def test_the_preview_the_video_and_the_phone_file_share_the_choice(
    tmp_path: Path, fake_encoder: None, pictured: Pictured, name: str | None
) -> None:
    lib, song = pictured
    off: list[OutlineArea] = ["lyrics", "background", "square"]
    values: dict[str, Any] = {**TALL_VALUES, "layout": name, "box_tone": "dark"}
    screen = PreviewScreen(
        "1280x720", True, 60, background="image", outlines_off=tuple(off), **values
    )
    shown = lib.preview_subtitles(song.id, screen, [])[0]
    asked = {"background": "image", "box": True, "box_opacity": 60, **values}
    settings = options(out(tmp_path), formats=["mp4"], outlines_off=off, **asked)
    prepared = lib.prepare_export(song.id, settings)
    result = lib.export(song.id, settings, prepared, Drawing(video_renderer=renderer))
    assert result.variants[0]["paths"]["ass"].read_text(encoding="utf-8") == shown
    assert prepared.outlines_off == ("background", "lyrics", "square")

    frames = _Asked()
    with pytest.raises(_Stop):
        lib.export(song.id, settings, prepared, Drawing(live_frames=frames))
    assert frames.spec["outlines_off"] == ["background", "lyrics", "square"]

    phone = options(out(tmp_path), formats=["boothplay"], outlines_off=off, **asked)
    manifest, files = opened(save(lib, song, phone).variants[0]["paths"]["boothplay"])
    assert manifest["screen"]["visualizer"]["outlines_off"] == ["square"]
    assert manifest["version"] == 2
    ass = files[manifest["screen"]["subtitles"]].decode()

    def lines(text: str) -> list[str]:
        return [row for row in text.splitlines() if "\\p2" in row]

    assert lines(ass) == lines(shown)
    assert "outlines_off" not in manifest["screen"]["portrait"]["visualizer"]


def test_only_drawn_cells_reach_the_phone_file(
    tmp_path: Path, fake_encoder: None, pictured: Pictured
) -> None:
    lib, song = pictured
    off = ["lyrics", "third"]
    chosen = {"outlines_off": ["sixth", "background"]}
    settings = options(
        out(tmp_path), formats=["boothplay"], background="solid",
        square_view="radar", outlines_off=off, portrait=chosen,
    )  # fmt: skip
    manifest, _ = opened(save(lib, song, settings).variants[0]["paths"]["boothplay"])
    screen = manifest["screen"]
    assert manifest["version"] == 1 and "outlines_off" not in screen["visualizer"]
    assert screen["portrait"]["visualizer"]["outlines_off"] == ["sixth"]


def test_the_upright_subtitles_follow_only_the_upright_choice(
    tmp_path: Path, fake_encoder: None, pictured: Pictured
) -> None:
    lib, song = pictured

    def written(**values: Any) -> tuple[str, str]:
        settings = options(
            out(tmp_path), formats=["boothplay"], background="image", layout="tall", **values
        )
        _, files = opened(save(lib, song, settings).variants[0]["paths"]["boothplay"])
        (wide,) = (name for name in files if name in ("subtitles.ass", "smooth.ass"))
        return files[wide].decode(), files["portrait-smooth.ass"].decode()

    wide, upright = written()
    changed = written(portrait={"outlines_off": ["lyrics"]})
    assert changed[0] == wide and changed[1] != upright
    changed = written(outlines_off=["lyrics"])
    assert changed[0] != wide and changed[1] == upright


def test_the_preview_request_can_turn_areas_off(tmp_path: Path, pictured: Pictured) -> None:
    _, song = pictured
    body = {"resolution": "1280x720", "box": True, "box_opacity": 60, "draft": []}
    body |= {"background": "image", "layout": "sheet"}
    with song_client(tmp_path) as client:

        def lines(**values: object) -> int:
            url = f"/songs/{song.id}/preview/subtitles"
            answer = client.post(url, headers=HEADERS, json={**body, **values})
            assert answer.status_code == 200, answer.text
            return sum(row.count(" l ") for row in answer.json()["ass"].splitlines())

        both = lines()
        assert lines(outlines_off=["lyrics"]) == lines(outlines_off=["background"]) == both - 4
        assert lines(outlines_off=["background", "lyrics", "sixth"]) == both - 8


def test_the_sheet_and_strip_frames_stay_where_they_were() -> None:
    assert SHEET.split is not None and STRIP.split is not None
    assert SHEET.split.frame == (28, 28, 920, 428)
    assert STRIP.split.frame == (28, 148, 836, 500)


def _split(layout: ScreenLayout) -> Split:
    assert layout.split is not None
    return layout.split


# 가사 테두리와 같은 줄이나 열에 있어 가장자리가 맞아야 하는 칸
LINED_UP: dict[str, tuple[ScreenLayout, dict[str, list[Box | None]]]] = {
    "tall": (TALL, {"top": [TALL.square], "sides": [TALL.wide]}),
    "sheet": (
        SHEET,
        {"top": [_split(SHEET).picture], "left": [_split(SHEET).second], "right": [SHEET.wide]},
    ),
    "collage": (
        COLLAGE_SMALL,
        {"top": [COLLAGE_SMALL.square], "sides": [COLLAGE_SMALL.wide]},
    ),
    "strip": (STRIP, {"top": [_split(STRIP).picture], "bottom": [_split(STRIP).picture]}),
    "gauge": (GAUGE, {"left": [_split(GAUGE).picture], "right": [GAUGE.square]}),
    "scene": (
        SCENE,
        {
            "sides": [_split(SCENE).picture],
            "top": [*_split(SCENE).small],
            "bottom": [*_split(SCENE).small],
        },
    ),
    "panel": (PANEL, {"sides": [PANEL.wide]}),
    "cinema": (CINEMA, {"sides": [CINEMA.wide]}),
    "poster": (POSTER, {"sides": [POSTER.wide]}),
    "duo": (DUO, {"sides": [DUO.wide]}),
    "twin": (TWIN, {"left": [_split(TWIN).picture], "right": [TWIN.wide, TWIN.square]}),
    "pillar": (
        PILLAR,
        {
            "sides": [PILLAR.wide, PILLAR.square, _split(PILLAR).second],
            "bottom": [_split(PILLAR).picture],
        },
    ),
}
EDGES = {"left": (0,), "top": (1,), "right": (2,), "bottom": (3,), "sides": (0, 2)}


@pytest.mark.parametrize("name", LINED_UP)
def test_the_lyric_frame_lines_up_with_its_neighbours(name: str) -> None:
    layout, neighbours = LINED_UP[name]
    frame = _split(layout).frame
    for side, boxes in neighbours.items():
        for box in boxes:
            assert box is not None
            assert [box[edge] for edge in EDGES[side]] == [frame[edge] for edge in EDGES[side]]


def test_the_cells_beside_the_large_picture_are_evenly_spaced() -> None:
    column = [SCENE.square, SCENE.wide, _split(SCENE).small[0]]
    assert [below[1] - above[3] for above, below in itertools.pairwise(column)] == [28.0, 28.0]
