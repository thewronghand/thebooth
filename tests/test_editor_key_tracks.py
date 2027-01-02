"""편집기 믹서에서 곡 전체를 다른 키로 듣고, 그 결과를 내보내기에서 다시 쓰는지 확인한다."""

from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tests.test_editor_mixer import fixtures, prepare, unpack
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import make_library
from thebooth import audio, cache, pipeline, playback, playback_files


def test_shifted_tracks_are_cached_per_key_and_listed(tmp_path: Path) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        lib = make_library(tmp_path)
        song = lib.read(song_id)
        stems = cache.load_stems(folder / "stems")
        assert stems is not None
        url = f"/songs/{song_id}/audio"
        keys_url = f"/songs/{song_id}/playback/keys"
        assert client.get(keys_url, headers=HEADERS).json() == {"semitones": []}

        actual, gain = unpack(
            client.get(url, headers=HEADERS, params={"kind": "mr", "semitones": 2})
        )
        expected = audio.shift_key(stems.accompaniment, 2)
        np.testing.assert_allclose(actual, expected, atol=gain / 32767 + 1e-6)
        # 보컬까지 있어야 그 키로 바로 바꿔 들을 수 있다
        assert client.get(keys_url, headers=HEADERS).json() == {"semitones": []}
        actual, gain = unpack(
            client.get(
                url, headers=HEADERS, params={"kind": "vocals", "scaled": "true", "semitones": 2}
            )
        )
        np.testing.assert_allclose(
            actual, audio.shift_key(stems.vocals, 2), atol=gain / 32767 + 1e-6
        )
        for kind in ("mr", "vocals"):
            client.get(url, headers=HEADERS, params={"kind": kind, "scaled": "true"})
        assert client.get(keys_url, headers=HEADERS).json() == {"semitones": [0, 2]}
        # 키 0 결과는 이전 이름 그대로 둔다
        names = {path.name for path in (folder / ".playback").glob("mixer-mr-*.wav")}
        assert any(name.startswith("mixer-mr-k+2-") for name in names)
        assert any(playback_files.track_key(Path(name), "mr") == (0, name[9:-4]) for name in names)

        loaded = playback.load_cached(lib, song, "mr", "stems", 2)
        assert loaded is not None and loaded.shape == stems.accompaniment.shape
        np.testing.assert_allclose(loaded, expected, atol=gain / 32767 + 1e-6)
        assert playback.load_cached(lib, song, "mr", "stems", 3) is None

        # 결과가 바뀌면 이전 키 결과는 쓰지 않는다
        np.save(folder / "stems" / "accompaniment.npy", stems.accompaniment * 0.5)
        assert playback.load_cached(lib, lib.read(song_id), "mr", "stems", 2) is None
        assert client.get(keys_url, headers=HEADERS).json() == {"semitones": []}


def test_shifted_tracks_keep_only_recent_keys(tmp_path: Path) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        url = f"/songs/{song_id}/audio"
        client.get(url, headers=HEADERS, params={"kind": "mr"})
        for semitones in range(1, playback_files.KEY_TRACK_COUNT + 3):
            response = client.get(
                url, headers=HEADERS, params={"kind": "mr", "semitones": semitones}
            )
            assert response.status_code == 200
        parsed = [
            playback_files.track_key(path, "mr")
            for path in (folder / ".playback").glob("mixer-mr-*.wav")
        ]
        shifted = sorted(key[0] for key in parsed if key and key[0] != 0)
        assert shifted == list(range(3, playback_files.KEY_TRACK_COUNT + 3))
        assert any(key and key[0] == 0 for key in parsed)


def test_negative_keys_stay_listed_after_another_key(tmp_path: Path) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        url = f"/songs/{song_id}/audio"
        for semitones in (0, -8, -5):
            for kind in ("mr", "vocals"):
                params: dict[str, Any] = {"kind": kind, "scaled": "true", "semitones": semitones}
                assert client.get(url, headers=HEADERS, params=params).status_code == 200
        keys = client.get(f"/songs/{song_id}/playback/keys", headers=HEADERS).json()
        assert keys == {"semitones": [-8, -5, 0]}
        names = {path.name for path in (folder / ".playback").glob("mixer-mr-k-8-*.wav")}
        assert len(names) == 1


def test_track_key_reads_signed_keys() -> None:
    fingerprint = "a" * 64
    for semitones in (-12, -8, -1, 0, 1, 12):
        name = playback_files.track_name("mr", semitones, fingerprint)
        assert playback_files.track_key(Path(name), "mr") == (semitones, fingerprint)
    assert playback_files.track_key(Path(f"mixer-mr-k8-{fingerprint}.wav"), "mr") is None
    assert playback_files.track_key(Path(f"mixer-mr-kx-{fingerprint}.wav"), "mr") is None


def test_shifted_track_rejects_out_of_range_keys(tmp_path: Path) -> None:
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        url = f"/songs/{song_id}/audio"
        response = client.get(url, headers=HEADERS, params={"kind": "mr", "semitones": 13})
        assert response.status_code == 400
        response = client.get(url, headers=HEADERS, params={"kind": "mix", "semitones": 2})
        assert response.status_code == 400
        peak = client.get(
            f"/songs/{song_id}/preview/peak", headers=HEADERS, params={"semitones": 13}
        )
        assert peak.status_code == 400


def test_export_reuses_shifted_tracks_from_editor(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[int] = []
    original = pipeline.mix_audio

    def record(mix: audio.Audio, stems: Any, semitones: int, *rest: Any) -> audio.Audio:
        calls.append(semitones)
        return original(mix, stems, semitones, *rest)

    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        base = f"/songs/{song_id}"
        for kind in ("mr", "vocals"):
            params: dict[str, Any] = {"kind": kind, "scaled": "true", "semitones": 2}
            assert client.get(f"{base}/audio", headers=HEADERS, params=params).status_code == 200
        monkeypatch.setattr(pipeline, "mix_audio", record)
        (tmp_path / "out").mkdir()
        for tracks in (["mr"], ["vocals"], ["mr", "vocals"]):
            calls.clear()
            options = {
                "formats": ["mp3"],
                "variants": [{"key": 2}, {"key": -1}],
                "tracks": tracks,
                "output_dir": str(tmp_path / "out"),
            }
            job = client.post(f"{base}/export", headers=HEADERS, json=options)
            assert job.status_code == 202, job.text
            wait_for(client, job.json()["job_id"], "done")
            # +2는 편집기 결과를 쓰고, 만들어 두지 않은 -1만 새로 바꾼다.
            # 더한 소리는 편집기가 만들어 두지 않는다.
            assert calls == ([-1] if len(tracks) == 1 else [2, -1])
        assert len(list((tmp_path / "out").glob("*.mp3"))) == 6


def test_peak_reuses_shifted_mr_from_editor(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[int] = []
    original = pipeline.mix_audio

    def record(mix: audio.Audio, stems: Any, semitones: int, *rest: Any) -> audio.Audio:
        calls.append(semitones)
        return original(mix, stems, semitones, *rest)

    monkeypatch.setattr(pipeline, "mix_audio", record)
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        base = f"/songs/{song_id}"
        peak = f"{base}/preview/peak"
        params: dict[str, Any] = {"guide": True, "semitones": 2, "guide_db": -6}
        # 편집기가 그 키의 MR을 만들기 전에는 직접 키를 바꿔 계산한다
        fresh = client.get(peak, headers=HEADERS, params=params)
        assert fresh.status_code == 200 and calls == [2]
        lib = make_library(tmp_path)
        direct = playback.reduction(lib, lib.read(song_id), "stems", True, -6.5, None, 2)
        calls.clear()
        response = client.get(
            f"{base}/audio", headers=HEADERS, params={"kind": "mr", "semitones": 2}
        )
        assert response.status_code == 200
        calls.clear()
        # 가이드 음량을 바꿔도 곡 전체 키 변환을 다시 돌지 않는다
        for db in (-3, -9, -6.5):
            result = client.get(peak, headers=HEADERS, params={**params, "guide_db": db})
            assert result.status_code == 200, result.text
        assert calls == []
        assert result.json()["reduction_db"] == pytest.approx(direct, abs=0.01)
