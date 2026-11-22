"""재생 계산 중 삭제, 스냅샷, 음표 변경을 합성 음원으로 확인한다."""

import threading
import weakref
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tests.test_editor_mixer import fixtures, prepare
from tests.test_editor_mixer_round2 import setup_video_song
from tests.test_server import HEADERS
from tests.test_song_library import make_library
from thebooth import audio, cache, library, melody, pipeline, playback
from thebooth.stems import Stems


@pytest.mark.parametrize("endpoint", ["guide", "mr", "key", "peak"])
def test_deleting_song_during_render_does_not_recreate_song(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, endpoint: str
) -> None:
    entered, release = threading.Event(), threading.Event()
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        stems = cache.load_stems(folder / "stems")
        assert stems is not None
        full_size = stems.vocals.shape[1]
        if endpoint in ("guide", "peak"):
            real_guide = melody.guide_track

            def slow_guide(*args: Any, **kwargs: Any) -> audio.Audio:
                entered.set()
                assert release.wait(5)
                return real_guide(*args, **kwargs)

            monkeypatch.setattr(melody, "guide_track", slow_guide)
        elif endpoint == "mr":
            from thebooth.stems import make_mr

            def slow_mr(*args: Any, **kwargs: Any) -> audio.Audio:
                entered.set()
                assert release.wait(5)
                return make_mr(*args, **kwargs)

            monkeypatch.setattr(playback, "make_mr", slow_mr)
        else:
            real_mix = pipeline.mix_audio

            def slow_segment(mix: audio.Audio, part: Stems, steps: int, method: Any) -> audio.Audio:
                if mix.shape[1] < full_size:
                    entered.set()
                    assert release.wait(5)
                return real_mix(mix, part, steps, method)

            monkeypatch.setattr(pipeline, "mix_audio", slow_segment)
        base = f"/songs/{song_id}"
        with ThreadPoolExecutor(max_workers=2) as pool:
            if endpoint == "guide":
                pending = pool.submit(
                    client.get, f"{base}/audio", headers=HEADERS, params={"kind": "guide"}
                )
            elif endpoint == "peak":
                pending = pool.submit(
                    client.get,
                    f"{base}/preview/peak",
                    headers=HEADERS,
                    params={"guide": True, "mr_method": "stems"},
                )
            elif endpoint == "mr":
                pending = pool.submit(
                    client.get,
                    f"{base}/audio",
                    headers=HEADERS,
                    params={"kind": "mr", "mr_method": "subtract"},
                )
            else:
                pending = pool.submit(
                    client.post,
                    f"{base}/preview/key",
                    headers=HEADERS,
                    json={"semitones": 2, "start": 0, "duration": 0.2, "mr_method": "stems"},
                )
            try:
                assert entered.wait(5)
                assert client.delete(base, headers=HEADERS).status_code == 200
            finally:
                release.set()
            assert pending.result(timeout=5).status_code == 404
        assert not folder.exists()
        assert all(item["id"] != song_id for item in client.get("/songs", headers=HEADERS).json())
        assert [item.name for item in (tmp_path / "songs" / ".deleted").iterdir()] == [song_id]
        assert list((tmp_path / "songs").glob(".playback-*.wav")) == []


def test_key_rechecks_snapshot_after_excerpt_render(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    entered, release = threading.Event(), threading.Event()
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        stems = cache.load_stems(folder / "stems")
        assert stems is not None
        full_size = stems.vocals.shape[1]
        real_mix = pipeline.mix_audio

        def slow_segment(mix: audio.Audio, part: Stems, steps: int, method: Any) -> audio.Audio:
            if mix.shape[1] < full_size:
                entered.set()
                assert release.wait(5)
            return real_mix(mix, part, steps, method)

        monkeypatch.setattr(pipeline, "mix_audio", slow_segment)
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(
                client.post,
                f"/songs/{song_id}/preview/key",
                headers=HEADERS,
                json={"semitones": 2, "start": 0, "duration": 0.2, "mr_method": "stems"},
            )
            try:
                assert entered.wait(5)
                np.save(folder / "stems" / "accompaniment.npy", stems.accompaniment * 2)
            finally:
                release.set()
            response = pending.result(timeout=5)
        assert response.status_code == 400 and "변경" in response.json()["error"]
        assert list((folder / ".playback").glob("key-*.wav")) == []
        assert list((tmp_path / "songs").glob(".playback-*.wav")) == []


def test_key_releases_peak_stems_before_copying_preview_stems(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        original = playback._data
        references: list[weakref.ReferenceType[np.ndarray[Any, Any]]] = []

        def observed(*args: Any, **kwargs: Any) -> tuple[Stems, list[melody.Note] | None]:
            if references:
                assert references[0]() is None, "곡 전체와 구간 스템 사본이 겹쳤습니다"
            stems, notes = original(*args, **kwargs)
            references.append(weakref.ref(stems.vocals))
            return stems, notes

        monkeypatch.setattr(playback, "_data", observed)
        response = client.post(
            f"/songs/{song_id}/preview/key",
            headers=HEADERS,
            json={"semitones": 2, "start": 0, "duration": 1, "mr_method": "stems", "guide": True},
        )
        assert response.status_code == 200
        assert len(references) == 2


@pytest.mark.parametrize("endpoint", ["peak", "key"])
@pytest.mark.parametrize("guide", [False, True])
def test_video_stems_work_without_extracted_audio(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, endpoint: str, guide: bool
) -> None:
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        extracted, _ = setup_video_song(tmp_path, song_id, monkeypatch)
        extracted.unlink()

        def forbidden(*_args: Any, **_kwargs: Any) -> None:
            raise AssertionError("스템 방식에서 원곡을 복구하거나 디코드하면 안 됩니다")

        monkeypatch.setattr(library.Library, "ensure_source_audio", forbidden)
        monkeypatch.setattr(audio, "load_audio", forbidden)
        base = f"/songs/{song_id}"
        if endpoint == "peak":
            response = client.get(
                f"{base}/preview/peak",
                headers=HEADERS,
                params={"mr_method": "stems", "guide": guide},
            )
        else:
            response = client.post(
                f"{base}/preview/key",
                headers=HEADERS,
                json={
                    "semitones": 2,
                    "start": 0,
                    "duration": 1,
                    "mr_method": "stems",
                    "guide": guide,
                },
            )
        assert response.status_code == 200
        assert not extracted.exists()


def test_note_only_revision_does_not_change_stem_revision(tmp_path: Path) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        before = client.get(f"/songs/{song_id}", headers=HEADERS).json()
        song = make_library(tmp_path).read(song_id)
        assert song.results.notes is not None
        note_key = song.results.notes
        cache.save_melody_file(
            folder / "notes.json",
            f"{note_key['extractor_key']}-v{note_key['version']}",
            [melody.Note(0, 0.5, 72)],
        )
        after = client.get(f"/songs/{song_id}", headers=HEADERS).json()
        assert before["playback_revision"] == after["playback_revision"]
        assert before["guide_playback_revision"] != after["guide_playback_revision"]


@pytest.mark.parametrize("guide,peak_guide", [(True, False), (False, True)])
def test_key_rechecks_each_note_fingerprint_after_excerpt(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, guide: bool, peak_guide: bool
) -> None:
    entered, release = threading.Event(), threading.Event()
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        stems = cache.load_stems(folder / "stems")
        song = make_library(tmp_path).read(song_id)
        assert stems is not None and song.results.notes is not None
        size = stems.vocals.shape[1]
        note_key = song.results.notes
        real_mix = pipeline.mix_audio

        def slow(mix: audio.Audio, part: Stems, steps: int, method: Any) -> audio.Audio:
            if mix.shape[1] < size:
                entered.set()
                assert release.wait(5)
            return real_mix(mix, part, steps, method)

        monkeypatch.setattr(pipeline, "mix_audio", slow)
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(
                client.post,
                f"/songs/{song_id}/preview/key",
                headers=HEADERS,
                json={
                    "semitones": 2,
                    "start": 0,
                    "duration": 0.2,
                    "mr_method": "stems",
                    "guide": guide,
                    "peak_guide": peak_guide,
                },
            )
            try:
                assert entered.wait(5)
                cache.save_melody_file(
                    folder / "notes.json",
                    f"{note_key['extractor_key']}-v{note_key['version']}",
                    [melody.Note(0, 0.4, 74)],
                )
            finally:
                release.set()
            response = pending.result(timeout=5)
        assert response.status_code == 400 and "변경" in response.json()["error"]
        assert list((folder / ".playback").glob("key-*.wav")) == []


def test_sweep_temp_removes_only_stale_playback_files(tmp_path: Path) -> None:
    import os

    old = tmp_path / ".playback-old.wav"
    fresh = tmp_path / ".playback-fresh.wav"
    other = tmp_path / ".incoming-x.wav"
    for path in (old, fresh, other):
        path.write_bytes(b"x")
    now = 10_000.0
    os.utime(old, (now - playback.TEMP_SWEEP_AGE_SECONDS - 1,) * 2)
    os.utime(fresh, (now - 5,) * 2)
    os.utime(other, (now - playback.TEMP_SWEEP_AGE_SECONDS - 1,) * 2)
    assert playback.sweep_temp(tmp_path, now=now) == 1
    assert not old.exists() and fresh.exists() and other.exists()


def test_server_start_sweeps_stale_playback_files(tmp_path: Path) -> None:
    import os
    import time

    with fixtures(tmp_path) as client:
        prepare(client, tmp_path)
        root = make_library(tmp_path).root
    stale = root / ".playback-crashed.wav"
    stale.write_bytes(b"x")
    old = time.time() - playback.TEMP_SWEEP_AGE_SECONDS - 60
    os.utime(stale, (old, old))
    with fixtures(tmp_path):
        assert not stale.exists()
