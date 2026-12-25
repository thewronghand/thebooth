import json
import os
import queue
import subprocess
import sys
import threading
import time
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from thebooth import cli, models, server

TOKEN = "t" * 40
HEADERS = {"Authorization": f"Bearer {TOKEN}"}


@contextmanager
def client_for(tmp_path: Path, **kwargs: Any) -> Iterator[TestClient]:
    app = server.create_app(
        TOKEN,
        roots=server.Roots(models=tmp_path / "models", cache=tmp_path / "cache"),
        **kwargs,
    )
    with TestClient(app) as client:
        yield client


def wait_for(client: TestClient, job_id: str, status: str) -> dict[str, Any]:
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        response = client.get(f"/jobs/{job_id}", headers=HEADERS)
        snapshot = cast(dict[str, Any], response.json())
        if snapshot["status"] == status:
            return snapshot
        time.sleep(0.01)
    raise AssertionError(f"작업이 {status} 상태가 되지 않았습니다")


def parse_sse(text: str) -> list[dict[str, Any]]:
    events = []
    for block in text.split("\n\n"):
        if not block or block.startswith(":"):
            continue
        fields = dict(line.split(": ", 1) for line in block.splitlines())
        fields["data"] = json.loads(fields["data"])
        events.append(fields)
    return events


def test_auth_cors_and_short_token(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(ValueError, match="32"):
        server.create_app("short", roots=server.Roots(models=tmp_path, cache=tmp_path))
    monkeypatch.setenv("THEBOOTH_TOKEN", "short")
    assert CliRunner().invoke(cli.app, ["serve"]).exit_code == 2
    with client_for(tmp_path, origins=["http://localhost:5173"]) as client:
        assert client.get("/health").status_code == 401
        assert client.get("/health", headers={"Authorization": "Bearer wrong"}).status_code == 401
        assert client.get("/health", params={"token": TOKEN}).status_code == 401
        assert client.get("/jobs/missing/events", params={"token": "wrong"}).status_code == 401
        assert client.get("/jobs/missing/events", params={"token": TOKEN}).status_code == 404
        assert (
            client.options("/health", headers={"Origin": "http://localhost:5173"}).status_code
            == 401
        )
        good = client.get("/health", headers={**HEADERS, "Origin": "http://localhost:5173"})
        bad = client.get("/health", headers={**HEADERS, "Origin": "http://localhost:9999"})
        assert good.status_code == 200 and good.json()["ok"] is True
        assert good.headers["access-control-allow-origin"] == "http://localhost:5173"
        assert "access-control-allow-origin" not in bad.headers
        preflight = client.options(
            "/health",
            headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"},
        )
        assert preflight.status_code == 204 and preflight.content == b""
        assert preflight.headers["access-control-allow-origin"] == "http://localhost:5173"
        assert "Authorization" in preflight.headers["access-control-allow-headers"]
        assert (
            client.options(
                "/health",
                headers={"Origin": "http://localhost:9999", "Access-Control-Request-Method": "GET"},
            ).status_code
            == 401
        )
        assert client.options("/health", headers=HEADERS).status_code == 401
        assert (
            client.get("/health", headers={"Authorization": f"bEaReR {TOKEN}"}).status_code == 200
        )
    assert (
        CliRunner()
        .invoke(
            cli.app, ["serve"], env={"THEBOOTH_TOKEN": TOKEN, "THEBOOTH_ALLOWED_ORIGINS": "null"}
        )
        .exit_code
        == 2
    )
    for invalid_origin in ("*", "null"):
        with pytest.raises(ValueError):
            server.create_app(TOKEN, origins=[invalid_origin])
        with pytest.raises(ValueError):
            server.allowed_origins(invalid_origin)


def test_packaged_origin_preflight_request_and_sse(tmp_path: Path) -> None:
    origin = "app://thebooth"
    assert server.allowed_origins(f"  {origin}  ") == [origin]
    with client_for(tmp_path, origins=server.allowed_origins(origin)) as client:
        preflight = client.options(
            "/health",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "Authorization",
            },
        )
        assert preflight.status_code == 204
        assert preflight.headers["access-control-allow-origin"] == origin
        assert "Authorization" in preflight.headers["access-control-allow-headers"]
        response = client.get("/health", headers={**HEADERS, "Origin": origin})
        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == origin
        jobs = client.app.state.jobs  # type: ignore[attr-defined]
        job_id = jobs.submit("pull", lambda _progress: None)
        wait_for(client, job_id, "done")
        stream = client.get(
            f"/jobs/{job_id}/events", params={"token": TOKEN}, headers={"Origin": origin}
        )
        assert stream.status_code == 200
        assert stream.headers["content-type"].startswith("text/event-stream")
        assert stream.headers["access-control-allow-origin"] == origin
        assert [item["event"] for item in parse_sse(stream.text)] == ["status", "done"]
        denied = client.get("/health", headers={**HEADERS, "Origin": "app://other"})
        assert "access-control-allow-origin" not in denied.headers


@pytest.mark.parametrize(
    ("platform", "expected"),
    [("darwin-arm64", "ffmpeg-macos-arm64"), ("win32-x86_64", "ffmpeg-windows-x64")],
)
def test_model_list_marks_only_platform_ffmpeg_supported(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, platform: str, expected: str
) -> None:
    monkeypatch.setattr(models, "current_platform", lambda: platform)
    with client_for(tmp_path) as client:
        listing = client.get("/models", headers=HEADERS).json()
        supported = [
            item["id"] for item in listing if item["arch"] == "ffmpeg" and item["supported"]
        ]
        assert supported == [expected]


def isolated_env(root: Path) -> dict[str, str]:
    """하위 프로세스(사이드카 등)의 데이터·기록·캐시 경로를 root 아래로 격리한 환경.

    conftest의 경로 패치는 하위 프로세스에 안 넘어가므로 platformdirs가 읽는 변수로 넘긴다
    (macOS·Linux: XDG_*, Windows: WIN_PD_OVERRIDE_*).
    사용자 실제 기록(Logs/align 등)을 건드리지 않는다.
    """
    root.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env.update(
        THEBOOTH_TOKEN=TOKEN,
        THEBOOTH_ALLOWED_ORIGINS="",
        PYTHONIOENCODING="utf-8",
        XDG_DATA_HOME=str(root / "xdg-data"),
        XDG_CACHE_HOME=str(root / "xdg-cache"),
        WIN_PD_OVERRIDE_LOCAL_APPDATA=str(root / "local-appdata"),
        WIN_PD_OVERRIDE_APPDATA=str(root / "roaming-appdata"),
    )
    return env


def test_serve_subprocess_ready_health_shutdown(tmp_path: Path) -> None:
    env = isolated_env(tmp_path)
    process = subprocess.Popen(
        [sys.executable, "-c", "from thebooth.cli import app; app()", "serve", "--port", "0"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        env=env,
    )
    lines: queue.Queue[str] = queue.Queue()
    assert process.stdout is not None
    stdout = process.stdout
    thread = threading.Thread(target=lambda: lines.put(stdout.readline()), daemon=True)
    thread.start()
    try:
        ready = json.loads(lines.get(timeout=15))
        assert ready == {
            "event": "ready",
            "port": ready["port"],
            "version": server.package_version(),
        }
        assert 0 < ready["port"] < 65536
        base = f"http://127.0.0.1:{ready['port']}"
        health = urllib.request.Request(base + "/health", headers=HEADERS)
        with urllib.request.urlopen(health, timeout=5) as response:
            assert response.status == 200 and json.load(response)["ok"] is True
        stop = urllib.request.Request(base + "/shutdown", headers=HEADERS, method="POST")
        with urllib.request.urlopen(stop, timeout=5) as response:
            assert response.status == 200
        assert process.wait(timeout=10) == 0
        assert stdout.read() == ""
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=5)
        process.communicate(timeout=5)


def test_model_pull_and_platform_rejection(
    monkeypatch: pytest.MonkeyPatch, file_server: Any, tmp_path: Path
) -> None:
    import hashlib

    payload = b"synthetic model" * 100
    file_server.files["model.bin"] = payload
    file = models.ModelFile(
        "model.bin", file_server.url("model.bin"), len(payload), hashlib.sha256(payload).hexdigest()
    )
    unsupported = models.ModelSpec(
        "model", "test", "test", "test", "MIT", (file,), platform="not-this-platform"
    )
    monkeypatch.setattr(models, "get_spec", lambda _id: unsupported)
    with client_for(tmp_path) as client:
        assert client.post("/models/model/pull", headers=HEADERS).status_code == 400
        assert client.get("/jobs", headers=HEADERS).json() == []
    supported = models.ModelSpec("model", "test", "test", "test", "MIT", (file,))
    monkeypatch.setattr(models, "get_spec", lambda _id: supported)
    with client_for(tmp_path) as client:
        response = client.post("/models/model/pull", headers=HEADERS)
        assert response.status_code == 202
        snapshot = wait_for(client, response.json()["job_id"], "done")
        assert snapshot["kind"] == "pull"
        assert Path(snapshot["result"]) == tmp_path / "models" / "model"
        assert (tmp_path / "models" / "model" / "model.bin").read_bytes() == payload


def test_sse_snapshot_does_not_replay_truncated_history(tmp_path: Path) -> None:
    from thebooth.jobs import EVENT_LIMIT
    from thebooth.progress import Progress

    with client_for(tmp_path) as client:
        jobs = client.app.state.jobs  # type: ignore[attr-defined]

        def run(progress: Progress) -> None:
            for _ in range(EVENT_LIMIT + 50):
                progress.message("진행")

        job_id = jobs.submit("pull", run)
        wait_for(client, job_id, "done")
        expected = jobs.events_after(job_id, 0)
        assert len(expected) == EVENT_LIMIT and expected[0].id > 1
        response = client.get(f"/jobs/{job_id}/events", headers={**HEADERS, "Last-Event-ID": "1"})
        events = parse_sse(response.text)
        assert [event["event"] for event in events] == ["status", "done"]
        assert int(events[0]["id"]) == expected[-1].id
        assert events[-1]["id"] == events[0]["id"]


def test_sse_running_snapshot_only_sends_new_events(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from thebooth.progress import Progress

    started = threading.Event()
    captured = threading.Event()
    release = threading.Event()
    try:
        with client_for(tmp_path) as client:
            jobs = client.app.state.jobs  # type: ignore[attr-defined]

            def run(progress: Progress) -> None:
                progress.stage("download", 100)
                progress.advance(50)
                started.set()
                assert release.wait(5)
                progress.advance(100)

            job_id = jobs.submit("pull", run)
            assert started.wait(5)
            original = jobs.snapshot_with_sequence
            captured_sequences: list[int] = []

            def capture(target: str) -> Any:
                result = original(target)
                if result is not None:
                    captured_sequences.append(result[1])
                captured.set()
                return result

            monkeypatch.setattr(jobs, "snapshot_with_sequence", capture)

            def release_after_snapshot() -> None:
                captured.wait(5)
                release.set()

            thread = threading.Thread(target=release_after_snapshot)
            thread.start()
            response = client.get(
                f"/jobs/{job_id}/events", headers={**HEADERS, "Last-Event-ID": "invalid"}
            )
            thread.join(5)
            assert response.status_code == 200 and captured_sequences
            events = parse_sse(response.text)
            assert events[0]["event"] == "status"
            assert events[0]["data"]["status"] == "running"
            assert events[0]["data"]["progress"] == 0.5
            assert int(events[0]["id"]) == captured_sequences[0]
            assert all(int(event["id"]) > captured_sequences[0] for event in events[1:])
            assert events[-1]["event"] == "done"
    finally:
        release.set()


def start_sidecar(root: Path) -> tuple[subprocess.Popen[str], dict[str, Any]]:
    env = isolated_env(root)
    process = subprocess.Popen(
        [sys.executable, "-c", "from thebooth.cli import app; app()", "serve", "--port", "0"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        env=env,
    )
    assert process.stdout is not None
    output = process.stdout
    lines: queue.Queue[str] = queue.Queue()
    threading.Thread(target=lambda: lines.put(output.readline()), daemon=True).start()
    try:
        ready = json.loads(lines.get(timeout=15))
    except BaseException:
        process.kill()
        process.communicate(timeout=5)
        raise
    assert ready["event"] == "ready"
    return process, cast(dict[str, Any], ready)


def test_stdin_eof_stops_sidecar(tmp_path: Path) -> None:
    process, ready = start_sidecar(tmp_path)
    assert process.stdin is not None
    try:
        health = urllib.request.Request(f"http://127.0.0.1:{ready['port']}/health", headers=HEADERS)
        with urllib.request.urlopen(health, timeout=5) as response:
            assert response.status == 200
        process.stdin.close()
        process.stdin = None
        _, stderr = process.communicate(timeout=10)
        assert process.returncode == 0
        assert "Application shutdown complete" in stderr
    finally:
        if process.poll() is None:
            process.kill()
            process.communicate(timeout=5)


@pytest.mark.skipif(os.name == "nt", reason="Windows에는 POSIX SIGTERM 종료가 없습니다")
def test_sigterm_stops_sidecar_gracefully(tmp_path: Path) -> None:
    import signal

    process, _ready = start_sidecar(tmp_path)
    try:
        process.send_signal(signal.SIGTERM)
        process.wait(timeout=10)
        _, stderr = process.communicate(timeout=5)
        assert process.returncode in (0, -signal.SIGTERM)
        assert "Application shutdown complete" in stderr
    finally:
        if process.poll() is None:
            process.kill()
            process.communicate(timeout=5)


@pytest.mark.skipif(os.name == "nt", reason="Windows 강제 종료는 앱에서 프로세스 트리를 정리합니다")
def test_stdin_eof_cancels_song_export_ffmpeg(tmp_path: Path) -> None:
    from tests.test_pipeline import _song

    fake = tmp_path / "fake_ffmpeg.py"
    started, terminated = tmp_path / "started", tmp_path / "terminated"
    fake.write_text(
        "import signal, sys, time\n"
        "from pathlib import Path\n"
        "def stop(_signal, _frame):\n"
        "    Path(sys.argv[2]).write_text('terminated')\n"
        "    raise SystemExit(0)\n"
        "signal.signal(signal.SIGTERM, stop)\n"
        "Path(sys.argv[1]).write_bytes(b'partial')\n"
        "Path(sys.argv[3]).write_text('started')\n"
        "print('out_time_us=500000', flush=True)\n"
        "time.sleep(30)\n",
        encoding="utf-8",
    )
    child = """
import sys
from pathlib import Path
from tests.test_pipeline import FakeSeparator
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from thebooth import server, tools, video
from thebooth.server import runner
original_create = server.create_app
original_run = video._run_ffmpeg
root = Path(sys.argv[4])
def create(token, **kwargs):
    roots = server.Roots(models=root / 'models', cache=root / 'cache', songs=root / 'songs')
    return original_create(token, roots=roots, separator_factory=FakeSeparator().factory,
                           pitch_factory=FakePitch().factory, aligner_factory=FakeAligner().factory,
                           **kwargs)
def run(command, work, reporter, duration, live=None):
    original_run([sys.executable, '-u', sys.argv[1], command[-1], sys.argv[2], sys.argv[3]],
                 work, reporter, duration, live)
runner.create_app = create
video._run_ffmpeg = run
tools.ffmpeg_path = lambda _root: Path(sys.executable)
tools.check_ass = lambda _path: None
server.serve()
"""
    source = _song(tmp_path)
    lyric = tmp_path / "lyrics.txt"
    lyric.write_text(chr(65), encoding="utf-8")
    env = isolated_env(tmp_path / "env")
    process = subprocess.Popen(
        [
            sys.executable,
            "-u",
            "-c",
            child,
            str(fake),
            str(terminated),
            str(started),
            str(tmp_path),
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        env=env,
    )
    assert process.stdout is not None and process.stdin is not None
    lines: queue.Queue[str] = queue.Queue()
    output = process.stdout
    threading.Thread(target=lambda: lines.put(output.readline()), daemon=True).start()
    try:
        ready = json.loads(lines.get(timeout=20))
        base = f"http://127.0.0.1:{ready['port']}"

        def request(path: str, method: str = "GET", body: object = None) -> dict[str, Any]:
            request = urllib.request.Request(
                base + path,
                data=json.dumps(body).encode() if body is not None else None,
                headers={**HEADERS, "Content-Type": "application/json"},
                method=method,
            )
            with urllib.request.urlopen(request, timeout=10) as response:
                return cast(dict[str, Any], json.load(response))

        song_id = request("/songs", "POST", {"source_path": str(source)})["id"]
        request(f"/songs/{song_id}/lyrics", "PUT", {"lyrics_path": str(lyric)})
        job_id = request(f"/songs/{song_id}/make", "POST")["job_id"]
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            job = request(f"/jobs/{job_id}")
            if job["status"] in ("done", "failed", "cancelled"):
                break
            time.sleep(0.02)
        assert job["status"] == "done"
        # 하위 프로세스의 정렬 기록은 격리한 경로에만 남는다(사용자 실제 Logs/align 아님).
        assert list((tmp_path / "env").rglob("align-*.log"))
        request(
            f"/songs/{song_id}/export",
            "POST",
            {"formats": ["mp4"], "variants": [{"key": 0}], "output_dir": str(tmp_path)},
        )
        deadline = time.monotonic() + 15
        while not started.is_file() and time.monotonic() < deadline:
            time.sleep(0.02)
        assert started.is_file()
        process.stdin.close()
        process.stdin = None
        _, stderr = process.communicate(timeout=10)
        assert process.returncode == 0, stderr
        assert terminated.read_text(encoding="utf-8") == "terminated"
        assert not (tmp_path / "song - 원키.mp4").exists()
        assert not list(tmp_path.glob(".thebooth-export-*"))
        assert not list((tmp_path / "cache" / "exports").glob(".thebooth-export-*"))
    finally:
        if process.poll() is None:
            process.kill()
            process.communicate(timeout=5)


def test_shutdown_closes_live_sse_before_waiting_for_worker(tmp_path: Path) -> None:
    import socket

    import httpx
    import uvicorn

    from thebooth.progress import Progress

    started, release, stream_open, stream_closed = (threading.Event() for _ in range(4))
    holder: list[uvicorn.Server] = []
    app = server.create_app(
        TOKEN,
        roots=server.Roots(
            models=tmp_path / "models", cache=tmp_path / "cache", songs=tmp_path / "songs"
        ),
        shutdown=lambda: setattr(holder[0], "should_exit", True),
    )

    def run(progress: Progress) -> None:
        progress.stage("separate")
        started.set()
        assert release.wait(10)
        progress.check_cancelled()

    job_id = app.state.jobs.submit("make", run)
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind(("127.0.0.1", 0))
    sock.listen(128)
    port = sock.getsockname()[1]
    instance = uvicorn.Server(uvicorn.Config(app, access_log=False, log_level="critical"))
    holder.append(instance)
    thread = threading.Thread(target=instance.run, kwargs={"sockets": [sock]}, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{port}"
    errors: list[Exception] = []
    try:
        deadline = time.monotonic() + 5
        while not instance.started and time.monotonic() < deadline:
            time.sleep(0.01)
        assert instance.started and started.wait(5)

        def read_stream() -> None:
            try:
                with httpx.stream(
                    "GET", base + f"/jobs/{job_id}/events", headers=HEADERS, timeout=10
                ) as response:
                    assert response.status_code == 200
                    for line in response.iter_lines():
                        if line.startswith("data:"):
                            stream_open.set()
            except Exception as exc:
                errors.append(exc)
            finally:
                stream_closed.set()

        reader = threading.Thread(target=read_stream, daemon=True)
        reader.start()
        assert stream_open.wait(5)
        assert httpx.post(base + "/shutdown", headers=HEADERS, timeout=5).status_code == 200
        assert stream_closed.wait(3) and not errors
    finally:
        release.set()
        instance.should_exit = True
        thread.join(10)
        sock.close()
