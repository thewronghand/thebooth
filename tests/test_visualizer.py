"""비주얼라이저 칸 설정·자막 배치·내보내기 조건과 앱 화면이 그릴 자료를 직접 만든 음표로 검증한다.

그리기 자체는 앱 화면(TS)이 하고 그 테스트는 `app/tests`에 있다.
"""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tests.conftest import REAL_FFMPEG_OVERRIDE, REAL_MODELS_ROOT
from tests.flat_options import subtitle_look
from tests.test_editor_batch import _aligner_factory
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import make_library, make_song, options, renderer, song_client
from tests.test_subtitle_extras import _box_vertical_bounds, _events, _position
from tests.test_timing_editor import _long_song
from thebooth import library, lyrics, models, subtitles, tools
from thebooth.align import Word
from thebooth.audio import SAMPLE_RATE
from thebooth.melody import Note
from thebooth.screen_layout import FULL
from thebooth.song_export import VISUALIZER_NEEDS_APP, Drawing
from thebooth.video_options import Resolution, scale
from thebooth.visualizer.common import Scene, slots
from thebooth.visualizer.levels import vocal_levels

RESOLUTIONS: list[Resolution] = ["1280x720", "1920x1080"]


def _melody(count: int = 24, start: float = 1.0) -> list[Note]:
    pattern = [60, 62, 64, 65, 67, 65, 64, 62, 60, 67, 72, 71, 69, 67]
    return [
        Note(start + i * 0.5, start + i * 0.5 + 0.4, pattern[i % len(pattern)])
        for i in range(count)
    ]


def test_old_pitch_bars_setting_becomes_radar_and_bars() -> None:
    assert slots(None, None, None)[:5] == (None,) * 5
    assert slots(None, None, True)[:5] == ("radar", "bars", None, None, None)
    assert slots("graph", None, True)[:5] == ("graph", "bars", None, None, None)
    assert slots("off", "heat", True)[:5] == (None, "heat", None, None, None)
    assert slots("trail", "off", None)[:5] == ("trail", None, None, None, None)


def test_nothing_changes_the_lyrics_without_notes_or_slots() -> None:
    unit = lyrics.LyricUnit("가나", (1,), (0,), "발음", "번역", (1, 1), ("가나",), ())
    alignment = [[Word("가나", 2, 3, 1)]]
    plain = subtitles.generate([unit], alignment, subtitle_look(box=True))
    for scene in (None, Scene([], "graph", "bars"), Scene([Note(2, 3, 60)])):
        assert (
            subtitles.generate([unit], alignment, subtitle_look(box=True), visualizer=scene)
            == plain
        )
    drawn = subtitles.generate(
        [unit], alignment, subtitle_look(box=True), visualizer=Scene(_melody(), "graph")
    )
    assert "VIZ" not in drawn and "\\p4" not in drawn


@pytest.mark.parametrize("resolution", RESOLUTIONS)
def test_lyrics_and_countdown_stay_clear_of_the_slots(resolution: Resolution) -> None:
    texts = ["가나", "다라" * 10, "마바", "사아" * 10]
    starts = [6.0, 20.0, 34.0, 48.0]
    units = [
        lyrics.LyricUnit(text, (i + 1,), (i,), "발음", "번역", (1,) * len(text), (text,), ())
        for i, text in enumerate(texts)
    ]
    alignment = [
        [Word(text, start, start + 2, 1)] for text, start in zip(texts, starts, strict=True)
    ]
    notes = [Note(start, start + 2, 60 + index) for index, start in enumerate(starts)]
    factor = scale(resolution)

    def left(event: str) -> float:
        return float(event.split("\\pos(", 1)[1].split(",", 1)[0])

    def generate(square: Any) -> str:
        scene = Scene(notes, square, "bars")
        return subtitles.generate(
            units,
            alignment,
            subtitle_look(resolution=resolution, box=True, countdown=5, outlines_off=("lyrics",)),
            visualizer=scene,
        )

    ass = generate("graph")
    boxes = _events(ass, "BOX")
    assert len(boxes) == 4
    assert all(_box_vertical_bounds(event)[1] <= FULL.wide[1] * factor for event in boxes)
    # 오른쪽 아래 줄은 네모난 칸과 겹치지 않을 만큼 줄여 쓴다.
    assert all(left(event) >= FULL.square[2] * factor for event in boxes[1::2])
    wide = _events(generate(None), "BOX")[1::2]
    assert all(left(alone) < left(beside) for alone, beside in zip(wide, boxes[1::2], strict=True))
    for event in _events(ass, "COUNTDOWN"):
        anchor, _, y = _position(event)
        assert (y if anchor in (1, 3) else y + 60 * factor) <= FULL.wide[1] * factor


def test_vocal_levels_are_loudness_from_zero_to_one() -> None:
    rate = SAMPLE_RATE
    t = np.arange(rate * 3) / rate
    wave = np.sin(2 * np.pi * 220 * t).astype(np.float32)
    wave[:rate] = 0
    wave[rate : 2 * rate] *= 0.05
    levels = vocal_levels(np.stack([wave, wave]))
    assert len(levels) == 60
    assert max(levels[:20]) == 0
    assert 0 < levels[30] < levels[50] == pytest.approx(1)
    assert vocal_levels(np.zeros((2, 100), dtype=np.float32)) == ()


def _wav(path: Path) -> None:
    from pedalboard.io import AudioFile

    with AudioFile(str(path), "w", SAMPLE_RATE, 1) as wav:
        wav.write(np.zeros((1, SAMPLE_RATE), dtype=np.float32))


def _real_ffmpeg() -> Path:
    if REAL_FFMPEG_OVERRIDE:
        return Path(REAL_FFMPEG_OVERRIDE)
    try:
        return tools.ffmpeg_path(REAL_MODELS_ROOT)
    except models.ModelNotInstalledError:
        pytest.skip("ffmpeg 미설치 — manifest 도구 또는 THEBOOTH_FFMPEG 필요")


def _write_video(ass: Path | None, sound: Path, output: Path) -> None:
    output.write_bytes(b"video")


def test_notes_changed_after_preparing_stop_the_export(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    settings = options(tmp_path, formats=["mp4"], lyrics=False, wide_view="rhythm")
    prepared = lib.prepare_export(song.id, settings, video_renderer=renderer)
    (lib.folder(song.id) / "notes.json").unlink()
    with pytest.raises(ValueError, match="notes.json"):
        lib.export(song.id, settings, prepared, Drawing(video_renderer=renderer))
    assert not list(tmp_path.glob("*.mp4"))


def test_a_visualizer_video_needs_the_app_to_draw_the_layer(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    settings = options(tmp_path, formats=["mp3", "mp4"], lyrics=False, square_view="radar")
    prepared = lib.prepare_export(song.id, settings, video_renderer=renderer)
    before = lib.read(song.id).export_defaults
    with pytest.raises(ValueError, match=VISUALIZER_NEEDS_APP):
        lib.export(song.id, settings, prepared)
    assert lib.read(song.id).export_defaults == before
    assert not list(tmp_path.glob("*.mp3")) and not list(tmp_path.glob("*.mp4"))


@pytest.fixture
def made(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[tuple[Any, str]]:
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: tmp_path / "ffmpeg")
    with song_client(
        tmp_path,
        separator_factory=FakeSeparator().factory,
        pitch_factory=FakePitch().factory,
        aligner_factory=_aligner_factory,
        video_renderer=lambda ass, sound, output: output.write_bytes(b"video"),
    ) as client:
        created = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_long_song(tmp_path))}
        ).json()
        base = f"/songs/{created['id']}"
        wait_for(client, client.post(f"{base}/make", headers=HEADERS).json()["job_id"], "done")
        yield client, base


def test_scene_gives_the_app_what_it_needs_to_draw_live(made: tuple[Any, str]) -> None:
    client, base = made
    radar = client.get(f"{base}/visualizer?square_view=radar&wide_view=off", headers=HEADERS)
    assert radar.status_code == 200
    scene = radar.json()
    notes = client.get(f"{base}/notes", headers=HEADERS).json()["notes"]
    assert scene["notes"] == notes and notes
    assert set(scene) == {"notes", "levels", "level_rate", "shade", "boxes"}
    assert scene["level_rate"] == 20 and scene["levels"]
    assert all(0.0 <= level <= 1.0 for level in scene["levels"])
    assert scene["shade"] == [[0.0, "dark"]]
    assert scene["boxes"] == {
        "square": [40.0, 448.0, 300.0, 708.0],
        "wide": [316.0, 598.0, 1240.0, 708.0],
    }
    light = client.get(f"{base}/visualizer?wide_view=bars&box_tone=light", headers=HEADERS).json()
    assert light["levels"] == [] and light["shade"] == [[0.0, "light"]]
    assert light["boxes"]["wide"] == [40.0, 598.0, 1240.0, 708.0]
    assert client.get(f"{base}/visualizer?square_view=bars", headers=HEADERS).status_code == 400
    assert client.get(f"{base}/visualizer").status_code == 401


def test_scene_needs_made_notes(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        created = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()
        answer = client.get(f"/songs/{created['id']}/visualizer", headers=HEADERS)
        assert answer.status_code == 400
        assert "음표" in answer.json()["error"]


def test_setting_round_trip_keeps_old_songs_unchanged(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        created = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()
        unset = {"pitch_bars", "square_view", "wide_view"}
        assert not unset & created["export_defaults"].keys()
        url = f"/songs/{created['id']}"
        path = tmp_path / "songs" / created["id"] / "song.json"
        stored = json.loads(path.read_text(encoding="utf-8"))["export_defaults"]
        assert not unset & stored.keys()
        for square, wide in (("graph", "off"), ("off", "rhythm")):
            body = {"export_defaults": {"square_view": square, "wide_view": wide}}
            changed = client.patch(url, headers=HEADERS, json=body).json()["export_defaults"]
            assert (changed["square_view"], changed["wide_view"]) == (square, wide)
        bad = client.patch(url, headers=HEADERS, json={"export_defaults": {"wide_view": "graph"}})
        assert bad.status_code == 400


def test_old_preview_videos_are_removed_when_the_engine_starts(tmp_path: Path) -> None:
    songs = tmp_path / "songs"
    old = songs / "20261118-a19294" / "preview"
    (old / "visualizer").mkdir(parents=True)
    (old / "visualizer" / f"{'0' * 32}.webm").write_bytes(b"webm")
    (old / "video.mp4").write_bytes(b"proxy")
    stranger = songs / "not-a-song" / "preview" / "visualizer"
    stranger.mkdir(parents=True)
    with song_client(tmp_path):
        pass
    assert not (old / "visualizer").exists()
    assert (old / "video.mp4").read_bytes() == b"proxy"
    assert stranger.is_dir()
    assert library.sweep_visualizer_previews(songs) == 0
