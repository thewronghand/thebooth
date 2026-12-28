"""폴더 쓰기 차단(Windows 랜섬웨어 방지 포함) 분류·안내·기록과 쓰기 확인 API."""

import errno
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, NoReturn

import pytest

from tests.conftest import link_directory
from tests.test_editor_mixer import fixtures, prepare
from tests.test_export_progress import Recorder
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_project_file import _assert_still_legacy, _legacy_song, _migrate
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import (
    lyric_file,
    make_library,
    make_song,
    options,
    renderer,
    song_client,
)
from thebooth import (
    audio,
    export_files,
    library,
    paths,
    pipeline,
    recent,
    server,
    write_access,
)
from thebooth.export_files import EXPORT_WORK_NO_SPACE, ExportWorkFailed
from thebooth.progress import JobCancelled, NullProgress
from thebooth.project import workspace
from thebooth.song_export import Drawing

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


def test_executable_resolves_linked_base_python(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    real = tmp_path / "cpython-3.12.16"
    real.mkdir()
    (real / "python.exe").write_bytes(b"")
    link = tmp_path / "cpython-3.12"
    link_directory(link, real)
    monkeypatch.setattr(sys, "_base_executable", str(link / "python.exe"), raising=False)
    assert write_access.executable() == os.path.realpath(real / "python.exe")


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
        monkeypatch.setattr(tempfile, "mkstemp", _not_found)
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
        monkeypatch.setattr(workspace, "write_text", _not_found)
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
        monkeypatch.setattr(workspace, "write_text", _not_found)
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
        monkeypatch.setattr(tempfile, "mkstemp", _not_found)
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
        monkeypatch.setattr(workspace, "build_payload", _not_found)
        response = client.post(
            "/projects/save",
            headers=HEADERS,
            json={"song_id": song.id, "path": str(out / "곡.booth")},
        )
    assert response.status_code == 400
    assert "code" not in response.json()
    assert response.json()["error"] != write_access.MESSAGE_WINDOWS
    assert TMP_NAME not in response.json()["error"]


def _save(client: Any, song_id: str, path: Path) -> Any:
    return client.post(
        "/projects/save", headers=HEADERS, json={"song_id": song_id, "path": str(path)}
    )


def test_permission_error_outside_guard_is_not_write_blocked(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """쓰기 지점(guard) 밖 PermissionError(작업 공간 읽기 등)는 허용 안내를 내지 않는다."""
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    out = tmp_path / "docs"
    out.mkdir()
    with song_client(tmp_path) as client:
        _on(monkeypatch, "darwin")
        monkeypatch.setattr(workspace, "build_payload", _denied)
        response = _save(client, song.id, out / "곡.booth")
    assert response.status_code == 400
    assert "code" not in response.json()
    assert response.json()["error"] == "파일을 읽거나 쓰지 못했어요(Access is denied)."
    assert f"save {out}" in _log()  # 파일 입출력 실패라 원문은 기록한다


def test_save_succeeds_even_if_recent_bookkeeping_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    target = tmp_path / "곡.booth"

    def broken(*_args: Any, **_kwargs: Any) -> NoReturn:
        raise RuntimeError("최근 목록 실패")

    monkeypatch.setattr(recent, "touch", broken)
    with song_client(tmp_path) as client:
        response = _save(client, song.id, target)
    assert response.status_code == 200
    assert target.is_file()
    link = make_library(tmp_path).read(song.id).project
    assert link is not None and link.path == str(target)


def test_plain_value_errors_are_not_logged(tmp_path: Path) -> None:
    """입출력이 아닌 실패(원곡 없음·잘못된 경로)는 쓰기 실패 기록에 남기지 않는다."""
    song_id = _legacy_song(tmp_path)
    out = tmp_path / "out"
    out.mkdir()
    lib = make_library(tmp_path)
    song = lib.read(song_id)
    assert song.source is not None
    (lib.folder(song_id) / song.source.filename).unlink()
    before = _log()
    with song_client(tmp_path) as client:
        missing = _migrate(client, song_id, out)
        wrong = _save(client, song_id, out / "곡.txt")
    assert missing.status_code == 400 and "원곡을 찾을 수 없어" in missing.json()["error"]
    assert wrong.status_code == 400 and "code" not in wrong.json()
    assert _log() == before


def test_migrate_copy_blocked_on_windows(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """원곡 사본 쓰기(copyfileobj·replace)가 막혀도 write_blocked로 알리고 임시 파일을 안 남긴다."""
    for target in ("copyfileobj", "replace"):
        root = tmp_path / target
        root.mkdir()
        song_id = _legacy_song(root)
        out = root / "out"
        out.mkdir()
        with song_client(root) as client:
            _on(monkeypatch, "win32")
            module = shutil if target == "copyfileobj" else os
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
    """내보내기 폴더에 결과를 넣는 단계(publish)가 권한 차단되면 안내 문구로 실패한다."""
    out = tmp_path / "exports"
    out.mkdir()
    original_open = Path.open

    def opener(self: Path, mode: str = "r", *args: Any, **kwargs: Any) -> Any:
        if mode == "xb":
            _denied()
        return original_open(self, mode, *args, **kwargs)

    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        monkeypatch.setattr(Path, "open", opener)
        options = {"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(out)}
        response = client.post(f"/songs/{song_id}/export", headers=HEADERS, json=options)
        assert response.status_code == 202
        snapshot = wait_for(client, response.json()["job_id"], "failed")
        monkeypatch.setattr(Path, "open", original_open)
    assert snapshot["error"] == f"실패: {write_access.message()}"
    assert TMP_NAME not in snapshot["error"]
    log = _log()
    assert f"export {out}" in log and "PermissionError" in log


def _export_song(tmp_path: Path) -> tuple[library.Library, str]:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    return lib, song.id


def test_export_tools_write_only_in_app_cache(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """외부 도구(ffmpeg 렌더·mp3 인코딩·자막) 출력은 앱 캐시 작업 폴더에만 생기고,
    내보내기 폴더에는 publish가 넣은 결과만 남는다. 성공하면 작업 폴더도 지운다."""
    lib, song_id = _export_song(tmp_path)
    out = tmp_path / "Documents"
    out.mkdir()
    tool_outputs: list[Path] = []
    published: list[Path] = []
    original_mp3 = audio.write_mp3
    original_subtitles = pipeline.write_subtitles
    original_publish = export_files.publish

    def write_mp3(path: Path, *args: Any, **kwargs: Any) -> None:
        tool_outputs.append(path)
        original_mp3(path, *args, **kwargs)

    def write_subtitles(path: Path, *args: Any, **kwargs: Any) -> None:
        tool_outputs.append(path)
        original_subtitles(path, *args, **kwargs)

    def render(ass: Path | None, sound: Path, output: Path) -> None:
        tool_outputs.append(output)
        renderer(ass, sound, output)

    def publish(source: Path, destination: Path, reporter: Any) -> None:
        published.append(destination)
        original_publish(source, destination, reporter)

    monkeypatch.setattr(audio, "write_mp3", write_mp3)
    monkeypatch.setattr(pipeline, "write_subtitles", write_subtitles)
    monkeypatch.setattr(export_files, "publish", publish)
    settings = options(
        out, formats=["mp3", "mp4"], save_vocals=True, variants=[{"key": 0}, {"key": 1}]
    )
    prepared = lib.prepare_export(song_id, settings, video_renderer=render)
    lib.export(song_id, settings, prepared, Drawing(video_renderer=render))
    work_root = tmp_path / "cache" / "exports"
    assert len(tool_outputs) == 8  # 키 2개 × (MR·보컬·자막·영상)
    for path in tool_outputs:
        assert path.is_relative_to(work_root) and not path.is_relative_to(out), path
    assert sorted(out.iterdir()) == sorted(published) and len(published) == 8
    assert not list(work_root.iterdir())


@pytest.mark.parametrize("outcome", ["failed", "cancelled"])
def test_export_work_folder_removed_on_failure_and_cancel(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, outcome: str
) -> None:
    lib, song_id = _export_song(tmp_path)
    out = tmp_path / "out"
    out.mkdir()
    seen: list[Path] = []

    def render(ass: Path | None, sound: Path, output: Path) -> None:
        seen.append(output.parent)
        output.write_bytes(b"half")
        if outcome == "failed":
            raise ValueError("ffmpeg 렌더 실패")
        raise JobCancelled()

    settings = options(out, formats=["mp3", "mp4"])
    prepared = lib.prepare_export(song_id, settings, video_renderer=render)
    with pytest.raises((ValueError, JobCancelled)):
        lib.export(song_id, settings, prepared, Drawing(video_renderer=render))
    assert seen and not seen[0].exists()
    assert not list((tmp_path / "cache" / "exports").iterdir())
    assert not list(out.glob("*.mp4"))


def test_export_cleans_stale_work_folders_in_cache(tmp_path: Path) -> None:
    """강제 종료로 남은 캐시 작업 폴더는 다음 내보내기에서 한 시간이 지난 것만 지운다."""
    lib, song_id = _export_song(tmp_path)
    work_root = tmp_path / "cache" / "exports"
    work_root.mkdir(parents=True)
    old, recent = work_root / ".thebooth-export-old", work_root / ".thebooth-export-new"
    old.mkdir()
    recent.mkdir()
    os.utime(old, (time.time() - 7200, time.time() - 7200))
    out = tmp_path / "out"
    out.mkdir()
    settings = options(out)
    lib.export(song_id, settings, lib.prepare_export(song_id, settings))
    assert not old.exists() and recent.exists()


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

        monkeypatch.setattr(audio, "write_mp3", broken)
        before = _log()
        options = {"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(out)}
        job = client.post(f"/songs/{song_id}/export", headers=HEADERS, json=options).json()
        wait_for(client, job["job_id"], "failed")
    assert _log() == before


def test_publish_source_read_failure_is_not_write_blocked(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """작업 파일(원본) 열기 실패는 guard 밖이라 Windows에서도 쓰기 차단으로 바꾸지 않는다."""
    _on(monkeypatch, "win32")
    out = tmp_path / "out"
    out.mkdir()
    with pytest.raises(FileNotFoundError):
        export_files.publish(tmp_path / "없는 작업 파일.mp3", out / "곡.mp3", NullProgress())
    assert list(out.iterdir()) == []


def test_migrate_origin_open_failure_is_not_write_blocked(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """원곡이 확인 뒤 열리지 않아도(사라짐·잠김) 원곡 열기는 guard 밖이라 차단 안내가 없다."""
    song_id = _legacy_song(tmp_path)
    out = tmp_path / "out"
    out.mkdir()
    lib = make_library(tmp_path)
    song = lib.read(song_id)
    assert song.source is not None
    origin = lib.folder(song_id) / song.source.filename
    original_open = Path.open

    def opener(self: Path, mode: str = "r", *args: Any, **kwargs: Any) -> Any:
        if self == origin and mode == "rb":
            _not_found()
        return original_open(self, mode, *args, **kwargs)

    with song_client(tmp_path) as client:
        _on(monkeypatch, "win32")
        monkeypatch.setattr(Path, "open", opener)
        response = _migrate(client, song_id, out)
        monkeypatch.setattr(Path, "open", original_open)
        _assert_still_legacy(client, tmp_path, song_id, out)
    assert response.status_code == 400
    assert "code" not in response.json()


def _stuck_rmtree(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """TemporaryDirectory 정리를 Windows 공유 위반(WinError 32)처럼 실패시킨다."""
    calls: list[str] = []
    real = shutil.rmtree

    def rmtree(path: Any, *args: Any, onexc: Any = None, **kwargs: Any) -> None:
        if onexc is None:  # 그 밖의 정리(export_files.cleanup 등)는 그대로
            real(path, *args, **kwargs)
            return
        calls.append(str(path))
        # 실제 rmtree처럼 예외 처리 중에 onexc를 부른다(onexc의 bare raise가 이 예외를 다시 던진다).
        try:
            raise OSError(errno.EBUSY, "The process cannot access the file", str(path))
        except OSError as busy:
            onexc(os.rmdir, path, busy)

    monkeypatch.setattr(shutil, "rmtree", rmtree)
    return calls


def test_export_cleanup_failure_keeps_success(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """결과를 다 넣은 뒤 작업 폴더 정리가 실패해도 성공은 성공이다(남은 폴더는 다음에 정리)."""
    lib, song_id = _export_song(tmp_path)
    out = tmp_path / "out"
    out.mkdir()
    calls = _stuck_rmtree(monkeypatch)
    settings = options(out, formats=["mp3", "mp4"])
    prepared = lib.prepare_export(song_id, settings, video_renderer=renderer)
    result = lib.export(song_id, settings, prepared, Drawing(video_renderer=renderer))
    monkeypatch.undo()
    assert calls
    published = result.variants[0]["paths"].values()
    assert {path.suffix for path in published} == {".mp3", ".ass", ".mp4"}
    assert all(path.is_file() for path in published)


def test_export_cleanup_failure_keeps_cancel(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song_id = _export_song(tmp_path)
    out = tmp_path / "out"
    out.mkdir()

    def render(ass: Path | None, sound: Path, output: Path) -> None:
        output.write_bytes(b"half")
        raise JobCancelled()

    calls = _stuck_rmtree(monkeypatch)
    settings = options(out, formats=["mp3", "mp4"])
    prepared = lib.prepare_export(song_id, settings, video_renderer=render)
    progress = Recorder()
    with pytest.raises(JobCancelled):
        lib.export(song_id, settings, prepared, Drawing(video_renderer=render), progress=progress)
    monkeypatch.undo()
    assert calls
    assert "export_1_mp3" in progress.files


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        (errno.ENOSPC, EXPORT_WORK_NO_SPACE),
        (errno.EIO, "내보내기 작업 파일을 만들지 못했어요(Input/output error)."),
    ],
)
def test_export_work_folder_failure_hides_cache_path(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, error: int, expected: str
) -> None:
    """앱 캐시 작업 폴더의 입출력 실패는 줄인 문구로, 캐시 경로·Errno는 작업 오류에 안 나온다."""
    out = tmp_path / "exports"
    out.mkdir()
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        cache_file = tmp_path / "cache" / "exports" / ".thebooth-export-x" / "audio.mp3"

        def broken(*_args: Any, **_kwargs: Any) -> NoReturn:
            raise OSError(error, os.strerror(error), str(cache_file))

        monkeypatch.setattr(audio, "write_mp3", broken)
        before = _log()
        options_ = {"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(out)}
        job = client.post(f"/songs/{song_id}/export", headers=HEADERS, json=options_).json()
        snapshot = wait_for(client, job["job_id"], "failed")
    assert snapshot["error"] == f"실패: {expected}"
    assert str(tmp_path) not in snapshot["error"] and "Errno" not in snapshot["error"]
    assert _log() == before  # 쓰기 차단 기록과 섞지 않는다


def test_export_work_folder_create_failure_is_reduced(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song_id = _export_song(tmp_path)
    out = tmp_path / "out"
    out.mkdir()
    (tmp_path / "cache").mkdir(exist_ok=True)
    (tmp_path / "cache" / "exports").write_bytes(b"")  # 폴더 자리에 파일 → mkdir 실패
    settings = options(out)
    with pytest.raises(ExportWorkFailed) as caught:
        lib.export(song_id, settings, lib.prepare_export(song_id, settings))
    assert str(tmp_path) not in str(caught.value) and "Errno" not in str(caught.value)


def test_save_succeeded_but_detail_failed_is_reduced(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """.booth 저장 뒤 곡 정보 읽기만 실패하면 500이 아니라 줄인 400, 저장 결과는 남는다."""
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    target = tmp_path / "곡.booth"

    def broken(*_args: Any, **_kwargs: Any) -> NoReturn:
        raise OSError(5, "Input/output error", str(tmp_path / "songs"))

    with song_client(tmp_path) as client:
        before = _log()
        monkeypatch.setattr(library.Library, "detail", broken)
        response = _save(client, song.id, target)
        monkeypatch.undo()
    assert response.status_code == 400
    assert response.json()["error"] == server.SAVED_BUT_UNREADABLE
    assert target.is_file()
    link = make_library(tmp_path).read(song.id).project
    assert link is not None and link.path == str(target)
    assert _log() == before


def test_probe_cleanup_failure_passes_and_is_logged(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """사이드카 쓰기 확인도 메인과 같게: 지우기만 끝내 실패하면 다시 시도 뒤 통과 + 기록."""
    folder = tmp_path / "out"
    folder.mkdir()
    calls: list[str] = []

    def stuck(path: Any) -> NoReturn:
        calls.append(str(path))
        raise PermissionError(13, "Access is denied", str(path))

    monkeypatch.setattr(write_access, "PROBE_CLEANUP_DELAY", 0)
    with song_client(tmp_path) as client:
        _on(monkeypatch, "win32")
        monkeypatch.setattr(os, "unlink", stuck)
        response = client.post("/fs/probe", headers=HEADERS, json={"directory": str(folder)})
        monkeypatch.setattr(os, "unlink", os.remove)
    assert response.status_code == 200 and response.json()["ok"] is True
    assert len(calls) == write_access.PROBE_CLEANUP_ATTEMPTS == 3
    assert f"probe {folder}" in _log() and "PermissionError" in _log()
