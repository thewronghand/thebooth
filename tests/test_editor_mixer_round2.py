"""믹서 결과 캐시, 경쟁과 영상 원본 복구를 합성 음원으로 검증한다."""

import asyncio
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, get_args, get_type_hints

import numpy as np
import pytest

from tests.test_editor_mixer import fixtures, prepare
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import make_library
from thebooth import (
    audio,
    cache,
    export_prepare,
    library,
    pipeline,
    playback,
    song_source,
    song_status,
    tools,
)
from thebooth.server import responses


def test_peak_stems_skips_source_decode_and_memoizes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        url = f"/songs/{song_id}/preview/peak"
        stems = cache.load_stems(folder / "stems")
        assert stems is not None
        expected = audio.peak_gain(stems.accompaniment)
        calls = 0
        original_peak = audio.peak_gain

        def count(data: audio.Audio, ceiling_db: float = audio.PEAK_CEILING_DB) -> float:
            nonlocal calls
            calls += 1
            return original_peak(data, ceiling_db)

        def no_decode(_path: Path) -> audio.Audio:
            raise AssertionError("stems 방식은 원곡을 디코드하면 안 됩니다")

        monkeypatch.setattr(audio, "peak_gain", count)
        monkeypatch.setattr(audio, "load_audio", no_decode)
        first = client.get(
            url, headers=HEADERS, params={"mr_method": "stems", "guide": False, "guide_db": -6}
        )
        assert first.status_code == 200
        assert first.json()["reduction_db"] == pytest.approx(20 * np.log10(expected))
        assert (
            client.get(
                url, headers=HEADERS, params={"mr_method": "stems", "guide": False, "guide_db": 3}
            ).json()
            == first.json()
        )
        assert calls == 1
        np.save(folder / "stems" / "accompaniment.npy", stems.accompaniment * 8)
        changed = client.get(url, headers=HEADERS, params={"mr_method": "stems", "guide": False})
        assert changed.status_code == 200 and calls == 2
        assert changed.json()["reduction_db"] < first.json()["reduction_db"]


def test_peak_compute_releases_lock_and_rejects_changed_snapshot(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    entered, release = threading.Event(), threading.Event()
    original = pipeline.add_guide

    def slow(*args: Any, **kwargs: Any) -> audio.Audio:
        entered.set()
        assert release.wait(5)
        return original(*args, **kwargs)

    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        monkeypatch.setattr(pipeline, "add_guide", slow)
        url = f"/songs/{song_id}/preview/peak"
        with ThreadPoolExecutor(max_workers=2) as pool:
            task = pool.submit(client.get, url, headers=HEADERS, params={"guide": True})
            try:
                assert entered.wait(5)
                detail = pool.submit(client.get, f"/songs/{song_id}", headers=HEADERS)
                assert detail.result(timeout=1).status_code == 200
                stems = cache.load_stems(folder / "stems")
                assert stems is not None
                np.save(folder / "stems" / "accompaniment.npy", stems.accompaniment * 2)
            finally:
                release.set()
            response = task.result(timeout=5)
            assert response.status_code == 400
            assert "변경" in response.json()["error"]


def test_peak_cache_distinguishes_method_guide_and_level(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        count = 0
        original_peak = audio.peak_gain

        def observe(data: audio.Audio, ceiling_db: float = audio.PEAK_CEILING_DB) -> float:
            nonlocal count
            count += 1
            return original_peak(data, ceiling_db)

        monkeypatch.setattr(audio, "peak_gain", observe)
        url = f"/songs/{song_id}/preview/peak"
        variants = [
            {"mr_method": "stems", "guide": False, "guide_db": -6},
            {"mr_method": "stems", "guide": True, "guide_db": -6},
            {"mr_method": "stems", "guide": True, "guide_db": 3},
            {"mr_method": "subtract", "guide": True, "guide_db": -6},
        ]
        for index, params in enumerate(variants, 1):
            assert client.get(url, headers=HEADERS, params=params).status_code == 200
            assert count == index
        for params in variants:
            assert client.get(url, headers=HEADERS, params=params).status_code == 200
        assert count == len(variants)


def test_track_kind_is_restricted_to_supported_literals() -> None:
    kind = get_type_hints(playback.track)["kind"]
    assert set(get_args(kind)) == {"mr", "vocals", "guide", "original", "mix"}


def test_track_kind_vocals_cache_ignores_mr_method_and_open_response_survives_replacement(
    tmp_path: Path,
) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        lib = make_library(tmp_path)
        song = lib.read(song_id)
        with lib.lock:
            first, gain = playback.track(lib, song, "vocals", "stems")
            other, _ = playback.track(lib, song, "vocals", "subtract")
            assert first == other
            expected = first.read_bytes()
            response = responses.playback_response(first, gain)
        stems = cache.load_stems(folder / "stems")
        assert stems is not None
        np.save(folder / "stems" / "vocals.npy", stems.vocals * 2)
        with lib.lock:
            newer, _ = playback.track(lib, song, "vocals", "stems")
        assert first != newer

        async def read_stream() -> bytes:
            result = bytearray()
            async for chunk in response.body_iterator:
                result.extend(chunk.encode() if isinstance(chunk, str) else chunk)
            assert response.background is not None
            await response.background()
            return bytes(result)

        assert asyncio.run(read_stream()) == expected


def test_list_does_not_parse_notes_but_detail_does(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        calls = 0
        original = cache.load_melody_file

        def count(path: Path, key: str) -> list[Any] | None:
            nonlocal calls
            calls += 1
            return original(path, key)

        monkeypatch.setattr(cache, "load_melody_file", count)
        listing = client.get("/songs", headers=HEADERS)
        assert listing.status_code == 200 and listing.json()[0]["status"]["notes"] == "ready"
        assert calls == 0
        detail = client.get(f"/songs/{song_id}", headers=HEADERS)
        assert detail.status_code == 200 and detail.json()["note_count"] > 0 and calls > 0


def test_peak_with_missing_notes_returns_guide_error(tmp_path: Path) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        (folder / "notes.json").unlink()
        response = client.get(
            f"/songs/{song_id}/preview/peak", headers=HEADERS, params={"guide": True}
        )
        assert response.status_code == 400
        assert "음표" in response.json()["error"]


def test_editor_refs_suppression_is_scoped_to_lines() -> None:
    editor = (
        Path(__file__).resolve().parents[1]
        / "app/src/renderer/src/features/editor/EditorScreen.tsx"
    ).read_text(encoding="utf-8")
    assert "eslint-disable react-hooks/refs" not in editor
    assert editor.count("eslint-disable-next-line react-hooks/refs") <= 2


def test_public_guide_revision_is_used_when_export_is_queued(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        observed: list[str] = []
        original = library.Library.guide_revision

        def checked(self: library.Library, sid: str) -> int:
            observed.append(sid)
            return original(self, sid)

        monkeypatch.setattr(library.Library, "guide_revision", checked)
        options = {"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(tmp_path)}
        response = client.post(f"/songs/{song_id}/export", headers=HEADERS, json=options)
        assert response.status_code == 202 and observed == [song_id]
        wait_for(client, response.json()["job_id"], "done")


def setup_video_song(
    tmp_path: Path, song_id: str, monkeypatch: pytest.MonkeyPatch
) -> tuple[Path, bytes]:
    lib = make_library(tmp_path)
    song = lib.read(song_id)
    folder = lib.folder(song_id)
    assert song.source is not None
    original_source = folder / song.source.filename
    audio_bytes = original_source.read_bytes()
    video = folder / "source.mp4"
    original_source.rename(video)
    extracted = folder / "source-audio.wav"
    extracted.write_bytes(audio_bytes)
    stat = extracted.stat()
    song.source.filename = video.name
    song.source.video = True
    song.source.audio_sha256 = cache.file_sha256(extracted)
    song.source.audio_size = stat.st_size
    song.source.audio_mtime_ns = stat.st_mtime_ns
    separation, notes, _ = song_status.result_keys(lib, song)
    song.results.separation = separation
    song.results.notes = notes
    lib.save(song)
    monkeypatch.setattr(tools, "ffmpeg_path", lambda *_args: Path("fake-ffmpeg"))
    # 추출 음원 복구와 내보내기 준비가 각각 영상을 검사한다.
    monkeypatch.setattr(song_source, "validate_video", lambda *_args: True)
    monkeypatch.setattr(export_prepare, "validate_video", lambda *_args: True)
    monkeypatch.setattr(
        song_source,
        "extract_video_audio",
        lambda _source, target, _ffmpeg: target.write_bytes(audio_bytes),
    )
    return extracted, audio_bytes


@pytest.mark.parametrize("endpoint", ["mr", "peak-subtract", "key"])
@pytest.mark.parametrize("damage", ["missing", "changed"])
def test_video_playback_recovers_extracted_audio(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, endpoint: str, damage: str
) -> None:
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        extracted, original = setup_video_song(tmp_path, song_id, monkeypatch)
        if damage == "missing":
            extracted.unlink()
        else:
            data = bytearray(original)
            data[-1] ^= 1
            extracted.write_bytes(data)
        base = f"/songs/{song_id}"
        if endpoint == "mr":
            response = client.get(
                f"{base}/audio", headers=HEADERS, params={"kind": "mr", "mr_method": "subtract"}
            )
        elif endpoint.startswith("peak"):
            response = client.get(
                f"{base}/preview/peak",
                headers=HEADERS,
                params={"mr_method": endpoint.removeprefix("peak-")},
            )
        else:
            response = client.post(
                f"{base}/preview/key",
                headers=HEADERS,
                json={"semitones": 1, "start": 0, "duration": 1, "mr_method": "subtract"},
            )
        assert response.status_code == 200, response.text
        assert extracted.read_bytes() == original
        assert client.get(base, headers=HEADERS).json()["status"]["separation"] == "ready"


def test_video_recovery_with_changed_output_rejects_stale_result(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        extracted, original = setup_video_song(tmp_path, song_id, monkeypatch)
        extracted.unlink()
        changed = bytearray(original)
        changed[-1] ^= 1
        monkeypatch.setattr(
            song_source,
            "extract_video_audio",
            lambda _source, target, _ffmpeg: target.write_bytes(changed),
        )
        response = client.get(
            f"/songs/{song_id}/preview/peak", headers=HEADERS, params={"mr_method": "subtract"}
        )
        assert response.status_code == 400 and "이전과 달라졌습니다" in response.json()["error"]
        assert (
            client.get(f"/songs/{song_id}", headers=HEADERS).json()["status"]["separation"]
            == "stale"
        )
