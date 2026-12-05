"""폴더 쓰기 차단(Windows 랜섬웨어 방지 포함) 분류·안내·기록과 쓰기 확인 API."""

import os
from pathlib import Path
from typing import Any, NoReturn

import pytest

from tests.test_editor_mixer import fixtures, prepare
from tests.test_pipeline import _song
from tests.test_project_file import _assert_still_legacy, _legacy_song, _migrate
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import make_library, song_client
from thebooth import library, paths, project, write_access

TMP_NAME = "tmpq1w2e3r4.tmp"


def _log() -> str:
    target = paths.log_dir() / write_access.LOG_NAME
    return target.read_text(encoding="utf-8") if target.exists() else ""


def _on(monkeypatch: pytest.MonkeyPatch, platform: str) -> None:
    monkeypatch.setattr(write_access, "current_platform", lambda: platform)


def _not_found(*_args: Any, **_kwargs: Any) -> NoReturn:
    raise FileNotFoundError(2, "No such file or directory", f"C:\\Users\\me\\Documents\\{TMP_NAME}")


def _denied(*_args: Any, **_kwargs: Any) -> NoReturn:
    raise PermissionError(13, "Access is denied", f"C:\\Users\\me\\Documents\\{TMP_NAME}")


def test_classification_permission_and_windows_not_found(tmp_path: Path) -> None:
    missing = tmp_path / "없는 폴더"
    denied = PermissionError(13, "denied")
    not_found = FileNotFoundError(2, "No such file or directory")
    assert write_access.is_write_blocked(denied, tmp_path, platform="darwin")
    assert write_access.is_write_blocked(denied, missing, platform="win32")
    # Windows에서 상위 폴더가 있는데 파일을 못 만들면 랜섬웨어 방지 차단으로 본다
    assert write_access.is_write_blocked(not_found, tmp_path, platform="win32")
    # 상위 폴더가 없으면(진짜 없는 경로) 차단이 아니다
    assert not write_access.is_write_blocked(not_found, missing, platform="win32")
    # macOS 등에서는 FileNotFoundError를 차단으로 보지 않는다
    assert not write_access.is_write_blocked(not_found, tmp_path, platform="darwin")
    assert not write_access.is_write_blocked(OSError(28, "No space"), tmp_path, platform="win32")
    assert write_access.message("win32") == write_access.MESSAGE_WINDOWS
    assert write_access.message("darwin") == write_access.MESSAGE_OTHER


def test_user_message_hides_raw_error_and_never_claims_blocked(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _on(monkeypatch, "win32")
    raw = FileNotFoundError(2, "No such file or directory", str(tmp_path / TMP_NAME))
    text = write_access.user_message(raw)
    assert text != write_access.MESSAGE_WINDOWS
    assert TMP_NAME not in text and "Errno" not in text and str(tmp_path) not in text


def test_probe_api_success_missing_and_blocked(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    folder = tmp_path / "out"
    folder.mkdir()
    with song_client(tmp_path) as client:
        ok = client.post("/fs/probe", headers=HEADERS, json={"directory": str(folder)})
        assert ok.status_code == 200 and ok.json()["ok"] is True
        assert ok.json()["executable"]
        assert list(folder.iterdir()) == []  # 시험 파일은 지운다

        missing = client.post(
            "/fs/probe", headers=HEADERS, json={"directory": str(tmp_path / "none")}
        )
        assert missing.status_code == 400 and "code" not in missing.json()

        _on(monkeypatch, "win32")
        monkeypatch.setattr(write_access.tempfile, "mkstemp", _not_found)
        blocked = client.post("/fs/probe", headers=HEADERS, json={"directory": str(folder)})
    body = blocked.json()
    assert blocked.status_code == 400
    assert body["code"] == write_access.CODE
    assert body["error"] == write_access.MESSAGE_WINDOWS
    assert body["executable"]
    assert TMP_NAME not in body["error"] and "Errno" not in body["error"]
    log = _log()
    assert f"probe {folder}" in log and TMP_NAME in log and "FileNotFoundError" in log


def test_save_write_blocked_on_windows_not_found(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    out = tmp_path / "docs"
    out.mkdir()
    with song_client(tmp_path) as client:
        _on(monkeypatch, "win32")
        monkeypatch.setattr(project, "_write_json", _not_found)
        response = client.post(
            "/projects/save",
            headers=HEADERS,
            json={"song_id": song.id, "path": str(out / "곡.booth")},
        )
    assert response.status_code == 400
    assert response.json()["code"] == write_access.CODE
    assert TMP_NAME not in response.json()["error"]
    assert make_library(tmp_path).read(song.id).project is not None
    assert make_library(tmp_path).read(song.id).project.path is None  # type: ignore[union-attr]
    log = _log()
    assert f"save {out}" in log and TMP_NAME in log


def test_save_not_found_elsewhere_is_not_write_blocked(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    out = tmp_path / "docs"
    out.mkdir()
    with song_client(tmp_path) as client:
        _on(monkeypatch, "darwin")
        monkeypatch.setattr(project, "_write_json", _not_found)
        response = client.post(
            "/projects/save",
            headers=HEADERS,
            json={"song_id": song.id, "path": str(out / "곡.booth")},
        )
    assert response.status_code == 400
    assert "code" not in response.json()
    assert TMP_NAME not in response.json()["error"]


def test_migrate_write_blocked_keeps_legacy(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    song_id = _legacy_song(tmp_path)
    out = tmp_path / "out"
    out.mkdir()
    with song_client(tmp_path) as client:
        _on(monkeypatch, "win32")
        monkeypatch.setattr(project.tempfile, "mkstemp", _not_found)
        response = _migrate(client, song_id, out)
        assert response.status_code == 400
        assert response.json()["code"] == write_access.CODE
        assert response.json()["error"] == write_access.MESSAGE_WINDOWS
        monkeypatch.undo()
        _assert_still_legacy(client, tmp_path, song_id, out)
    assert f"migrate {out}" in _log()


def test_migrate_missing_origin_is_not_write_blocked(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """원본(보관함 원곡) 읽기 실패는 대상 폴더가 있어도 쓰기 차단으로 보지 않는다."""
    song_id = _legacy_song(tmp_path)
    out = tmp_path / "out"
    out.mkdir()
    lib = make_library(tmp_path)
    song = lib.read(song_id)
    assert song.source is not None
    (lib.folder(song_id) / song.source.filename).unlink()
    with song_client(tmp_path) as client:
        _on(monkeypatch, "win32")
        response = _migrate(client, song_id, out)
    assert response.status_code == 400
    assert "code" not in response.json()
    assert response.json()["error"] != write_access.MESSAGE_WINDOWS
    assert "원곡을 찾을 수 없어" in response.json()["error"]
    assert list(out.iterdir()) == []


def test_save_read_failure_on_windows_is_not_write_blocked(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """저장 중 작업 공간 읽기 실패(FileNotFoundError)는 폴더가 있어도 차단 문구를 내지 않는다."""
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    out = tmp_path / "docs"
    out.mkdir()
    with song_client(tmp_path) as client:
        _on(monkeypatch, "win32")
        monkeypatch.setattr(project, "_payload", _not_found)
        response = client.post(
            "/projects/save",
            headers=HEADERS,
            json={"song_id": song.id, "path": str(out / "곡.booth")},
        )
    assert response.status_code == 400
    assert "code" not in response.json()
    assert response.json()["error"] != write_access.MESSAGE_WINDOWS
    assert TMP_NAME not in response.json()["error"]


def test_migrate_copy_blocked_on_windows(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """원곡 사본 쓰기(copyfile·replace)가 막혀도 write_blocked로 알리고 임시 파일을 안 남긴다."""
    for target in ("copyfile", "replace"):
        root = tmp_path / target
        root.mkdir()
        song_id = _legacy_song(root)
        out = root / "out"
        out.mkdir()
        with song_client(root) as client:
            _on(monkeypatch, "win32")
            module = project.shutil if target == "copyfile" else project.os
            monkeypatch.setattr(module, target, _not_found)
            response = _migrate(client, song_id, out)
            monkeypatch.undo()
            assert response.json().get("code") == write_access.CODE, target
            _assert_still_legacy(client, root, song_id, out)


@pytest.mark.skipif(os.name == "nt" or os.geteuid() == 0, reason="POSIX 권한 검사")
def test_migrate_permission_denied_is_write_blocked_on_mac(tmp_path: Path) -> None:
    song_id = _legacy_song(tmp_path)
    out = tmp_path / "out"
    out.mkdir()
    out.chmod(0o555)
    try:
        with song_client(tmp_path) as client:
            response = _migrate(client, song_id, out)
    finally:
        out.chmod(0o755)
    assert response.json()["code"] == write_access.CODE
    assert response.json()["error"] == write_access.MESSAGE_OTHER


def test_export_write_blocked_job_error(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    out = tmp_path / "exports"
    out.mkdir()
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        monkeypatch.setattr(library.tempfile, "TemporaryDirectory", _denied)
        options = {"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(out)}
        response = client.post(f"/songs/{song_id}/export", headers=HEADERS, json=options)
        assert response.status_code == 202
        snapshot = wait_for(client, response.json()["job_id"], "failed")
    assert snapshot["error"] == f"실패: {write_access.message()}"
    assert TMP_NAME not in snapshot["error"]
    log = _log()
    assert f"export {out}" in log and "PermissionError" in log


def test_export_windows_not_found_is_write_blocked(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """내보내기 폴더 임시 작업 폴더 만들기가 Windows ENOENT로 막혀도 같은 안내를 준다."""
    out = tmp_path / "exports"
    out.mkdir()
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        _on(monkeypatch, "win32")
        monkeypatch.setattr(library.tempfile, "TemporaryDirectory", _not_found)
        options = {"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(out)}
        response = client.post(f"/songs/{song_id}/export", headers=HEADERS, json=options)
        snapshot = wait_for(client, response.json()["job_id"], "failed")
    assert snapshot["error"] == f"실패: {write_access.MESSAGE_WINDOWS}"
    assert TMP_NAME in _log()


def test_export_publish_failures(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """결과를 내보내기 폴더에 옮겨 쓰는 단계: 차단은 안내, 그 밖은 줄인 문구(원문은 기록)."""
    out = tmp_path / "exports"
    out.mkdir()
    original_open = Path.open

    def failing(error: OSError) -> Any:
        def opener(self: Path, mode: str = "r", *args: Any, **kwargs: Any) -> Any:
            if mode == "xb":
                raise error
            return original_open(self, mode, *args, **kwargs)

        return opener

    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        options = {"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(out)}
        _on(monkeypatch, "win32")
        monkeypatch.setattr(
            Path, "open", failing(FileNotFoundError(2, "No such file", str(out / TMP_NAME)))
        )
        job = client.post(f"/songs/{song_id}/export", headers=HEADERS, json=options).json()
        blocked = wait_for(client, job["job_id"], "failed")
        monkeypatch.setattr(Path, "open", failing(OSError(28, "No space left on device", TMP_NAME)))
        job = client.post(f"/songs/{song_id}/export", headers=HEADERS, json=options).json()
        full = wait_for(client, job["job_id"], "failed")
        monkeypatch.setattr(Path, "open", original_open)
    assert blocked["error"] == f"실패: {write_access.MESSAGE_WINDOWS}"
    assert full["error"] == "실패: 파일을 쓰지 못했어요(No space left on device)."
    assert TMP_NAME in _log() and "OSError" in _log()


def test_export_read_failure_is_not_logged(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """쓰기 지점(guard) 밖 실패(오디오 인코딩 등)는 쓰기 실패 기록에 섞지 않는다."""
    out = tmp_path / "exports"
    out.mkdir()
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)

        def broken(*_args: Any, **_kwargs: Any) -> NoReturn:
            raise OSError(5, "Input/output error")

        monkeypatch.setattr(library.audio, "write_mp3", broken)
        before = _log()
        options = {"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(out)}
        job = client.post(f"/songs/{song_id}/export", headers=HEADERS, json=options).json()
        wait_for(client, job["job_id"], "failed")
    assert _log() == before
