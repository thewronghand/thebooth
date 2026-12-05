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


def test_user_message_hides_raw_error(tmp_path: Path) -> None:
    raw = FileNotFoundError(2, "No such file or directory", str(tmp_path / TMP_NAME))
    text = write_access.user_message(raw, tmp_path, platform="win32")
    assert text == write_access.MESSAGE_WINDOWS
    other = write_access.user_message(raw, tmp_path, platform="darwin")
    assert TMP_NAME not in other and "Errno" not in other and str(tmp_path) not in other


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
