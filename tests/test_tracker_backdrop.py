"""트래커 뒤에 까는 사진·영상과 트래커 색."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tests.test_pipeline import _song
from tests.test_portrait_screen import _file
from tests.test_practice_file import fake_encoder
from tests.test_screen_layout import pictured
from tests.test_server import HEADERS
from tests.test_slot_media import (
    SCREEN,
    Pictured,
    clip,
    fake_clip,
    ffmpeg,
    photo,
    put,
    unchecked_pictures,
)
from tests.test_song_library import make_library, song_client
from tests.test_video_source import run
from thebooth import backdrop_color, failures, project, slot_backdrop, song_slot_media
from thebooth.backdrop_color import Floats, contrast, follow, luminance
from thebooth.export_settings import PortraitSettings, ScreenSettings
from thebooth.portrait import covered_slots, portrait_slots
from thebooth.project import workspace
from thebooth.screen_layout import DUO, MediaSlot
from thebooth.tone import Tone
from thebooth.tracker_color import SlotBackdrop
from thebooth.visualizer.common import VisualizerStyle
from thebooth.visualizer.payload import PANEL_COLORS, LayerBox

__all__ = ["fake_clip", "fake_encoder", "ffmpeg", "pictured", "unchecked_pictures"]

WHOLE: LayerBox = (0, 0, 100, 100)
TRACKED = {"layout": "duo", "third_view": "tracker", "fourth_view": "tracker"}
MEASURED: SlotBackdrop = {"rate": 2, "dark": {"veil": [0.3]}, "light": {"veil": [0.4]}}
# 앱이 사진·영상 위에 그리는 바탕과 잉크. `artPainter.ts`와 같은지 앱 시험이 비교한다.
TRACKER_COLORS: dict[VisualizerStyle, dict[Tone, tuple[str, str]]] = {
    "smooth": {"dark": ("#0b0f18", "#f2f6ff"), "light": ("#e9ecf2", "#20242e")},
    "dots": {"dark": ("#0c0a07", "#fff0cf"), "light": ("#f7f6f3", "#1c1b19")},
    "rpg": {"dark": ("#0d1338", "#ffffff"), "light": ("#e6ecfb", "#161d4a")},
    "synth": {"dark": ("#0d0d2e", "#f3eeff"), "light": ("#f8ecf2", "#2b1552")},
    "dither": {"dark": ("#0d0c10", "#f5f3f8"), "light": ("#f1edf8", "#29272b")},
    "akira": {"dark": ("#0d0a0c", "#fcd3e1"), "light": ("#f6f0f2", "#4d0c27")},
    "jelly": {"dark": ("#0d0b0c", "#f6f3f4"), "light": ("#faf7f6", "#292829")},
    "riso": {"dark": ("#0d1026", "#cfe3f6"), "light": ("#e9ecf2", "#182c52")},
}


def record_of(filename: str) -> str:
    """「그림 두 칸」의 셋째 칸(238×196)에 남기는 기록 이름."""
    return f"{filename}.1214.colors.json"


def rgb(color: str) -> Floats:
    return np.array([int(color[at : at + 2], 16) for at in (1, 3, 5)]) / 255


def scenes(*colors: str, points: int = 64) -> Floats:
    return np.stack([np.tile(rgb(color), (points, 1)) for color in colors])


@pytest.fixture
def measured(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    seen: list[str] = []

    def measure(path: Path, _ffmpeg: Path, _kind: str, _box: LayerBox) -> SlotBackdrop:
        seen.append(path.name)
        return MEASURED

    monkeypatch.setattr(backdrop_color, "measure", measure)
    return seen


def test_a_tracker_slot_with_a_file_is_still_drawn() -> None:
    saved = PortraitSettings.model_validate({**TRACKED, "third_source": "mr"})
    chosen = portrait_slots(saved, DUO, ("wide", "third", "closeup", "square"))
    assert (chosen.third, chosen.square, chosen.wide) == ("tracker", None, None)
    assert chosen.sources.third == "mr"
    files: tuple[MediaSlot, ...] = ("wide", "third", "closeup")
    assert set(covered_slots(files, chosen)) == {"wide", "closeup"}
    # 그릴 것이 없으면(음정을 재지 않은 곡) 파일이 칸을 채운다.
    assert set(covered_slots(files, None)) == set(files)


def test_tracker_colors_are_left_out_until_chosen(tmp_path: Path) -> None:
    plain = ScreenSettings().model_dump()
    for empty in ("null", "{}"):
        portrait = json.loads(f'{{"portrait": {{"tracker_colors": {empty}}}}}')
        assert ScreenSettings.model_validate(portrait).model_dump() == plain
    for wrong in ({"third": "cyan"}, {"wide": "blue"}, {"closeup": "auto"}):
        with pytest.raises(ValueError):
            PortraitSettings.model_validate({"tracker_colors": wrong})

    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)
    assert json.loads(target.read_text(encoding="utf-8"))["version"] == 1
    before = (lib.folder(song.id) / "song.json").read_bytes()
    assert b'"tracker_colors"' not in before
    digest = workspace.workspace_digests(lib, lib.read(song.id))
    chosen = {"third_view": "tracker", "tracker_colors": {"third": "auto", "fourth": "pink"}}
    with song_client(tmp_path) as client:
        body = {"export_defaults": {"portrait": chosen}}
        answer = client.patch(f"/songs/{song.id}", headers=HEADERS, json=body)
        assert answer.json()["export_defaults"]["portrait"] == chosen
        assert workspace.workspace_digests(lib, lib.read(song.id)) != digest
        project.save(lib, song.id, target)
        saved = json.loads(target.read_text(encoding="utf-8"))
        assert saved["version"] == 3
        assert '"tracker_colors"' in json.dumps(saved)


@pytest.mark.parametrize("way", ["dark", "light"])
def test_colors_stand_out_from_every_backdrop(way: str) -> None:
    colors = ["#ff2020", "#ffffff", "#000000", "#2050ff", "#ffe000", "#103010", "#808080"]
    order = [*colors, *reversed(colors), "#ff2020", "#2050ff", "#ff2020", "#00ff00"]
    frames = scenes(*order)
    paint = follow(frames)[way]  # type: ignore[literal-required]
    assert len(paint["veil"]) == len(paint["ink"]) == len(paint["strike"]) == len(order)
    for index, frame in enumerate(frames):
        average, veil = frame.mean(axis=0), paint["veil"][index]
        for grounds in TRACKER_COLORS.values():
            ground = rgb(grounds[way][0])  # type: ignore[index]
            behind = luminance(average * (1 - veil) + ground * veil)
            ink, strike = paint["ink"][index], paint["strike"][index]
            assert contrast(luminance(rgb(ink)), behind) >= 4.5, (order[index], ink)
            assert contrast(luminance(rgb(strike)), behind) >= 4.5
            assert contrast(luminance(rgb(ink)), luminance(ground)) >= 4.5
            assert ink != strike


def test_a_new_theme_stays_inside_the_measured_grounds() -> None:
    """재는 바탕 중 하나보다 세 값 모두 극단에 가까우면 어떤 사진에서도 더 불리하지 않다."""
    for colors in TRACKER_COLORS.values():
        dark, light = rgb(colors["dark"][0]), rgb(colors["light"][0])
        measured = [PANEL_COLORS[style] for style in backdrop_color.PRESSED_ON]
        assert any((dark <= rgb(known["dark"])).all() for known in measured)
        assert any((light >= rgb(known["light"])).all() for known in measured)


def test_adding_themes_does_not_move_the_measured_colors() -> None:
    """테마가 셋일 때의 값. 테마를 더해도 저장된 곡의 누름과 색이 바뀌지 않는다."""
    red: SlotBackdrop = {
        "rate": 2,
        "dark": {"veil": [0.28], "ink": ["#feb7a5"], "strike": ["#4be0ff"]},
        "light": {"veil": [0.379], "ink": ["#581606"], "strike": ["#00313b"]},
    }
    assert follow(scenes("#c04020")) == red
    pale = follow(scenes("#f4f8ff"))
    assert (pale["dark"], pale["light"]) == ({"veil": [0.687]}, {"veil": [0.25]})
    moving = follow(scenes("#102040", "#102040", "#e0c040", "#ffff00"))
    assert moving["dark"] == {
        "veil": [0.673] * 4,
        "ink": ["#bcdcf5", "#c4daf3", "#d3dcbc", "#d3dcbc"],
        "strike": ["#f4d0b3", "#ecd3b5", "#dcd1f5", "#dcd1f5"],
    }
    assert moving["light"] == {
        "veil": [0.576] * 4,
        "ink": ["#182e3d", "#1e2d3c", "#292e19", "#292e19"],
        "strike": ["#462402", "#402805", "#332648", "#332648"],
    }


def test_ordinary_backdrops_are_pressed_lightly_and_extreme_ones_more() -> None:
    assert follow(scenes("#803020"))["dark"]["veil"] == [0.28]
    assert follow(scenes("#e0a890"))["light"]["veil"] == [0.25]
    assert follow(scenes("#ffffff"))["dark"]["veil"][0] > 0.5
    assert follow(scenes("#000000"))["light"]["veil"][0] > 0.5


def test_gray_backdrops_keep_the_theme_color() -> None:
    noise = np.random.default_rng(1).normal(0.5, 0.1, (1, 2304, 1)).repeat(3, axis=2)
    for gray in (scenes("#7a7a7a"), np.clip(noise, 0, 1)):
        found = follow(gray)
        assert "ink" not in found["dark"] and "strike" not in found["light"]


def test_the_color_changes_slowly_even_where_the_clip_starts_over() -> None:
    frames = scenes(*["#c04020"] * 8, *["#2050c0"] * 8)
    for paint in (follow(frames)["dark"], follow(frames)["light"]):
        inks = [rgb(color) for color in paint["ink"]]
        steps = [
            float(np.abs(a - b).max()) for a, b in zip(inks, [*inks[1:], inks[0]], strict=True)
        ]
        whole = float(np.abs(inks[3] - inks[11]).max())
        # 장면이 바뀌는 두 곳(가운데, 되돌아가는 곳) 모두 여러 번에 나누어 바뀐다.
        assert max(steps) <= whole * 0.75
        assert sum(step > 0.01 for step in steps[-2:] + steps[:2]) >= 2
        assert inks[3] == pytest.approx(inks[4]) and inks[11] == pytest.approx(inks[12])


def test_real_files_are_measured(tmp_path: Path, ffmpeg: Path) -> None:
    picture, short, film = tmp_path / "a.png", tmp_path / "b.mp4", tmp_path / "c.mp4"
    lavfi = ("-f", "lavfi", "-i")
    run(ffmpeg, *lavfi, "color=0xC04020:s=90x160", "-frames:v", "1", str(picture))
    run(ffmpeg, *lavfi, "color=0xC04020:s=90x160:r=10:d=0.2", str(short))
    two = "color=0xC04020:s=64x64:r=10:d=3[a];color=0x2050C0:s=64x64:r=10:d=3[b];[a][b]concat"
    run(ffmpeg, "-filter_complex", two, str(film))
    still = backdrop_color.measure(picture, ffmpeg, "image", WHOLE)
    assert len(still["dark"]["ink"]) == 1
    assert len(backdrop_color.measure(short, ffmpeg, "video", WHOLE)["dark"]["ink"]) == 1
    moving = backdrop_color.measure(film, ffmpeg, "video", WHOLE)["dark"]["ink"]
    assert len(moving) == 12
    warm, cool = rgb(moving[3]), rgb(moving[9])
    assert warm[0] > warm[2] and cool[2] > cool[0]
    picture.write_bytes(b"broken")
    with pytest.raises(ValueError):
        backdrop_color.measure(picture, ffmpeg, "image", WHOLE)


def test_the_preview_measures_a_file_once(
    tmp_path: Path, pictured: Pictured, fake_clip: None, measured: list[str]
) -> None:
    lib, song = pictured
    url = f"/songs/{song.id}/visualizer"
    views = {"layout": "duo", "background": "image", "third_view": "tracker"}
    with song_client(tmp_path) as client:

        def scene(**more: str) -> dict[str, Any]:
            answer = client.get(url, headers=HEADERS, params={**views, **more})
            assert answer.status_code == 200, answer.text
            result: dict[str, Any] = answer.json()
            return result

        plain = scene()
        assert "backdrops" not in plain
        first = put(lib, song.id, "third", photo(tmp_path)).slot_media["third"].filename
        put(lib, song.id, "wide", clip(tmp_path))
        assert scene() == {**plain, "backdrops": {"third": MEASURED}}
        assert scene()["backdrops"] == {"third": MEASURED}
        assert measured == [first]
        # 다른 그림의 칸과 가로 화면은 재지 않는다.
        assert "backdrops" not in scene(third_view="spectrum")
        assert "backdrops" not in scene(layout="tall", square_view="tracker")
        records = lib.folder(song.id) / "preview"
        assert [path.name for path in records.glob("*.colors.json")] == [record_of(first)]
        (records / record_of(first)).write_text("{", encoding="utf-8")
        assert scene()["backdrops"] == {"third": MEASURED} and measured == [first, first]

        second = put(lib, song.id, "third", clip(tmp_path)).slot_media["third"].filename
        assert scene()["backdrops"] == {"third": MEASURED} and measured[-1] == second
        assert [path.name for path in records.glob("*.colors.json")] == [record_of(second)]
        song_slot_media.delete(lib, song.id, "third")
        assert not list(records.glob("*.colors.json"))


def test_a_failed_measure_is_logged_and_does_not_stop_the_preview(
    tmp_path: Path, pictured: Pictured, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song = pictured
    put(lib, song.id, "third", photo(tmp_path))
    logged: list[Exception] = []
    monkeypatch.setattr(failures, "log_unexpected", lambda exc, _level: logged.append(exc))

    def broken(*_args: object) -> SlotBackdrop:
        raise ValueError(backdrop_color.UNREADABLE)

    monkeypatch.setattr(backdrop_color, "measure", broken)
    params = {"layout": "duo", "background": "image", "third_view": "tracker"}
    with song_client(tmp_path) as client:
        answer = client.get(f"/songs/{song.id}/visualizer", headers=HEADERS, params=params)
    assert answer.status_code == 200 and "backdrops" not in answer.json()
    assert [str(exc) for exc in logged] == [backdrop_color.UNREADABLE]
    assert slot_backdrop.backdrops(lib.folder(song.id), {}, {}, None, None) == {}


def test_a_backed_tracker_gets_one_outline(tmp_path: Path, pictured: Pictured) -> None:
    lib, song = pictured
    body = {**SCREEN, "background": "image", "layout": "duo", "media_slots": ["third"]}
    with song_client(tmp_path) as client:

        def ass(**views: str) -> str:
            url = f"/songs/{song.id}/preview/subtitles"
            answer = client.post(url, headers=HEADERS, json={**body, **views})
            assert answer.status_code == 200, answer.text
            return str(answer.json()["ass"])

        backed, covered = ass(third_view="tracker"), ass(third_view="spectrum")
        body["media_slots"] = []
        plain = ass(third_view="tracker")
    assert backed == plain != covered


def test_the_phone_file_carries_the_colors(
    tmp_path: Path,
    fake_encoder: None,
    fake_clip: None,
    pictured: Pictured,
    measured: list[str],
) -> None:
    lib, song = pictured
    views = {**TRACKED, "fifth_view": "wave"}
    before, plain, _ = _file(tmp_path, lib, song, background="image", portrait=views)
    drawn = before["screen"]["portrait"]["visualizer"]
    assert "tracker_colors" not in drawn
    assert "backdrops" not in json.loads(plain["portrait-visualizer.json"])

    colors = {"third": "auto", "fourth": "pink", "fifth": "blue"}
    chosen = {**views, "tracker_colors": colors}
    name = put(lib, song.id, "third", clip(tmp_path)).slot_media["third"].filename
    put(lib, song.id, "fifth", photo(tmp_path))
    manifest, files, _ = _file(tmp_path, lib, song, background="image", portrait=chosen)
    upright = manifest["screen"]["portrait"]
    assert manifest["version"] == before["version"] == 1
    assert set(upright["media"]) == {"third", "fifth"}
    drawn = upright["visualizer"]
    assert (drawn["third"], drawn["fourth"], drawn["fifth"]) == ("tracker", "tracker", "off")
    # 트래커를 그리지 않는 칸의 색은 보내지 않는다.
    assert drawn["tracker_colors"] == {"third": "auto", "fourth": "pink"}
    scene = json.loads(files["portrait-visualizer.json"])
    assert scene["backdrops"] == {"third": MEASURED} and measured == [name]
    # 가로 화면은 그대로다.
    assert {k: v for k, v in manifest["screen"].items() if k != "portrait"} == {
        k: v for k, v in before["screen"].items() if k != "portrait"
    }
