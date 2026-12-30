"""폰을 세워 부를 때의 화면: 칸, 자막, 저장한 설정, 연습 파일."""

from __future__ import annotations

import itertools
import json
import re
import zipfile
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from tests.flat_options import subtitle_look
from tests.test_phone_subtitles import UNITS, aligned
from tests.test_practice_file import fake_encoder, opened, out, save
from tests.test_screen_layout import pictured
from tests.test_server import HEADERS
from tests.test_song_library import options, renderer, song_client
from thebooth import library, portrait, subtitles
from thebooth.screen_layout import FULL, PANEL, PANEL_PLAIN, ScreenLayout, choose_layout
from thebooth.song import PortraitSettings, ScreenSettings
from thebooth.song_export import Drawing
from thebooth.tone import DARK, LIGHT
from thebooth.video_options import Resolution
from thebooth.visualizer.payload import layout_payload

__all__ = ["fake_encoder", "pictured"]

APP = Path(__file__).resolve().parents[1] / "app" / "src" / "renderer" / "src"
VIEWS = {
    "square_view": "radar",
    "wide_view": "bars",
    "second_view": "graph",
    "third_view": "ring",
    "fourth_view": "wave",
    "fifth_view": "vector",
    "sixth_view": "spectrum",
}


def test_the_background_decides_which_panel_is_used() -> None:
    assert choose_layout("panel", "image") is PANEL and choose_layout("panel", "source") is PANEL
    assert choose_layout("panel", "solid") is PANEL_PLAIN
    assert PANEL_PLAIN.split is not None and PANEL_PLAIN.split.picture is None


@pytest.mark.parametrize("layout", [PANEL, PANEL_PLAIN])
def test_the_panel_cells_fit_the_upright_screen(layout: ScreenLayout) -> None:
    split, (width, height) = layout.split, layout.size
    assert split is not None and split.second is not None and height > width
    boxes = [split.lyrics, split.second, split.footer, layout.wide, layout.square, *split.small]
    boxes += [split.picture] if split.picture is not None else []
    for left, top, right, bottom in boxes:
        assert 0 <= left < right <= width and 0 <= top < bottom <= height
        assert all(value % 2 == 0 for value in (left, top, right, bottom))
    for one, two in itertools.combinations(boxes, 2):
        assert one[2] <= two[0] or two[2] <= one[0] or one[3] <= two[1] or two[3] <= one[1]


@pytest.mark.parametrize(("resolution", "factor"), [("1280x720", 1.0), ("1920x1080", 1.5)])
def test_the_lyrics_stay_in_their_cell_on_the_upright_screen(
    resolution: Resolution, factor: float
) -> None:
    look = subtitle_look(
        resolution=resolution,
        ruby=True,
        title="종이배",
        artist="Sample Band",
        title_card=4.0,
        layout=PANEL,
        shade=LIGHT,
        duration=22.0,
    )
    ass, overflow = subtitles.generate_with_warnings(UNITS, aligned(), look)
    assert overflow == 0
    assert f"PlayResX: {720 * factor:g}\nPlayResY: {1560 * factor:g}\n" in ass
    assert PANEL.split is not None
    left, top, right, bottom = (value * factor for value in PANEL.split.lyrics)
    lines = re.findall(r"Dialogue: .*?,(JP|PRON|TRANS|NEXT),.*?\\an(\d)\\pos\((\d+),(\d+)\)", ass)
    assert {style for style, *_ in lines} == {"JP", "PRON", "TRANS", "NEXT"}
    for _, anchor, x, y in lines:
        assert (anchor, int(x)) == ("7", left) and top <= int(y) < bottom
    assert all(int(x) <= right for x in re.findall(r"RUBY.*?\\pos\((\d+),", ass))


def test_the_app_shows_the_same_starting_views() -> None:
    text = (APP / "features/editor/portraitSettings.ts").read_text(encoding="utf-8")
    listed = re.search(r"PORTRAIT_VIEWS = \{(.*?)\}", text, re.DOTALL)
    assert listed is not None
    shown = dict(re.findall(r"(\w+): '(\w+)'", listed[1]))
    assert {f"{slot}_view": view for slot, view in shown.items()} == VIEWS
    chosen = portrait.portrait_slots(PortraitSettings(), PANEL)
    squares = (*chosen.squares[:1], chosen.wide, *chosen.squares[1:])
    assert squares == tuple(VIEWS.values())


def test_portrait_settings_are_left_out_until_chosen() -> None:
    plain = ScreenSettings().model_dump()
    for empty in (None, {}, {"lyric_scale": 100}, {"third_source": "both"}, {"box_tone": "light"}):
        assert ScreenSettings.model_validate({"portrait": empty}).model_dump() == plain
    chosen = {"square_view": "off", "sixth_source": "mr", "lyric_scale": 120, "box_tone": "dark"}
    saved = ScreenSettings.model_validate({"portrait": chosen})
    assert saved.model_dump()["portrait"] == chosen
    for wrong in (
        {"third_view": "radar"},
        {"lyric_scale": 10},
        {"layout": "tall"},
        {"box_tone": "auto"},
    ):
        with pytest.raises(ValidationError):
            ScreenSettings.model_validate({"portrait": wrong})


def _file(
    tmp_path: Path, lib: library.Library, song: library.Song, **values: Any
) -> tuple[dict[str, Any], dict[str, bytes], Path]:
    settings = options(out(tmp_path), formats=["boothplay"], **values)
    path = save(lib, song, settings).variants[0]["paths"]["boothplay"]
    return *opened(path), path


def test_every_new_phone_file_carries_the_upright_screen(
    tmp_path: Path, fake_encoder: None, pictured: tuple[library.Library, library.Song]
) -> None:
    lib, song = pictured
    manifest, files, path = _file(tmp_path, lib, song, background="image")
    # 가로 화면만 아는 폰 앱도 그대로 연다.
    assert manifest["version"] == 1 and manifest["screen"]["visualizer"] is None
    upright = manifest["screen"]["portrait"]
    assert upright["layout"]["name"] == "panel" and upright["layout"]["panels_stay"] is True
    with zipfile.ZipFile(path) as bundle:
        for name in files:
            if name.startswith("portrait"):
                assert bundle.getinfo(name).compress_type == zipfile.ZIP_STORED
    drawn = json.loads(files[upright["visualizer"]["file"]])
    names = ("square", "wide", "second", "third", "fourth", "fifth", "sixth")
    assert {f"{name}_view": upright["visualizer"][name] for name in names} == VIEWS
    assert set(drawn["boxes"]) == set(names) and drawn["levels"]
    assert "both" in drawn["sound"]
    texts = {theme: files[name].decode() for theme, name in upright["subtitles"].items()}
    assert set(texts) == {"smooth", "dots", "rpg"}
    assert all("PlayResX: 720\n" in text and "Style: FOOT" in text for text in texts.values())
    assert {"mono", "jp"} <= {face["key"] for face in manifest["fonts"]}


def test_the_two_screens_are_chosen_separately(
    tmp_path: Path, fake_encoder: None, pictured: tuple[library.Library, library.Song]
) -> None:
    lib, song = pictured
    wide = {"background": "image", "layout": "tall", "square_view": "graph", "lyric_scale": 90}
    before, plain, _ = _file(tmp_path, lib, song, **wide)
    chosen = {"square_view": "trail", "third_view": "off", "lyric_scale": 70, "sixth_source": "mr"}
    after, changed, _ = _file(tmp_path, lib, song, portrait=chosen, **wide)

    def landscape(manifest: dict[str, Any], files: dict[str, bytes]) -> tuple[Any, Any]:
        screen = {key: value for key, value in manifest["screen"].items() if key != "portrait"}
        kept = {name: data for name, data in files.items() if not name.startswith("portrait")}
        return screen, kept

    assert landscape(before, plain) == landscape(after, changed)
    drawn = after["screen"]["portrait"]["visualizer"]
    assert (drawn["square"], drawn["third"], drawn["fourth"]) == ("trail", "off", "wave")
    assert drawn["sources"]["sixth"] == "mr"
    assert set(json.loads(changed["portrait-visualizer.json"])["sound"]) == {"both", "mr"}
    assert plain["portrait-smooth.ass"] != changed["portrait-smooth.ass"]


@pytest.mark.parametrize("landscape", ["dark", "light", "auto"])
def test_the_upright_screen_is_light_until_dark_is_chosen(
    landscape: str,
    tmp_path: Path,
    fake_encoder: None,
    pictured: tuple[library.Library, library.Song],
) -> None:
    lib, song = pictured
    assert PANEL.split is not None
    wide = {"background": "image", "layout": "tall", "square_view": "radar", "box_tone": landscape}
    expected = "dark" if landscape == "dark" else "light"
    for chosen, tone in ((None, "light"), ({"box_tone": "dark"}, "dark")):
        manifest, files, _ = _file(tmp_path, lib, song, portrait=chosen, **wide)
        upright = manifest["screen"]["portrait"]
        canvas = layout_payload(PANEL.split, LIGHT if tone == "light" else DARK)["canvas"]
        assert upright["layout"]["canvas"] == canvas
        assert json.loads(files["portrait-visualizer.json"])["shade"] == [[0.0, tone]]
        assert json.loads(files["visualizer.json"])["shade"] == [[0.0, expected]]


def test_the_video_does_not_know_about_the_upright_screen(
    tmp_path: Path, pictured: tuple[library.Library, library.Song]
) -> None:
    lib, song = pictured

    def ass(name: str, **values: Any) -> str:
        target = out(tmp_path) / name
        target.mkdir()
        settings = options(target, formats=["mp4"], background="image", **values)
        prepared = lib.prepare_export(song.id, settings)
        assert prepared.portrait is None and prepared.layout is FULL
        result = lib.export(song.id, settings, prepared, Drawing(video_renderer=renderer))
        text: str = result.variants[0]["paths"]["ass"].read_text(encoding="utf-8")
        return text

    assert ass(
        "chosen", portrait={"square_view": "trail", "lyric_scale": 60, "box_tone": "dark"}
    ) == ass("plain")


def test_a_plain_background_gives_the_picture_cell_to_the_radar(
    tmp_path: Path, fake_encoder: None, pictured: tuple[library.Library, library.Song]
) -> None:
    lib, song = pictured
    manifest, files, _ = _file(tmp_path, lib, song, background="solid")
    upright = manifest["screen"]["portrait"]
    assert "picture" not in upright["layout"]
    drawn = json.loads(files["portrait-visualizer.json"])
    assert drawn["boxes"]["square"] == list(PANEL_PLAIN.square)


def test_the_preview_and_the_phone_file_show_the_same_upright_screen(
    tmp_path: Path, fake_encoder: None, pictured: tuple[library.Library, library.Song]
) -> None:
    lib, song = pictured
    base = f"/songs/{song.id}"
    chosen = {"square_view": "trail", "lyric_scale": 80, "box_tone": "dark"}
    with song_client(tmp_path) as client:

        def patch(value: object) -> dict[str, Any]:
            answer = client.patch(base, headers=HEADERS, json={"export_defaults": value})
            assert answer.status_code == 200, answer.text
            defaults: dict[str, Any] = answer.json()["export_defaults"]
            return defaults

        assert patch({"portrait": chosen})["portrait"] == chosen
        assert patch({"box": True})["portrait"] == chosen
        assert "portrait" not in patch({"portrait": None})

        shown = {**VIEWS, "square_view": "trail", "layout": "panel", "background": "image"}
        shown["box_tone"] = "dark"
        body = {"resolution": "1280x720", "box": True, "box_opacity": 60, "draft": []}
        url = f"{base}/preview/subtitles"
        answer = client.post(url, headers=HEADERS, json={**body, **shown, "lyric_scale": 80})
        assert answer.status_code == 200, answer.text
        preview = answer.json()
        query = "&".join(f"{key}={value}" for key, value in shown.items())
        scene = client.get(f"{base}/visualizer?{query}", headers=HEADERS).json()
    manifest, files, _ = _file(tmp_path, lib, song, background="image", portrait=chosen)
    upright = manifest["screen"]["portrait"]
    assert preview["layout"] == upright["layout"] == scene["layout"]
    drawn = json.loads(files["portrait-visualizer.json"])
    for key in ("levels", "shade", "boxes", "sound"):
        assert drawn[key] == scene[key]

    def spots(ass: str) -> list[str]:
        return [line for line in ass.splitlines() if ",FOOT," in line and "\\p1" in line]

    assert spots(preview["ass"]) == spots(files["portrait-smooth.ass"].decode()) != []
