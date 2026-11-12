"""진행·취소는 가짜 모델과 프로세스, 로컬 HTTP 파일로 검증한다."""

import hashlib
import os
import subprocess
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tests.conftest import FileServer
from tests.fake_ffmpeg import FakeProcess
from tests.test_roformer import ScaleModel
from thebooth import models, roformer, video
from thebooth.progress import JobCancelled, NullProgress


class RecordingProgress(NullProgress):
    def __init__(self, cancel_after: int | None = None) -> None:
        self.stages: list[tuple[str, int | None]] = []
        self.values: list[int] = []
        self.cancel_after = cancel_after
        self.cancelled = False

    def stage(self, name: str, total: int | None = None) -> None:
        self.stages.append((name, total))

    def advance(self, done: int) -> None:
        self.values.append(done)
        if self.cancel_after is not None and done >= self.cancel_after:
            self.cancelled = True

    def check_cancelled(self) -> None:
        if self.cancelled:
            raise JobCancelled()


def test_roformer_reports_each_chunk_and_can_cancel() -> None:
    mix = np.ones((2, 48), dtype=np.float32)
    reporter = RecordingProgress()
    roformer.demix(
        mix,
        ScaleModel([0.5]),
        num_stems=1,
        chunk_size=16,
        num_overlap=2,
        device="cpu",
        progress=reporter,
    )
    assert reporter.stages == [("separate", len(reporter.values))]
    assert reporter.values == list(range(1, len(reporter.values) + 1))
    reporter = RecordingProgress(cancel_after=1)
    model = ScaleModel([0.5])
    with pytest.raises(JobCancelled):
        roformer.demix(
            mix, model, num_stems=1, chunk_size=16, num_overlap=2, device="cpu", progress=reporter
        )
    assert len(model.inputs) == 1


def test_cancelled_download_keeps_part_and_resumes(file_server: FileServer, tmp_path: Path) -> None:
    payload = bytes(range(256)) * 12_288
    file_server.files["weights"] = payload
    file = models.ModelFile(
        "weights", file_server.url("weights"), len(payload), hashlib.sha256(payload).hexdigest()
    )
    dest = tmp_path / "weights"
    reporter = RecordingProgress(cancel_after=models.CHUNK_SIZE)
    with pytest.raises(JobCancelled):
        models.download_file(file, dest, progress=reporter)
    part = tmp_path / "weights.part"
    size = part.stat().st_size
    assert 0 < size < len(payload) and not dest.exists()
    models.download_file(file, dest, progress=RecordingProgress())
    assert dest.read_bytes() == payload
    assert file_server.range_headers[-1] == f"bytes={size}-"
    assert not part.exists()


def test_render_parses_progress_and_falls_back_when_invalid(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    ass = tmp_path / "a.ass"
    ass.write_text("[Script Info]\n", encoding="utf-8")
    command: list[str] = []

    def popen(args: list[str], **kwargs: Any) -> FakeProcess:
        command.extend(args)
        return FakeProcess(
            args, stderr=kwargs["stderr"], progress="out_time_us=250000\nout_time_us=bad\n"
        )

    monkeypatch.setattr(subprocess, "Popen", popen)
    monkeypatch.setattr(video, "_audio_duration", lambda _audio, **_kwargs: 1.0)
    reporter = RecordingProgress()
    video.render(
        ass,
        tmp_path / "audio.mp3",
        tmp_path / "out.mp4",
        tmp_path / "ffmpeg",
        progress=reporter,
    )
    assert command[command.index("-progress") + 1] == "pipe:1"
    assert reporter.stages == [("render", None), ("render", 1_000_000), ("render", None)]
    assert reporter.values == [250_000]


def test_render_cancel_terminates_and_cleans_temporary_file(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    ass = tmp_path / "a.ass"
    ass.write_text("[Script Info]\n", encoding="utf-8")
    out = tmp_path / "out.mp4"
    out.write_bytes(b"previous")
    processes: list[FakeProcess] = []

    def popen(args: list[str], **kwargs: Any) -> FakeProcess:
        proc = FakeProcess(
            args, stderr=kwargs["stderr"], progress="out_time_us=250000\n", returncode=None
        )
        processes.append(proc)
        return proc

    monkeypatch.setattr(subprocess, "Popen", popen)
    monkeypatch.setattr(video, "_audio_duration", lambda _audio, **_kwargs: 1.0)
    reporter = RecordingProgress(cancel_after=1)
    with pytest.raises(JobCancelled):
        video.render(ass, tmp_path / "audio.mp3", out, tmp_path / "ffmpeg", progress=reporter)
    assert processes[0].terminated
    assert out.read_bytes() == b"previous"
    assert sorted(path.name for path in tmp_path.iterdir()) == ["a.ass", "out.mp4"]


@pytest.mark.parametrize(
    "ignore_term",
    [
        False,
        pytest.param(
            True,
            marks=pytest.mark.skipif(
                os.name == "nt", reason="Windows는 SIGTERM 무시를 지원하지 않습니다"
            ),
        ),
    ],
)
def test_real_subprocess_render_cancel(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, ignore_term: bool
) -> None:
    import sys

    script = tmp_path / "ffmpeg_fake.py"
    script.write_text(
        "import signal, sys, time\n"
        "from pathlib import Path\n"
        "if sys.argv[2] == 'ignore':\n"
        "    signal.signal(signal.SIGTERM, signal.SIG_IGN)\n"
        "Path(sys.argv[1]).write_bytes(b'partial')\n"
        "print('out_time_us=500000', flush=True)\n"
        "time.sleep(30)\n",
        encoding="utf-8",
    )
    ass = tmp_path / "a.ass"
    ass.write_text("[Script Info]\n", encoding="utf-8")
    output = tmp_path / "out.mp4"
    output.write_bytes(b"previous")
    real_popen = subprocess.Popen
    processes: list[subprocess.Popen[str]] = []
    actions: list[str] = []

    def popen(args: list[str], **kwargs: Any) -> subprocess.Popen[str]:
        process = real_popen(
            [sys.executable, "-u", str(script), args[-1], "ignore" if ignore_term else "normal"],
            **kwargs,
        )
        processes.append(process)
        real_terminate, real_wait, real_kill = process.terminate, process.wait, process.kill

        def terminate() -> None:
            actions.append("terminate")
            real_terminate()

        def wait(timeout: float | None = None) -> int:
            actions.append("wait")
            return real_wait(timeout=timeout)

        def kill() -> None:
            actions.append("kill")
            real_kill()

        monkeypatch.setattr(process, "terminate", terminate)
        monkeypatch.setattr(process, "wait", wait)
        monkeypatch.setattr(process, "kill", kill)
        return process

    monkeypatch.setattr(subprocess, "Popen", popen)
    monkeypatch.setattr(video, "TERMINATE_TIMEOUT", 0.15)
    monkeypatch.setattr(video, "_audio_duration", lambda _audio, **_kwargs: 1.0)
    with pytest.raises(JobCancelled):
        video.render(
            ass,
            tmp_path / "input.mp3",
            output,
            tmp_path / "fake",
            progress=RecordingProgress(cancel_after=1),
        )
    assert processes[0].poll() is not None
    assert actions[:2] == ["terminate", "wait"]
    if ignore_term:
        assert actions == ["terminate", "wait", "kill", "wait"]
    else:
        assert "kill" not in actions
    assert output.read_bytes() == b"previous"
    assert {path.name for path in tmp_path.iterdir()} == {"ffmpeg_fake.py", "a.ass", "out.mp4"}


def test_demucs_tqdm_is_enabled_only_for_console_progress(monkeypatch: pytest.MonkeyPatch) -> None:
    import torch

    from thebooth import separate
    from thebooth.progress import ConsoleProgress

    modes: list[bool] = []

    class Model:
        sources = ["vocals", "other"]

    def apply(_model: Any, mix: Any, *, device: str, progress: bool) -> Any:
        modes.append(progress)
        return torch.stack((mix, mix), dim=1)

    monkeypatch.setattr(separate, "apply_model", apply)
    mix = np.ones((2, 32), dtype=np.float32)
    model = Model()
    separate.separate(mix, model, "cpu", progress=ConsoleProgress())  # type: ignore[arg-type]
    separate.separate(mix, model, "cpu", progress=RecordingProgress())  # type: ignore[arg-type]
    assert modes == [True, False]
