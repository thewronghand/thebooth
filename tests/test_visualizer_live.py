"""앱 화면이 그린 비주얼라이저 프레임으로 내보내기(`visualizer.live`)."""

from __future__ import annotations

import io
import subprocess
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS
from tests.test_song_library import make_library, make_song, options, song_client
from tests.test_visualizer import _real_ffmpeg, _wav
from thebooth import pipeline, tools, video
from thebooth.melody import Note
from thebooth.tone import DARK
from thebooth.visualizer import frames, live
from thebooth.visualizer.live import FrameRequest, FrameRequests, Rejected


def _request(resolution: Any = "1280x720", duration: float = 1.0, **values: Any) -> FrameRequest:
    return FrameRequest(
        notes=[Note(0.1, 0.5, 60)],
        levels=(0.5,),
        shade=DARK,
        square=values.get("square", "radar"),
        wide=values.get("wide"),
        opacity=60,
        resolution=resolution,
        duration=duration,
    )


def _batch(request: FrameRequest, seq: int, value: int = 0) -> bytes:
    return bytes([value]) * request.batch_bytes(seq)


def test_only_styles_the_app_draws_take_the_live_path() -> None:
    assert live.drawn_live("radar", None)
    assert not live.drawn_live("radar", "heat")
    assert not live.drawn_live("graph", None)
    assert not live.drawn_live(None, "bars")
    assert not live.drawn_live(None, None)


def test_the_layer_matches_the_python_layer_in_place_size_and_frame_count() -> None:
    small = _request("1280x720", duration=12.34)
    assert (small.size, small.offset) == ((260, 260), (40, 448))
    large = _request("1920x1080", duration=12.34)
    assert (large.size, large.offset) == ((390, 390), (60, 672))
    assert small.frames == frames.frame_count(12.34) == 371
    assert small.batches == 47 and small.batch_bytes(46) == 3 * 260 * 260 * 4
    spec = large.spec
    assert spec["layer"] == {"box": [40.0, 448.0, 300.0, 708.0], "width": 390, "height": 390}
    assert (spec["factor"], spec["frames"], spec["batch"], spec["fps"]) == (1.5, 371, 8, 30)
    assert (spec["square_view"], spec["wide_view"], spec["opacity"]) == ("radar", "off", 60)
    assert spec["notes"] == [[0.1, 0.5, 60]] and spec["shade"] == [[0.0, "dark"]]


class Pipe(io.BytesIO):
    def close(self) -> None:
        self.closed_at = len(self.getvalue())
        self.was_closed = True


def test_batches_reach_ffmpeg_in_order_whatever_order_they_arrive() -> None:
    request = _request(duration=1.0)  # 31장 → 묶음 4개
    pipe = Pipe()
    request.attach(pipe)
    threads = [
        threading.Thread(target=request.write, args=(seq, _batch(request, seq, seq + 1)))
        for seq in (3, 1, 2, 0)
    ]
    for thread in threads:
        thread.start()
        time.sleep(0.02)
    for thread in threads:
        thread.join(5)
    data = pipe.getvalue()
    sizes = [request.batch_bytes(seq) for seq in range(4)]
    assert len(data) == sum(sizes)
    starts = np.cumsum([0, *sizes[:-1]])
    assert [data[start] for start in starts] == [1, 2, 3, 4]
    assert getattr(pipe, "was_closed", False) and pipe.closed_at == len(data)
    request.check()


def test_wrong_duplicate_and_late_batches_are_refused() -> None:
    request = _request(duration=1.0)
    request.attach(Pipe())
    with pytest.raises(Rejected) as wrong:
        request.write(0, b"short")
    assert wrong.value.status == 400
    with pytest.raises(Rejected) as outside:
        request.write(4, b"")
    assert outside.value.status == 400
    request.write(0, _batch(request, 0))
    with pytest.raises(Rejected) as again:
        request.write(0, _batch(request, 0))
    assert again.value.status == 409
    request.close()
    with pytest.raises(Rejected) as late:
        request.write(1, _batch(request, 1))
    assert late.value.status == 409


def test_a_waiting_batch_is_refused_when_the_export_stops() -> None:
    request = _request(duration=1.0)
    request.attach(Pipe())
    outcome: list[int] = []

    def send() -> None:
        try:
            request.write(2, _batch(request, 2))
        except Rejected as exc:
            outcome.append(exc.status)

    thread = threading.Thread(target=send)
    thread.start()
    time.sleep(0.05)
    request.close()
    thread.join(5)
    assert outcome == [409]


def test_a_closed_encoder_input_fails_the_export() -> None:
    class Broken(io.BytesIO):
        def write(self, _data: Any) -> int:
            raise BrokenPipeError

    request = _request(duration=1.0)
    request.attach(Broken())
    with pytest.raises(Rejected) as refused:
        request.write(0, _batch(request, 0))
    assert refused.value.status == 409
    with pytest.raises(ValueError, match=live.FFMPEG_CLOSED):
        request.check()


def test_the_export_fails_when_the_app_stops_sending_or_reports_a_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(live, "START_SECONDS", 0.05)
    monkeypatch.setattr(live, "GAP_SECONDS", 0.1)
    request = _request(duration=1.0)
    request.attach(Pipe())
    request.check()
    time.sleep(0.08)
    with pytest.raises(ValueError, match="앱 화면이 멈췄거나"):
        request.check()
    request.write(0, _batch(request, 0))
    request.check()
    time.sleep(0.12)
    with pytest.raises(ValueError, match="앱 화면이 멈췄거나"):
        request.check()
    failed = _request(duration=1.0)
    failed.fail("글꼴을\n불러오지 못했습니다.")
    with pytest.raises(ValueError, match="비주얼라이저를 그리지 못했습니다: 글꼴을 불러오지"):
        failed.check()


def test_waiting_for_requests_wakes_when_one_opens_and_closes() -> None:
    requests = FrameRequests()
    empty = requests.wait(-1, timeout=0)
    assert empty["requests"] == []
    seen: list[dict[str, Any]] = []
    waiter = threading.Thread(target=lambda: seen.append(requests.wait(empty["version"], 5)))
    waiter.start()
    request = _request()
    with requests.open(request):
        waiter.join(5)
        assert seen[0]["requests"] == [{"id": request.id, "frames": 31, "next": 0}]
        assert requests.get(request.id) is request
    assert requests.get(request.id) is None
    with pytest.raises(Rejected, match="끝났거나 취소"):
        request.write(0, _batch(request, 0))
    assert requests.wait(seen[0]["version"], timeout=0)["requests"] == []


def _command(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, **values: Any) -> list[str]:
    from tests.fake_ffmpeg import FakeProcess

    sound = tmp_path / "sound.wav"
    _wav(sound)
    calls: list[tuple[list[str], dict[str, Any]]] = []

    def popen(args: list[str], **kwargs: Any) -> FakeProcess:
        calls.append((args, kwargs))
        process = FakeProcess(args, stderr=kwargs["stderr"])
        process.stdin = io.TextIOWrapper(Pipe())  # type: ignore[attr-defined]
        return process

    monkeypatch.setattr(subprocess, "Popen", popen)
    request = _request("1920x1080", duration=1.0)
    video.render(None, sound, tmp_path / "out.mp4", tmp_path / "ffmpeg", live=request, **values)
    ((command, kwargs),) = calls
    assert kwargs["stdin"] == subprocess.PIPE
    return command


def test_the_live_layer_is_the_third_input_read_from_standard_input(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    command = _command(monkeypatch, tmp_path)
    assert "-nostdin" not in command
    layer = command.index("pipe:0")
    assert command[layer - 9 : layer + 1] == [
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        "390x390",
        "-r",
        "30",
        "-i",
        "pipe:0",
    ]
    inputs = [command[i + 1] for i, part in enumerate(command) if part == "-i"]
    assert inputs[2] == "pipe:0"
    graph = command[command.index("-filter_complex") + 1]
    assert graph == "[0:v]null[base];[base][2:v]overlay=x=60:y=672:eof_action=pass[v]"
    source = tmp_path / "source.mp4"
    source.write_bytes(b"mp4")
    clip = _command(monkeypatch, tmp_path, source_video=source)
    assert [clip[i + 1] for i, part in enumerate(clip) if part == "-i"][2] == "pipe:0"
    assert "-nostdin" not in clip


def test_python_and_live_layers_cannot_be_given_together(tmp_path: Path) -> None:
    from thebooth.visualizer.common import Scene
    from thebooth.visualizer.frames import Overlay

    overlay = Overlay(Scene([Note(0, 1, 60)], "radar", None), "1280x720", DARK, 60)
    with pytest.raises(ValueError, match="하나만"):
        video.render(
            None,
            tmp_path / "a.wav",
            tmp_path / "o.mp4",
            tmp_path / "f",
            overlay=overlay,
            live=_request(),
        )


def _feed(
    request: FrameRequest, color: tuple[int, int, int, int], stop_at: int | None = None
) -> threading.Thread:
    width, height = request.size

    def run() -> None:
        for seq in range(request.batches if stop_at is None else stop_at):
            count = request.batch_bytes(seq) // (width * height * 4)
            body = np.empty((count, height, width, 4), np.uint8)
            body[...] = color
            body[:, 0, 0] = (seq % 256, 0, 0, 255)
            try:
                request.write(seq, body.tobytes())
            except Rejected:
                return

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    return thread


def test_real_render_places_the_frames_the_app_sent(tmp_path: Path) -> None:
    ffmpeg = _real_ffmpeg()
    sound = tmp_path / "sound.wav"
    _wav(sound)
    request = _request("1280x720", duration=1.0)
    sender = _feed(request, (250, 10, 10, 255))
    output = tmp_path / "out.mp4"
    video.render(None, sound, output, ffmpeg, live=request)
    sender.join(5)
    probe = subprocess.run(
        [str(ffmpeg), "-v", "error", "-i", str(output), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        capture_output=True,
        check=True,
    ).stdout
    count = len(probe) // (1280 * 720 * 3)
    assert count == 30
    first = np.frombuffer(probe[: 1280 * 720 * 3], np.uint8).reshape(720, 1280, 3).astype(int)
    assert first[448 + 130, 40 + 130][0] > 200 and first[448 + 130, 40 + 130][1] < 60
    assert (abs(first[300, 640] - [0x10, 0x14, 0x18]) <= 6).all()


def test_cancelling_a_live_render_stops_ffmpeg_and_leaves_nothing(tmp_path: Path) -> None:
    from thebooth.progress import JobCancelled, NullProgress

    ffmpeg = _real_ffmpeg()
    sound = tmp_path / "sound.wav"
    _wav(sound)
    request = _request("1280x720", duration=1.0)

    class Cancel(NullProgress):
        def check_cancelled(self) -> None:
            if request.summary()["next"] >= 8:
                raise JobCancelled()

    sender = _feed(request, (0, 0, 0, 0))
    output = tmp_path / "out" / "out.mp4"
    with pytest.raises(JobCancelled):
        video.render(None, sound, output, ffmpeg, live=request, progress=Cancel())
    sender.join(5)
    assert not sender.is_alive()
    with pytest.raises(Rejected):
        request.write(3, _batch(request, 3))
    assert list(output.parent.iterdir()) == []


@pytest.fixture
def exporting(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[tuple[Any, str]]:
    ffmpeg = _real_ffmpeg()
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: ffmpeg)
    monkeypatch.setattr(tools, "check_ass", lambda _ffmpeg: None)
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    (tmp_path / "out").mkdir()
    with song_client(tmp_path) as client:
        yield client, song.id


def _export(client: Any, song_id: str, tmp_path: Path, **values: Any) -> str:
    body = {
        "formats": ["mp4"],
        "variants": [{"key": 2}],
        "output_dir": str(tmp_path / "out"),
        "lyrics": False,
        "square_view": "radar",
        "wide_view": "off",
        "resolution": "1280x720",
        **values,
    }
    response = client.post(f"/songs/{song_id}/export", headers=HEADERS, json=body)
    assert response.status_code == 202, response.text
    return str(response.json()["job_id"])


def _open_request(client: Any) -> dict[str, Any]:
    deadline = time.monotonic() + 30
    version = -1
    while time.monotonic() < deadline:
        waited = client.get(f"/visualizer/requests?after={version}", headers=HEADERS).json()
        if waited["requests"]:
            return dict(waited["requests"][0])
        version = waited["version"]
    raise AssertionError("요청이 열리지 않았습니다")


def _finished(client: Any, job_id: str) -> dict[str, Any]:
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        snapshot = client.get(f"/jobs/{job_id}", headers=HEADERS).json()
        if snapshot["status"] in ("done", "failed", "cancelled"):
            return dict(snapshot)
        time.sleep(0.05)
    raise AssertionError("작업이 끝나지 않았습니다")


def test_export_asks_the_app_for_the_layer_and_writes_the_video(
    exporting: tuple[Any, str], tmp_path: Path
) -> None:
    client, song_id = exporting
    assert client.get("/visualizer/requests?after=-1").status_code == 401
    job_id = _export(client, song_id, tmp_path)
    opened = _open_request(client)
    spec = client.get(f"/visualizer/requests/{opened['id']}", headers=HEADERS).json()
    saved = client.get(f"/songs/{song_id}/notes", headers=HEADERS).json()["notes"]
    assert [note[2] for note in spec["notes"]] == [note[2] + 2 for note in saved]
    assert spec["levels"] and spec["layer"]["width"] == 260 and spec["frames"] == opened["frames"]
    width, height = spec["layer"]["width"], spec["layer"]["height"]
    bad = client.post(
        f"/visualizer/requests/{opened['id']}/frames?seq=0", headers=HEADERS, content=b"x"
    )
    assert bad.status_code == 400
    batches = -(-spec["frames"] // spec["batch"])
    for seq in range(batches):
        count = min(spec["batch"], spec["frames"] - seq * spec["batch"])
        body = np.full((count, height, width, 4), (250, 10, 10, 255), np.uint8).tobytes()
        sent = client.post(
            f"/visualizer/requests/{opened['id']}/frames?seq={seq}", headers=HEADERS, content=body
        )
        assert sent.status_code == 200, sent.text
    snapshot = _finished(client, job_id)
    assert snapshot["status"] == "done", snapshot
    mp4 = Path(snapshot["result"]["variants"][0]["paths"]["mp4"])
    ffmpeg = tools.ffmpeg_path(Path())
    probe = subprocess.run(
        [str(ffmpeg), "-v", "error", "-i", str(mp4), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        capture_output=True,
        check=True,
    ).stdout
    # 영상 프레임 수는 오디오 길이를 따르고, 레이어는 그보다 많거나 같다(eof_action=pass).
    assert spec["frames"] - 1 <= len(probe) // (1280 * 720 * 3) <= spec["frames"]
    first = np.frombuffer(probe[: 1280 * 720 * 3], np.uint8).reshape(720, 1280, 3).astype(int)
    assert first[578, 170][0] > 200
    assert client.get(f"/visualizer/requests/{opened['id']}", headers=HEADERS).status_code == 409
    assert not list((tmp_path / "cache" / "exports").glob(".thebooth-export-*"))


def test_the_app_reporting_a_failure_fails_the_export(
    exporting: tuple[Any, str], tmp_path: Path
) -> None:
    client, song_id = exporting
    job_id = _export(client, song_id, tmp_path)
    opened = _open_request(client)
    failed = client.post(
        f"/visualizer/requests/{opened['id']}/fail",
        headers=HEADERS,
        json={"message": "글꼴을 불러오지 못했습니다."},
    )
    assert failed.status_code == 200
    snapshot = _finished(client, job_id)
    assert snapshot["status"] == "failed"
    assert (
        snapshot["error"] == "실패: 비주얼라이저를 그리지 못했습니다: 글꼴을 불러오지 못했습니다."
    )
    assert not list((tmp_path / "out").glob("*.mp4"))
    assert not list((tmp_path / "cache" / "exports").glob(".thebooth-export-*"))


def test_cancelling_the_export_refuses_further_frames(
    exporting: tuple[Any, str], tmp_path: Path
) -> None:
    client, song_id = exporting
    job_id = _export(client, song_id, tmp_path)
    opened = _open_request(client)
    spec = client.get(f"/visualizer/requests/{opened['id']}", headers=HEADERS).json()
    size = spec["batch"] * spec["layer"]["width"] * spec["layer"]["height"] * 4
    first = client.post(
        f"/visualizer/requests/{opened['id']}/frames?seq=0", headers=HEADERS, content=bytes(size)
    )
    assert first.status_code == 200
    assert client.post(f"/jobs/{job_id}/cancel", headers=HEADERS).status_code == 202
    assert _finished(client, job_id)["status"] == "cancelled"
    late = client.post(
        f"/visualizer/requests/{opened['id']}/frames?seq=1", headers=HEADERS, content=bytes(size)
    )
    assert late.status_code == 409
    assert not list((tmp_path / "out").glob("*.mp4"))
    assert not list((tmp_path / "cache" / "exports").glob(".thebooth-export-*"))


def test_mixed_styles_keep_drawing_the_layer_in_python(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    (tmp_path / "ffmpeg").write_bytes(b"ffmpeg")
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: tmp_path / "ffmpeg")
    monkeypatch.setattr(tools, "check_ass", lambda _ffmpeg: None)
    seen: list[tuple[Any, Any]] = []

    def render_video(*_args: Any, overlay: Any = None, live: Any = None, **_values: Any) -> None:
        seen.append((overlay, live))
        _args[2].write_bytes(b"video")

    monkeypatch.setattr(pipeline, "render_video", render_video)
    requests = FrameRequests()
    for square, wide in (("radar", "heat"), ("graph", None), ("radar", None)):
        settings = options(
            tmp_path,
            formats=["mp4"],
            lyrics=False,
            square_view=square or "off",
            wide_view=wide or "off",
        )
        prepared = lib.prepare_export(song.id, settings)
        lib.export(song.id, settings, prepared, live_frames=requests)
    (mixed_overlay, mixed_live), (graph_overlay, graph_live), (radar_overlay, radar_live) = seen
    assert mixed_overlay is not None and mixed_live is None
    assert graph_overlay is not None and graph_live is None
    assert radar_overlay is None and isinstance(radar_live, FrameRequest)
    assert requests.wait(-1, timeout=0)["requests"] == []
