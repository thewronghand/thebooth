"""사이드카(표준 입력으로 부모를 감시하는 프로세스) 안에서 비주얼라이저 구간 프로세스가 뜨는지."""

import json
import queue
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path
from typing import Any

import pytest

from tests.test_server import HEADERS, isolated_env
from tests.test_timing_editor import _long_song
from tests.test_visualizer import _real_ffmpeg

ROOT = Path(__file__).resolve().parents[1]

SPAWN_CHILD = """
import os
import stat
import sys
import threading
import time
import multiprocessing
from pathlib import Path


def report(path: str) -> None:
    Path(path).write_text(str(stat.S_ISFIFO(os.fstat(0).st_mode)), encoding="utf-8")


def main() -> None:
    mode, out = sys.argv[1], sys.argv[2]
    if mode == "fixed":
        from thebooth import server

        server.watch_parent(lambda: None)
    else:
        threading.Thread(target=lambda: os.read(sys.stdin.fileno(), 1), daemon=True).start()
        time.sleep(0.5)
    process = multiprocessing.get_context("spawn").Process(target=report, args=(out,))
    process.start()
    process.join(30)
    print("started", flush=True)


if __name__ == "__main__":
    main()
"""

SIDECAR_CHILD = """
import os
import sys
from pathlib import Path

from tests.test_editor_batch import _aligner_factory
from tests.test_guide_pipeline import FakePitch
from tests.test_pipeline import FakeSeparator
from thebooth import server, tools
from thebooth.visualizer import frames

root, ffmpeg = Path(sys.argv[1]), Path(sys.argv[2])
original = server.create_app


def create(token, **kwargs):
    return original(
        token,
        models_root=root / "models",
        cache_root=root / "cache",
        songs_root=root / "songs",
        separator_factory=FakeSeparator().factory,
        pitch_factory=FakePitch().factory,
        aligner_factory=_aligner_factory,
        video_renderer=lambda ass, sound, output: output.write_bytes(b"video"),
        **kwargs,
    )


server.create_app = create
tools.ffmpeg_path = lambda _root: ffmpeg
frames.MIN_PART_FRAMES = 30
os.cpu_count = lambda: 5
render_parts = frames._render_parts


def counted(parts, reporter):
    print(f"parts={len(parts)}", file=sys.stderr, flush=True)
    render_parts(parts, reporter)


frames._render_parts = counted
server.serve()
"""


def _spawn_child(tmp_path: Path, mode: str) -> tuple[subprocess.Popen[bytes], Path, Path]:
    """표준 입력을 파이프로 받은 자식을 띄운다. 파이프는 닫지 않고 열어 둔 채로 돌려준다."""
    script = tmp_path / "child.py"
    script.write_text(SPAWN_CHILD, encoding="utf-8")
    out = tmp_path / "stdin-is-pipe.txt"
    log = tmp_path / "child.log"
    with log.open("wb") as stdout:
        process = subprocess.Popen(
            [sys.executable, str(script), mode, str(out)],
            stdin=subprocess.PIPE,
            stdout=stdout,
            cwd=ROOT,
        )
    return process, out, log


def _stop(process: subprocess.Popen[bytes]) -> None:
    if process.poll() is None:
        process.kill()
        process.wait(timeout=5)
    if process.stdin is not None:
        process.stdin.close()


def test_workers_start_under_the_parent_watch_without_the_stdin_pipe(tmp_path: Path) -> None:
    process, out, log = _spawn_child(tmp_path, "fixed")
    try:
        # 사이드카처럼 표준 입력을 열어 둔 채로 기다린다(닫으면 멈춤 조건이 사라진다).
        process.wait(timeout=30)
        assert process.stdin is not None and not process.stdin.closed
    finally:
        _stop(process)
    assert "started" in log.read_text(encoding="utf-8")
    assert out.read_text(encoding="utf-8") == "False"


@pytest.mark.skipif(sys.platform != "win32", reason="Windows 동기 파이프에서만 생기는 멈춤")
def test_reading_the_stdin_pipe_blocks_spawn_on_windows(tmp_path: Path) -> None:
    process, _out, log = _spawn_child(tmp_path, "legacy")
    assert process.stdin is not None
    try:
        with pytest.raises(subprocess.TimeoutExpired):
            process.wait(timeout=10)
        process.stdin.close()
        process.wait(timeout=30)
    finally:
        _stop(process)
    assert "started" in log.read_text(encoding="utf-8")


def _call(port: int, method: str, path: str, body: dict[str, Any] | None = None) -> Any:
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}{path}",
        data=None if body is None else json.dumps(body).encode(),
        method=method,
        headers={**HEADERS, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        content = response.read()
        kind = response.headers.get("content-type", "")
        return json.loads(content) if kind.startswith("application/json") else content


def _finish(port: int, job: str, seconds: float) -> None:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        status = _call(port, "GET", f"/jobs/{job}")
        if status["status"] in ("done", "failed", "cancelled"):
            assert status["status"] == "done", status
            return
        time.sleep(0.2)
    pytest.fail(f"작업 {job}이 {seconds}초 안에 끝나지 않았습니다.")


def test_sidecar_draws_the_preview_with_parts(tmp_path: Path) -> None:
    ffmpeg = _real_ffmpeg()
    process = subprocess.Popen(
        [sys.executable, "-c", SIDECAR_CHILD, str(tmp_path), str(ffmpeg)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        cwd=ROOT,
        env=isolated_env(tmp_path / "env"),
    )
    assert process.stdin is not None and process.stdout is not None
    output = process.stdout
    lines: queue.Queue[str] = queue.Queue()
    threading.Thread(target=lambda: lines.put(output.readline()), daemon=True).start()
    try:
        port = json.loads(lines.get(timeout=30))["port"]
        song = _call(port, "POST", "/songs", {"source_path": str(_long_song(tmp_path))})
        base = f"/songs/{song['id']}"
        _finish(port, _call(port, "POST", f"{base}/make")["job_id"], 60)
        body = {"resolution": "1280x720", "box_opacity": 60, "square_view": "graph"}
        started = _call(port, "POST", f"{base}/preview/visualizer", body)
        _finish(port, started["job_id"], 60)
        webm = tmp_path / "preview.webm"
        webm.write_bytes(_call(port, "GET", f"{base}/preview/visualizer/{started['key']}"))
        decoded = subprocess.run(
            [str(ffmpeg), "-v", "error", "-i", str(webm), "-f", "null", "-"],
            capture_output=True,
            check=True,
        )
        assert decoded.returncode == 0
        process.stdin.close()
        process.stdin = None
        _, stderr = process.communicate(timeout=20)
    finally:
        if process.poll() is None:
            process.kill()
            process.communicate(timeout=5)
    assert process.returncode == 0
    assert "parts=4" in stderr
    assert "한 프로세스로 그립니다" not in stderr
