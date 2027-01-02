"""내보낼 소리(보컬·MR)를 합성 음원의 배열로 확인한다."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tests.test_editor_mixer import unpack
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS
from tests.test_song_library import lyric_file, make_library, make_song, options, song_client
from thebooth import audio, cache, library, pipeline, playback, project, song_notes
from thebooth.stems import Stems

OLD_SETTINGS: dict[str, Any] = {"mr_method": "subtract", "save_vocals": True}


def uneven(tmp_path: Path) -> tuple[library.Library, library.Song, Stems]:
    """보컬과 MR이 서로 다르고, 원곡에서 보컬을 뺀 것과도 다른 곡."""
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    folder = lib.folder(song.id) / "stems"
    stems = cache.load_stems(folder)
    assert stems is not None
    ramp = np.linspace(0.1, 0.9, stems.vocals.shape[1], dtype=np.float32)
    np.save(folder / "vocals.npy", stems.vocals * ramp)
    np.save(folder / "accompaniment.npy", stems.accompaniment * ramp[::-1])
    changed = cache.load_stems(folder)
    assert changed is not None
    return lib, lib.read(song.id), changed


@pytest.fixture
def written(monkeypatch: pytest.MonkeyPatch) -> list[audio.Audio]:
    sounds: list[audio.Audio] = []
    real = audio.write_mp3

    def spy(path: Path, sound: audio.Audio) -> None:
        sounds.append(np.array(sound))
        real(path, sound)

    monkeypatch.setattr(audio, "write_mp3", spy)
    return sounds


def export(
    lib: library.Library, song: library.Song, settings: library.ExportSettings
) -> library.ExportResult:
    return lib.export(song.id, settings, lib.prepare_export(song.id, settings))


def expected(stems: Stems, tracks: list[str], semitones: int) -> audio.Audio:
    sounds = {"mr": stems.accompaniment, "vocals": stems.vocals}
    return audio.shift_key(sum((sounds[name] for name in tracks), np.zeros(1, "f4")), semitones)


@pytest.mark.parametrize("semitones", [0, 2])
@pytest.mark.parametrize("old", [{}, OLD_SETTINGS])
@pytest.mark.parametrize(
    ("tracks", "mark"), [(["mr"], ""), (["vocals"], " 보컬"), (["mr", "vocals"], " 보컬+MR")]
)
def test_exported_sound_is_the_sum_of_chosen_tracks(
    tmp_path: Path,
    written: list[audio.Audio],
    tracks: list[str],
    mark: str,
    old: dict[str, Any],
    semitones: int,
) -> None:
    lib, song, stems = uneven(tmp_path)
    settings = options(tmp_path, tracks=tracks, variants=[{"key": semitones}], **old)
    result = export(lib, song, settings)
    (sound,) = written
    np.testing.assert_allclose(sound, expected(stems, tracks, semitones), atol=1e-6)
    paths = result.variants[0]["paths"]
    assert list(paths) == ["mp3"]
    label = "원키" if not semitones else "키 +2"
    assert paths["mp3"].name == f"song - {label}{mark}.mp3"


def test_guide_is_added_to_every_choice(tmp_path: Path, written: list[audio.Audio]) -> None:
    lib, song, stems = uneven(tmp_path)
    for tracks in (["mr"], ["vocals"], ["mr", "vocals"]):
        export(lib, song, options(tmp_path, tracks=tracks, guide=True))
        plain = expected(stems, tracks, 0)
        assert written[-1].shape == plain.shape
        assert not np.allclose(written[-1], plain)
    guides = [
        sound - expected(stems, tracks, 0)
        for sound, tracks in zip(written, (["mr"], ["vocals"], ["mr", "vocals"]), strict=True)
    ]
    np.testing.assert_allclose(guides[0], guides[1], atol=1e-5)
    np.testing.assert_allclose(guides[0], guides[2], atol=1e-5)


def test_single_track_reuses_the_key_the_mixer_made(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song, _stems = uneven(tmp_path)
    for kind in ("mr", "vocals"):
        playback.track(lib, song, kind, "stems", semitones=2)
    shifted: list[int] = []
    real = pipeline.mix_audio

    def spy(*args: Any, **kwargs: Any) -> audio.Audio:
        shifted.append(args[2])
        return real(*args, **kwargs)

    monkeypatch.setattr(pipeline, "mix_audio", spy)
    for tracks in (["mr"], ["vocals"]):
        export(lib, song, options(tmp_path, tracks=tracks, variants=[{"key": 2}]))
    assert shifted == []
    export(lib, song, options(tmp_path, tracks=["mr", "vocals"], variants=[{"key": 2}]))
    assert shifted == [2]


def test_names_number_up_only_against_the_same_choice(tmp_path: Path) -> None:
    lib, song, _stems = uneven(tmp_path)
    names = [
        export(lib, song, options(tmp_path, tracks=tracks)).variants[0]["paths"]["mp3"].name
        for tracks in (["mr"], ["vocals"], ["mr", "vocals"], ["vocals"])
    ]
    assert names == [
        "song - 원키.mp3",
        "song - 원키 보컬.mp3",
        "song - 원키 보컬+MR.mp3",
        "song - 원키 (2) 보컬.mp3",
    ]


def test_tracks_are_checked_ordered_and_absent_by_default(tmp_path: Path) -> None:
    assert "tracks" not in options(tmp_path).model_dump(mode="json")
    both = options(tmp_path, tracks=["vocals", "mr"])
    assert both.tracks == ["mr", "vocals"]
    assert library.ExportSettings.model_validate(both.model_dump(mode="json")) == both
    for wrong in ([], ["mr", "mr"], ["original"]):
        with pytest.raises(ValueError):
            options(tmp_path, tracks=wrong)


def test_project_saved_with_old_sound_settings_stays_clean(tmp_path: Path) -> None:
    lib, song, _stems = uneven(tmp_path)
    record = lib.folder(song.id) / "song.json"
    stored = json.loads(record.read_text(encoding="utf-8"))
    old = {**options(tmp_path).model_dump(mode="json"), **OLD_SETTINGS}
    stored["export_defaults"] = old
    record.write_text(json.dumps(stored), encoding="utf-8")
    target = tmp_path / "옛 곡.booth"
    project.save(lib, song.id, target)
    song = lib.read(song.id)
    assert song.export_defaults is not None
    assert song.export_defaults.model_dump(mode="json") == old
    assert project.state(lib, song)["dirty"] is False
    lib.save(song)
    assert project.state(lib, lib.read(song.id))["dirty"] is False


def test_key_preview_plays_the_chosen_tracks(tmp_path: Path) -> None:
    lib, song, stems = uneven(tmp_path)
    with song_client(tmp_path) as client:
        for tracks in (["mr"], ["vocals"], ["vocals", "mr"]):
            body = {"semitones": 0, "start": 0, "duration": 1, "tracks": tracks}
            response = client.post(f"/songs/{song.id}/preview/key", headers=HEADERS, json=body)
            sound, gain = unpack(response)
            plain = expected(stems, tracks, 0)[:, : sound.shape[1]]
            np.testing.assert_allclose(sound, plain, atol=gain / 32767 + 1e-6)


@pytest.mark.parametrize("tracks", [["mr"], ["vocals"], ["mr", "vocals"]])
def test_guide_level_alone_does_not_shift_the_whole_song_again(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, tracks: list[str]
) -> None:
    lib, song, stems = uneven(tmp_path)
    plain = expected(stems, tracks, 2)

    def lengths_given(module: Any, name: str) -> list[int]:
        real, lengths = getattr(module, name), list[int]()

        def spy(sound: audio.Audio, *args: Any) -> Any:
            lengths.append(sound.shape[1])
            return real(sound, *args)

        monkeypatch.setattr(module, name, spy)
        return lengths

    mixed, shifted = lengths_given(pipeline, "mix_audio"), lengths_given(audio, "shift_key")
    notes = song_notes.saved_notes(lib, song)
    assert notes
    with song_client(tmp_path) as client:
        for db in (-6, 6, -12):
            body = {"semitones": 2, "start": 0, "duration": 0.2, "tracks": tracks}
            body |= {"guide": True, "guide_db": db}
            response = client.post(f"/songs/{song.id}/preview/key", headers=HEADERS, json=body)
            assert response.status_code == 200, response.text
            full = pipeline.add_guide(plain, notes, stems.vocals, 2, db)
            reduction = -20 * np.log10(audio.peak_gain(full))
            assert float(response.headers["X-Thebooth-Reduction"]) == pytest.approx(
                reduction, abs=0.01
            )
    whole = stems.vocals.shape[1]
    assert shifted.count(whole) == 1 and mixed.count(whole) <= 1


def test_only_the_latest_mixed_key_is_kept(tmp_path: Path) -> None:
    lib, song, _stems = uneven(tmp_path)
    for semitones in (1, 2, 3):
        playback.reduction(lib, song, "stems", False, 0, None, semitones, ("mr", "vocals"))
    names = [path.name for path in (lib.folder(song.id) / ".playback").glob("mixer-*.wav")]
    assert len(names) == 1 and names[0].startswith("mixer-mix-k+3-")


@pytest.mark.parametrize(
    ("tracks", "version"), [(["mr"], 1), (["vocals"], 4), (["mr", "vocals"], 4)]
)
def test_project_with_chosen_tracks_asks_old_apps_to_update(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, tracks: list[str], version: int
) -> None:
    lib, song, _stems = uneven(tmp_path)
    export(lib, song, options(tmp_path, tracks=tracks))
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)
    assert json.loads(target.read_text(encoding="utf-8"))["version"] == version
    assert project.state(lib, lib.read(song.id))["dirty"] is False
    monkeypatch.setattr(project.file, "VERSION", 3)
    if version <= 3:
        project.file.read(target)
        return
    with pytest.raises(ValueError, match="앱을 업데이트해 주세요"):
        project.file.read(target)
