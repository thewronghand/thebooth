"""구간 맛보기는 직접 만든 사인파·잡음과 가짜 분리기로 확인한다."""

import io
import json
import os
import threading
import time
import wave
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from fastapi.testclient import TestClient
from pedalboard.io import AudioFile

from tests.test_guide_pipeline import FakePitch
from tests.test_server import HEADERS, TOKEN, wait_for
from tests.test_song_library import make_library, song_client
from thebooth import audio, library, make_options, pipeline, taste
from thebooth.stems import Stems, make_mr

SR = audio.SAMPLE_RATE


def _source(tmp_path: Path, seconds: float = 40.0) -> Path:
    rng = np.random.default_rng(7)
    t = np.arange(int(SR * seconds)) / SR
    left = 0.3 * np.sin(2 * np.pi * 220 * t) + 0.05 * rng.standard_normal(t.size)
    right = 0.3 * np.sin(2 * np.pi * 330 * t) + 0.05 * rng.standard_normal(t.size)
    path = tmp_path / "taste-source.wav"
    with AudioFile(str(path), "w", SR, 2) as stream:
        stream.write(np.stack([left, right]).astype(np.float32))
    return path


class Separator:
    """보컬 = 원곡 × 3(±1을 넘김), 반주 = 원곡 × 0.5. 호출마다 입력 길이를 남긴다."""

    def __init__(self) -> None:
        self.lengths: list[int] = []
        self.hook: Any = None

    def factory(self) -> tuple[make_options.Separator, str]:
        def run(mix: audio.Audio) -> Stems:
            self.lengths.append(mix.shape[1])
            if self.hook is not None:
                self.hook()
            return Stems(
                vocals=(mix * 3).astype(np.float32), accompaniment=(mix * 0.5).astype(np.float32)
            )

        return run, "fake"


def unpack(response: Any) -> tuple[np.ndarray, float]:
    assert response.status_code == 200, response.text
    gain = float(response.headers["x-thebooth-gain"])
    with wave.open(io.BytesIO(response.content)) as wav:
        count, channels = wav.getnframes(), wav.getnchannels()
        assert wav.getframerate() == SR and wav.getsampwidth() == 2
        data = np.frombuffer(wav.readframes(count), dtype="<i2").reshape(-1, channels).T
    return data.astype(np.float32) * (gain / 32767), gain


def _other_source(tmp_path: Path) -> Path:
    folder = tmp_path / "other"
    folder.mkdir(exist_ok=True)
    return _source(folder, 30)


def clients(tmp_path: Path, separator: Separator, **kwargs: Any) -> Any:
    return song_client(
        tmp_path, separator_factory=separator.factory, pitch_factory=FakePitch().factory, **kwargs
    )


def add_song(client: TestClient, tmp_path: Path, seconds: float = 40.0) -> str:
    response = client.post(
        "/songs", headers=HEADERS, json={"source_path": str(_source(tmp_path, seconds))}
    )
    assert response.status_code == 201, response.text
    return str(response.json()["id"])


def start(client: TestClient, song_id: str, at: float, model: str = "htdemucs") -> Any:
    return client.post(
        f"/songs/{song_id}/taste", headers=HEADERS, json={"model_id": model, "start": at}
    )


def taste_done(client: TestClient, song_id: str, at: float, model: str = "htdemucs") -> str:
    response = start(client, song_id, at, model)
    assert response.status_code == 202, response.text
    body = response.json()
    wait_for(client, body["job_id"], "done")
    return str(body["taste_id"])


def items(client: TestClient, song_id: str) -> list[dict[str, Any]]:
    response = client.get(f"/songs/{song_id}/taste", headers=HEADERS)
    assert response.status_code == 200, response.text
    return list(response.json()["items"])


def tree(path: Path) -> dict[str, tuple[int, int]]:
    if not path.exists():
        return {}
    return {
        str(p.relative_to(path)): (p.stat().st_size, p.stat().st_mtime_ns)
        for p in sorted(path.rglob("*"))
        if p.is_file()
    }


@pytest.mark.parametrize(
    ("start_cs", "frames", "expected"),
    [
        (0, SR * 60, (0, SR * 20)),
        (3000, SR * 60, (SR * 30, SR * 50)),
        (4500, SR * 60, (SR * 45, SR * 60)),  # 곡 끝에 걸리면 남은 길이
        (5500, SR * 60, (SR * 55, SR * 60)),  # 딱 5초
        (5600, SR * 60, None),  # 5초 미만
        (6000, SR * 60, None),  # 범위 밖
        (0, SR * 3, None),  # 곡 자체가 5초 미만
    ],
)
def test_span(start_cs: int, frames: int, expected: tuple[int, int] | None) -> None:
    if expected is None:
        with pytest.raises(ValueError):
            taste._span(start_cs, frames)
    else:
        assert taste._span(start_cs, frames) == expected


def test_taste_result_audio_matches_excerpt_and_keeps_peaks(tmp_path: Path) -> None:
    separator = Separator()
    with clients(tmp_path, separator, origins=["app://thebooth"]) as client:
        song_id = add_song(client, tmp_path)
        lib = make_library(tmp_path)
        song = lib.read(song_id)
        folder = lib.folder(song_id)
        before_json = (folder / "song.json").read_bytes()
        taste_id = taste_done(client, song_id, 12.5)
        assert separator.lengths == [SR * 20]
        assert taste_id.startswith("htdemucs-1250-20-")
        mix = audio.load_audio(lib.source_audio_path(song))
        excerpt = mix[:, int(12.5 * SR) : int(12.5 * SR) + SR * 20]
        stems = Stems((excerpt * 3).astype(np.float32), (excerpt * 0.5).astype(np.float32))
        expected = {"mr": make_mr(excerpt, stems, "stems"), "vocals": stems.vocals, "mix": excerpt}
        for kind, values in expected.items():
            actual, gain = unpack(
                client.get(
                    f"/songs/{song_id}/taste/{taste_id}/audio",
                    headers={**HEADERS, "Origin": "app://thebooth"},
                    params={"kind": kind},
                )
            )
            assert gain == pytest.approx(max(1.0, float(np.abs(values).max())))
            if kind == "vocals":
                assert gain > 1  # ±1을 넘는 보컬도 잘리지 않는다
            np.testing.assert_allclose(actual, values, atol=gain / 32767 + 1e-6)
        [row] = items(client, song_id)
        assert row == {
            "taste_id": taste_id,
            "model_id": "htdemucs",
            "start": 12.5,
            "duration": 20.0,
            "mr_method": "stems",
            "created_at": row["created_at"],
            "gains": row["gains"],
            "valid": True,
        }
        assert row["gains"]["vocals"] == pytest.approx(float(np.abs(stems.vocals).max()))
        assert row["gains"]["mr"] == 1.0 and row["gains"]["mix"] == 1.0
        # 본 만들기 결과·전역 캐시·song.json은 건드리지 않는다.
        assert (folder / "song.json").read_bytes() == before_json
        assert not (folder / "stems").exists() and not (folder / ".playback").exists()
        assert not (tmp_path / "cache").exists() or not any((tmp_path / "cache").rglob("*.npy"))
        assert lib.read(song_id).results.separation is None
        assert sorted(p.name for p in (folder / "taste" / taste_id).iterdir()) == [
            "meta.json",
            "mix.wav",
            "mr.wav",
            "vocals.wav",
        ]


def test_tail_excerpt_is_shorter_and_too_short_is_rejected(tmp_path: Path) -> None:
    separator = Separator()
    with clients(tmp_path, separator) as client:
        song_id = add_song(client, tmp_path, seconds=30)
        taste_id = taste_done(client, song_id, 22)
        assert separator.lengths == [SR * 8]
        assert items(client, song_id)[0]["duration"] == pytest.approx(8.0)
        actual, _ = unpack(
            client.get(
                f"/songs/{song_id}/taste/{taste_id}/audio", headers=HEADERS, params={"kind": "mix"}
            )
        )
        assert actual.shape[1] == SR * 8
        for at in (26, 30, 31):
            response = start(client, song_id, at)
            assert response.status_code == 400
            assert "맛보기" in response.json()["error"]
        assert start(client, song_id, -1).status_code == 400


def test_result_reuse_and_invalidation(tmp_path: Path) -> None:
    separator = Separator()
    with clients(tmp_path, separator) as client:
        song_id = add_song(client, tmp_path)
        first = taste_done(client, song_id, 5)
        again = start(client, song_id, 5)
        assert again.status_code == 200 and again.json() == {"taste_id": first, "job_id": None}
        assert len(separator.lengths) == 1
        # 구간·모델이 다르면 새로 만든다.
        assert taste_done(client, song_id, 6) != first
        other = taste_done(client, song_id, 5, "melband-roformer")
        assert other != first and other.startswith("melband-roformer-500-20-")
        assert len(separator.lengths) == 3
        # 전 버전에서 「원곡에서 보컬 빼기」로 저장한 곡도 같은 소리라 다시 만들지 않는다.
        lib = make_library(tmp_path)
        song = lib.read(song_id)
        song.export_defaults = library.ExportSettings(
            formats=["mp3"],
            variants=[library.Variant(key=0)],
            mr_method="subtract",
            output_dir=tmp_path,
        )
        lib.save(song)
        assert all(row["valid"] for row in items(client, song_id))
        assert start(client, song_id, 5).json() == {"taste_id": first, "job_id": None}
        assert len(separator.lengths) == 3
        # 전 버전이 그 방식으로 만들어 둔 결과는 쓰지 않는다.
        meta = lib.folder(song_id) / "taste" / first / "meta.json"
        meta.write_text(meta.read_text("utf-8").replace('"stems"', '"subtract"'), "utf-8")
        assert not next(r for r in items(client, song_id) if r["taste_id"] == first)["valid"]
        assert taste_done(client, song_id, 5) == first and len(separator.lengths) == 4
        # 원곡이 바뀌면(지문) 같은 구간·모델·방식이어도 다시 만든다.
        song = lib.read(song_id)
        assert song.source is not None
        song.source.sha256 = "0" * 64
        lib.save(song)
        assert all(not row["valid"] for row in items(client, song_id))
        assert start(client, song_id, 5).status_code == 202


def test_model_change_in_manifest_invalidates(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    separator = Separator()
    with clients(tmp_path, separator) as client:
        song_id = add_song(client, tmp_path)
        first = taste_done(client, song_id, 5)
        original = pipeline._cache_key
        monkeypatch.setattr(
            pipeline, "_cache_key", lambda model_id, **kw: original(model_id, **kw) + "-new"
        )
        assert not items(client, song_id)[0]["valid"]
        response = start(client, song_id, 5)
        assert response.status_code == 202 and response.json()["taste_id"] != first


def test_keeps_six_most_recent(tmp_path: Path) -> None:
    separator = Separator()
    with clients(tmp_path, separator) as client:
        song_id = add_song(client, tmp_path)
        made = []
        for at in range(7):
            made.append(taste_done(client, song_id, at))
            time.sleep(0.01)
        root = make_library(tmp_path).folder(song_id) / "taste"
        assert sorted(p.name for p in root.iterdir()) == sorted(made[1:])
        assert [row["taste_id"] for row in items(client, song_id)] == made[1:][::-1]
        # 다시 쓴 결과는 최근 것이 된다.
        assert start(client, song_id, 1).json()["job_id"] is None
        assert items(client, song_id)[0]["taste_id"] == made[1]


def test_deleting_song_during_taste_does_not_recreate_folder(tmp_path: Path) -> None:
    separator = Separator()
    with clients(tmp_path, separator) as client:
        song_id = add_song(client, tmp_path)
        lib = make_library(tmp_path)
        separator.hook = lambda: lib.delete(song_id)
        job = start(client, song_id, 5).json()["job_id"]
        failed = wait_for(client, job, "failed")
        assert "곡을 찾을 수 없습니다" in failed["error"]
        assert not (tmp_path / "songs" / song_id).exists()
        assert (tmp_path / "songs" / ".deleted" / song_id).is_dir()
        assert not (tmp_path / "songs" / ".deleted" / song_id / "taste").exists()
        assert not list((tmp_path / "songs").glob(".taste-*"))


def test_delete_and_make_rules_during_taste(tmp_path: Path) -> None:
    separator = Separator()
    entered, release = threading.Event(), threading.Event()

    def hold() -> None:
        if len(separator.lengths) == 1:
            entered.set()
            assert release.wait(5)

    separator.hook = hold
    with clients(tmp_path, separator) as client:
        song_id = add_song(client, tmp_path)
        job = start(client, song_id, 5).json()["job_id"]
        assert entered.wait(5)
        # 같은 결과 키를 다시 누르면 같은 작업을 돌려준다.
        assert start(client, song_id, 5).json()["job_id"] == job
        deleted = client.delete(f"/songs/{song_id}", headers=HEADERS)
        assert deleted.status_code == 409 and "맛보기" in deleted.json()["error"]
        # 음원 바꾸기도 곡 삭제처럼 맛보기가 끝날 때까지 막는다.
        replaced = client.put(
            f"/songs/{song_id}/source",
            headers=HEADERS,
            json={"path": str(_other_source(tmp_path))},
        )
        assert replaced.status_code == 409 and "맛보기" in replaced.json()["error"]
        # 맛보기 작업은 곡 목록의 작업 상태·화면 설정·타이밍 저장을 막지 않는다.
        assert client.get("/songs", headers=HEADERS).json()[0]["job"] is None
        assert client.get(f"/songs/{song_id}", headers=HEADERS).json()["job"] is None
        patched = client.patch(
            f"/songs/{song_id}", headers=HEADERS, json={"export_defaults": {"box_opacity": 40}}
        )
        assert patched.status_code == 200, patched.text
        # 만들기는 맛보기 뒤로 줄을 선다.
        make = client.post(f"/songs/{song_id}/make", headers=HEADERS)
        assert make.status_code == 202, make.text
        blocked = start(client, song_id, 9)
        assert blocked.status_code == 409 and "만들기" in blocked.json()["error"]
        release.set()
        wait_for(client, job, "done")
        wait_for(client, make.json()["job_id"], "done")
        assert client.delete(f"/songs/{song_id}", headers=HEADERS).status_code == 200


def test_make_in_progress_blocks_taste(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    separator = Separator()
    with clients(tmp_path, separator) as client:
        song_id = add_song(client, tmp_path)
        real = library.Library.make

        entered, release = threading.Event(), threading.Event()

        def slow(self: library.Library, *args: Any, **kwargs: Any) -> Any:
            entered.set()
            assert release.wait(5)
            return real(self, *args, **kwargs)

        monkeypatch.setattr(library.Library, "make", slow)
        make = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        assert entered.wait(5)
        response = start(client, song_id, 5)
        assert response.status_code == 409
        release.set()
        wait_for(client, make, "done")


def test_model_errors(tmp_path: Path) -> None:
    (tmp_path / "models").mkdir()
    with song_client(tmp_path) as client:
        song_id = add_song(client, tmp_path)
        missing = start(client, song_id, 5)
        assert missing.status_code == 409 and "먼저 받아" in missing.json()["error"]
        assert start(client, song_id, 5, "nope").status_code == 400
        wrong = start(client, song_id, 5, "rmvpe")
        assert wrong.status_code == 400 and "보컬 분리" in wrong.json()["error"]
        assert not (tmp_path / "songs" / song_id / "taste").exists()


def test_cancel_discards_result(tmp_path: Path) -> None:
    separator = Separator()
    entered, release = threading.Event(), threading.Event()

    def hold() -> None:
        entered.set()
        assert release.wait(5)

    separator.hook = hold
    with clients(tmp_path, separator) as client:
        song_id = add_song(client, tmp_path)
        job = start(client, song_id, 5).json()["job_id"]
        assert entered.wait(5)
        assert client.post(f"/jobs/{job}/cancel", headers=HEADERS).status_code == 202
        release.set()
        wait_for(client, job, "cancelled")
        assert items(client, song_id) == []
        assert not list((tmp_path / "songs").glob(".taste-*"))


def test_audio_api_kind_and_auth(tmp_path: Path) -> None:
    separator = Separator()
    with clients(tmp_path, separator) as client:
        song_id = add_song(client, tmp_path)
        taste_id = taste_done(client, song_id, 5)
        url = f"/songs/{song_id}/taste/{taste_id}/audio"
        assert client.get(url, params={"kind": "mr"}).status_code == 401
        assert client.get(url, params={"kind": "mr", "token": TOKEN}).status_code == 200
        assert client.get(url, headers=HEADERS, params={"kind": "guide"}).status_code == 400
        missing = f"/songs/{song_id}/taste/htdemucs-1-20-0123456789/audio"
        assert client.get(missing, headers=HEADERS, params={"kind": "mr"}).status_code == 404
        # 쿼리 토큰은 GET 오디오 경로에서만 받는다.
        assert (
            client.post(
                f"/songs/{song_id}/taste?token={TOKEN}", json={"model_id": "htdemucs", "start": 1}
            ).status_code
            == 401
        )


def test_source_excerpt_before_tasting(tmp_path: Path) -> None:
    separator = Separator()
    with clients(tmp_path, separator) as client:
        song_id = add_song(client, tmp_path, seconds=30)
        lib = make_library(tmp_path)
        mix = audio.load_audio(lib.source_audio_path(lib.read(song_id)))
        actual, gain = unpack(
            client.get(f"/songs/{song_id}/taste/source", params={"start": 3.25, "token": TOKEN})
        )
        expected = mix[:, int(3.25 * SR) : int(3.25 * SR) + SR * 20]
        np.testing.assert_allclose(actual, expected, atol=gain / 32767 + 1e-6)
        assert actual.shape[1] == SR * 20
        assert (
            client.get(
                f"/songs/{song_id}/taste/source", headers=HEADERS, params={"start": 27}
            ).status_code
            == 400
        )
        assert separator.lengths == []
        assert not (lib.folder(song_id) / "taste").exists()


def test_sweep_temp_removes_only_stale_folders(tmp_path: Path) -> None:
    old, new = tmp_path / ".taste-old", tmp_path / ".taste-new"
    for path in (old, new):
        path.mkdir()
        (path / "mr.wav").write_bytes(b"x")
    keep = tmp_path / "20261113-abcdef"
    keep.mkdir()
    now = time.time()
    os.utime(old, (now - 3600, now - 3600))
    assert taste.sweep_temp(tmp_path, now=now) == 1
    assert not old.exists() and new.exists() and keep.exists()


def test_sidecar_start_sweeps_taste_temp(tmp_path: Path) -> None:
    stale = tmp_path / "songs" / ".taste-stale"
    stale.mkdir(parents=True)
    os.utime(stale, (time.time() - 3600, time.time() - 3600))
    with song_client(tmp_path):
        pass
    assert not stale.exists()


def test_unreadable_meta_is_ignored(tmp_path: Path) -> None:
    separator = Separator()
    with clients(tmp_path, separator) as client:
        song_id = add_song(client, tmp_path)
        taste_id = taste_done(client, song_id, 5)
        meta = tmp_path / "songs" / song_id / "taste" / taste_id / "meta.json"
        value = json.loads(meta.read_text(encoding="utf-8"))
        value["gains"]["mr"] = 0.5
        meta.write_text(json.dumps(value), encoding="utf-8")
        assert items(client, song_id) == []
        # 깨진 결과는 다시 만든다.
        assert start(client, song_id, 5).status_code == 202


def test_invalid_result_audio_is_not_served(tmp_path: Path) -> None:
    separator = Separator()
    with clients(tmp_path, separator) as client:
        song_id = add_song(client, tmp_path)
        taste_id = taste_done(client, song_id, 5)
        url = f"/songs/{song_id}/taste/{taste_id}/audio"
        assert client.get(url, headers=HEADERS, params={"kind": "mr"}).status_code == 200
        lib = make_library(tmp_path)
        song = lib.read(song_id)
        assert song.source is not None
        song.source.sha256 = "0" * 64
        lib.save(song)
        for kind in ("mr", "vocals", "mix"):
            assert client.get(url, headers=HEADERS, params={"kind": kind}).status_code == 404


def test_plan_reads_source_outside_library_lock(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    libraries: list[library.Library] = []
    original_init = library.Library.__init__

    def capture(self: library.Library, *args: Any, **kwargs: Any) -> None:
        original_init(self, *args, **kwargs)
        libraries.append(self)

    monkeypatch.setattr(library.Library, "__init__", capture)
    held: list[bool] = []
    real_frames = taste._frames

    def frames(path: Path) -> int:
        result: list[bool] = []

        def probe() -> None:
            acquired = libraries[0].lock.acquire(blocking=False)
            if acquired:
                libraries[0].lock.release()
            result.append(not acquired)

        worker = threading.Thread(target=probe)
        worker.start()
        worker.join()
        held.append(result[0])
        return real_frames(path)

    monkeypatch.setattr(taste, "_frames", frames)
    with clients(tmp_path, Separator()) as client:
        song_id = add_song(client, tmp_path)
        assert start(client, song_id, 5).status_code == 202
    assert held == [False]


def test_source_change_between_plan_and_submit_is_rejected(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    separator = Separator()
    real_plan = taste.plan

    def changing(lib: library.Library, song: library.Song, *args: Any, **kwargs: Any) -> Any:
        item = real_plan(lib, song, *args, **kwargs)
        current = lib.read(song.id)
        assert current.source is not None
        current.source.sha256 = "1" * 64
        lib.save(current)
        return item

    monkeypatch.setattr(taste, "plan", changing)
    with clients(tmp_path, separator) as client:
        song_id = add_song(client, tmp_path)
        response = start(client, song_id, 5)
        assert response.status_code == 409 and "바뀌었습니다" in response.json()["error"]
