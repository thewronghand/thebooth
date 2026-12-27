"""공용 fixture: Range를 지원하는 로컬 HTTP 서버."""

import os
import subprocess
import sys
import tempfile
import threading
from collections.abc import Iterator
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from tests import contract_check
from thebooth import paths

REAL_MODELS_ROOT = paths.models_dir()
REAL_FFMPEG_OVERRIDE = os.environ.get("THEBOOTH_FFMPEG")

_test_storage = tempfile.TemporaryDirectory(prefix="thebooth-tests-")
_path_patch = pytest.MonkeyPatch()


def pytest_configure() -> None:
    # 수집 시에도 모델 설치를 검사하는 기존 테스트가 있어 fixture보다 먼저 격리한다.
    root = Path(_test_storage.name)
    _path_patch.setattr(paths, "data_dir", lambda: root / "data")
    _path_patch.setattr(paths, "cache_dir", lambda: root / "cache")
    _path_patch.setattr(paths, "align_log_dir", lambda: root / "logs" / "align")
    _path_patch.delenv("THEBOOTH_FFMPEG", raising=False)
    contract_check.install(_path_patch)


def pytest_unconfigure() -> None:
    _path_patch.undo()
    _test_storage.cleanup()


@pytest.fixture(autouse=True)
def responses_match_contract() -> Iterator[None]:
    """이 테스트가 받은 JSON 응답이 앱과 약속한 모양과 같은지 본다."""
    contract_check.mismatches.clear()
    yield
    assert contract_check.mismatches == []


def link_directory(link: Path, target: Path) -> None:
    """폴더 링크를 만든다.

    Windows는 개발자 모드나 관리자 권한이 없으면 심볼릭 링크를 만들 수 없다. 그때는 권한 없이
    만들 수 있고 realpath·resolve가 따라가는 디렉터리 정션을 만든다.
    """
    try:
        link.symlink_to(target, target_is_directory=True)
    except OSError:
        if sys.platform != "win32":
            raise
        subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(link), str(target)],
            check=True,
            capture_output=True,
        )


@dataclass
class FileServer:
    base_url: str
    files: dict[str, bytes] = field(default_factory=dict)
    honor_range: bool = True
    # 이 바이트 수만 보내고 정상 종료(EOF) — 중간에 끊기는 연결 흉내
    truncate_at: int | None = None
    # 206 응답에서 요청과 다른 시작 위치를 주는 고장난 서버 흉내
    wrong_range_start: bool = False
    range_headers: list[str | None] = field(default_factory=list)

    def url(self, name: str) -> str:
        return f"{self.base_url}/{name}"


@pytest.fixture
def file_server() -> Iterator[FileServer]:
    server_state: FileServer | None = None

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            assert server_state is not None
            name = self.path.lstrip("/")
            body = server_state.files.get(name)
            if body is None:
                self.send_error(404)
                return
            range_header = self.headers.get("Range")
            server_state.range_headers.append(range_header)
            if range_header and server_state.honor_range:
                start = int(range_header.removeprefix("bytes=").rstrip("-"))
                if server_state.wrong_range_start:
                    start = 0
                chunk = body[start:]
                self.send_response(206)
                self.send_header("Content-Range", f"bytes {start}-{len(body) - 1}/{len(body)}")
            else:
                chunk = body
                self.send_response(200)
            self.send_header("Content-Length", str(len(chunk)))
            self.end_headers()
            if server_state.truncate_at is not None:
                chunk = chunk[: server_state.truncate_at]
                server_state.truncate_at = None  # 한 번만 끊는다
            self.wfile.write(chunk)
            self.close_connection = True

        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            pass

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server_state = FileServer(base_url=f"http://127.0.0.1:{httpd.server_address[1]}")
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        yield server_state
    finally:
        httpd.shutdown()
        httpd.server_close()
