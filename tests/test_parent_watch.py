"""사이드카(표준 입력으로 부모를 감시하는 프로세스) 안에서 spawn 자식 프로세스가 뜨는지."""

import subprocess
import sys
from pathlib import Path

import pytest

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
