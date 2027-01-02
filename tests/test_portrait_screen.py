"""폰을 세워 부를 때의 화면: 칸, 자막, 저장한 설정, 연습 파일."""

from __future__ import annotations

import itertools
import json
import re
import zipfile
from pathlib import Path
from typing import Any, get_args

import pytest
from pydantic import ValidationError

from tests.flat_options import subtitle_look
from tests.test_phone_subtitles import UNITS, aligned, unit
from tests.test_practice_file import fake_encoder, opened, out, save
from tests.test_screen_layout import pictured
from tests.test_server import HEADERS
from tests.test_song_library import options, renderer, song_client
from thebooth import library, phone_fonts, portrait, subtitles
from thebooth.export_settings import PortraitSettings, ScreenSettings
from thebooth.screen_layout import (
    CINEMA,
    CINEMA_PLAIN,
    DUO,
    DUO_PLAIN,
    FULL,
    PANEL,
    PANEL_PLAIN,
    PILLAR,
    PILLAR_PLAIN,
    POSTER,
    POSTER_PLAIN,
    SMALL_AREAS,
    TWIN,
    TWIN_PLAIN,
    LayoutChoice,
    PortraitChoice,
    ScreenLayout,
    choose_layout,
)
from thebooth.song_export import Drawing
from thebooth.subtitles.flow import flow_layouts, next_layouts
from thebooth.subtitles.widths import box_width_factor
from thebooth.tone import DARK, LIGHT
from thebooth.video_options import Resolution
from thebooth.visualizer.common import VisualizerStyle
from thebooth.visualizer.payload import layout_payload, slot_boxes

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
SLOTS = ("square", "wide", "second", "third", "fourth", "fifth", "sixth")


UPRIGHT: dict[PortraitChoice, tuple[ScreenLayout, ScreenLayout]] = {
    "panel": (PANEL, PANEL_PLAIN),
    "cinema": (CINEMA, CINEMA_PLAIN),
    "poster": (POSTER, POSTER_PLAIN),
    "duo": (DUO, DUO_PLAIN),
    "twin": (TWIN, TWIN_PLAIN),
    "pillar": (PILLAR, PILLAR_PLAIN),
}


@pytest.mark.parametrize("name", UPRIGHT)
def test_the_background_decides_which_cells_are_used(name: PortraitChoice) -> None:
    pictured, plain = UPRIGHT[name]
    assert choose_layout(name, "image") is pictured and choose_layout(name, "source") is pictured
    assert choose_layout(name, "solid") is plain
    for layout in (pictured, plain):
        assert layout.split is not None and layout.split.name == name
        assert (layout.split.picture is None) is (layout is plain)


@pytest.mark.parametrize("layout", [*itertools.chain(*UPRIGHT.values())])
def test_the_cells_fit_the_upright_screen(layout: ScreenLayout) -> None:
    split, (width, height) = layout.split, layout.size
    assert split is not None and split.second is not None and height > width
    assert layout.wide_alone == layout.wide
    boxes = [split.frame, split.second, split.footer, layout.wide, layout.square, *split.small]
    boxes += [split.picture] if split.picture is not None else []
    boxes += [split.closeup.box] if split.closeup is not None else []
    for left, top, right, bottom in boxes:
        assert 0 <= left < right <= width and 0 <= top < bottom <= height
        assert all(value % 2 == 0 for value in (left, top, right, bottom))
    inside = [low - high for low, high in zip(split.lyrics, split.frame, strict=True)]
    assert min(inside[:2]) >= 0 and max(inside[2:]) <= 0
    for one, two in itertools.combinations(boxes, 2):
        assert one[2] <= two[0] or two[2] <= one[0] or one[3] <= two[1] or two[3] <= one[1]


@pytest.mark.parametrize("name", UPRIGHT)
@pytest.mark.parametrize(("resolution", "factor"), [("1280x720", 1.0), ("1920x1080", 1.5)])
def test_the_lyrics_stay_in_their_cell_on_the_upright_screen(
    resolution: Resolution, factor: float, name: PortraitChoice
) -> None:
    layout = UPRIGHT[name][0]
    look = subtitle_look(
        resolution=resolution,
        ruby=True,
        title="종이배",
        artist="Sample Band",
        title_card=4.0,
        layout=layout,
        shade=LIGHT,
        duration=22.0,
    )
    ass, overflow = subtitles.generate_with_warnings(UNITS, aligned(), look)
    assert overflow == 0
    assert f"PlayResX: {720 * factor:g}\nPlayResY: {1560 * factor:g}\n" in ass
    assert layout.split is not None
    left, top, right, bottom = (value * factor for value in layout.split.lyrics)
    aligned_at = ("8", (left + right) / 2) if name == "cinema" else ("7", left)
    lines = re.findall(r"Dialogue: .*?,(JP|PRON|TRANS|NEXT),.*?\\an(\d)\\pos\((\d+),(\d+)\)", ass)
    assert {style for style, *_ in lines} == {"JP", "PRON", "TRANS", "NEXT"}
    for _, anchor, x, y in lines:
        assert (anchor, int(x)) == aligned_at and top <= int(y) < bottom
    assert all(int(x) <= right for x in re.findall(r"RUBY.*?\\pos\((\d+),", ass))


LONG = unit(
    "とても長い長い影が坂道の向こうまで伸びていく午後",
    4,
    "토테모 나가이 나가이 카게가 사카미치노 무코오마데 노비테 이쿠 고고",
    "아주 길고 긴 그림자가 언덕길 너머까지 뻗어 가는 오후의 조용한 거리",
    ((3, 4, "なが"), (5, 6, "なが"), (9, 11, "さかみち"), (12, 13, "む"), (22, 24, "ごご")),
)


@pytest.mark.parametrize("layout", [TWIN, TWIN_PLAIN, PILLAR, PILLAR_PLAIN])
@pytest.mark.parametrize("theme", ["smooth", "dots", "rpg"])
@pytest.mark.parametrize("ruby", [False, True])
@pytest.mark.parametrize("percent", [100, 180])
def test_a_long_lyric_stays_readable_in_the_column_layouts(
    percent: int, ruby: bool, theme: VisualizerStyle, layout: ScreenLayout
) -> None:
    look = subtitle_look(
        ruby=ruby, lyric_scale=percent, layout=layout, shade=LIGHT, duration=22.0, theme=theme
    )
    faces = phone_fonts.faces()
    _, overflow = subtitles.generate_with_warnings([*UNITS[:3], LONG], aligned(), look, faces=faces)
    assert overflow == 0 and layout.split is not None
    left, top, right, bottom = layout.split.lyrics
    floor = layout.split.next_top
    assert floor is not None
    sung = flow_layouts([LONG], look, None, ruby, faces)[0]
    brief = next_layouts([(LONG, sung.ratio)], look, faces)[0]
    for block, (highest, lowest) in ((sung, (top, floor)), (brief, (floor, bottom))):
        assert block.jp_size >= 24
        last = block.lines[-1]
        assert highest <= block.y and block.y + last.offset + last.size <= lowest
        for line, metrics in zip(block.lines, block.own, strict=True):
            width = box_width_factor(line.text, line.style, faces, metrics) * line.size
            assert width + max(len(line.text) - 1, 0) * line.spacing <= right - left


def test_the_app_shows_the_same_starting_views() -> None:
    text = (APP / "features/editor/portraitSettings.ts").read_text(encoding="utf-8")
    listed = re.search(r"UPRIGHT_VIEWS.*? = \{\n(.*?)\n\}", text, re.DOTALL)
    assert listed is not None
    shown = {
        name: dict(re.findall(r"(\w+): '(\w+)'", views))
        for name, views in re.findall(r"(\w+): \{(.*?)\}", listed[1])
    }
    assert set(shown) == set(UPRIGHT) == set(portrait.STARTING_VIEWS)
    assert {f"{slot}_view": view for slot, view in shown["panel"].items()} == VIEWS
    for name, layouts in UPRIGHT.items():
        for layout in layouts:
            chosen = portrait.portrait_slots(PortraitSettings(layout=name), layout)
            squares = [chosen.square, chosen.wide, *chosen.squares[1:]]
            drawn = {slot: view for slot, view in zip(SLOTS, squares, strict=True) if view}
            assert drawn == shown[name]
            assert set(drawn) == set(slot_boxes(layout, True))


def test_the_app_knows_which_cells_each_layout_has() -> None:
    editor = APP / "features/editor"
    upright = (editor / "uprightLayout.ts").read_text(encoding="utf-8")
    listed = re.search(r"WITH_SECOND_PICTURE.*?\(\[(.*?)\]\)", upright)
    assert listed is not None
    second = set(re.findall(r"'(\w+)'", listed[1]))
    text = (editor / "visualizer.ts").read_text(encoding="utf-8")
    table = re.search(r"SPLIT_SLOTS.*? = \{\n(.*?)\n\}", text, re.DOTALL)
    assert table is not None
    slots = {
        name: re.findall(r"'(\w+)'", listed)
        for name, listed in re.findall(r"(\w+): \[(.*?)\]", table[1])
    }
    assert set(slots) == set(get_args(LayoutChoice)) | set(UPRIGHT)
    for name, (framed, plain) in UPRIGHT.items():
        assert framed.split is not None and plain.split is not None
        assert (framed.split.closeup is not None) is (name in second)
        for split in (framed.split, plain.split):
            assert split.second is not None
            assert slots[name] == ["second", *SMALL_AREAS[: len(split.small)]]


def test_portrait_settings_are_left_out_until_chosen() -> None:
    plain = ScreenSettings().model_dump()
    for empty in (
        None,
        {},
        {"lyric_scale": 100},
        {"third_source": "both"},
        {"box_tone": "light"},
        {"layout": "panel"},
    ):
        assert ScreenSettings.model_validate({"portrait": empty}).model_dump() == plain
    kept = {"layout": "cinema", "sixth_view": "ridge", "outlines_off": ["fifth"]}
    assert ScreenSettings.model_validate({"portrait": kept}).model_dump()["portrait"] == kept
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
    assert set(texts) == {"smooth", "dots", "rpg", "dither"}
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

    plain = ass("plain")
    chosen = {"square_view": "trail", "lyric_scale": 60, "box_tone": "dark"}
    for name in UPRIGHT:
        assert ass(name, portrait={"layout": name, **chosen}) == plain


def test_a_plain_background_gives_the_picture_cell_to_the_radar(
    tmp_path: Path, fake_encoder: None, pictured: tuple[library.Library, library.Song]
) -> None:
    lib, song = pictured
    manifest, files, _ = _file(tmp_path, lib, song, background="solid")
    upright = manifest["screen"]["portrait"]
    assert "picture" not in upright["layout"]
    drawn = json.loads(files["portrait-visualizer.json"])
    assert drawn["boxes"]["square"] == list(PANEL_PLAIN.square)


@pytest.mark.parametrize("name", UPRIGHT)
def test_the_preview_and_the_phone_file_show_the_same_upright_screen(
    name: PortraitChoice,
    tmp_path: Path,
    fake_encoder: None,
    pictured: tuple[library.Library, library.Song],
) -> None:
    lib, song = pictured
    base = f"/songs/{song.id}"
    chosen = {"square_view": "trail", "lyric_scale": 80, "box_tone": "dark"}
    if name != "panel":
        chosen["layout"] = name
    slots = portrait.portrait_slots(PortraitSettings(layout=name), UPRIGHT[name][0])
    views = zip(SLOTS, [slots.square, slots.wide, *slots.squares[1:]], strict=True)
    with song_client(tmp_path) as client:

        def patch(value: object) -> dict[str, Any]:
            answer = client.patch(base, headers=HEADERS, json={"export_defaults": value})
            assert answer.status_code == 200, answer.text
            defaults: dict[str, Any] = answer.json()["export_defaults"]
            return defaults

        assert patch({"portrait": chosen})["portrait"] == chosen
        assert patch({"box": True})["portrait"] == chosen
        assert "portrait" not in patch({"portrait": None})

        shown: dict[str, object] = {f"{slot}_view": view for slot, view in views if view}
        shown |= {"square_view": "trail", "layout": name, "background": "image"}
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


@pytest.mark.parametrize("background", ["image", "solid"])
def test_the_phone_file_carries_the_chosen_layout_without_its_missing_cells(
    background: str,
    tmp_path: Path,
    fake_encoder: None,
    pictured: tuple[library.Library, library.Song],
) -> None:
    lib, song = pictured
    chosen = {
        "square_view": "trail",
        "sixth_view": "plexus",
        "sixth_source": "mr",
        "outlines_off": ["second", "sixth"],
    }
    cinema, files, _ = _file(
        tmp_path, lib, song, background=background, portrait={"layout": "cinema", **chosen}
    )
    assert cinema["version"] == 1
    upright = cinema["screen"]["portrait"]
    drawn = upright["visualizer"]
    views = {slot: drawn[slot] for slot in SLOTS if slot in drawn}
    assert views == {
        "square": "trail",
        "wide": "bars",
        "second": "graph",
        "third": "ring",
        "fourth": "vector",
    }
    assert (upright["layout"]["name"], "picture" in upright["layout"]) == (
        "cinema",
        background == "image",
    )
    assert drawn["outlines_off"] == ["second"] and set(drawn["sources"].values()) == {"both"}
    data = json.loads(files["portrait-visualizer.json"])
    layout = UPRIGHT["cinema"][background == "solid"]
    assert data["boxes"] == json.loads(json.dumps(slot_boxes(layout, True)))
    assert set(data["sound"]) == {"both"}

    poster, _, _ = _file(
        tmp_path, lib, song, background=background, portrait={"layout": "poster", **chosen}
    )
    again = poster["screen"]["portrait"]["visualizer"]
    assert [again[slot] for slot in SLOTS] == [
        *("trail", "bars", "graph", "ridge", "wave", "vector", "plexus")
    ]
    assert again["sources"]["sixth"] == "mr" and again["outlines_off"] == ["second", "sixth"]
