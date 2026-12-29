"""편집기가 보이고 고치는 보컬 음표 API. 가짜 분리기·추출기와 임시 폴더만 쓴다."""

import json
import threading
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tests.test_guide_pipeline import FakePitch
from tests.test_pipeline import FakeSeparator, _song
from tests.test_practice_file import fake_encoder, made, opened, out, save  # noqa: F401
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import make_library, make_song, options, song_client
from tests.test_timing_editor import prepared
from thebooth import audio, cache, melody, pipeline, playback, project, song_export
from thebooth.library import NOTE_EDITS, Library, Song
from thebooth.note import Note
from thebooth.song_preview import SceneChoice
from thebooth.visualizer import Scene


def test_notes_api_returns_saved_notes(tmp_path: Path) -> None:
    lib, song_id, *_ = prepared(tmp_path)
    saved = json.loads((lib.folder(song_id) / "notes.json").read_text(encoding="utf-8"))["notes"]
    assert saved and saved[0][2] == 57
    with song_client(tmp_path) as client:
        response = client.get(f"/songs/{song_id}/notes", headers=HEADERS)
        assert response.status_code == 200
        assert response.json() == {"notes": saved, "auto": saved, "edited": False}
        assert client.get("/songs/20990101-abcdef/notes", headers=HEADERS).status_code == 404


def test_notes_api_refuses_song_before_make(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        response = client.get(f"/songs/{song_id}/notes", headers=HEADERS)
        assert response.status_code == 400
        assert "음표 결과가 없습니다" in response.json()["error"]


@pytest.mark.parametrize("broken", ["{", '{"extractor_key": "옛 키", "notes": []}'])
def test_notes_api_refuses_unreadable_notes(tmp_path: Path, broken: str) -> None:
    lib, song_id, *_ = prepared(tmp_path)
    (lib.folder(song_id) / "notes.json").write_text(broken, encoding="utf-8")
    with song_client(tmp_path) as client:
        response = client.get(f"/songs/{song_id}/notes", headers=HEADERS)
        assert response.status_code == 400
        assert "음표 결과가 없습니다" in response.json()["error"]


def test_notes_api_refuses_notes_of_other_extractor(tmp_path: Path) -> None:
    lib, song_id, *_ = prepared(tmp_path)
    record = lib.folder(song_id) / "song.json"
    raw = json.loads(record.read_text(encoding="utf-8"))
    raw["make_settings"]["pitch_extractor"] = "rmvpe"
    record.write_text(json.dumps(raw), encoding="utf-8")
    with song_client(tmp_path) as client:
        response = client.get(f"/songs/{song_id}/notes", headers=HEADERS)
        assert response.status_code == 400
        assert "먼저 만들기" in response.json()["error"]


EDITED = [[0.0, 0.2, 60], [0.2, 0.4, 62]]


def test_edited_notes_replace_auto_everywhere_and_survive_make(tmp_path: Path) -> None:
    lib, song_id, separator, pitch, aligner = prepared(tmp_path)
    auto = json.loads((lib.folder(song_id) / "notes.json").read_text(encoding="utf-8"))["notes"]
    with song_client(tmp_path) as client:
        url = f"/songs/{song_id}/notes"
        before = client.get(f"/songs/{song_id}", headers=HEADERS).json()
        saved = client.put(url, headers=HEADERS, json={"notes": EDITED})
        assert saved.status_code == 200
        assert saved.json() == {"notes": EDITED, "auto": auto, "edited": True}
        assert client.get(url, headers=HEADERS).json() == saved.json()
        after = client.get(f"/songs/{song_id}", headers=HEADERS).json()
        assert after["note_count"] == 2
        assert after["guide_playback_revision"] != before["guide_playback_revision"]
    assert lib.visualizer_scene(song_id, SceneChoice())["notes"] == [tuple(note) for note in EDITED]

    (lib.folder(song_id) / "notes.json").unlink()
    with pytest.raises(ValueError, match="음표 결과가 없습니다"):
        lib.vocal_notes(song_id)
    make_song(lib, song_id, separator, pitch, aligner)
    assert lib.vocal_notes(song_id).notes == [Note(0.0, 0.2, 60), Note(0.2, 0.4, 62)]

    with song_client(tmp_path) as client:
        reset = client.put(f"/songs/{song_id}/notes", headers=HEADERS, json={"notes": None})
        assert reset.json() == {"notes": auto, "auto": auto, "edited": False}
        assert not (lib.folder(song_id) / NOTE_EDITS).exists()


def _guide(lib: Library, song: Song) -> Any:
    path, gain = playback.track(lib, song, "guide", "stems", 0)
    return audio.load_audio(path)[:1] * gain


@pytest.mark.usefixtures("fake_encoder")
def test_guide_and_practice_file_use_edited_notes(tmp_path: Path) -> None:
    lib, song = made(tmp_path)
    before = _guide(lib, song)
    edited = lib.save_notes(song.id, [Note(0.0, 0.5, 72)]).notes
    stems = cache.load_stems(lib.folder(song.id) / "stems")
    assert stems is not None
    after = _guide(lib, song)
    assert not np.allclose(before, after, atol=1e-3)
    expected = melody.guide_track(edited, stems.vocals, 0, 0.0)[:1]
    np.testing.assert_allclose(after, expected, atol=1e-4)

    settings = options(out(tmp_path), formats=["boothplay"], variants=[{"key": 0}], guide=True)
    (item,) = save(lib, song, settings).variants
    _, files = opened(item["paths"]["boothplay"])
    assert json.loads(files["notes.json"]) == [[0.0, 0.5, 72]]


@pytest.mark.usefixtures("fake_encoder")
def test_export_draws_and_plays_edited_notes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song = made(tmp_path)
    edited = lib.save_notes(song.id, [Note(0.0, 0.5, 72)]).notes
    guides: list[list[Note]] = []
    scenes: list[list[Note]] = []
    add_guide, scene = pipeline.add_guide, Scene

    def spy_guide(mix: Any, notes: list[Note], *rest: Any) -> Any:
        guides.append(notes)
        return add_guide(mix, notes, *rest)

    def spy_scene(notes: list[Note], *rest: Any) -> Any:
        scenes.append(notes)
        return scene(notes, *rest)

    monkeypatch.setattr(pipeline, "add_guide", spy_guide)
    monkeypatch.setattr(song_export, "Scene", spy_scene)
    settings = options(
        out(tmp_path),
        formats=["mp3", "boothplay"],
        variants=[{"key": 0}],
        guide=True,
        square_view="radar",
    )
    prepared_job = lib.prepare_export(song.id, settings)
    assert lib.folder(song.id) / NOTE_EDITS in [path for path, _ in prepared_job.files]
    lib.export(song.id, settings, prepared_job)
    assert guides and all(notes == edited for notes in guides)
    assert scenes and all(notes == edited for notes in scenes)


def test_notes_may_end_where_auto_or_saved_notes_end(tmp_path: Path) -> None:
    lib, song_id, *_ = prepared(tmp_path)
    song = lib.read(song_id)
    end = lib.vocal_notes(song_id).auto[-1].end
    assert lib.save_notes(song_id, [Note(0.0, end, 60)]).edited
    key = song.results.notes
    assert key is not None
    cache.save_melody_file(
        lib.folder(song_id) / "notes.json",
        f"{key['extractor_key']}-v{key['version']}",
        [Note(0.0, 0.2, 57)],
    )
    assert lib.save_notes(song_id, [Note(0.0, end, 61)]).edited
    with pytest.raises(ValueError, match="곡 길이"):
        lib.save_notes(song_id, [Note(0.0, end + 1, 61)])


def test_edits_left_from_another_source_are_ignored(tmp_path: Path) -> None:
    lib, song_id, *_ = prepared(tmp_path)
    lib.save_notes(song_id, [Note(0.0, 0.2, 60)])
    song = lib.read(song_id)
    assert lib.notes_file(song)[0].name == NOTE_EDITS
    assert song.source is not None
    song.source = song.source.model_copy(update={"sha256": "0" * 64})
    assert lib.notes_file(song)[0].name == "notes.json"


def test_notes_cannot_change_while_making(tmp_path: Path) -> None:
    started, release = threading.Event(), threading.Event()
    separator, pitch = FakeSeparator(), FakePitch()

    def factory() -> tuple[Any, str]:
        run, device = separator.factory()

        def slow(mix: audio.Audio) -> Any:
            started.set()
            assert release.wait(5)
            return run(mix)

        return slow, device

    with song_client(tmp_path, separator_factory=factory, pitch_factory=pitch.factory) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        job = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        try:
            assert started.wait(5)
            response = client.put(f"/songs/{song_id}/notes", headers=HEADERS, json={"notes": []})
            assert response.status_code == 409
        finally:
            release.set()
        wait_for(client, job, "done")


def test_saving_auto_notes_drops_edits(tmp_path: Path) -> None:
    lib, song_id, *_ = prepared(tmp_path)
    auto = lib.vocal_notes(song_id).auto
    lib.save_notes(song_id, [Note(0.0, 0.2, 60)])
    assert not lib.save_notes(song_id, auto).edited
    assert not (lib.folder(song_id) / NOTE_EDITS).exists()


def test_all_notes_can_be_removed(tmp_path: Path) -> None:
    lib, song_id, *_ = prepared(tmp_path)
    assert lib.save_notes(song_id, []).notes == []
    detail = lib.detail(lib.read(song_id))
    assert detail["note_count"] == 0 and detail["guide_playback_revision"] is None


@pytest.mark.parametrize(
    ("notes", "reason"),
    [
        ([[0.0, 0.04, 60]], "너무 짧습니다"),
        ([[-0.1, 0.2, 60]], "곡 길이를 벗어났습니다"),
        ([[0.0, 9999.0, 60]], "곡 길이를 벗어났습니다"),
        ([[0.0, 0.2, 0]], "높이가 올바르지 않습니다"),
        ([[0.0, 0.2, 128]], "높이가 올바르지 않습니다"),
        ([[0.0, 0.2, 60], [0.1, 0.3, 60]], "서로 겹칩니다"),
        ([[0.2, 0.4, 60], [0.0, 0.2, 60]], "서로 겹칩니다"),
        ([[0.0, 0.2, 60.5]], ""),
        ([[0.0, 0.2, "60"]], ""),
        ([[0.0, 0.2]], ""),
    ],
)
def test_bad_notes_are_refused_and_previous_edits_kept(
    tmp_path: Path, notes: list[list[Any]], reason: str
) -> None:
    lib, song_id, *_ = prepared(tmp_path)
    kept = lib.save_notes(song_id, [Note(0.0, 0.2, 60)]).notes
    with song_client(tmp_path) as client:
        response = client.put(f"/songs/{song_id}/notes", headers=HEADERS, json={"notes": notes})
        assert response.status_code == 400
        assert reason in response.json()["error"]
    assert lib.vocal_notes(song_id).notes == kept


def test_project_file_carries_edited_notes(tmp_path: Path) -> None:
    lib, song_id, *_ = prepared(tmp_path)
    plain = tmp_path / "plain.booth"
    project.save(lib, song_id, plain)
    assert json.loads(plain.read_text(encoding="utf-8"))["version"] == 1
    kept = lib.save_notes(song_id, [Note(0.0, 0.2, 60)]).notes
    assert project.state(lib, lib.read(song_id))["dirty"]
    path = tmp_path / "edited.booth"
    project.save(lib, song_id, path)
    assert json.loads(path.read_text(encoding="utf-8"))["version"] == 2
    other = make_library(tmp_path / "other")
    result = project.open_file(other, path)
    text = (other.folder(result.song_id) / NOTE_EDITS).read_text(encoding="utf-8")
    assert json.loads(text)["notes"] == [[note.start, note.end, note.midi] for note in kept]


def test_new_source_drops_edited_notes(tmp_path: Path) -> None:
    lib, song_id, *_ = prepared(tmp_path)
    lib.save_notes(song_id, [Note(0.0, 0.2, 60)])
    lib.set_source(song_id, _song(tmp_path))
    assert not (lib.folder(song_id) / NOTE_EDITS).exists()
