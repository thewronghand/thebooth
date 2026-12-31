"""미리보기에서 눌러 고르는 가사와 배경의 자리."""

from __future__ import annotations

import itertools
import json
import re
from pathlib import Path
from typing import Any

import pytest

from tests.flat_options import subtitle_look
from tests.test_lyric_flow import UNITS, _ass
from tests.test_practice_file import fake_encoder, opened, out, save
from tests.test_screen_layout import pictured
from tests.test_server import HEADERS
from tests.test_song_library import options, song_client
from thebooth import library
from thebooth.note import Note
from thebooth.subtitles.area import lyrics_area
from thebooth.visualizer.common import Scene

__all__ = ["fake_encoder", "pictured"]

SCREEN = {"resolution": "1280x720", "box": True, "box_opacity": 60, "draft": []}
WHOLE = [[0, 0, 1280, 720]]
FULL_LYRICS = [50, 72, 1230, 589]
NOTES = [Note(6 + i * 0.5, 6.4 + i * 0.5, 60 + i % 7) for i in range(40)]


def _boxes(ass: str) -> list[tuple[int, int, int, int]]:
    """그려진 자막 박스의 자리."""
    found = []
    for line in ass.splitlines():
        if ",BOX," in line and line.startswith("Dialogue"):
            place = re.search(r"\\pos\((\d+),(\d+)\)", line)
            assert place is not None
            x, y = int(place[1]), int(place[2])
            points = [int(value) for value in re.findall(r"-?\d+", line.split("\\p1}")[1])[:-1]]
            found.append((x, y, x + max(points[::2]), y + max(points[1::2])))
    return found


@pytest.mark.parametrize("scale", [60, 100, 130, 200])
@pytest.mark.parametrize("ruby", [False, True])
@pytest.mark.parametrize("scene", [None, Scene(NOTES, "radar", "bars"), Scene(NOTES, None, "heat")])
def test_every_subtitle_box_stays_inside_the_lyrics_area(
    scale: int, ruby: bool, scene: Scene | None
) -> None:
    values: dict[str, Any] = {"box": True, "ruby": ruby, "lyric_scale": scale}
    boxes = _boxes(_ass(scene=scene, outlines_off=("lyrics",), **values)[0])
    left, top, right, bottom = lyrics_area(subtitle_look(**values), scene, ruby)
    assert len(boxes) == len(UNITS)
    for x1, y1, x2, y2 in boxes:
        assert left - 1 <= x1 and top - 1 <= y1 and x2 <= right + 1 and y2 <= bottom + 1
    assert bottom <= (720 if scene is None else 598)


def test_the_normal_lyrics_area_leaves_room_to_press_the_background() -> None:
    assert list(lyrics_area(subtitle_look(box=True), None, False)) == pytest.approx(FULL_LYRICS)


@pytest.mark.parametrize(
    ("chosen", "lyrics", "pictures"),
    [
        ({"background": "image"}, FULL_LYRICS, WHOLE),
        ({"background": "solid"}, FULL_LYRICS, WHOLE),
        ({"background": "solid", "layout": "tall"}, FULL_LYRICS, WHOLE),
        ({"layout": "tall"}, [296, 28, 934, 392], [[28, 28, 268, 636]]),
        ({"layout": "sheet"}, [28, 28, 920, 428], [[948, 28, 1252, 240]]),
        (
            {"layout": "collage"},
            [296, 28, 960, 392],
            [[28, 28, 268, 240], [28, 268, 148, 636]],
        ),
        (
            {"layout": "collage", "third_view": "wave"},
            [296, 28, 960, 392],
            [[28, 28, 268, 240], [160, 268, 268, 636]],
        ),
        ({"layout": "strip"}, [28, 148, 836, 500], [[836, 148, 1252, 500]]),
        ({"layout": "gauge"}, [28, 442, 1252, 654], [[28, 28, 268, 432]]),
        ({"layout": "scene"}, [28, 456, 848, 654], [[28, 28, 848, 448]]),
        ({"layout": "panel"}, [28, 416, 692, 656], [[312, 94, 692, 404]]),
        ({"layout": "panel", "background": "solid"}, [28, 416, 692, 656], []),
        ({"layout": "cinema"}, [28, 504, 692, 706], [[0, 82, 720, 488]]),
        (
            {"layout": "duo"},
            [28, 458, 692, 658],
            [[28, 94, 430, 446], [372, 920, 692, 1200]],
        ),
        ({"layout": "duo", "background": "solid"}, [28, 458, 692, 658], []),
        ({"layout": "poster"}, [28, 824, 692, 1024], [[28, 94, 360, 812]]),
        (
            {"layout": "twin"},
            [28, 658, 692, 858],
            [[28, 94, 248, 646], [28, 870, 248, 1420]],
        ),
        ({"layout": "twin", "background": "solid"}, [28, 658, 692, 858], []),
        ({"layout": "pillar"}, [296, 1060, 692, 1420], [[28, 94, 276, 1420]]),
        ({"layout": "pillar", "background": "solid"}, [28, 1180, 692, 1420], []),
    ],
)
def test_the_preview_reports_where_lyrics_and_pictures_are(
    tmp_path: Path,
    pictured: tuple[library.Library, library.Song],
    chosen: dict[str, str],
    lyrics: list[float],
    pictures: list[list[float]],
) -> None:
    _, song = pictured
    body = {**SCREEN, "background": "image", **chosen}
    with song_client(tmp_path) as client:
        url = f"/songs/{song.id}/preview/subtitles"
        answer = client.post(url, headers=HEADERS, json=body)
    assert answer.status_code == 200, answer.text
    areas = answer.json()["areas"]
    assert areas["lyrics"] == pytest.approx(lyrics)
    assert areas["pictures"] == pictures


@pytest.mark.parametrize("layout", [None, "tall", "sheet", "collage", "strip", "gauge", "scene"])
def test_the_practice_file_does_not_carry_the_areas(
    tmp_path: Path,
    fake_encoder: None,
    pictured: tuple[library.Library, library.Song],
    layout: str | None,
) -> None:
    lib, song = pictured
    values = {"layout": layout} if layout else {}
    settings = options(
        out(tmp_path), formats=["boothplay"], background="image", square_view="radar", **values
    )
    manifest, files = opened(save(lib, song, settings).variants[0]["paths"]["boothplay"])
    texts = [json.loads(body) for name, body in files.items() if name.endswith(".json")]

    def keys(value: Any) -> set[str]:
        if isinstance(value, dict):
            return set(value) | set(itertools.chain(*map(keys, value.values())))
        return set(itertools.chain(*map(keys, value))) if isinstance(value, list) else set()

    assert not keys([manifest, *texts]) & {"areas", "pictures"}
    known = {"name", "picture", "canvas", "panels_stay", "closeup", "ruled"}
    for drawn in ("layout", "portrait"):
        cells = manifest["screen"].get(drawn, {})
        cells = cells.get("layout", cells) if drawn == "portrait" else cells
        assert set(cells) <= known | {"gray_contrast"}


@pytest.mark.parametrize(
    "views",
    [
        {"square_view": "radar", "wide_view": "bars"},
        {"square_view": "off", "wide_view": "bars"},
        {"layout": "tall", "square_view": "radar", "second_view": "graph"},
        {"layout": "gauge", "square_view": "radar", "third_view": "ring", "fifth_view": "wave"},
        {"layout": "panel", "square_view": "radar", "sixth_view": "spectrum"},
        {"layout": "cinema", "square_view": "ridge", "fourth_view": "vector"},
        {"layout": "poster", "square_view": "ring", "sixth_view": "spectrum"},
        {"layout": "duo", "square_view": "radar", "fifth_view": "score"},
        {"layout": "twin", "square_view": "ridge", "fourth_view": "spectrum"},
        {"layout": "pillar", "square_view": "ridge", "fourth_view": "wave"},
    ],
)
def test_the_preview_places_the_slots_where_the_scene_draws_them(
    tmp_path: Path, pictured: tuple[library.Library, library.Song], views: dict[str, str]
) -> None:
    lib, song = pictured
    body = {**SCREEN, "background": "image", **views}
    with song_client(tmp_path) as client:
        answer = client.post(f"/songs/{song.id}/preview/subtitles", headers=HEADERS, json=body)
        scene = client.get(
            f"/songs/{song.id}/visualizer", headers=HEADERS, params={"background": "image", **views}
        )
    assert answer.status_code == 200, answer.text
    assert scene.status_code == 200, scene.text
    assert answer.json()["areas"]["slots"] == scene.json()["boxes"]
