"""반주에서 재는 값과, 그것을 그리는 작은 칸이 미리보기·내보내기·폰 파일에 실리는 길."""

from __future__ import annotations

import base64
import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tests.test_practice_file import fake_encoder, opened, out, save
from tests.test_screen_layout import _preview, pictured
from tests.test_server import HEADERS
from tests.test_song_library import options, renderer, song_client
from thebooth import library, song_export, song_notes
from thebooth.audio import SAMPLE_RATE
from thebooth.screen_layout import COLLAGE, COLLAGE_SMALL, GAUGE, SCENE, STRIP_SMALL, ScreenLayout
from thebooth.song_export import Drawing
from thebooth.song_preview import SceneChoice
from thebooth.tone import LIGHT
from thebooth.visualizer import sound
from thebooth.visualizer.common import Scene, Slots, SlotSources, SmallStyles, SquareStyle
from thebooth.visualizer.live import FrameRequest
from thebooth.visualizer.sound import SoundNeed, measure_sound, sound_needs, sound_payload

__all__ = ["fake_encoder", "pictured"]

ALL: tuple[SoundNeed, ...] = (("mr", "bands"), ("mr", "wave"), ("mr", "beats"))


def _measured(accompaniment: Any, need: SoundNeed) -> Any:
    return measure_sound(None, accompaniment, [need])[need]


def _tone(hz: float, seconds: float, level: float = 0.5) -> np.ndarray[Any, np.dtype[np.float32]]:
    at = np.arange(round(seconds * SAMPLE_RATE)) / SAMPLE_RATE
    return np.asarray(level * np.sin(2 * np.pi * hz * at), dtype=np.float32)


def _stereo(mono: np.ndarray[Any, np.dtype[np.float32]]) -> Any:
    return np.stack([mono, mono])


def _values(data: str) -> np.ndarray[Any, np.dtype[np.float64]]:
    return np.frombuffer(base64.b64decode(data), np.uint8) / 255


@pytest.mark.parametrize("hz", [80.0, 440.0, 5000.0])
def test_each_band_follows_its_own_pitch(hz: float) -> None:
    quiet = np.zeros(SAMPLE_RATE, np.float32)
    mono = np.concatenate([_tone(hz, 1.0), quiet])
    bands = _measured(_stereo(mono), ("mr", "bands"))
    levels = _values(bands["data"]).reshape(-1, bands["count"])
    assert levels.shape == (2 * bands["rate"], bands["count"])
    edges = np.geomspace(sound.LOWEST_HZ, sound.HIGHEST_HZ, bands["count"] + 1)
    assert abs(int(levels[15].argmax()) - (int(np.searchsorted(edges, hz)) - 1)) <= 1
    assert levels[15].max() > 0.9 and levels[45:].max() == 0


def test_the_wave_keeps_the_shape_of_low_sounds() -> None:
    wave = _measured(_stereo(_tone(100, 1.0, 0.2)), ("mr", "wave"))
    values = _values(wave["data"]) * 2 - 1
    assert len(values) == wave["rate"]
    expected = np.sin(2 * np.pi * 100 * np.arange(len(values)) / wave["rate"])
    assert np.abs(values - expected)[100:-100].max() < 0.05


@pytest.mark.parametrize("pickup", [0, 1, 3])
def test_beats_and_bar_starts_are_found(pickup: int) -> None:
    gap, seconds = 0.5, 24.0
    mono = np.zeros(round(seconds * SAMPLE_RATE), np.float32)
    chords = ((262, 330, 392), (220, 262, 330), (175, 220, 262), (196, 247, 294))
    for beat in range(round(seconds / gap)):
        bar, place = divmod(beat - pickup, 4)
        begin = round(beat * gap * SAMPLE_RATE)
        parts = [_tone(hz, gap * 0.9, 0.08) for hz in chords[bar % 4]]
        parts.append(_tone(1800, 0.03, 0.4))
        if place == 0:
            parts.append(_tone(65, gap * 0.9, 0.4))
        for part in parts:
            faded = part * np.linspace(1, 0, len(part), dtype=np.float32)
            mono[begin : begin + len(part)] += faded[: len(mono) - begin]
    beats = _measured(_stereo(mono), ("mr", "beats"))
    at = np.array(beats["at"])
    assert np.abs(np.diff(at) - gap).max() < 0.06
    assert at[0] < gap and at[-1] >= seconds - gap
    starts = at[beats["first_bar"] :: 4]
    late = (starts - pickup * gap + 0.1) % (4 * gap)
    assert late.max() < 0.2, (beats["first_bar"], at[:5])


def test_silent_and_short_songs_have_no_beats() -> None:
    def measured(accompaniment: Any) -> Any:
        return sound_payload(measure_sound(None, accompaniment, ALL), ALL)

    silent = measured(np.zeros((2, SAMPLE_RATE * 3), np.float32))
    assert set(silent) == {"mr"} and set(silent["mr"]) == {"bands", "wave"}
    assert _values(silent["mr"]["bands"]["data"]).max() == 0
    assert "beats" not in measured(_stereo(_tone(300, 0.4)))
    assert measured(np.zeros((2, 0), np.float32)) is None


def test_each_source_is_measured_from_its_own_sound() -> None:
    vocals, accompaniment = _stereo(_tone(1760, 1.0)), _stereo(_tone(110, 1.0))
    needs: list[SoundNeed] = [("vocals", "bands"), ("mr", "bands"), ("both", "bands")]
    payload: Any = sound_payload(measure_sound(vocals, accompaniment, needs), needs)
    edges = np.geomspace(sound.LOWEST_HZ, sound.HIGHEST_HZ, sound.BAND_COUNT + 1)
    low, high = (int(np.searchsorted(edges, hz)) - 1 for hz in (110, 1760))
    loud = {}
    for source in ("vocals", "mr", "both"):
        levels = _values(payload[source]["bands"]["data"]).reshape(-1, sound.BAND_COUNT)[15]
        loud[source] = (levels[low] > 0.5, levels[high] > 0.5)
    assert loud == {"vocals": (False, True), "mr": (True, False), "both": (True, True)}


def test_only_the_styles_in_use_are_measured_and_kept(
    pictured: tuple[library.Library, library.Song], monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song = pictured
    asked: list[set[SoundNeed]] = []

    def measured(vocals: Any, accompaniment: Any, needs: Any) -> Any:
        asked.append(set(needs))
        assert (vocals is None) == all(source == "mr" for source, _ in needs)
        return measure_sound(vocals, accompaniment, needs)

    monkeypatch.setattr(song_notes, "measure_sound", measured)
    assert song_notes.saved_sound(lib, song.id, Slots("radar", "bars", "graph")) is None
    first = song_notes.saved_sound(lib, song.id, Slots("spectrum", None))
    assert first is not None and set(first) == {"both"} and set(first["both"]) == {"bands"}
    both = song_notes.saved_sound(lib, song.id, Slots("ridge", None, None, "wave"))
    assert both is not None and set(both["both"]) == {"bands", "wave"}
    assert both["both"]["bands"] == first["both"]["bands"]
    alone = Slots("spectrum", None, sources=SlotSources(square="mr", second="vocals"))
    for _ in range(2):
        only = song_notes.saved_sound(lib, song.id, alone)
        assert only is not None and set(only) == {"mr"}
    song_notes.saved_sound(lib, song.id, Slots("ring", None))
    song_notes.saved_sound(lib, song.id, Slots("ring", None))
    assert asked == [{("both", "bands")}, {("both", "wave")}, {("mr", "bands")}, {("mr", "beats")}]
    stems = lib.folder(song.id) / "stems"
    for count, name in ((5, "accompaniment"), (6, "vocals")):
        np.save(stems / f"{name}.npy", np.zeros_like(np.load(stems / f"{name}.npy")))
        song_notes.saved_sound(lib, song.id, Slots("spectrum", None))
        assert asked[-1] == {("both", "bands")} and len(asked) == count
    (stems / "vocals.npy").unlink()
    assert song_notes.saved_sound(lib, song.id, Slots("spectrum", None)) is None
    assert song_notes.saved_sound(lib, song.id, alone) is not None
    (stems / "accompaniment.npy").unlink()
    assert song_notes.saved_sound(lib, song.id, alone) is None


def test_which_sound_each_style_needs() -> None:
    assert not sound_needs(Slots("radar", "rhythm", "trail", sources=SlotSources("mr", "vocals")))
    chosen = Slots(
        "ring", None, None, "wave", "ridge", sources=SlotSources(third="vocals", fourth="mr")
    )
    assert sound_needs(chosen) == {("mr", "beats"), ("vocals", "wave"), ("mr", "bands")}


@pytest.mark.parametrize(
    ("name", "small", "sources", "measured"),
    [
        (
            "collage",
            COLLAGE_SMALL,
            SlotSources("vocals", "mr", "vocals", "both"),
            {"both": {"bands"}, "vocals": {"wave"}, "mr": {"bands"}},
        ),
        (
            "strip",
            STRIP_SMALL,
            SlotSources("mr", "both", "both", "vocals"),
            {"mr": {"bands"}, "both": {"wave"}, "vocals": {"bands"}},
        ),
        (
            "gauge",
            GAUGE,
            SlotSources("mr", "both", "both", "vocals", "mr"),
            {"mr": {"bands", "wave"}, "both": {"wave"}, "vocals": {"bands"}},
        ),
        (
            "scene",
            SCENE,
            SlotSources("mr", "both", "both", "vocals"),
            {"mr": {"bands"}, "both": {"wave"}, "vocals": {"bands"}},
        ),
    ],
)
def test_small_slots_look_the_same_in_the_preview_the_video_and_the_phone(
    tmp_path: Path,
    fake_encoder: None,
    pictured: tuple[library.Library, library.Song],
    monkeypatch: pytest.MonkeyPatch,
    name: str,
    small: ScreenLayout,
    sources: SlotSources,
    measured: dict[str, set[str]],
) -> None:
    lib, song = pictured
    stems = lib.folder(song.id) / "stems"
    length = np.load(stems / "accompaniment.npy").shape[-1] / SAMPLE_RATE
    np.save(stems / "accompaniment.npy", _stereo(_tone(110, length)))
    np.save(stems / "vocals.npy", _stereo(_tone(1760, length)))
    assert small.split is not None
    boxes = small.split.small
    picked: SmallStyles = ("wave", "ridge", "wave" if name == "gauge" else None, None)
    square: SquareStyle = "ring" if name == "collage" else "spectrum"
    second: SquareStyle = "spectrum" if name == "collage" else "ring"
    has_second = name != "scene"
    values: dict[str, Any] = {
        "layout": name,
        "square_view": square,
        "wide_view": "bars",
        "second_view": second,
    }
    views = {
        "third_view": "wave",
        "fourth_view": "ridge",
        **({"fifth_view": "wave"} if name == "gauge" else {}),
        **{
            f"{slot}_source": source
            for slot, source in sources._asdict().items()
            if slot != "sixth"
        },
    }
    settings = options(
        out(tmp_path), formats=["mp4"], background="image", box_tone="light", **values, **views
    )
    prepared = lib.prepare_export(song.id, settings)
    assert prepared.layout is small
    assert prepared.visualizer == Slots(
        square, "bars", second if has_second else None, *picked, sources
    )
    scenes: list[Scene] = []

    def kept(*args: Any, **named: Any) -> Scene:
        scenes.append(Scene(*args, **named))
        return scenes[-1]

    monkeypatch.setattr(song_export, "Scene", kept)
    result = lib.export(song.id, settings, prepared, Drawing(video_renderer=renderer))
    assert len(scenes) == 1
    ass = result.variants[0]["paths"]["ass"].read_text(encoding="utf-8")
    assert ass == _preview(lib, song.id, box_tone="light", small_views=picked, **values)

    choice = SceneChoice(
        box_tone="light",
        background="image",
        small_views=picked,
        sources=sources,
        **values,
    )
    shown = json.loads(json.dumps(lib.visualizer_scene(song.id, choice)))
    heard = {source: set(parts) for source, parts in shown["sound"].items() if source != "beats"}
    assert heard == measured
    assert scenes[0].sources == sources
    assert scenes[0].sound == shown["sound"]
    request = FrameRequest(scenes[0], shade=LIGHT, opacity=60, resolution="1280x720", duration=1.0)
    drawn = {key: request.spec.get(key) for key in ("square_view", "wide_view", "second_view")}
    if not has_second:
        assert drawn.pop("second_view") is None
    assert drawn == {key: values[key] for key in drawn}
    slots = ("third_view", "fourth_view", "fifth_view")
    assert tuple(request.spec.get(slot) for slot in slots) == picked[:3]
    assert json.loads(json.dumps(request.spec["boxes"])) == shown["boxes"]
    names = ("third", "fourth", "fifth")[: len(boxes)]
    assert [shown["boxes"][slot] for slot in names] == [list(box) for box in boxes]
    assert ("fifth" in shown["boxes"]) == (name == "gauge")
    assert ("second" in shown["boxes"]) == has_second
    with song_client(tmp_path) as client:
        query = "&".join(f"{key}={value}" for key, value in {**values, **views}.items())
        url = f"/songs/{song.id}/visualizer?{query}&background=image&box_tone=light"
        assert client.get(url, headers=HEADERS).json() == shown

    phone = options(
        out(tmp_path), formats=["boothplay"], background="image", box_tone="light", **values
    ).model_copy(update=views)
    manifest, files = opened(save(lib, song, phone).variants[0]["paths"]["boothplay"])
    assert manifest["version"] == 2
    chosen = manifest["screen"]["visualizer"]
    assert chosen["square"] == square
    assert chosen.get("second") == (second if has_second else None)
    assert tuple(chosen.get(slot) for slot in ("third", "fourth", "fifth")) == picked[:3]
    assert chosen["sources"] == sources._asdict()
    sent = json.loads(files["visualizer.json"])
    assert sent["sound"] == shown["sound"] and sent["boxes"] == shown["boxes"]


@pytest.mark.parametrize("name", ["collage", "strip"])
def test_a_song_with_no_notes_leaves_no_room_for_small_slots(
    tmp_path: Path, pictured: tuple[library.Library, library.Song], name: str
) -> None:
    lib, song = pictured
    song_notes.save_notes(lib, song.id, [])
    state = lib.detail(lib.read(song.id))
    assert state["status"]["notes"] == "ready" and state["note_count"] == 0
    picked = {"layout": name, "third_view": "wave", "fourth_view": "ridge"}
    settings = options(out(tmp_path), formats=["mp4"], background="image", **picked)
    layout = lib.prepare_export(song.id, settings).layout
    assert layout.split is not None and not layout.split.small


def test_songs_without_small_slots_keep_their_layout(
    tmp_path: Path, pictured: tuple[library.Library, library.Song]
) -> None:
    lib, song = pictured
    values: dict[str, Any] = {"layout": "collage", "square_view": "radar", "second_view": "trail"}
    for extra in ({}, {"third_view": "off", "fourth_view": "off"}):
        settings = options(out(tmp_path), formats=["mp4"], background="image", **values, **extra)
        assert lib.prepare_export(song.id, settings).layout is COLLAGE
    scene = lib.visualizer_scene(song.id, SceneChoice(background="image", **values))
    assert "sound" not in scene and set(scene["boxes"]) == {"square", "wide", "second"}


def test_a_new_style_without_a_layout_still_asks_for_a_newer_phone_app(
    tmp_path: Path, fake_encoder: None, pictured: tuple[library.Library, library.Song]
) -> None:
    lib, song = pictured
    settings = options(
        out(tmp_path), formats=["boothplay"], background="solid", square_view="spectrum"
    )
    manifest, files = opened(save(lib, song, settings).variants[0]["paths"]["boothplay"])
    assert manifest["version"] == 2 and "layout" not in manifest["screen"]
    assert set(json.loads(files["visualizer.json"])["sound"]) == {"both"}
