"""모델 삭제·재설치 API. 모델 저장 위치는 임시 폴더만 쓴다."""

import hashlib
import threading
from pathlib import Path
from typing import Any

import pytest

from tests.conftest import FileServer, link_directory
from tests.test_guide_pipeline import FakePitch
from tests.test_pipeline import FakeSeparator
from tests.test_server import HEADERS, client_for, wait_for
from tests.test_song_library import song_client
from tests.test_timing_editor import _long_song
from thebooth import audio, models


def _spec(file_server: FileServer, payload: bytes = b"weights" * 100) -> models.ModelSpec:
    file_server.files["w.bin"] = payload
    file = models.ModelFile(
        "w.bin", file_server.url("w.bin"), len(payload), hashlib.sha256(payload).hexdigest()
    )
    return models.ModelSpec("m", "test", "tool", "d", "MIT", (file,))


def _install(root: Path, payload: bytes = b"weights" * 100) -> Path:
    folder = root / "m"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "w.bin").write_bytes(payload)
    return folder


def test_delete_model_and_not_installed(
    monkeypatch: pytest.MonkeyPatch, file_server: FileServer, tmp_path: Path
) -> None:
    spec = _spec(file_server)
    monkeypatch.setattr(models, "get_spec", lambda _id: spec)
    folder = _install(tmp_path / "models")
    (tmp_path / "models" / "keep.bin").write_bytes(b"keep")
    with client_for(tmp_path) as client:
        response = client.delete("/models/m", headers=HEADERS)
        assert response.status_code == 200
        assert response.json() == {"deleted": 1}
        assert not folder.exists()
        assert (tmp_path / "models" / "keep.bin").read_bytes() == b"keep"
        missing = client.delete("/models/m", headers=HEADERS)
        assert missing.status_code == 404
        assert missing.json()["error"] == "설치되지 않은 모델입니다."


def test_delete_unknown_or_bundled_model_is_404(tmp_path: Path) -> None:
    # FCPE처럼 패키지에 든 가중치는 manifest에 없어 지울 수 없다
    with client_for(tmp_path) as client:
        assert client.delete("/models/fcpe", headers=HEADERS).status_code == 404


def test_delete_refuses_path_outside_models_root(
    monkeypatch: pytest.MonkeyPatch, file_server: FileServer, tmp_path: Path
) -> None:
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "w.bin").write_bytes(b"keep")
    root = tmp_path / "models"
    root.mkdir()
    link_directory(root / "m", outside)
    spec = _spec(file_server)
    monkeypatch.setattr(models, "get_spec", lambda _id: spec)
    with client_for(tmp_path) as client:
        assert client.delete("/models/m", headers=HEADERS).status_code == 400
        assert client.post("/models/m/pull?force=true", headers=HEADERS).status_code == 400
    assert (outside / "w.bin").read_bytes() == b"keep"


def test_delete_refused_and_reinstall_reuses_job_while_downloading(
    monkeypatch: pytest.MonkeyPatch, file_server: FileServer, tmp_path: Path
) -> None:
    spec = _spec(file_server)
    monkeypatch.setattr(models, "get_spec", lambda _id: spec)
    started, release = threading.Event(), threading.Event()
    original = models.pull

    def slow_pull(spec: models.ModelSpec, root: Path, **kwargs: Any) -> Path:
        started.set()
        assert release.wait(5)
        return original(spec, root, **kwargs)

    monkeypatch.setattr(models, "pull", slow_pull)
    folder = _install(tmp_path / "models")
    with client_for(tmp_path) as client:
        job = client.post("/models/m/pull", headers=HEADERS).json()["job_id"]
        try:
            assert started.wait(5)
            deleting = client.delete("/models/m", headers=HEADERS)
            assert deleting.status_code == 409
            assert "받는 중" in deleting.json()["error"]
            # 재설치도 받는 중이면 지우지 않고 그 받기 작업을 돌려준다
            again = client.post("/models/m/pull?force=true", headers=HEADERS)
            assert again.status_code == 202 and again.json() == {"job_id": job}
            assert (folder / "w.bin").exists()
        finally:
            release.set()
        wait_for(client, job, "done")
        assert client.delete("/models/m", headers=HEADERS).status_code == 200


def test_pull_reuses_running_job_for_same_model(
    monkeypatch: pytest.MonkeyPatch, file_server: FileServer, tmp_path: Path
) -> None:
    spec = _spec(file_server)
    blocker = models.ModelSpec("blocker", "test", "tool", "d", "MIT", spec.files)
    monkeypatch.setattr(models, "get_spec", lambda id_: blocker if id_ == "blocker" else spec)
    started = {"blocker": threading.Event(), "m": threading.Event()}
    release = {"blocker": threading.Event(), "m": threading.Event()}
    calls: list[str] = []
    original = models.pull

    def slow_pull(spec: models.ModelSpec, root: Path, **kwargs: Any) -> Path:
        calls.append(spec.id)
        started[spec.id].set()
        assert release[spec.id].wait(5)
        return original(spec, root, **kwargs)

    monkeypatch.setattr(models, "pull", slow_pull)
    with client_for(tmp_path) as client:
        # 작업 큐는 하나씩 돌므로 앞 작업(blocker)이 막고 있는 동안 m 받기는 대기(queued)로 남는다
        blocking = client.post("/models/blocker/pull", headers=HEADERS).json()["job_id"]
        try:
            assert started["blocker"].wait(5)
            first = client.post("/models/m/pull", headers=HEADERS)
            assert first.status_code == 202
            job = first.json()["job_id"]
            assert client.get(f"/jobs/{job}", headers=HEADERS).json()["status"] == "queued"
            again = client.post("/models/m/pull", headers=HEADERS)
            assert again.status_code == 202 and again.json() == {"job_id": job}
            release["blocker"].set()
            # 실행 중이어도 같은 작업을 돌려준다
            assert started["m"].wait(5)
            second = client.post("/models/m/pull", headers=HEADERS)
            assert second.status_code == 202 and second.json() == {"job_id": job}
            job_ids = sorted(item["id"] for item in client.get("/jobs", headers=HEADERS).json())
            assert job_ids == sorted([blocking, job])
        finally:
            for event in release.values():
                event.set()
        wait_for(client, job, "done")
        assert calls == ["blocker", "m"]
        # 끝난 뒤에는 새 작업을 만든다
        after = client.post("/models/m/pull", headers=HEADERS).json()["job_id"]
        assert after != job
        wait_for(client, after, "done")


def test_pull_refuses_while_running_pull_is_being_cancelled(
    monkeypatch: pytest.MonkeyPatch, file_server: FileServer, tmp_path: Path
) -> None:
    spec = _spec(file_server)
    monkeypatch.setattr(models, "get_spec", lambda _id: spec)
    started, release = threading.Event(), threading.Event()
    original = models.pull

    def slow_pull(spec: models.ModelSpec, root: Path, **kwargs: Any) -> Path:
        started.set()
        assert release.wait(5)
        return original(spec, root, **kwargs)

    monkeypatch.setattr(models, "pull", slow_pull)
    with client_for(tmp_path) as client:
        job = client.post("/models/m/pull", headers=HEADERS).json()["job_id"]
        try:
            assert started.wait(5)
            assert client.post(f"/jobs/{job}/cancel", headers=HEADERS).status_code == 202
            # 취소를 요청한 작업은 곧 끝나므로 합류시키지 않는다(재설치도 같다)
            for path in ("/models/m/pull", "/models/m/pull?force=true"):
                refused = client.post(path, headers=HEADERS)
                assert refused.status_code == 409
                assert "취소하는 중" in refused.json()["error"]
            assert [item["id"] for item in client.get("/jobs", headers=HEADERS).json()] == [job]
        finally:
            release.set()


def test_delete_refused_while_song_job_runs(
    monkeypatch: pytest.MonkeyPatch, file_server: FileServer, tmp_path: Path
) -> None:
    started, release = threading.Event(), threading.Event()
    separator = FakeSeparator()

    def factory() -> tuple[Any, str]:
        run, device = separator.factory()

        def slow(mix: audio.Audio) -> Any:
            started.set()
            assert release.wait(5)
            return run(mix)

        return slow, device

    with song_client(
        tmp_path, separator_factory=factory, pitch_factory=FakePitch().factory
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_long_song(tmp_path))}
        ).json()["id"]
        job = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        spec = _spec(file_server)
        monkeypatch.setattr(models, "get_spec", lambda _id: spec)
        folder = _install(tmp_path / "models")
        try:
            assert started.wait(5)
            response = client.delete("/models/m", headers=HEADERS)
            assert response.status_code == 409
            assert "진행 중인 작업" in response.json()["error"]
            assert client.post("/models/m/pull?force=true", headers=HEADERS).status_code == 409
            assert (folder / "w.bin").exists()
        finally:
            release.set()
        wait_for(client, job, "done")
        assert client.delete("/models/m", headers=HEADERS).status_code == 200


def test_reinstall_deletes_then_downloads_again(
    monkeypatch: pytest.MonkeyPatch, file_server: FileServer, tmp_path: Path
) -> None:
    payload = b"fresh weights" * 50
    spec = _spec(file_server, payload)
    monkeypatch.setattr(models, "get_spec", lambda _id: spec)
    folder = tmp_path / "models" / "m"
    folder.mkdir(parents=True)
    # 크기는 맞지만 내용이 다른(손상된) 파일: 일반 받기는 건너뛰고, 재설치는 지우고 다시 받는다
    (folder / "w.bin").write_bytes(b"x" * len(payload))
    (folder / "mine.txt").write_text("사용자 파일", encoding="utf-8")
    with client_for(tmp_path) as client:
        plain = client.post("/models/m/pull", headers=HEADERS).json()["job_id"]
        wait_for(client, plain, "done")
        assert (folder / "w.bin").read_bytes() == b"x" * len(payload)
        response = client.post("/models/m/pull?force=true", headers=HEADERS)
        assert response.status_code == 202
        wait_for(client, response.json()["job_id"], "done")
    assert (folder / "w.bin").read_bytes() == payload
    assert (folder / "mine.txt").read_text(encoding="utf-8") == "사용자 파일"


def test_model_list_has_short_license(tmp_path: Path) -> None:
    with client_for(tmp_path) as client:
        listing = {item["id"]: item for item in client.get("/models", headers=HEADERS).json()}
    assert listing["htdemucs"]["license_name"] == "MIT"
    assert listing["htdemucs"]["license_url"].startswith("https://")
    assert listing["melband-roformer-karaoke"]["license_name"] is None
    assert listing["melband-roformer-karaoke"]["license_url"] is None


@pytest.mark.parametrize(
    ("error", "status", "message"),
    [
        (
            PermissionError(13, "Access is denied", "C:\\Users\\me\\models\\m\\w.bin"),
            409,
            "다른 프로그램이",
        ),
        (OSError(16, "Device or resource busy", "/home/me/models/m/w.bin"), 409, "다른 프로그램이"),
        (OSError(5, "I/O error", "/home/me/models/m/w.bin"), 400, "지우지 못했어요"),
    ],
)
def test_delete_and_reinstall_hide_os_error_details(
    monkeypatch: pytest.MonkeyPatch,
    file_server: FileServer,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    error: OSError,
    status: int,
    message: str,
) -> None:
    spec = _spec(file_server)
    monkeypatch.setattr(models, "get_spec", lambda _id: spec)
    _install(tmp_path / "models")

    def fail(_spec: models.ModelSpec, _root: Path) -> list[Path]:
        raise error

    monkeypatch.setattr(models, "delete_model", fail)
    with client_for(tmp_path) as client:
        for response in (
            client.delete("/models/m", headers=HEADERS),
            client.post("/models/m/pull?force=true", headers=HEADERS),
        ):
            assert response.status_code == status
            text = response.json()["error"]
            assert message in text
            assert "models" not in text
            assert "Error" not in text
    # 원문(경로 포함)은 stderr에만 남긴다
    assert "w.bin" in capsys.readouterr().err


def test_windows_sharing_violation_is_in_use(
    monkeypatch: pytest.MonkeyPatch, file_server: FileServer, tmp_path: Path
) -> None:
    spec = _spec(file_server)
    monkeypatch.setattr(models, "get_spec", lambda _id: spec)
    _install(tmp_path / "models")
    error = OSError(5, "The process cannot access the file", "C:\\m\\w.bin")
    error.winerror = 32  # type: ignore[attr-defined]

    def fail(_spec: models.ModelSpec, _root: Path) -> list[Path]:
        raise error

    monkeypatch.setattr(models, "delete_model", fail)
    with client_for(tmp_path) as client:
        response = client.delete("/models/m", headers=HEADERS)
        assert response.status_code == 409
        assert "다른 프로그램이" in response.json()["error"]
