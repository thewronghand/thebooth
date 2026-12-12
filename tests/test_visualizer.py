"""영상 아래 비주얼라이저를 직접 만든 음표로 검증한다."""

import json
import math
import re
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tests.test_editor_batch import _aligner_factory
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import make_library, make_song, options, renderer, song_client
from tests.test_subtitle_extras import _box_vertical_bounds, _events, _position, _span
from tests.test_timing_editor import _long_song
from thebooth import lyrics, subtitles
from thebooth.align import Word
from thebooth.audio import SAMPLE_RATE
from thebooth.melody import Note
from thebooth.tone import DARK, LIGHT, color
from thebooth.video_options import Resolution, scale
from thebooth.visualizer import Scene, bars, graph, palette, radar, rhythm, trail
from thebooth.visualizer.common import (
    SQUARE,
    SQUARE_STYLES,
    WIDE_STYLES,
    WIDE_TOP,
    SquareStyle,
    WideStyle,
    slots,
    transpose,
    wide_box,
)
from thebooth.visualizer.levels import vocal_levels

RESOLUTIONS: list[Resolution] = ["1280x720", "1920x1080"]
MOVE = re.compile(
    r"\\move\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\)\\clip\((\d+),(\d+),(\d+),(\d+)\)"
)
POINT = re.compile(r"\\(?:pos|move)\(([-\d.]+),([-\d.]+)")


def _move(event: str) -> tuple[float, ...]:
    match = MOVE.search(event)
    assert match is not None
    return tuple(float(value) for value in match.groups())


def _x_at(event: str, at: float) -> float:
    start, end = _span(event)
    x1, _, x2, _, *_ = _move(event)
    return x1 + (x2 - x1) * (at - start) / (end - start)


def _melody(count: int = 60, start: float = 2.0) -> list[Note]:
    pattern = [60, 62, 64, 65, 67, 65, 64, 62, 60, 67, 72, 71, 69, 67]
    return [
        Note(start + i * 0.5, start + i * 0.5 + 0.4, pattern[i % len(pattern)])
        for i in range(count)
    ]


def _ass(scene: Scene, **values: Any) -> str:
    return subtitles.generate([], [], visualizer=scene, **values)


def _texts(ass: str, at: float) -> list[str]:
    """`at`초에 보이는 비주얼라이저 글자."""
    return [
        event.split("}", 1)[1]
        for event in _events(ass, "VIZTEXT")
        if _span(event)[0] <= at < _span(event)[1]
    ]


def _left(event: str) -> float:
    match = re.search(r"\\pos\(([-\d.]+),", event)
    assert match is not None
    return float(match[1])


def _three_line_unit(text: str, index: int) -> lyrics.LyricUnit:
    return lyrics.LyricUnit(
        text, (index + 1,), (index,), "발음", "번역", (1,) * len(text), (text,), ()
    )


def test_old_pitch_bars_setting_becomes_radar_and_bars() -> None:
    assert slots(None, None, None) == (None, None)
    assert slots(None, None, True) == ("radar", "bars")
    assert slots("graph", None, True) == ("graph", "bars")
    assert slots("off", "heat", True) == (None, "heat")
    assert slots("trail", "off", None) == ("trail", None)


def test_nothing_is_drawn_without_notes_or_slots() -> None:
    unit = _three_line_unit("가나", 0)
    alignment = [[Word("가나", 2, 3, 1)]]
    plain = subtitles.generate([unit], alignment, box=True)
    for scene in (None, Scene([], "graph", "bars"), Scene([Note(2, 3, 60)])):
        assert subtitles.generate([unit], alignment, box=True, visualizer=scene) == plain


@pytest.mark.parametrize("square", [*SQUARE_STYLES, None])
@pytest.mark.parametrize("wide", [*WIDE_STYLES, None])
def test_every_style_stays_in_its_slot_and_under_the_lyrics(square: Any, wide: Any) -> None:
    if square is None and wide is None:
        return
    unit = _three_line_unit("가나", 0)
    alignment = [[Word("가나", 2, 3, 1)]]
    scene = Scene(_melody(), square, wide, tuple(0.5 for _ in range(800)))
    ass = subtitles.generate([unit], alignment, box=True, visualizer=scene)
    dialogues = [line for line in ass.splitlines() if line.startswith("Dialogue:")]
    drawn = [line for line in dialogues if ",VIZ" in line]
    assert drawn
    assert max(i for i, line in enumerate(dialogues) if ",VIZ" in line) < min(
        i for i, line in enumerate(dialogues) if ",JP," in line
    )
    boxes = ([SQUARE] if square else []) + ([wide_box(square is not None)] if wide else [])
    for line in drawn:
        if r"\org" in line:
            continue  # 그래프는 가운데를 돌며 도형 좌표가 \org 기준이다
        for x, y in POINT.findall(line):
            assert any(
                left - 30 <= float(x) <= right + 30 and top - 30 <= float(y) <= bottom + 30
                for left, top, right, bottom in boxes
            ), (line[:120], boxes)


def test_wide_slot_moves_right_of_the_square() -> None:
    notes = _melody(10)
    alone, beside = (
        next(e for e in _events(_ass(Scene(notes, square, "bars")), "VIZPANEL") if ",598.00)" in e)
        for square in (None, "radar")
    )
    assert _left(alone) == 40
    assert _left(beside) == SQUARE[2] + 16


@pytest.mark.parametrize("resolution", RESOLUTIONS)
def test_bar_reaches_the_line_when_the_note_starts(resolution: Resolution) -> None:
    notes = [Note(1.234, 1.9, 60), Note(8.005, 9.317, 67)]
    factor = scale(resolution)
    left = wide_box(False)[0]
    line = (left + bars.AXIS + bars.LINE) * factor
    flowing = [
        event
        for event in _events(_ass(Scene(notes, None, "bars"), resolution=resolution), "VIZ")
        if r"\move" in event
    ]
    upcoming, sung = flowing[0::2], flowing[1::2]
    assert len(upcoming) == len(sung) == 2
    for note, before, after in zip(notes, upcoming, sung, strict=True):
        for event in (before, after):
            assert _x_at(event, note.start) == pytest.approx(line, abs=0.05)
            assert _x_at(event, note.start + 0.1) == pytest.approx(
                line - 0.1 * bars.SPEED * factor, abs=0.05
            )
        assert _move(before)[4] == round(line)
        assert _move(after)[6] == round(line)


def test_bars_glow_and_light_up_their_row_while_sung() -> None:
    notes = [Note(1, 2, 60), Note(2.1, 3, 64)]
    ass = _ass(Scene(notes, None, "bars"))
    glows = [event for event in _events(ass, "VIZNOW") if r"\blur" in event]
    assert [_span(event) for event in glows] == [(1, 2), (2.1, 3)]
    assert "C4" in _texts(ass, 1.5) and "E4" in _texts(ass, 2.5)
    assert "E4" not in _texts(ass, 1.5)


def test_higher_notes_are_higher_and_outliers_are_clamped() -> None:
    midis = [20, *([55, 57, 60, 62, 64, 67] * 20), 100]
    notes = [Note(i, i + 0.5, midi) for i, midi in enumerate(midis)]
    flowing = [e for e in _events(_ass(Scene(notes, None, "bars")), "VIZ") if r"\move" in e]
    heights = {note.midi: _move(event)[1] for note, event in zip(notes, flowing[0::2], strict=True)}
    ordered = [heights[midi] for midi in sorted(heights)]
    assert ordered == sorted(ordered, reverse=True)
    assert min(ordered) >= WIDE_TOP
    assert heights[55] - heights[67] > (708 - WIDE_TOP) * 0.5


def test_transpose_moves_only_the_names() -> None:
    notes = [Note(1, 2, 60), Note(2, 3, 64)]
    moved = transpose(notes, 3)
    assert moved == [Note(1, 2, 63), Note(2, 3, 67)]
    before, after = (_ass(Scene(item, None, "bars")) for item in (notes, moved))
    assert _events(before, "VIZ") == _events(after, "VIZ")
    assert "C4" in _texts(before, 1.5) and "D#4" in _texts(after, 1.5)


@pytest.mark.parametrize("square", SQUARE_STYLES)
def test_shapes_grow_with_the_resolution(square: Any) -> None:
    scene = Scene(_melody(20), square, "rhythm", tuple(0.5 for _ in range(400)))
    small, large = (_ass(scene, resolution=resolution) for resolution in RESOLUTIONS)
    for style in ("VIZPANEL", "VIZ", "VIZNOW"):
        assert all(r"\fscx" not in event or r"\t(" in event for event in _events(small, style))
        assert all(r"\fscx" in event for event in _events(large, style))


def test_text_has_an_outline_that_does_not_fade_with_the_panel() -> None:
    for shade, halo in ((DARK, palette.HALO["dark"]), (LIGHT, palette.HALO["light"])):
        expected = color(halo, 3)
        for opacity in (10, 90):
            ass = _ass(Scene(_melody(5), "radar", "bars"), box_opacity=opacity, shade=shade)
            texts = _events(ass, "VIZTEXT")
            assert texts
            assert all(r"\bord1.6" in event and expected in event for event in texts)


def test_panel_hides_during_long_breaks_and_ignores_the_box_setting() -> None:
    notes = [Note(10, 11, 60), Note(12, 13, 62), Note(60, 61, 64)]
    scene = Scene(notes, "trail", "heat")
    ass = _ass(scene)
    for left in (SQUARE[0], SQUARE[2] + 16):
        panels = [e for e in _events(ass, "VIZPANEL") if _left(e) == left]
        spans = sorted({_span(event) for event in panels})
        assert len(spans) == 2
        assert spans[0][1] < spans[1][0] < 60
    boxed = subtitles.generate([], [], box=True, visualizer=scene)
    assert _events(boxed, "VIZPANEL") == _events(ass, "VIZPANEL")
    assert not _events(boxed, "BOX")


@pytest.mark.parametrize("resolution", RESOLUTIONS)
def test_lyrics_and_countdown_stay_clear_of_the_slots(resolution: Resolution) -> None:
    texts = ["가나", "다라" * 10, "마바", "사아" * 10]
    starts = [6.0, 20.0, 34.0, 48.0]
    units = [_three_line_unit(text, index) for index, text in enumerate(texts)]
    alignment = [
        [Word(text, start, start + 2, 1)] for text, start in zip(texts, starts, strict=True)
    ]
    notes = [Note(start, start + 2, 60 + index) for index, start in enumerate(starts)]
    factor = scale(resolution)

    def generate(square: Any) -> str:
        scene = Scene(notes, square, "bars")
        return subtitles.generate(
            units, alignment, resolution=resolution, box=True, countdown=5, visualizer=scene
        )

    ass = generate("graph")
    boxes = _events(ass, "BOX")
    assert len(boxes) == 4
    assert all(_box_vertical_bounds(event)[1] <= WIDE_TOP * factor for event in boxes)
    # 오른쪽 아래 줄은 네모난 칸과 겹치지 않을 만큼 줄여 쓴다.
    assert all(_left(event) >= SQUARE[2] * factor for event in boxes[1::2])
    wide = _events(generate(None), "BOX")[1::2]
    assert all(
        _left(alone) < _left(beside) for alone, beside in zip(wide, boxes[1::2], strict=True)
    )
    for event in _events(ass, "COUNTDOWN"):
        anchor, _, y = _position(event)
        assert (y if anchor in (1, 3) else y + 60 * factor) <= WIDE_TOP * factor


def test_radar_readout_follows_the_current_note() -> None:
    notes = [Note(1, 1.5, 69), Note(1.6, 2, 66), Note(2, 2.4, 66), Note(5, 6, 84)]
    ass = _ass(Scene(notes, "radar", None))
    assert {"A4", "440.0 Hz", "—"} <= set(_texts(ass, 1.2))
    assert "A4" in _texts(ass, 1.55)
    assert {"F#4", "370.0 Hz", "-3 · m3 ▼", "DESCENDING"} <= set(_texts(ass, 1.7))
    assert not {"F#4", "A4"} & set(_texts(ass, 3.5))
    assert "+18 ▲" in _texts(ass, 5.5)


def test_overlapping_and_very_short_notes_never_show_two_readouts() -> None:
    notes = [Note(1, 2, 60), Note(1.5, 1.52, 62), Note(1.55, 3, 64), Note(1.55, 3, 65)]
    ass = _ass(Scene(notes, "radar", None))
    for at in (1.2, 1.51, 1.6, 2.5):
        assert sum(text.endswith(" Hz") for text in _texts(ass, at)) == 1


def test_radar_meter_follows_the_vocal_level() -> None:
    notes = [Note(1, 5, 60)]
    loud = tuple(1.0 if 20 <= i < 40 else 0.0 for i in range(200))
    meter = [
        event
        for event in _events(_ass(Scene(notes, "radar", None, loud)), "VIZ")
        if f"\\pos({radar.METER_X:g}" in event.replace(".00,", ",")
    ]
    assert meter
    clips = re.findall(r"\\clip\(\d+,(\d+),", meter[0])
    tops = [int(value) for value in clips]
    # 소리가 커지면 클립 위쪽이 올라가고(값이 작아지고), 다시 내려온다.
    assert min(tops) < tops[0] and tops[-1] > min(tops)


def test_graph_grows_nodes_and_spins_with_the_melody() -> None:
    notes = _melody(40)
    ass = _ass(Scene(notes, "graph", None))
    labels = [
        text for text in (e.split("}", 1)[1] for e in _events(ass, "VIZTEXT")) if "NODES" in text
    ]
    counts = [int(re.search(r"NODES (\d+)", text)[1]) for text in labels]  # type: ignore[index]
    assert counts[0] < counts[-1] and counts == sorted(counts)
    spin = graph._Spin(notes)
    # 올라가면 반시계(각도 증가), 내려가면 시계 방향으로 휙 돈다.
    up = next(at for at, amount in spin.kicks if amount > 0)
    down = next(at for at, amount in spin.kicks if amount < 0)
    assert spin.angle(up + 0.3) - spin.angle(up) > graph.DRIFT * 0.3
    assert spin.angle(down + 0.3) - spin.angle(down) < graph.DRIFT * 0.3
    assert all(r"\org(" in event and r"\frz" in event for event in _events(ass, "VIZ"))


def test_graph_settles_when_a_node_is_added() -> None:
    states = graph._states([Note(0, 1, 60), Note(1, 2, 64), Note(2, 3, 67)])
    added = [state for state in states if 67 in state.positions]
    assert len(added) == graph.SETTLE_FRAMES
    moved = [state.positions[60] for state in added]
    assert moved[0] != moved[-1]
    for state in states:
        assert all(math.hypot(*p) <= graph.FIT_RADIUS + 0.01 for p in state.positions.values())


def test_graph_settles_smoothly_even_when_notes_come_quickly() -> None:
    assert graph.SETTLE_FRAMES >= 10 and graph.SETTLE_SECONDS >= 0.5
    notes = [Note(i * 0.2, i * 0.2 + 0.18, 60 + (i * 5) % 17) for i in range(30)]
    states = graph._states(notes)
    starts = [state.start for state in states]
    assert starts == sorted(starts) and len(set(starts)) == len(starts)
    for before, after in zip(states, states[1:], strict=False):
        shared = before.positions.keys() & after.positions.keys()
        jump = max(math.dist(before.positions[n], after.positions[n]) for n in shared)
        assert jump < 20, (after.start, jump)


def _frz_at(event: str, at: float) -> float:
    """libass처럼 \\frz와 \\t(가속)로 `at`초의 각도를 구한다."""
    start, _ = _span(event)
    angle = float(re.search(r"\\frz(-?[\d.]+)", event)[1])  # type: ignore[index]
    elapsed = (at - start) * 1000
    for t1, t2, accel, target in re.findall(r"\\t\((\d+),(\d+),([\d.]+),\\frz(-?[\d.]+)\)", event):
        if elapsed >= int(t2):
            angle = float(target)
        elif elapsed > int(t1):
            done: float = ((elapsed - int(t1)) / (int(t2) - int(t1))) ** float(accel)
            return angle + (float(target) - angle) * done
        else:
            break
    return angle


def test_graph_spin_stays_continuous_across_events() -> None:
    notes = [Note(1 + i * 0.3, 1 + i * 0.3 + 0.25, 55 + (i * 7) % 15) for i in range(40)]
    spin = graph._Spin(notes)
    ass = _ass(Scene(notes, "graph", None))
    shown = _events(ass, "VIZ") + _events(ass, "VIZNOW")
    for frame in range(int(notes[-1].end * 30)):
        at = frame / 30
        for event in shown:
            if _span(event)[0] <= at < _span(event)[1]:
                assert _frz_at(event, at) == pytest.approx(spin.angle(at), abs=1.0), at


def test_trail_snakes_down_the_square_and_starts_over_when_full() -> None:
    notes = [Note(i * 0.5, i * 0.5 + 0.45, 60 + i % 5) for i in range(400)]
    pages, heads = trail._pages(notes)
    assert len(pages) > 1 and len(heads) == len(notes)
    assert pages[0].end == pages[1].start
    for page in pages:
        for _, _, (x1, y1, x2, y2) in page.segments:
            for x, y in ((x1, y1), (x2, y2)):
                assert SQUARE[0] <= x <= SQUARE[2] and SQUARE[1] <= y <= SQUARE[3]
    rows = sorted({round(y1) for _, _, (x1, y1, x2, y2) in pages[0].segments if y1 == y2})
    assert rows[-1] - rows[0] > (SQUARE[3] - SQUARE[1]) * 0.5


def test_trail_keeps_the_note_length_when_it_turns_at_the_edge() -> None:
    notes = [Note(i * 2.0, i * 2.0 + 1.9, 60) for i in range(20)]
    pages, _ = trail._pages(notes)
    flat = [
        (start, abs(x2 - x1))
        for start, _, (x1, y1, x2, y2) in pages[0].segments
        if y1 == y2 and x1 != x2
    ]
    drawn: dict[float, float] = {}
    for note in notes:
        drawn[note.start] = sum(width for start, width in flat if note.start <= start < note.end)
    length = 1.9 * trail.STEP_PER_SECOND
    assert all(length - 0.01 <= w <= length + trail.MIN_STEP for w in drawn.values()), drawn


def test_rhythm_notes_near_the_start_grow_over_the_part_still_shown() -> None:
    ass = _ass(Scene([Note(1.0, 1.5, 64)], None, "rhythm"))
    falling = [event for event in _events(ass, "VIZ") if r"\move" in event]
    assert min(_span(event)[0] for event in falling) == 0
    for event in falling:
        start, end = _span(event)
        grow = re.search(r"\\t\(0,(\d+),", event)
        assert grow is not None
        assert int(grow[1]) == pytest.approx((end - start) * 1000, abs=10)


def test_rhythm_notes_land_on_the_judge_line_when_sung() -> None:
    notes = [Note(3, 3.5, 64)]
    ass = _ass(Scene(notes, None, "rhythm"))
    falling = [event for event in _events(ass, "VIZ") if r"\move" in event]
    assert len(falling) == rhythm.SEGMENTS * 2
    last = max(falling, key=lambda event: _span(event)[1])
    assert _span(last)[1] == pytest.approx(3, abs=0.01)
    judge = 708 - rhythm.JUDGE_BOTTOM
    y = float(re.search(r"\\move\([-\d.]+,[-\d.]+,[-\d.]+,([-\d.]+)\)", last)[1])  # type: ignore[index]
    assert y == pytest.approx(judge)
    lit = [event for event in _events(ass, "VIZNOW") if _span(event) == (3, 3.5)]
    assert lit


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


def test_long_songs_stay_a_reasonable_size() -> None:
    notes = [Note(5 + i * 0.4, 5 + i * 0.4 + 0.35, 55 + (i * 7) % 19) for i in range(600)]
    levels = tuple(0.5 + 0.5 * math.sin(i / 3) for i in range(20 * 260))
    pairs: list[tuple[SquareStyle, WideStyle]] = [
        ("graph", "rhythm"),
        ("radar", "heat"),
        ("trail", "bars"),
    ]
    for square, wide in pairs:
        size = len(_ass(Scene(notes, square, wide, levels), resolution="1920x1080"))
        assert size < 4_000_000, (square, wide, size)


def test_setting_round_trip_keeps_old_songs_unchanged(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        created = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()
        assert not {"pitch_bars", "square_view", "wide_view"} & created["export_defaults"].keys()
        url = f"/songs/{created['id']}"
        path = tmp_path / "songs" / created["id"] / "song.json"
        stored = json.loads(path.read_text(encoding="utf-8"))["export_defaults"]
        assert not {"pitch_bars", "square_view", "wide_view"} & stored.keys()
        for square, wide in (("graph", "off"), ("off", "rhythm")):
            body = {"export_defaults": {"square_view": square, "wide_view": wide}}
            changed = client.patch(url, headers=HEADERS, json=body).json()["export_defaults"]
            assert (changed["square_view"], changed["wide_view"]) == (square, wide)
        bad = client.patch(url, headers=HEADERS, json={"export_defaults": {"wide_view": "graph"}})
        assert bad.status_code == 400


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
        screen = {"resolution": "1920x1080", "box": True, "box_opacity": 70, "box_tone": "light"}
        views = {"square_view": "radar", "wide_view": "heat"}

        def preview(**values: object) -> str:
            response = client.post(
                f"{base}/preview/subtitles",
                headers=HEADERS,
                json={**screen, "draft": [], **values},
            )
            assert response.status_code == 200, response.text
            return str(response.json()["ass"])

        shifted = preview(**views, semitones=2)
        assert preview(**views) != shifted
        assert _events(shifted, "VIZ") and _events(shifted, "JP")
        # 예전 설정(음정 막대)은 레이더와 막대로 그린다.
        assert preview(pitch_bars=True) == preview(square_view="radar", wide_view="bars")
        payload: dict[str, object] = {
            **screen,
            "formats": ["mp4", "mp3"],
            "variants": [{"key": 2}],
            "output_dir": str(tmp_path),
            "background": "solid",
        }
        plain = _export(client, base, payload)
        drawn = _export(client, base, {**payload, **views})
        assert drawn["ass"].read_bytes() == shifted.encode()
        assert not _events(plain["ass"].read_text(encoding="utf-8"), "VIZ")
        assert drawn["mp3"].read_bytes() == plain["mp3"].read_bytes()
        saved_settings = client.get(base, headers=HEADERS).json()["export_defaults"]
        assert (saved_settings["square_view"], saved_settings["wide_view"]) == ("radar", "heat")

        only = _export(client, base, {**payload, "lyrics": False, **views})
        content = only["ass"].read_text(encoding="utf-8")
        assert _events(content, "VIZ") and not _events(content, "JP")
        off = _export(client, base, {**payload, "square_view": "off", "wide_view": "off"})
        assert not _events(off["ass"].read_text(encoding="utf-8"), "VIZ")


def test_visualizer_without_lyrics_and_without_usable_notes(tmp_path: Path) -> None:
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
            "square_view": "graph",
            "wide_view": "off",
        }
        before = client.post(f"{base}/preview/subtitles", headers=HEADERS, json=request)
        assert before.status_code == 400
        assert before.json()["error"] == "미리보기할 가사가 없습니다."
        wait_for(client, client.post(f"{base}/make", headers=HEADERS).json()["job_id"], "done")
        ready = client.post(f"{base}/preview/subtitles", headers=HEADERS, json=request)
        assert ready.status_code == 200 and _events(ready.json()["ass"], "VIZ")
        payload: dict[str, object] = {
            "formats": ["mp4"],
            "variants": [{"key": 0}],
            "output_dir": str(tmp_path),
            "lyrics": False,
            "square_view": "graph",
            "wide_view": "off",
        }
        assert _export(client, base, payload)["ass"].read_bytes() == ready.json()["ass"].encode()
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
    settings = options(tmp_path, formats=["mp4"], lyrics=False, wide_view="rhythm")
    prepared = lib.prepare_export(song.id, settings, video_renderer=renderer)
    (lib.folder(song.id) / "notes.json").unlink()
    with pytest.raises(ValueError, match="notes.json"):
        lib.export(song.id, settings, prepared, video_renderer=renderer)
    assert not list(tmp_path.glob("*.mp4"))
