"""자기 색을 가진 그림이 쓰는 값: 반주의 음, 때림, 좌우 소리, 가사 낱말."""

from __future__ import annotations

import base64
import json
from pathlib import Path
from typing import Any, cast, get_args

import numpy as np
import pytest

from tests.test_practice_file import fake_encoder, opened, out, save
from tests.test_screen_layout import pictured
from tests.test_song_library import options, renderer
from thebooth import library, song_export
from thebooth.align import Alignment, Word
from thebooth.audio import SAMPLE_RATE
from thebooth.lyric_words import lyric_words
from thebooth.lyrics import LyricUnit
from thebooth.song_export import Drawing
from thebooth.song_preview import PreviewScreen, SceneChoice
from thebooth.timing_batch import TimingUpdate
from thebooth.visualizer.common import ArtStyle, Scene, Slots, SlotSources
from thebooth.visualizer.sound import (
    STYLE_PARTS,
    SoundNeed,
    measure_sound,
    sound_needs,
    transpose_tones,
)
from thebooth.visualizer.tones import find_tones

__all__ = ["fake_encoder", "pictured"]


def _struck(hz: float, seconds: float, level: float = 0.4) -> np.ndarray[Any, np.dtype[np.float32]]:
    """건반을 친 것처럼 배음이 있고 차츰 작아지는 소리."""
    at = np.arange(round(seconds * SAMPLE_RATE)) / SAMPLE_RATE
    shape = sum(np.sin(2 * np.pi * hz * step * at) * 0.4 ** (step - 1) for step in (1, 2, 3))
    return np.asarray(level * shape * np.exp(-at * 2) * np.minimum(1, at * 200), np.float32)


def _values(data: str) -> np.ndarray[Any, np.dtype[np.float64]]:
    return np.frombuffer(base64.b64decode(data), np.uint8) / 255


def _measured(sound: Any, part: Any) -> Any:
    need: SoundNeed = ("mr", part)
    return measure_sound(None, sound, [need])[need]


def test_notes_in_the_accompaniment_are_found_without_their_overtones() -> None:
    line = np.concatenate([_struck(hz, 0.6) for hz in (220.0, 261.63, 261.63, 329.63)])
    found = find_tones(line)
    assert [midi for _, _, midi in found] == [57, 60, 60, 64]
    for (start, end, _), expected in zip(found, (0, 0.6, 1.2, 1.8), strict=True):
        assert abs(start - expected) < 0.1 and end > start


def test_a_silent_song_has_no_notes_and_no_hits() -> None:
    silent = np.zeros((2, SAMPLE_RATE), np.float32)
    assert _measured(silent, "tones") == [] and _measured(silent, "hits") == []
    assert _values(_measured(silent, "levels")["data"]).max() == 0


def test_hits_are_found_at_their_own_height() -> None:
    mono = np.zeros(SAMPLE_RATE * 3, np.float32)
    for at, hz in ((0.5, 70.0), (1.5, 900.0), (2.5, 7000.0)):
        begin = round(at * SAMPLE_RATE)
        burst = _struck(hz, 0.2)
        mono[begin : begin + len(burst)] += burst
    hits = _measured(np.stack([mono, mono]), "hits")
    strongest = [
        max((hit for hit in hits if hit[1] == kind), key=lambda hit: hit[2]) for kind in range(3)
    ]
    for (at, _, strength), expected in zip(strongest, (0.5, 1.5, 2.5), strict=True):
        assert abs(at - expected) < 0.1 and strength == 1


def test_left_and_right_are_kept_apart() -> None:
    tone = _struck(440.0, 1.0)
    left_only = np.stack([tone, tone * 0.05])
    pan = _values(_measured(left_only, "pan")["data"]).reshape(-1, 48)
    loudest = int(_values(_measured(left_only, "levels")["data"]).reshape(-1, 48)[5].argmax())
    assert pan[5, loudest] < 0.2
    stereo = _measured(left_only, "stereo")
    left, right = _values(stereo["left"]), _values(stereo["right"])
    assert len(left) == len(right) == stereo["rate"]
    assert np.ptp(left) > 0.8 and np.ptp(right) < 0.1


def test_every_piece_says_what_it_needs_and_vocals_never_need_the_notes_of_the_band() -> None:
    for style in get_args(ArtStyle):
        assert STYLE_PARTS[style], style
        alone = sound_needs(Slots(style, None, sources=SlotSources("vocals")))
        assert not {need for need in alone if need[0] == "mr"} - {("mr", "beats")}, style
        both = sound_needs(Slots(style, None))
        assert (("mr", "tones") in both) == ("tones" in STYLE_PARTS[style]), style


def _unit(text: str, index: int) -> LyricUnit:
    weights = tuple(0 if char.isspace() else 1 for char in text)
    return LyricUnit(text, (index + 1,), (index,), None, None, weights, (text,))


def _aligned(*lines: list[tuple[str, float, float]]) -> Alignment:
    return Alignment([[Word(text, start, end, 1.0) for text, start, end in line] for line in lines])


def test_words_carry_their_time_and_line() -> None:
    units = [_unit("작은 불빛", 0), _unit("夜空に光る星を", 1)]
    aligned = _aligned(
        [("작은", 1.0, 1.5), ("불빛", 1.6, 2.0)],
        [(char, 3 + index / 10, 3.1 + index / 10) for index, char in enumerate("夜空に光る星を")],
    )
    words = lyric_words(units, aligned)
    assert [(text, line) for _, _, text, line in words] == [
        ("작은 ", 0),
        ("불빛", 0),
        ("夜空に光", 1),
        ("る星を", 1),
    ]
    assert words[0][:2] == (1.0, 1.5) and words[3][0] == pytest.approx(3.4)


def test_long_korean_words_stay_whole() -> None:
    def spread(text: str, begin: float) -> list[tuple[str, float, float]]:
        return [(char, begin + at / 10, begin + (at + 1) / 10) for at, char in enumerate(text)]

    units = [
        _unit("사랑하였습니다 그대", 0),
        _unit("ㅋㅋㅋㅋㅋㅋㅋㅋ", 1),
        _unit("君の声が 聞こえるよ", 2),
    ]
    aligned = _aligned(
        [("사랑하였습니다", 1.0, 1.7), ("그대", 2.0, 2.4)],
        [*spread("ㅋㅋㅋㅋㅋㅋㅋㅋ", 3.0)],
        [*spread("君の声が", 5.0), *spread("聞こえるよ", 6.0)],
    )
    found = lyric_words(units, aligned)
    assert [text for _, _, text, line in found if line == 0] == ["사랑하였습니다 ", "그대"]
    assert [text for _, _, text, line in found if line == 1] == ["ㅋㅋㅋㅋㅋㅋㅋㅋ"]
    assert "".join(text for _, _, text, line in found if line == 2) == "君の声が 聞こえるよ"


def test_the_preview_sends_words_with_unsaved_timing(
    pictured: tuple[library.Library, library.Song],
) -> None:
    lib, song = pictured

    def words(view: str, draft: list[TimingUpdate]) -> Any:
        screen = PreviewScreen("1280x720", False, 60, square_view=cast(Any, view))
        return lib.preview_subtitles(song.id, screen, draft).words

    saved = words("starwords", [])
    scene = lib.visualizer_scene(song.id, SceneChoice(square_view="starwords"))
    assert saved and list(saved) == scene["words"]
    block = lib.timing_blocks(song.id)[0]
    moved: TimingUpdate = {
        "index": block["index"],
        "chars": [[char["start"] + 0.1, char["end"] + 0.1] for char in block["chars"]],
    }
    shifted = words("starwords", [moved])
    assert shifted[0][0] == pytest.approx(saved[0][0] + 0.1, abs=0.002)
    assert words("keys", [moved]) is None


def test_the_words_and_notes_match_in_the_preview_the_video_and_the_phone(
    tmp_path: Path,
    fake_encoder: None,
    pictured: tuple[library.Library, library.Song],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    lib, song = pictured
    stems = lib.folder(song.id) / "stems"
    length = np.load(stems / "accompaniment.npy").shape[-1]
    band = np.resize(_struck(261.63, 0.5), length)
    np.save(stems / "accompaniment.npy", np.stack([band, band]))
    values: dict[str, Any] = {"layout": "collage", "square_view": "starwords", "wide_view": "off"}
    values["second_view"] = "string"
    settings = options(out(tmp_path), formats=["mp4"], background="image", **values)
    scenes: list[Scene] = []

    def kept(*args: Any, **named: Any) -> Scene:
        scenes.append(Scene(*args, **named))
        return scenes[-1]

    monkeypatch.setattr(song_export, "Scene", kept)
    lib.export(
        song.id, settings, lib.prepare_export(song.id, settings), Drawing(video_renderer=renderer)
    )
    shown = json.loads(
        json.dumps(lib.visualizer_scene(song.id, SceneChoice(background="image", **values)))
    )
    assert shown["words"] and shown["sound"]["mr"]["tones"]
    assert [list(word) for word in scenes[0].words] == shown["words"]
    assert json.loads(json.dumps(scenes[0].sound)) == shown["sound"]
    phone = options(out(tmp_path), formats=["boothplay"], background="image", **values)
    _, files = opened(save(lib, song, phone).variants[0]["paths"]["boothplay"])
    sent = json.loads(files["visualizer.json"])
    assert sent["words"] == shown["words"] and sent["sound"] == shown["sound"]
    plain = lib.visualizer_scene(
        song.id, SceneChoice(background="image", **{**values, "square_view": "keys"})
    )
    assert "words" not in plain


def test_notes_of_the_band_follow_the_key() -> None:
    sound: Any = {"mr": {"tones": [(0.0, 1.0, 60)], "hits": []}, "both": {"hits": []}}
    moved: Any = transpose_tones(sound, 3)
    assert moved == {"mr": {"tones": [(0.0, 1.0, 63)], "hits": []}, "both": {"hits": []}}
    assert sound["mr"]["tones"] == [(0.0, 1.0, 60)]
    assert transpose_tones(None, 3) is None
