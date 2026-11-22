"""키별 음량과 비동기 재생 캐시를 직접 만든 음원으로 확인한다."""

import asyncio
import threading
from collections.abc import AsyncGenerator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest

from tests.test_editor_mixer import fixtures, prepare, unpack
from tests.test_editor_mixer_round2 import setup_video_song
from tests.test_server import HEADERS
from tests.test_song_library import make_library
from thebooth import audio, cache, library, melody, pipeline, server
from thebooth.stems import Stems, make_mr


def synthetic_stems(folder: Path) -> Stems:
    t = np.arange(8 * audio.SAMPLE_RATE, dtype=np.float32) / audio.SAMPLE_RATE
    envelope = np.where((t > 2.5) & (t < 3.5), 1.0, 0.7).astype(np.float32)
    base = (0.9 * np.sin(2 * np.pi * 220 * t) + 0.6 * np.sin(2 * np.pi * 331 * t)) * envelope
    accompaniment = np.stack((base, 0.9 * base)).astype(np.float32)
    vocals = np.stack(
        (0.2 * np.sin(2 * np.pi * 440 * t), 0.2 * np.sin(2 * np.pi * 440 * t))
    ).astype(np.float32)
    stems = Stems(vocals=vocals, accompaniment=accompaniment)
    cache.save_stems(folder / "stems", stems)
    return stems


def test_key_reduction_matches_full_export_and_cache_reuses_whole_key(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        stems = synthetic_stems(folder)
        lib = make_library(tmp_path)
        song = lib.read(song_id)
        assert song.results.notes is not None
        note_key = song.results.notes
        notes = [melody.Note(0, 1.7, 64), melody.Note(2, 4, 67), melody.Note(5, 7, 69)]
        cache.save_melody_file(
            folder / "notes.json", f"{note_key['extractor_key']}-v{note_key['version']}", notes
        )
        expected = {}
        for step in (0, 2):
            mix = pipeline.mix_audio(stems.accompaniment, stems, step, "stems")
            full = pipeline.add_guide(mix, notes, stems.vocals, step, -3)
            expected[step] = (full, 20 * np.log10(audio.peak_gain(full)))
        assert abs(expected[0][1] - expected[2][1]) > 0.01
        original = pipeline.mix_audio
        lengths: list[tuple[int, int]] = []

        def observe(mix: audio.Audio, part: Stems, semitones: int, method: Any) -> audio.Audio:
            lengths.append((mix.shape[1], semitones))
            return original(mix, part, semitones, method)

        monkeypatch.setattr(pipeline, "mix_audio", observe)
        url = f"/songs/{song_id}/preview/key"
        for step in (0, 2):
            body = {
                "semitones": step,
                "start": 2,
                "duration": 2,
                "mr_method": "stems",
                "guide": True,
                "peak_guide": True,
                "guide_db": -3,
            }
            response = client.post(url, headers={**HEADERS, "Origin": "app://thebooth"}, json=body)
            actual, _ = unpack(response)
            reduction = float(response.headers["x-thebooth-reduction"])
            assert reduction == pytest.approx(expected[step][1], abs=1e-6)
            assert "X-Thebooth-Reduction" in response.headers["access-control-expose-headers"]
            rendered = actual * (10 ** (reduction / 20))
            target = audio.fit_peak(expected[step][0])[
                :, 2 * audio.SAMPLE_RATE : 4 * audio.SAMPLE_RATE
            ]

            rendered_power = np.mean(np.square(rendered, dtype=np.float64))
            target_power = np.mean(np.square(target, dtype=np.float64))
            error_db = 10 * np.log10(rendered_power / target_power)
            # 구간 Rubber Band의 가장자리 차이를 감안한 RMS 허용 범위.
            assert abs(error_db) < 0.25
            again = client.post(url, headers=HEADERS, json={**body, "start": 3})
            assert again.status_code == 200
            assert float(again.headers["x-thebooth-reduction"]) == pytest.approx(reduction)
            assert lengths.count((8 * audio.SAMPLE_RATE, step)) == 1


def test_muted_guide_preview_uses_enabled_guide_for_key_peak(tmp_path: Path) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        stems = synthetic_stems(folder)
        song = make_library(tmp_path).read(song_id)
        assert song.results.notes is not None
        note_key = song.results.notes
        notes = [melody.Note(0, 7, 69)]
        cache.save_melody_file(
            folder / "notes.json", f"{note_key['extractor_key']}-v{note_key['version']}", notes
        )
        full = pipeline.add_guide(
            pipeline.mix_audio(stems.accompaniment, stems, 2, "stems"), notes, stems.vocals, 2, 3
        )
        response = client.post(
            f"/songs/{song_id}/preview/key",
            headers=HEADERS,
            json={
                "semitones": 2,
                "start": 2,
                "duration": 2,
                "mr_method": "stems",
                "guide": False,
                "peak_guide": True,
                "guide_db": 3,
            },
        )
        assert response.status_code == 200
        assert float(response.headers["x-thebooth-reduction"]) == pytest.approx(
            20 * np.log10(audio.peak_gain(full))
        )
        actual, _ = unpack(response)
        assert np.sqrt(np.mean(actual**2)) > 0


def test_key_stems_never_decodes_original_and_same_as_export(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        stems = synthetic_stems(folder)
        full = pipeline.mix_audio(stems.accompaniment, stems, 0, "stems")

        def forbidden(_path: Path) -> audio.Audio:
            raise AssertionError("원곡 디코드 금지")

        monkeypatch.setattr(audio, "load_audio", forbidden)
        response = client.post(
            f"/songs/{song_id}/preview/key",
            headers=HEADERS,
            json={"semitones": 0, "start": 2, "duration": 2, "mr_method": "stems"},
        )
        actual, gain = unpack(response)
        np.testing.assert_allclose(
            actual, full[:, 2 * audio.SAMPLE_RATE : 4 * audio.SAMPLE_RATE], atol=gain / 32767 + 1e-6
        )


@pytest.mark.parametrize("endpoint", ["mr", "key"])
def test_video_changed_recovery_rejects_track_and_key(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, endpoint: str
) -> None:
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        extracted, original = setup_video_song(tmp_path, song_id, monkeypatch)
        extracted.unlink()
        changed = bytearray(original)
        changed[-1] ^= 1
        monkeypatch.setattr(
            library,
            "extract_video_audio",
            lambda _source, target, _ffmpeg: target.write_bytes(changed),
        )
        base = f"/songs/{song_id}"
        if endpoint == "mr":
            response = client.get(
                f"{base}/audio", headers=HEADERS, params={"kind": "mr", "mr_method": "subtract"}
            )
        else:
            response = client.post(
                f"{base}/preview/key",
                headers=HEADERS,
                json={"semitones": 2, "start": 0, "duration": 1, "mr_method": "subtract"},
            )
        assert response.status_code == 400 and "이전과 달라졌습니다" in response.json()["error"]


@pytest.mark.parametrize("endpoint", ["mr", "key"])
def test_video_recovery_does_not_hold_song_lock(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, endpoint: str
) -> None:
    entered, release = threading.Event(), threading.Event()
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        extracted, original = setup_video_song(tmp_path, song_id, monkeypatch)
        extracted.unlink()

        def slow(_source: Path, target: Path, _ffmpeg: Path) -> None:
            entered.set()
            assert release.wait(5)
            target.write_bytes(original)

        monkeypatch.setattr(library, "extract_video_audio", slow)
        base = f"/songs/{song_id}"
        with ThreadPoolExecutor(max_workers=2) as pool:
            if endpoint == "mr":
                task = pool.submit(
                    client.get,
                    f"{base}/audio",
                    headers=HEADERS,
                    params={"kind": "mr", "mr_method": "subtract"},
                )
            else:
                task = pool.submit(
                    client.post,
                    f"{base}/preview/key",
                    headers=HEADERS,
                    json={"semitones": 2, "start": 0, "duration": 1, "mr_method": "subtract"},
                )
            try:
                assert entered.wait(5)
                other = pool.submit(client.get, base, headers=HEADERS)
                assert other.result(timeout=1).status_code == 200
            finally:
                release.set()
            assert task.result(timeout=5).status_code == 200


@pytest.mark.parametrize("endpoint", ["mr", "key", "peak"])
def test_cached_video_never_hashes_extracted_source(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, endpoint: str
) -> None:
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        extracted, _ = setup_video_song(tmp_path, song_id, monkeypatch)
        base = f"/songs/{song_id}"

        def request() -> Any:
            if endpoint == "mr":
                return client.get(
                    f"{base}/audio", headers=HEADERS, params={"kind": "mr", "mr_method": "subtract"}
                )
            if endpoint == "key":
                return client.post(
                    f"{base}/preview/key",
                    headers=HEADERS,
                    json={"semitones": 2, "start": 0, "duration": 1, "mr_method": "subtract"},
                )
            return client.get(
                f"{base}/preview/peak", headers=HEADERS, params={"mr_method": "subtract"}
            )

        assert request().status_code == 200
        original = cache.file_sha256

        def forbid(path: Path) -> str:
            assert path != extracted, "캐시 적중 시 추출 파일을 해시하지 않아야 합니다"
            return original(path)

        monkeypatch.setattr(cache, "file_sha256", forbid)
        assert request().status_code == 200


def test_stream_closes_handle_when_iteration_is_cancelled(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = tmp_path / "sample.wav"
    path.write_bytes(b"x" * 131072)
    opened = []
    original = Path.open

    def capture(self: Path, *args: Any, **kwargs: Any) -> Any:
        stream = original(self, *args, **kwargs)
        if self == path:
            opened.append(stream)
        return stream

    monkeypatch.setattr(Path, "open", capture)
    response = server._playback_response(path, 1.0)

    async def interrupt() -> None:
        iterator = cast(AsyncGenerator[bytes, None], response.body_iterator)
        await iterator.__anext__()
        await iterator.aclose()

    asyncio.run(interrupt())
    assert opened[0].closed


@pytest.mark.parametrize("endpoint", ["mr", "key"])
def test_audio_calculation_releases_lock_and_rechecks_stems(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, endpoint: str
) -> None:
    from thebooth import playback

    entered, release = threading.Event(), threading.Event()
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        if endpoint == "mr":
            original_mr = make_mr

            def slow_mr(*args: Any, **kwargs: Any) -> audio.Audio:
                entered.set()
                assert release.wait(5)
                return original_mr(*args, **kwargs)

            monkeypatch.setattr(playback, "make_mr", slow_mr)
        else:
            original_mix = pipeline.mix_audio

            def slow_mix(*args: Any, **kwargs: Any) -> audio.Audio:
                entered.set()
                assert release.wait(5)
                return original_mix(*args, **kwargs)

            monkeypatch.setattr(pipeline, "mix_audio", slow_mix)
        base = f"/songs/{song_id}"
        with ThreadPoolExecutor(max_workers=2) as pool:
            if endpoint == "mr":
                task = pool.submit(
                    client.get,
                    f"{base}/audio",
                    headers=HEADERS,
                    params={"kind": "mr", "mr_method": "subtract"},
                )
            else:
                task = pool.submit(
                    client.post,
                    f"{base}/preview/key",
                    headers=HEADERS,
                    json={"semitones": 2, "start": 0, "duration": 1, "mr_method": "stems"},
                )
            try:
                assert entered.wait(5)
                assert (
                    pool.submit(client.get, base, headers=HEADERS).result(timeout=1).status_code
                    == 200
                )
                stems = cache.load_stems(folder / "stems")
                assert stems is not None
                np.save(folder / "stems" / "accompaniment.npy", stems.accompaniment * 2)
            finally:
                release.set()
            response = task.result(timeout=5)
            assert response.status_code == 400 and "변경" in response.json()["error"]


def test_video_source_hash_does_not_hold_song_lock(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    entered, release = threading.Event(), threading.Event()
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        extracted, _ = setup_video_song(tmp_path, song_id, monkeypatch)
        original = cache.file_sha256

        def slow(path: Path) -> str:
            if path == extracted:
                entered.set()
                assert release.wait(5)
            return original(path)

        monkeypatch.setattr(cache, "file_sha256", slow)
        base = f"/songs/{song_id}"
        with ThreadPoolExecutor(max_workers=2) as pool:
            task = pool.submit(
                client.get,
                f"{base}/audio",
                headers=HEADERS,
                params={"kind": "mr", "mr_method": "subtract"},
            )
            try:
                assert entered.wait(5)
                assert (
                    pool.submit(client.get, base, headers=HEADERS).result(timeout=1).status_code
                    == 200
                )
            finally:
                release.set()
            assert task.result(timeout=5).status_code == 200
