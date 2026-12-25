"""믹서 미리듣기는 직접 만든 사인파와 임시 보관함으로 확인한다."""

import io
import json
import threading
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from fastapi.testclient import TestClient

from tests.test_guide_pipeline import FakePitch
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import make_library, song_client
from thebooth import audio, cache, melody, pipeline, playback, song_status


def prepare(client: TestClient, tmp_path: Path) -> tuple[str, Path]:
    song_id = client.post(
        "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
    ).json()["id"]
    job = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
    wait_for(client, job, "done")
    return song_id, tmp_path / "songs" / song_id


def unpack(response: Any) -> tuple[np.ndarray, float]:
    assert response.status_code == 200, response.text
    gain = float(response.headers["x-thebooth-gain"])
    with wave.open(io.BytesIO(response.content)) as wav:
        count, channels = wav.getnframes(), wav.getnchannels()
        data = np.frombuffer(wav.readframes(count), dtype="<i2").reshape(-1, channels).T
    return data.astype(np.float32) * (gain / 32767), gain


def fixtures(tmp_path: Path):  # type: ignore[no-untyped-def]
    return song_client(
        tmp_path,
        separator_factory=FakeSeparator().factory,
        pitch_factory=FakePitch().factory,
        origins=["app://thebooth"],
    )


@pytest.mark.parametrize("method", ["stems", "subtract"])
def test_tracks_preserve_peaks_and_invalidate_cache(tmp_path: Path, method: str) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        lib = make_library(tmp_path)
        song = lib.read(song_id)
        stems = cache.load_stems(folder / "stems")
        assert stems is not None
        # ±1을 넘는 테스트 신호, 보컬과 MR이 서로 다르도록 만든다.
        np.save(folder / "stems" / "vocals.npy", stems.vocals * 10)
        np.save(folder / "stems" / "accompaniment.npy", stems.accompaniment * 9)
        stems = cache.load_stems(folder / "stems")
        assert stems is not None
        mix = audio.load_audio(lib.source_audio_path(song))
        url = f"/songs/{song_id}/audio"
        response = client.get(
            url,
            headers={**HEADERS, "Origin": "app://thebooth"},
            params={"kind": "mr", "mr_method": method},
        )
        actual, gain = unpack(response)
        expected = pipeline.mix_audio(mix, stems, 0, method)  # type: ignore[arg-type]
        assert gain > 1
        np.testing.assert_allclose(actual, expected, atol=gain / 32767 + 1e-6)
        assert (
            response.headers["access-control-expose-headers"]
            == "X-Thebooth-Gain, X-Thebooth-Reduction"
        )
        actual, gain = unpack(
            client.get(url, headers=HEADERS, params={"kind": "vocals", "scaled": "true"})
        )
        assert gain > 1
        np.testing.assert_allclose(actual, stems.vocals, atol=gain / 32767 + 1e-6)
        old = set((folder / ".playback").glob("mixer-mr-*.wav"))
        np.save(folder / "stems" / "accompaniment.npy", stems.accompaniment * 0.5)
        assert (
            client.get(url, headers=HEADERS, params={"kind": "mr", "mr_method": method}).status_code
            == 200
        )
        assert set((folder / ".playback").glob("mixer-mr-*.wav")) != old
        # 기존 경로는 배율 헤더 없는 기존 동작을 유지한다.
        assert (
            "x-thebooth-gain"
            not in client.get(url, headers=HEADERS, params={"kind": "vocals"}).headers
        )


def test_original_track_is_the_source_itself_and_cached(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        lib = make_library(tmp_path)
        mix = audio.load_audio(lib.source_audio_path(lib.read(song_id)))
        stems = cache.load_stems(folder / "stems")
        assert stems is not None
        # 분리 결과의 합이 아니라 음원 파일에서 온 소리인지 구별한다.
        np.save(folder / "stems" / "vocals.npy", stems.vocals * 0.25)
        url = f"/songs/{song_id}/audio"
        actual, gain = unpack(client.get(url, headers=HEADERS, params={"kind": "original"}))
        np.testing.assert_allclose(actual, mix, atol=gain / 32767 + 1e-6)

        def fail(_path: Path) -> audio.Audio:
            raise AssertionError("캐시가 있는데 원곡을 다시 읽었다")

        monkeypatch.setattr(audio, "load_audio", fail)
        for method in ("stems", "subtract"):
            params = {"kind": "original", "mr_method": method}
            assert client.get(url, headers=HEADERS, params=params).status_code == 200
        assert len(list((folder / ".playback").glob("mixer-original-*.wav"))) == 1
        shifted = client.get(url, headers=HEADERS, params={"kind": "original", "semitones": 2})
        assert shifted.status_code == 400


def test_guide_track_and_empty_notes(tmp_path: Path) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        lib = make_library(tmp_path)
        song = lib.read(song_id)
        stems = cache.load_stems(folder / "stems")
        assert stems is not None and song.results.notes is not None
        np.save(folder / "stems" / "vocals.npy", stems.vocals * 15)
        stems = cache.load_stems(folder / "stems")
        assert stems is not None
        key = song.results.notes
        extractor = f"{key['extractor_key']}-v{key['version']}"
        notes = cache.load_melody_file(folder / "notes.json", extractor)
        assert notes
        expected = melody.guide_track(notes, stems.vocals, 0, 0.0)[:1]
        actual, gain = unpack(
            client.get(f"/songs/{song_id}/audio", headers=HEADERS, params={"kind": "guide"})
        )
        assert gain > 1 and actual.shape[0] == 1
        np.testing.assert_allclose(actual, expected, atol=gain / 32767 + 1e-6)
        prior = set((folder / ".playback").glob("mixer-guide-*.wav"))
        cache.save_melody_file(folder / "notes.json", extractor, [melody.Note(0, 0.5, 72)])
        assert (
            client.get(
                f"/songs/{song_id}/audio", headers=HEADERS, params={"kind": "guide"}
            ).status_code
            == 200
        )
        assert set((folder / ".playback").glob("mixer-guide-*.wav")) != prior
        cache.save_melody_file(folder / "notes.json", extractor, [])
        assert client.get(f"/songs/{song_id}", headers=HEADERS).json()["note_count"] == 0
        result = client.get(f"/songs/{song_id}/audio", headers=HEADERS, params={"kind": "guide"})
        assert result.status_code == 400 and "음표" in result.json()["error"]


@pytest.mark.parametrize("method", ["stems", "subtract"])
@pytest.mark.parametrize("guide", [False, True])
def test_peak_matches_export_formula(tmp_path: Path, method: str, guide: bool) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        lib = make_library(tmp_path)
        song = lib.read(song_id)
        stems = cache.load_stems(folder / "stems")
        assert stems is not None
        np.save(folder / "stems" / "accompaniment.npy", stems.accompaniment * 9)
        np.save(folder / "stems" / "vocals.npy", stems.vocals * 8)
        stems = cache.load_stems(folder / "stems")
        assert stems is not None and song.results.notes is not None
        mix = audio.load_audio(lib.source_audio_path(song))
        expected = pipeline.mix_audio(mix, stems, 0, method)  # type: ignore[arg-type]
        if guide:
            key = song.results.notes
            notes = cache.load_melody_file(
                folder / "notes.json", f"{key['extractor_key']}-v{key['version']}"
            )
            assert notes
            expected = pipeline.add_guide(expected, notes, stems.vocals, 0, 3.0)
        result = client.get(
            f"/songs/{song_id}/preview/peak",
            headers=HEADERS,
            params={"guide": str(guide).lower(), "guide_db": 3, "mr_method": method},
        )
        assert result.status_code == 200
        assert result.json()["reduction_db"] == pytest.approx(
            20 * np.log10(audio.peak_gain(expected))
        )
        assert np.max(np.abs(audio.fit_peak(expected))) <= 10 ** (-1 / 20) + 1e-6
        assert (
            client.get(
                f"/songs/{song_id}/preview/peak", headers=HEADERS, params={"guide_db": 7}
            ).status_code
            == 400
        )


def test_key_preview_full_song_guide_cache_and_limits(tmp_path: Path) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        lib = make_library(tmp_path)
        song = lib.read(song_id)
        stems = cache.load_stems(folder / "stems")
        assert stems is not None and song.results.notes is not None
        np.save(folder / "stems" / "vocals.npy", stems.vocals * 15)
        np.save(folder / "stems" / "accompaniment.npy", stems.accompaniment * 15)
        stems = cache.load_stems(folder / "stems")
        assert stems is not None
        note_key = song.results.notes
        notes = cache.load_melody_file(
            folder / "notes.json", f"{note_key['extractor_key']}-v{note_key['version']}"
        )
        assert notes
        start, duration = 0.5, 1.0
        body = {
            "semitones": 0,
            "gender": None,
            "start": start,
            "duration": duration,
            "mr_method": "stems",
            "guide": True,
            "guide_db": 3,
        }
        url = f"/songs/{song_id}/preview/key"
        actual, gain = unpack(client.post(url, headers=HEADERS, json=body))
        mix = audio.load_audio(lib.source_audio_path(song))
        expected = pipeline.add_guide(
            pipeline.mix_audio(mix, stems, 0, "stems"), notes, stems.vocals, 0, 3
        )
        first, last = int(start * audio.SAMPLE_RATE), int((start + duration) * audio.SAMPLE_RATE)
        assert gain > 1  # fit_peak를 거치지 않는다.
        np.testing.assert_allclose(actual, expected[:, first:last], atol=gain / 32767 + 1e-6)
        cached = list((folder / ".playback").glob("key-*.wav"))
        assert len(cached) == 1
        before = cached[0].read_bytes()
        assert client.post(url, headers=HEADERS, json=body).content == before
        for bad in (
            {"duration": 21},
            {"duration": 0},
            {"start": 99},
            {"semitones": 12, "gender": "m2f"},
        ):
            assert client.post(url, headers=HEADERS, json={**body, **bad}).status_code == 400
        end, _ = unpack(
            client.post(url, headers=HEADERS, json={**body, "start": 1.5, "duration": 20})
        )
        assert end.shape[1] == audio.SAMPLE_RATE // 2
        for start_value in [0, 0.1, 0.2, 0.3, 0.4, 0.6, 0.7]:
            assert (
                client.post(url, headers=HEADERS, json={**body, "start": start_value}).status_code
                == 200
            )
        assert len(list((folder / ".playback").glob("key-*.wav"))) == playback.KEY_CACHE_COUNT


def test_key_lock_returns_409(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    started, release = threading.Event(), threading.Event()
    real = playback.key_preview

    def slow(*args: object, **kwargs: object):  # type: ignore[no-untyped-def]
        started.set()
        assert release.wait(5)
        return real(*args, **kwargs)  # type: ignore[arg-type]

    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        monkeypatch.setattr(playback, "key_preview", slow)
        body = {"semitones": 1, "start": 0, "duration": 1}
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(
                client.post, f"/songs/{song_id}/preview/key", headers=HEADERS, json=body
            )
            try:
                assert started.wait(5)
                second = client.post(f"/songs/{song_id}/preview/key", headers=HEADERS, json=body)
                assert second.status_code == 409
                assert second.json()["error"] == (
                    "앞선 키 미리듣기 계산이 끝나는 중입니다. 잠시 뒤 다시 눌러 주세요."
                )
            finally:
                release.set()
            assert first.result().status_code == 200


def test_guide_settings_old_files_and_busy_work(tmp_path: Path) -> None:
    started, release = threading.Event(), threading.Event()
    separator = FakeSeparator()

    def slow_factory():  # type: ignore[no-untyped-def]
        inner, device = separator.factory()

        def slow(mix: audio.Audio) -> object:
            started.set()
            assert release.wait(5)
            return inner(mix)

        return slow, device

    with song_client(
        tmp_path, separator_factory=slow_factory, pitch_factory=FakePitch().factory
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        url = f"/songs/{song_id}"
        path = tmp_path / "songs" / song_id / "song.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        data["export_defaults"].pop("guide_level_db", None)
        path.write_text(json.dumps(data), encoding="utf-8")
        before = path.read_bytes()
        assert client.get(url, headers=HEADERS).json()["export_defaults"]["guide_level_db"] == -6
        assert path.read_bytes() == before
        job = client.post(f"{url}/make", headers=HEADERS).json()["job_id"]
        try:
            assert started.wait(5)
            assert (
                client.patch(
                    url, headers=HEADERS, json={"export_defaults": {"guide_level_db": 2}}
                ).status_code
                == 200
            )
            assert (
                client.patch(
                    url, headers=HEADERS, json={"export_defaults": {"box": True}}
                ).status_code
                == 409
            )
            assert (
                client.patch(
                    url, headers=HEADERS, json={"export_defaults": {"guide_level_db": 7}}
                ).status_code
                == 400
            )
        finally:
            release.set()
        wait_for(client, job, "done")
        assert client.get(url, headers=HEADERS).json()["export_defaults"]["guide_level_db"] == 2


def test_peak_without_reduction_and_export_keeps_new_guide_setting(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from thebooth import library

    started, release = threading.Event(), threading.Event()
    original_export = library.Library.export
    original_add = pipeline.add_guide
    used_levels: list[float] = []

    def delayed_export(self: library.Library, *args: Any, **kwargs: Any) -> library.ExportResult:
        started.set()
        assert release.wait(5)
        return original_export(self, *args, **kwargs)

    def record_guide(
        mix: audio.Audio, notes: list[melody.Note], vocals: audio.Audio, key: int, level: float
    ) -> audio.Audio:
        used_levels.append(level)
        return original_add(mix, notes, vocals, key, level)

    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        base = f"/songs/{song_id}"
        result = client.get(f"{base}/preview/peak", headers=HEADERS, params={"guide": "false"})
        assert result.json()["reduction_db"] == 0
        monkeypatch.setattr(library.Library, "export", delayed_export)
        monkeypatch.setattr(pipeline, "add_guide", record_guide)
        options = {
            "formats": ["mp3"],
            "variants": [{"key": 0}],
            "guide": True,
            "guide_level_db": -7,
            "output_dir": str(tmp_path),
        }
        job = client.post(f"{base}/export", headers=HEADERS, json=options)
        assert job.status_code == 202
        try:
            assert started.wait(5)
            patched = client.patch(
                base, headers=HEADERS, json={"export_defaults": {"guide_level_db": 3}}
            )
            assert patched.status_code == 200
        finally:
            release.set()
        wait_for(client, job.json()["job_id"], "done")
        assert used_levels == [-7]
        saved = json.loads((folder / "song.json").read_text(encoding="utf-8"))
        assert saved["export_defaults"]["guide_level_db"] == 3
        assert saved["export_defaults"]["formats"] == ["mp3"]
        patched = client.patch(
            base, headers=HEADERS, json={"export_defaults": {"guide_level_db": -12}}
        )
        assert patched.json()["export_defaults"]["guide_level_db"] == -12
        assert patched.json()["export_defaults"]["formats"] == ["mp3"]


def test_shifted_key_guide_uses_whole_song_normalization(tmp_path: Path) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        lib = make_library(tmp_path)
        song = lib.read(song_id)
        stems = cache.load_stems(folder / "stems")
        assert stems is not None and song.results.notes is not None
        note_key = song.results.notes
        notes = cache.load_melody_file(
            folder / "notes.json", f"{note_key['extractor_key']}-v{note_key['version']}"
        )
        assert notes
        body = {"semitones": 3, "start": 0.7, "duration": 0.9, "guide_db": 3}
        url = f"/songs/{song_id}/preview/key"
        mixed, mixed_gain = unpack(client.post(url, headers=HEADERS, json={**body, "guide": True}))
        bare, bare_gain = unpack(client.post(url, headers=HEADERS, json={**body, "guide": False}))
        full_guide = pipeline.add_guide(np.zeros_like(stems.vocals), notes, stems.vocals, 3, 3)
        first = int(body["start"] * audio.SAMPLE_RATE)
        last = first + int(body["duration"] * audio.SAMPLE_RATE)
        np.testing.assert_allclose(
            mixed - bare, full_guide[:, first:last], atol=(mixed_gain + bare_gain) / 32767 + 1e-6
        )


def test_mixer_reference_level_matches_export_and_mp3(tmp_path: Path) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        lib = make_library(tmp_path)
        song = lib.read(song_id)
        stems = cache.load_stems(folder / "stems")
        assert stems is not None and song.results.notes is not None
        # 내보내기 피크 제한이 작동하도록 스템의 피크를 높인다.
        np.save(folder / "stems" / "accompaniment.npy", stems.accompaniment * 9)
        np.save(folder / "stems" / "vocals.npy", stems.vocals * 9)
        stems = cache.load_stems(folder / "stems")
        assert stems is not None
        note_key = song.results.notes
        notes = cache.load_melody_file(
            folder / "notes.json", f"{note_key['extractor_key']}-v{note_key['version']}"
        )
        assert notes
        url = f"/songs/{song_id}"
        mr, mr_gain = unpack(client.get(f"{url}/audio", headers=HEADERS, params={"kind": "mr"}))
        guide, guide_gain = unpack(
            client.get(f"{url}/audio", headers=HEADERS, params={"kind": "guide"})
        )
        peak = client.get(
            f"{url}/preview/peak", headers=HEADERS, params={"guide": True, "guide_db": -6}
        ).json()["reduction_db"]
        mixed = (mr + guide * 10 ** (-6 / 20)) * 10 ** (peak / 20)
        original = audio.load_audio(lib.source_audio_path(song))
        exported = pipeline.add_guide(
            pipeline.mix_audio(original, stems, 0, "stems"), notes, stems.vocals, 0, -6
        )
        fitted = audio.fit_peak(exported)
        tolerance = (mr_gain + guide_gain) / 32767 + 1e-6
        np.testing.assert_allclose(mixed, fitted, atol=tolerance)
        mp3 = tmp_path / "generated.mp3"
        audio.write_mp3(mp3, exported)
        decoded = audio.load_audio(mp3)
        a = np.sqrt(np.mean(mixed.astype(np.float64) ** 2))
        b = np.sqrt(np.mean(decoded.astype(np.float64) ** 2))
        assert abs(20 * np.log10(a / b)) < 0.1


def test_track_cache_changes_with_separation_and_note_result_keys(tmp_path: Path) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        lib = make_library(tmp_path)
        song = lib.read(song_id)
        assert song.results.notes is not None
        key = song.results.notes
        notes = cache.load_melody_file(
            folder / "notes.json", f"{key['extractor_key']}-v{key['version']}"
        )
        assert notes
        url = f"/songs/{song_id}/audio"
        assert client.get(url, headers=HEADERS, params={"kind": "mr"}).status_code == 200
        assert client.get(url, headers=HEADERS, params={"kind": "guide"}).status_code == 200
        old_mr = set((folder / ".playback").glob("mixer-mr-*.wav"))
        old_guide = set((folder / ".playback").glob("mixer-guide-*.wav"))
        song.make_settings.model_id = "melband-roformer"
        song.make_settings.pitch_extractor = "rmvpe"
        separation, new_notes, _ = song_status.result_keys(lib, song)
        song.results.separation = separation
        song.results.notes = new_notes
        cache.save_melody_file(
            folder / "notes.json", f"{new_notes['extractor_key']}-v{new_notes['version']}", notes
        )
        lib.save(song)
        assert client.get(url, headers=HEADERS, params={"kind": "mr"}).status_code == 200
        assert client.get(url, headers=HEADERS, params={"kind": "guide"}).status_code == 200
        assert set((folder / ".playback").glob("mixer-mr-*.wav")) != old_mr
        assert set((folder / ".playback").glob("mixer-guide-*.wav")) != old_guide


def test_subtract_mr_preserves_original_master_above_full_scale(tmp_path: Path) -> None:
    from scipy.io import wavfile

    samples = np.arange(audio.SAMPLE_RATE, dtype=np.float64) / audio.SAMPLE_RATE
    tone = (1.6 * np.sin(2 * np.pi * 220 * samples)).astype(np.float32)
    source = tmp_path / "float-master.wav"
    wavfile.write(source, audio.SAMPLE_RATE, np.stack((tone, tone * 0.9), axis=1))
    with fixtures(tmp_path) as client:
        song_id = client.post("/songs", headers=HEADERS, json={"source_path": str(source)}).json()[
            "id"
        ]
        job = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        wait_for(client, job, "done")
        lib = make_library(tmp_path)
        song = lib.read(song_id)
        mix = audio.load_audio(lib.source_audio_path(song))
        assert np.max(np.abs(mix)) > 1.5
        vocals = (mix * -0.3).astype(np.float32)
        np.save(lib.folder(song_id) / "stems" / "vocals.npy", vocals)
        response = client.get(
            f"/songs/{song_id}/audio",
            headers=HEADERS,
            params={"kind": "mr", "mr_method": "subtract"},
        )
        actual, gain = unpack(response)
        assert gain > 2
        np.testing.assert_allclose(actual, mix - vocals, atol=gain / 32767 + 1e-6)
