"""음절 구분을 지키는 평탄화: 음높이 보관, 세기, 범위, 만들기와 API."""

import json
from collections.abc import Sequence
from itertools import pairwise
from pathlib import Path

import numpy as np
import pytest

from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_melody import _fundamental, _sung
from tests.test_pipeline import FakeSeparator
from tests.test_server import HEADERS
from tests.test_song_library import make_library, make_song, song_client
from tests.test_timing_editor import _long_song, changed, prepared
from thebooth import audio, cache, melody, pitch, pitch_curve
from thebooth.library import NOTE_EDITS, Library
from thebooth.melody import Strength
from thebooth.note import Note
from thebooth.note_ranges import Flattening, flatten


def _curve(f0: np.ndarray, attacks: Sequence[int] = ()) -> pitch_curve.PitchCurve:
    attack = np.zeros(len(f0), dtype=np.int64)
    attack[list(attacks)] = pitch_curve.ATTACK_MAX
    return pitch_curve.PitchCurve(np.round(f0, 1).astype(np.float32), attack)


def _notes(f0: np.ndarray, syllables: Sequence[int], strength: Strength = "normal") -> list[Note]:
    return melody.to_notes(_curve(f0).track, syllables, strength)


def _frames(notes: list[Note]) -> list[tuple[int, int, int]]:
    return [(round(note.start * 100), round(note.end * 100), note.midi) for note in notes]


def test_same_pitch_is_split_where_syllables_start() -> None:
    f0 = _sung((57, 100))
    assert _frames(_notes(f0, [0, 30, 60])) == [(0, 30, 57), (30, 60, 57), (60, 100, 57)]
    assert _frames(_notes(f0, [])) == [(0, 100, 57)]


def test_syllables_too_close_or_outside_do_not_make_slivers() -> None:
    f0 = _sung((57, 60), (0, 20), (59, 40))
    assert _frames(_notes(f0, [3, 30, 33, 57, 70, 117, 500])) == [
        (0, 30, 57),
        (30, 60, 57),
        (80, 120, 59),
    ]


@pytest.mark.parametrize(("syllables", "count"), [([], 1), ([0, 44], 2), ([0, 40], 2)])
def test_short_silence_joins_a_note_only_inside_a_syllable(
    syllables: list[int], count: int
) -> None:
    assert len(_notes(_sung((57, 40), (0, 4), (57, 40)), syllables)) == count


def test_fast_syllable_keeps_its_own_pitch() -> None:
    f0 = _sung((57, 40), (58, 10), (57, 40))
    assert [midi for *_, midi in _frames(_notes(f0, []))] == [57]
    assert _frames(_notes(f0, [0, 40, 50])) == [(0, 40, 57), (40, 50, 58), (50, 90, 57)]


def test_stronger_flattening_keeps_fewer_pitches() -> None:
    f0 = _sung((57, 30), (58, 9), (57, 30), (60, 20), (57, 40))
    counts = {strength: len(_notes(f0, [0], strength)) for strength in melody.STRENGTHS}
    assert counts == {"none": 5, "light": 5, "normal": 3, "strong": 1}


def test_strong_gives_each_syllable_one_pitch() -> None:
    f0 = _sung((57, 30), (60, 20), (62, 20), (64, 40))
    assert _frames(_notes(f0, [0, 50], "strong")) == [(0, 50, 57), (50, 110, 64)]


def test_strong_does_not_flatten_long_parts_without_syllables() -> None:
    f0 = _sung((57, 30), (60, 100), (64, 100))
    assert [midi for *_, midi in _frames(_notes(f0, [0, 30], "strong"))] == [57, 60, 64]


def test_syllables_snap_to_the_nearest_attack() -> None:
    curve = _curve(_sung((57, 100)), attacks=[33, 60])
    assert curve.syllable_frames([0.3, 0.7, 0.95, 5.0]) == [33, 70, 95]


def test_close_syllables_never_snap_to_the_same_attack() -> None:
    f0 = _sung((57, 100))
    attack = np.zeros(100, dtype=np.int64)
    attack[30], attack[42] = 30, 100
    curve = pitch_curve.PitchCurve(f0, attack)
    assert curve.syllable_frames([0, 0.34, 0.42]) == [0, 30, 42]
    attack[30] = 0
    assert curve.syllable_frames([0, 0.34, 0.42]) == [0, 34, 42]
    attack[42], attack[36] = 0, 100
    assert curve.syllable_frames([0, 0.34, 0.42]) == [0, 34, 42]


def test_snapping_leaves_room_between_syllables() -> None:
    rng = np.random.default_rng(2)
    for gap in range(melody.MIN_SYLLABLE_FRAMES, 25):
        attack = rng.integers(0, 100, 400)
        curve = pitch_curve.PitchCurve(_sung((57, 400)), attack)
        frames = curve.syllable_frames([at / 100 for at in range(10, 390, gap)])
        assert len(frames) == len(range(10, 390, gap))
        assert np.diff(frames).min() >= melody.MIN_SYLLABLE_FRAMES


def test_attack_rises_where_the_voice_starts_again() -> None:
    seconds = np.arange(audio.SAMPLE_RATE) / audio.SAMPLE_RATE
    voice = (0.4 * np.sin(2 * np.pi * 220 * seconds)).astype(np.float32)
    voice *= np.interp(seconds, [0, 0.38, 0.48, 0.5, 0.505], [1, 1, 0, 0, 1]).astype(np.float32)
    track = pitch.F0Track(np.full(101, 220, dtype=np.float32))
    curve = pitch_curve.measure(track, np.stack((voice, voice)))
    (found,) = curve.syllable_frames([0.45])
    assert found == pytest.approx(50, abs=2)


def test_saved_curve_gives_the_same_notes(tmp_path: Path) -> None:
    rng = np.random.default_rng(1)
    f0 = (_sung((57, 80), (0, 10), (60, 80)) + rng.normal(0, 3, 170)).clip(0).astype(np.float32)
    f0[80:90] = 0
    curve = pitch_curve.measure(pitch.F0Track(f0), np.zeros((2, 75000), dtype=np.float32))
    path = tmp_path / "notes.json"
    cache.save_melody_file(path, "key", [], curve)
    loaded = cache.load_curve_file(path, "key")
    assert loaded is not None
    assert melody.to_notes(loaded.track, [20]) == melody.to_notes(curve.track, [20])
    assert cache.load_curve_file(path, "other") is None


@pytest.mark.parametrize(
    "curve",
    [
        None,
        {},
        {"f0": [1.0], "attack": []},
        {"f0": ["1"], "attack": [0]},
        {"f0": [1], "attack": [101]},
    ],
)
def test_broken_curve_is_not_used(curve: object) -> None:
    assert pitch_curve.from_json(curve) is None


LYRICS = [("가나다라", [0.0, 0.3, 0.6, 0.9])]


def _request(
    notes: list[Note],
    ranges: list[tuple[float, float]] | None,
    strength: Strength = "normal",
) -> Flattening:
    return Flattening(notes, ranges, strength, LYRICS)


def test_only_the_range_is_recomputed() -> None:
    curve = _curve(_sung((57, 120)))
    mine = [Note(0.0, 0.3, 70), Note(0.3, 0.9, 71), Note(0.9, 1.2, 72)]
    notes, picked = flatten(curve, _request(mine, [(0.3, 0.9)]))
    assert _frames(notes) == [(0, 30, 70), (30, 60, 57), (60, 90, 57), (90, 120, 72)]
    assert picked == [1, 2]


def test_pieces_cut_short_by_the_range_join_their_neighbor() -> None:
    curve = _curve(_sung((57, 120)))
    notes, picked = flatten(curve, _request([Note(0.27, 0.62, 70)], [(0.27, 0.62)]))
    assert _frames(notes) == [(27, 62, 57)] and picked == [0]


def test_whole_song_replaces_every_note() -> None:
    curve = _curve(_sung((57, 120)))
    notes, picked = flatten(curve, _request([Note(0.1, 0.4, 70)], None))
    assert _frames(notes) == [(0, 30, 57), (30, 60, 57), (60, 90, 57), (90, 120, 57)]
    assert picked == []


@pytest.mark.parametrize("ranges", [None, [(0.0, 2.0)]])
def test_note_added_where_nothing_was_heard_stays(ranges: list[tuple[float, float]] | None) -> None:
    curve = _curve(_sung((57, 30), (0, 70), (57, 30)))
    added = Note(0.5, 0.8, 64)
    mine = [Note(0.0, 0.3, 57), added, Note(1.0, 1.3, 57)]
    notes, picked = flatten(curve, _request(mine, ranges))
    assert added in notes and len(notes) == 3
    assert picked == ([] if ranges is None else [0, 1, 2])


@pytest.mark.parametrize("own", [False, True])
@pytest.mark.parametrize(
    ("before", "heard", "after", "added"),
    [
        (0, 0, 56, Note(0.3, 0.56, 64)),
        (29, 0, 60, Note(0.29, 0.6, 64)),
        (0, 3, 90, Note(0.6, 0.9, 64)),
    ],
)
def test_note_added_next_to_the_voice_stays(
    before: int, heard: int, after: int, added: Note, own: bool
) -> None:
    f0 = np.concatenate([_sung((57, before), (0, after - before)), _sung((57, 60))])
    f0[70 : 70 + heard] = 220
    ranges = [(added.start, added.end)] if own else None
    for strength in melody.STRENGTHS:
        request = Flattening([added], ranges, strength, LYRICS)
        assert added in flatten(_curve(f0), request)[0]


@pytest.mark.parametrize(
    ("added", "left"),
    [
        (Note(0.48, 0.9, 64), [(50, 90, 64)]),
        (Note(0.9, 1.53, 64), [(90, 150, 64)]),
        (Note(0.4999999999999996, 0.9, 64), [(50, 90, 64)]),
        (Note(0.9, 1.5000000000000004, 64), [(90, 150, 64)]),
        (Note(0.47, 0.54, 64), []),
        (Note(0.48, 1.52, 64), [(50, 150, 64)]),
        (Note(0.3, 0.9, 64), []),
    ],
)
def test_note_reaching_into_the_voice_keeps_the_rest(
    added: Note, left: list[tuple[int, int, int]]
) -> None:
    curve = _curve(_sung((57, 50), (0, 100), (57, 50)))
    notes, _ = flatten(curve, Flattening([added], None, "normal", []))
    assert _frames(notes) == [(0, 50, 57), *left, (150, 200, 57)]
    assert all(a.end <= b.start for a, b in pairwise(notes))


def test_short_note_left_by_a_weaker_strength_goes_away() -> None:
    curve = _curve(_sung((57, 40), (0, 20), (60, 6), (0, 20), (57, 40)))
    finest, _ = flatten(curve, Flattening([], None, "none", []))
    normal, _ = flatten(curve, Flattening([], None, "normal", []))
    assert len(finest) == 3 and len(normal) == 2
    assert flatten(curve, Flattening(finest, None, "normal", []))[0] == normal


@pytest.mark.parametrize("ranges", [[(0.5, 0.4)], [(0.5, 0.8), (0.7, 0.9)], [(-1.0, 0.2)]])
def test_bad_ranges_are_refused(ranges: list[tuple[float, float]]) -> None:
    with pytest.raises(ValueError, match="범위"):
        flatten(_curve(_sung((57, 100))), _request([], ranges))


def _starts(notes: list[Note]) -> list[float]:
    return [round(note.start, 2) for note in notes]


def _made(tmp_path: Path) -> tuple[Library, str, FakeSeparator, FakePitch, FakeAligner]:
    lib = make_library(tmp_path)
    song = lib.create(_long_song(tmp_path))
    lib.save_editor(song.id, "나무\n\n바다", "ko", [[], []])
    fakes = FakeSeparator(), FakePitch(), FakeAligner()
    make_song(lib, song.id, *fakes)
    return lib, song.id, *fakes


def test_make_splits_notes_by_lyrics_and_follows_edited_timing(tmp_path: Path) -> None:
    lib, song_id, separator, extractor, aligner = _made(tmp_path)
    rows = lib.timing_blocks(song_id)
    sung = [char["start"] for row in rows for char in row["chars"]]
    assert len(sung) == 4
    assert _starts(lib.vocal_notes(song_id).auto) == pytest.approx([0.0, *sung], abs=0.011)

    problems = lib.save_timing_blocks(song_id, [{"index": 0, "chars": changed(rows[0])}])[1]
    assert not problems
    before = lib.vocal_notes(song_id).auto
    make_song(lib, song_id, separator, extractor, aligner)
    after = lib.vocal_notes(song_id).auto
    assert extractor.calls == 1
    assert _starts(after)[1] == pytest.approx(_starts(before)[1] + 0.05, abs=0.011)


def test_make_without_changes_keeps_the_notes_file(tmp_path: Path) -> None:
    lib, song_id, separator, extractor, aligner = _made(tmp_path)
    path = lib.folder(song_id) / "notes.json"
    before = path.stat().st_mtime_ns
    make_song(lib, song_id, separator, extractor, aligner)
    assert path.stat().st_mtime_ns == before


def test_removed_lyrics_leave_unsplit_notes(tmp_path: Path) -> None:
    lib, song_id, separator, extractor, aligner = _made(tmp_path)
    lib.delete_lyrics(song_id)
    make_song(lib, song_id, separator, extractor, aligner)
    assert len(lib.vocal_notes(song_id).auto) == 1


def test_flatten_api_answers_without_saving(tmp_path: Path) -> None:
    lib, song_id, *_ = _made(tmp_path)
    folder = lib.folder(song_id)
    before = (folder / "notes.json").read_bytes()
    body = {
        "notes": [[0.0, 1.0, 60], [1.0, 3.0, 61], [3.0, 4.0, 62]],
        "ranges": [[1.0, 3.0]],
        "strength": "none",
        "lyrics": [["나무 숲", [1.0, 1.5, 2.0]]],
    }
    with song_client(tmp_path) as client:
        url = f"/songs/{song_id}/notes/flatten"
        response = client.post(url, headers=HEADERS, json=body)
        assert response.status_code == 200
        assert response.json() == {
            "notes": [
                [0.0, 1.0, 60],
                [1.0, 1.5, 57],
                [1.5, 2.0, 57],
                [2.0, 3.0, 57],
                [3.0, 4.0, 62],
            ],
            "picked": [1, 2, 3],
        }
        for wrong in (
            {"strength": "extreme"},
            {"ranges": [[3.0, 1.0]]},
            {"notes": [[0.0, 0.2, 60], [0.1, 0.3, 60]]},
        ):
            assert client.post(url, headers=HEADERS, json={**body, **wrong}).status_code == 400
        missing = "/songs/20990101-abcdef/notes/flatten"
        assert client.post(missing, headers=HEADERS, json=body).status_code == 404
    assert (folder / "notes.json").read_bytes() == before
    assert not (folder / NOTE_EDITS).exists()


def test_normal_strength_on_whole_song_returns_to_auto(tmp_path: Path) -> None:
    lib, song_id, *_ = _made(tmp_path)
    auto = lib.vocal_notes(song_id).auto
    lyrics = [
        (row["text"], [char["start"] for char in row["chars"]])
        for row in lib.timing_blocks(song_id)
    ]
    request = Flattening([Note(0.0, 1.0, 72)], None, "normal", lyrics)
    notes, _ = lib.flatten_notes(song_id, request)
    assert notes == auto and not lib.save_notes(song_id, notes).edited


def test_short_note_at_the_very_end_can_be_saved(tmp_path: Path) -> None:
    lib, song_id, *_ = _made(tmp_path)
    path = lib.folder(song_id) / "notes.json"
    raw = json.loads(path.read_text(encoding="utf-8"))
    length = len(raw["curve"]["f0"]) + 3
    raw["curve"] = {"f0": [0.0] * (length - 6) + [220.0] * 6, "attack": [0] * length}
    path.write_text(json.dumps(raw), encoding="utf-8")
    notes, _ = lib.flatten_notes(song_id, Flattening([], None, "none", []))
    assert notes[-1].end == pytest.approx(length / 100)
    assert lib.save_notes(song_id, notes).notes == notes


def test_flatten_needs_a_saved_curve(tmp_path: Path) -> None:
    lib, song_id, *_ = prepared(tmp_path)
    path = lib.folder(song_id) / "notes.json"
    raw = json.loads(path.read_text(encoding="utf-8"))
    del raw["curve"]
    path.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(ValueError, match="먼저 만들기"):
        lib.flatten_notes(song_id, Flattening([], None, "normal", []))


def test_repeated_pitch_sounds_again() -> None:
    rate = audio.SAMPLE_RATE
    notes = [Note(0.0, 0.5, 69), Note(0.5, 1.0, 69)]
    signal = melody.synth(notes, rate, 0, rate)
    sound = np.abs(signal)
    middle = rate // 2
    assert sound[middle - 60 : middle + 60].max() < 0.3
    assert sound[middle - rate // 20 : middle - rate // 25].max() > 1
    assert sound.max() < 1.45
    assert _fundamental(signal[: rate // 2], 440) == pytest.approx(440, abs=0.2)
