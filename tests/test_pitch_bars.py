"""영상 아래 음정 계기판을 직접 만든 음표로 검증한다."""

import json
import re
from pathlib import Path
from typing import Any

import pytest

from tests.test_editor_batch import _aligner_factory
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import make_library, make_song, options, renderer, song_client
from tests.test_subtitle_extras import _box_vertical_bounds, _events, _position, _span
from tests.test_timing_editor import _long_song
from thebooth import lyrics, pitch_bars, subtitles
from thebooth.align import Word
from thebooth.melody import Note
from thebooth.tone import DARK, LIGHT, color
from thebooth.video_options import Resolution, scale

RESOLUTIONS: list[Resolution] = ["1280x720", "1920x1080"]
MOVE = re.compile(
    r"\\move\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\)\\clip\((\d+),(\d+),(\d+),(\d+)\)"
)


def _move(event: str) -> tuple[float, ...]:
    match = MOVE.search(event)
    assert match is not None
    return tuple(float(value) for value in match.groups())


def _x_at(event: str, at: float) -> float:
    start, end = _span(event)
    x1, _, x2, _, *_ = _move(event)
    return x1 + (x2 - x1) * (at - start) / (end - start)


def _three_line_unit(text: str, index: int) -> lyrics.LyricUnit:
    return lyrics.LyricUnit(
        text, (index + 1,), (index,), "발음", "번역", (1,) * len(text), (text,), ()
    )


@pytest.mark.parametrize("resolution", RESOLUTIONS)
def test_bar_reaches_the_line_when_the_note_starts(resolution: Resolution) -> None:
    notes = [Note(1.234, 1.9, 60), Note(8.005, 9.317, 67)]
    factor = scale(resolution)
    line = pitch_bars.LINE_X * factor
    ass = subtitles.generate([], [], resolution=resolution, bar_notes=notes)
    upcoming, sung = _events(ass, "BAR"), _events(ass, "BARSUNG")
    assert len(upcoming) == len(sung) == 2
    for note, before, after in zip(notes, upcoming, sung, strict=True):
        for event in (before, after):
            assert _x_at(event, note.start) == pytest.approx(line, abs=0.05)
            # 같은 속도로 흘러야 두 색이 한 막대로 보인다.
            assert _x_at(event, note.start + 0.1) == pytest.approx(
                line - 0.1 * pitch_bars.SPEED * factor, abs=0.05
            )
        window = [round(v * factor) for v in (pitch_bars.ROLL_LEFT, pitch_bars.PANEL_RIGHT)]
        assert [_move(before)[i] for i in (4, 6)] == [line, window[1]]
        assert [_move(after)[i] for i in (4, 6)] == [window[0], line]
        assert _span(after)[0] <= note.start
        assert _span(before)[1] >= note.end - pitch_bars.BAR_GAP / pitch_bars.SPEED


def test_bars_stay_in_the_panel_and_higher_notes_are_higher() -> None:
    midis = [20, *([55, 57, 60, 62, 64, 67] * 20), 100]
    notes = [Note(i, i + 0.5, midi) for i, midi in enumerate(midis)]
    heights = {
        note.midi: _move(event)[1]
        for note, event in zip(
            notes,
            _events(subtitles.generate([], [], bar_notes=notes), "BAR"),
            strict=True,
        )
    }
    ordered = [heights[midi] for midi in sorted(heights)]
    assert ordered == sorted(ordered, reverse=True)
    assert ordered[1] > ordered[-2]
    assert min(ordered) >= pitch_bars.PANEL_TOP
    assert max(ordered) + pitch_bars.BAR_HEIGHT <= pitch_bars.PANEL_BOTTOM
    # 벗어난 음 하나가 나머지를 눌러 버리지 않는다.
    assert heights[55] - heights[67] > (pitch_bars.PANEL_BOTTOM - pitch_bars.PANEL_TOP) * 0.6


def _texts(ass: str, at: float) -> list[str]:
    """`at`초에 계기판에 보이는 글자."""
    return [
        event.split("}", 1)[1]
        for event in _events(ass, "BARTEXT")
        if _span(event)[0] <= at < _span(event)[1]
    ]


def test_readout_follows_the_current_note() -> None:
    notes = [Note(1, 1.5, 69), Note(1.6, 2, 66), Note(2, 2.4, 66), Note(5, 6, 84)]
    ass = subtitles.generate([], [], bar_notes=notes)
    assert _texts(ass, 1.2)[-3:] == ["A4", "440.0 Hz", "—"]
    # 짧은 틈에서는 앞 음을 그대로 보여 준다.
    assert "A4" in _texts(ass, 1.55)
    assert _texts(ass, 1.7)[-3:] == ["F#4", "370.0 Hz", "-3 · m3 ▼"]
    assert _texts(ass, 2.2)[-3:] == ["F#4", "370.0 Hz", "—"]
    assert not {"F#4", "A4"} & set(_texts(ass, 3.5))
    # 한 옥타브보다 크게 뛰면 음정 이름 없이 반음 수만 보여 준다.
    assert _texts(ass, 5.5)[-1] == "+18 ▲"


def test_overlapping_and_very_short_notes_never_show_two_readouts() -> None:
    notes = [Note(1, 2, 60), Note(1.5, 1.52, 62), Note(1.55, 3, 64), Note(1.55, 3, 65)]
    ass = subtitles.generate([], [], bar_notes=notes)
    for at in (1.2, 1.51, 1.6, 2.5):
        assert sum(text.endswith(" Hz") for text in _texts(ass, at)) == 1


def test_wide_ranges_thin_out_the_grid() -> None:
    def rows(high: int) -> int:
        notes = [Note(0, 1, 48), Note(1, 2, high)]
        ass = subtitles.generate([], [], bar_notes=notes)
        fill = color(pitch_bars.GRID["dark"])
        grid = next(event for event in _events(ass, "BARPANEL") if fill in event)
        return grid.split("}", 1)[1].count("m ")

    assert rows(60) == 13
    assert rows(84) < 39 / 2


def test_transpose_moves_only_the_names() -> None:
    notes = [Note(1, 2, 60), Note(2, 3, 64)]
    moved = pitch_bars.transpose(notes, 3)
    assert moved == [Note(1, 2, 63), Note(2, 3, 67)]
    before, after = (subtitles.generate([], [], bar_notes=item) for item in (notes, moved))
    assert _events(before, "BAR") == _events(after, "BAR")
    assert "C4" in _texts(before, 1.5) and "D#4" in _texts(after, 1.5)


def test_shapes_grow_with_the_resolution() -> None:
    notes = [Note(1, 2, 60), Note(2.1, 3, 64)]
    small, large = (
        subtitles.generate([], [], resolution=resolution, bar_notes=notes)
        for resolution in RESOLUTIONS
    )
    for style in ("BARPANEL", "BAR", "BARSUNG", "BARLINK", "BARNOW"):
        assert all(r"\fscx" not in event for event in _events(small, style))
        assert all(r"\fscx150\fscy150" in event for event in _events(large, style))


def test_text_has_an_outline_that_does_not_fade_with_the_panel() -> None:
    for shade, halo in ((DARK, pitch_bars.HALO["dark"]), (LIGHT, pitch_bars.HALO["light"])):
        expected = color(halo, 3)
        for opacity in (10, 90):
            ass = subtitles.generate(
                [], [], bar_notes=[Note(1, 2, 60)], box_opacity=opacity, shade=shade
            )
            texts = _events(ass, "BARTEXT")
            assert texts
            assert all(r"\bord1.6" in event and expected in event for event in texts)


def test_dial_is_a_clock_of_notes_with_c_on_top() -> None:
    radius = pitch_bars.DIAL_RADIUS
    for midi, expected in ((60, (0, -radius)), (63, (radius, 0)), (66, (0, radius))):
        assert pitch_bars._dial(midi) == pytest.approx(expected)
        assert pitch_bars._dial(midi + 12) == pytest.approx(expected)


def test_close_notes_are_linked_and_distant_ones_are_not() -> None:
    notes = [Note(1, 2, 60), Note(2.1, 3, 64), Note(5, 6, 60)]
    links = _events(subtitles.generate([], [], bar_notes=notes), "BARLINK")
    # 부를 선과 부른 선이 하나씩이다.
    assert len(links) == 2
    assert _x_at(links[0], 2) == pytest.approx(pitch_bars.LINE_X, abs=pitch_bars.BAR_GAP + 1)


def test_single_pitch_song_has_finite_positions() -> None:
    events = _events(subtitles.generate([], [], bar_notes=[Note(0, 1, 60)]), "BAR")
    assert pitch_bars.PANEL_TOP < _move(events[0])[1] < pitch_bars.PANEL_BOTTOM
    assert _span(events[0])[0] == 0


def test_panel_hides_during_long_breaks_and_ignores_the_box_setting() -> None:
    notes = [Note(10, 11, 60), Note(12, 13, 62), Note(60, 61, 64)]
    ass = subtitles.generate([], [], bar_notes=notes)
    spans = sorted({_span(event) for event in _events(ass, "BARPANEL")})
    assert len(spans) == 2
    assert spans[0][1] < spans[1][0] < 60
    boxed = subtitles.generate([], [], box=True, bar_notes=notes)
    assert _events(boxed, "BARPANEL") == _events(ass, "BARPANEL")
    assert not _events(boxed, "BOX")


@pytest.mark.parametrize("resolution", RESOLUTIONS)
def test_lyrics_and_countdown_stay_above_the_panel(resolution: Resolution) -> None:
    texts = ["가나", "다라", "마바", "사아"]
    starts = [6.0, 20.0, 34.0, 48.0]
    units = [_three_line_unit(text, index) for index, text in enumerate(texts)]
    alignment = [
        [Word(text, start, start + 2, 1)] for text, start in zip(texts, starts, strict=True)
    ]
    notes = [Note(start, start + 2, 60 + index) for index, start in enumerate(starts)]
    ass = subtitles.generate(
        units, alignment, resolution=resolution, box=True, countdown=5, bar_notes=notes
    )
    factor = scale(resolution)
    panel_top = pitch_bars.PANEL_TOP * factor
    boxes = _events(ass, "BOX")
    assert len(boxes) == 4
    assert all(_box_vertical_bounds(event)[1] <= panel_top for event in boxes)
    counts = _events(ass, "COUNTDOWN")
    assert len(counts) == 12
    for event in counts:
        anchor, _, y = _position(event)
        assert (y if anchor in (1, 3) else y + 60 * factor) <= panel_top
    without = _events(
        subtitles.generate(units, alignment, resolution=resolution, box=True, countdown=5),
        "COUNTDOWN",
    )
    assert any(_position(event)[2] + 60 * factor > panel_top for event in without)


def test_bars_are_drawn_under_lyrics_and_absent_without_notes() -> None:
    unit = _three_line_unit("가나", 0)
    alignment = [[Word("가나", 2, 3, 1)]]
    plain = subtitles.generate([unit], alignment, box=True)
    assert subtitles.generate([unit], alignment, box=True, bar_notes=[]) == plain
    assert subtitles.generate([unit], alignment, box=True, bar_notes=None) == plain
    ass = subtitles.generate([unit], alignment, box=True, bar_notes=[Note(2, 3, 60)])
    dialogues = [line for line in ass.splitlines() if line.startswith("Dialogue:")]
    last_bar = max(i for i, line in enumerate(dialogues) if ",BAR" in line)
    first_lyric = min(i for i, line in enumerate(dialogues) if ",JP," in line)
    assert last_bar < first_lyric
    assert all(line.startswith("Dialogue: 0,") for line in dialogues[: last_bar + 1])
    kept = [line for line in ass.splitlines() if line in plain.splitlines()]
    assert kept == plain.splitlines()


def test_setting_round_trip_keeps_old_songs_unchanged(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        created = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()
        assert "pitch_bars" not in created["export_defaults"]
        url = f"/songs/{created['id']}"
        path = tmp_path / "songs" / created["id"] / "song.json"
        assert "pitch_bars" not in json.loads(path.read_text(encoding="utf-8"))["export_defaults"]
        for value in (True, False):
            changed = client.patch(
                url, headers=HEADERS, json={"export_defaults": {"pitch_bars": value}}
            )
            assert changed.json()["export_defaults"]["pitch_bars"] is value
            assert client.get(url, headers=HEADERS).json()["export_defaults"]["pitch_bars"] is value


def _export(client: Any, base: str, payload: dict[str, object]) -> dict[str, Path]:
    job = client.post(f"{base}/export", headers=HEADERS, json=payload)
    assert job.status_code == 202, job.text
    result = wait_for(client, job.json()["job_id"], "done")
    return {key: Path(path) for key, path in result["result"]["variants"][0]["paths"].items()}


def test_export_matches_preview_and_leaves_the_sound_alone(tmp_path: Path) -> None:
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
        saved = client.put(
            f"{base}/lyrics/editor",
            headers=HEADERS,
            json={
                "text": "가\n나\n다\n라",
                "language": "ko",
                "ruby": False,
                "format": "lines",
                "blocks": [{"ruby": []}] * 4,
            },
        )
        assert saved.status_code == 200
        wait_for(client, client.post(f"{base}/make", headers=HEADERS).json()["job_id"], "done")
        screen = {
            "resolution": "1920x1080",
            "box": True,
            "box_opacity": 70,
            "box_tone": "light",
        }
        preview = client.post(
            f"{base}/preview/subtitles",
            headers=HEADERS,
            json={**screen, "draft": [], "pitch_bars": True, "semitones": 2},
        )
        assert preview.status_code == 200
        original = client.post(
            f"{base}/preview/subtitles",
            headers=HEADERS,
            json={**screen, "draft": [], "pitch_bars": True},
        )
        assert original.json()["ass"] != preview.json()["ass"]
        assert _events(preview.json()["ass"], "BAR") and _events(preview.json()["ass"], "JP")
        payload: dict[str, object] = {
            **screen,
            "formats": ["mp4", "mp3"],
            "variants": [{"key": 2}],
            "output_dir": str(tmp_path),
            "background": "solid",
        }
        plain = _export(client, base, payload)
        bars = _export(client, base, {**payload, "pitch_bars": True})
        assert bars["ass"].read_bytes() == preview.json()["ass"].encode()
        assert not _events(plain["ass"].read_text(encoding="utf-8"), "BAR")
        assert bars["mp3"].read_bytes() == plain["mp3"].read_bytes()
        saved_settings = client.get(base, headers=HEADERS).json()["export_defaults"]
        assert saved_settings["pitch_bars"] is True

        only_bars = _export(client, base, {**payload, "lyrics": False, "pitch_bars": True})
        content = only_bars["ass"].read_text(encoding="utf-8")
        assert _events(content, "BAR") and not _events(content, "JP")


def test_bars_without_lyrics_and_without_usable_notes(tmp_path: Path) -> None:
    with song_client(
        tmp_path,
        separator_factory=FakeSeparator().factory,
        pitch_factory=FakePitch().factory,
        video_renderer=lambda ass, sound, output: output.write_bytes(b"video"),
    ) as client:
        song = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()
        base = f"/songs/{song['id']}"
        request = {
            "resolution": "1280x720",
            "box": False,
            "box_opacity": 60,
            "draft": [],
            "pitch_bars": True,
        }
        before = client.post(f"{base}/preview/subtitles", headers=HEADERS, json=request)
        assert before.status_code == 400
        assert before.json()["error"] == "미리보기할 가사가 없습니다."
        wait_for(client, client.post(f"{base}/make", headers=HEADERS).json()["job_id"], "done")
        ready = client.post(f"{base}/preview/subtitles", headers=HEADERS, json=request)
        assert ready.status_code == 200 and _events(ready.json()["ass"], "BAR")
        payload: dict[str, object] = {
            "formats": ["mp4"],
            "variants": [{"key": 0}],
            "output_dir": str(tmp_path),
            "lyrics": False,
            "pitch_bars": True,
        }
        assert _export(client, base, payload)["ass"].read_bytes() == ready.json()["ass"].encode()
        # 추출기를 바꿔 오래된 음표는 쓰지 않는다.
        changed = client.patch(
            base, headers=HEADERS, json={"make_settings": {"pitch_extractor": "rmvpe"}}
        )
        assert changed.json()["status"]["notes"] == "stale"
        stale = client.post(f"{base}/preview/subtitles", headers=HEADERS, json=request)
        assert stale.status_code == 400
        assert set(_export(client, base, payload)) == {"mp4"}


def test_notes_changed_after_preparing_stop_the_export(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    settings = options(tmp_path, formats=["mp4"], lyrics=False, pitch_bars=True)
    prepared = lib.prepare_export(song.id, settings, video_renderer=renderer)
    (lib.folder(song.id) / "notes.json").unlink()
    with pytest.raises(ValueError, match="notes.json"):
        lib.export(song.id, settings, prepared, video_renderer=renderer)
    assert not list(tmp_path.glob("*.mp4"))
