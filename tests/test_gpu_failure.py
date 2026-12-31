"""그래픽카드 오류를 가려내 작업 실패 내용까지 싣는지 확인한다. 오류와 기기 정보는 흉내 낸다."""

import json
import os
import subprocess
import sys
import types
from collections.abc import Callable
from pathlib import Path
from types import SimpleNamespace
from typing import Any, NoReturn

import pytest
import torch
from typer.testing import CliRunner

from tests.test_align_restart import LINES as LONG_LINES
from tests.test_align_restart import collapse, good
from tests.test_align_restart import run as align_with
from tests.test_align_vocals import LINES, Run, rows
from tests.test_guide_pipeline import FakePitch
from tests.test_jobs import wait_for as wait_job
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import song_client
from thebooth import align, cli, devices, gpu_failure, lyric_alignment, pipeline, song_make
from thebooth.jobs import JobQueue
from thebooth.progress import Progress

PRIVATE = "비공개 내용"
CARD = {"name": "NVIDIA GeForce GTX 1060", "memory_bytes": 6 << 30, "driver": "591.44"}


def accelerator(code: int, text: str = f"CUDA error: {PRIVATE}") -> RuntimeError:
    exc = torch.AcceleratorError(text)
    exc.error_code = code  # type: ignore[attr-defined]
    return exc


@pytest.fixture
def card(monkeypatch: pytest.MonkeyPatch) -> list[list[str]]:
    """NVIDIA 그래픽카드가 있는 PC를 흉내 낸다. 부른 외부 명령을 돌려준다."""
    commands: list[list[str]] = []

    def run(command: list[str], **options: Any) -> subprocess.CompletedProcess[bytes]:
        commands.append(command)
        assert options["timeout"] <= 5 and options["stdin"] == subprocess.DEVNULL
        return subprocess.CompletedProcess(command, 0, b"591.44\r\n591.44\r\n")

    found = SimpleNamespace(name=CARD["name"], total_memory=CARD["memory_bytes"])
    monkeypatch.setattr(torch.cuda, "is_available", lambda: True)
    monkeypatch.setattr(torch.cuda, "get_device_properties", lambda _device: found)
    monkeypatch.setattr(subprocess, "run", run)
    return commands


@pytest.mark.parametrize(
    ("exc", "cause", "code"),
    [
        (accelerator(209), "unsupported", 209),
        (accelerator(2), "memory", 2),
        (torch.OutOfMemoryError(PRIVATE), "memory", None),
        (RuntimeError("CUDA error: CUBLAS_STATUS_ALLOC_FAILED when calling `x`"), "memory", None),
        (RuntimeError("cusolver error: CUSOLVER_STATUS_ALLOC_FAILED, when"), "memory", None),
        (RuntimeError("cuFFT error: CUFFT_ALLOC_FAILED"), "memory", None),
        (accelerator(719), "other", 719),
        (torch.cuda.DeferredCudaCallError(PRIVATE), "other", None),
        (RuntimeError("CUDA error: CUBLAS_STATUS_INTERNAL_ERROR when calling `x`"), "other", None),
        (RuntimeError("CUDA driver error: unknown error"), "other", None),
        (RuntimeError("CUDA NVRTC error: x"), "other", None),
        (RuntimeError("cuDNN error: CUDNN_STATUS_ALLOC_FAILED"), "other", None),
        (RuntimeError("cuDNN Frontend error: x"), "other", None),
        (
            RuntimeError("FIND was unable to find an engine to execute this computation"),
            "other",
            None,
        ),
        (
            RuntimeError("GET was unable to find an engine to execute this computation"),
            "other",
            None,
        ),
        (RuntimeError("cusolver error: x"), "other", None),
        (RuntimeError("cuFFT error: CUFFT_INTERNAL_ERROR"), "other", None),
        (RuntimeError("Found no NVIDIA driver on your system. Please"), "other", None),
        (RuntimeError("The NVIDIA driver on your system is too old (found"), "other", None),
        (RuntimeError("No CUDA GPUs are available"), "other", None),
        (RuntimeError("CUDA driver initialization failed, you might"), "other", None),
        (RuntimeError("CUDA unknown error - this may be"), "other", None),
        (RuntimeError("Unexpected error from cudaGetDeviceCount(). Did"), "other", None),
    ],
)
def test_cause_code_and_card(
    card: list[list[str]], exc: Exception, cause: str, code: int | None
) -> None:
    assert gpu_failure.describe(exc) == {
        "kind": "gpu",
        "cause": cause,
        "code": code,
        "restart": cause == "other",
        **CARD,
    }
    assert [command[0] for command in card] == ["nvidia-smi"]


@pytest.mark.parametrize(
    "exc",
    [
        RuntimeError(PRIVATE),
        RuntimeError("앞에 다른 말이 있는 CUDA error: x"),
        ValueError("CUDA error: x"),
        MemoryError(),
    ],
)
def test_other_errors_are_not_gpu_errors(card: list[list[str]], exc: Exception) -> None:
    assert gpu_failure.describe(exc) is None and not gpu_failure.is_gpu_error(exc)
    assert card == []


@pytest.mark.parametrize("exc", [accelerator(1, "index 9 is out"), torch.OutOfMemoryError("mps")])
def test_mac_accelerator_errors_are_not_gpu_errors(
    monkeypatch: pytest.MonkeyPatch, exc: Exception
) -> None:
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    assert gpu_failure.describe(exc) is None


def _raise(exc: BaseException) -> Callable[..., NoReturn]:
    def fail(*_args: object, **_kwargs: object) -> NoReturn:
        raise exc

    return fail


@pytest.mark.parametrize(
    "smi",
    [
        _raise(FileNotFoundError()),
        _raise(subprocess.TimeoutExpired("nvidia-smi", 3)),
        _raise(subprocess.CalledProcessError(9, "nvidia-smi")),
        lambda command, **_options: subprocess.CompletedProcess(command, 0, b"NVIDIA-SMI failed"),
    ],
)
def test_failed_lookups_keep_the_cause(
    card: list[list[str]], monkeypatch: pytest.MonkeyPatch, smi: Callable[..., Any]
) -> None:
    monkeypatch.setattr(subprocess, "run", smi)
    found = gpu_failure.describe(accelerator(209))
    assert found is not None
    assert (found["cause"], found["name"], found["driver"]) == ("unsupported", CARD["name"], None)
    monkeypatch.setattr(torch.cuda, "get_device_properties", _raise(accelerator(719)))
    found = gpu_failure.describe(accelerator(209))
    assert found is not None and (found["cause"], found["code"]) == ("unsupported", 209)
    assert (found["name"], found["memory_bytes"], found["driver"]) == (None, None, None)


def test_job_reports_the_gpu_failure_without_the_message(
    card: list[list[str]], monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("THEBOOTH_ERROR_LINES", "1")
    queue = JobQueue()

    def fail(_progress: Progress) -> None:
        raise accelerator(719)

    try:
        job = queue.submit("make", fail)
        snapshot = wait_job(queue, job, "failed")
        events = queue.events_after(job, 0)
    finally:
        queue.shutdown()
    assert snapshot["error"] == "실패: 그래픽카드 오류로 처리하지 못했어요."
    assert snapshot["detail"] == {
        "kind": "gpu",
        "cause": "other",
        "code": 719,
        "restart": True,
        **CARD,
    }
    log = capsys.readouterr().err
    assert PRIVATE not in repr(events) and PRIVATE not in log
    line = next(row for row in log.splitlines() if row.startswith("THEBOOTH_ERROR "))
    report = json.loads(line.removeprefix("THEBOOTH_ERROR "))
    assert (report["kind"], report["code"]) == ("AcceleratorError", None)
    assert set(report) == {"level", "kind", "code", "frames", "gpu"}
    assert report["gpu"] == {"code": 719, **CARD}
    rest = log.replace(line, "")
    assert "GeForce" not in rest and "591.44" not in rest


def test_other_errors_are_reported_without_the_card(
    card: list[list[str]], monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("THEBOOTH_ERROR_LINES", "1")
    queue = JobQueue()

    def fail(_progress: Progress) -> None:
        raise RuntimeError(PRIVATE)

    try:
        wait_job(queue, queue.submit("make", fail), "failed")
    finally:
        queue.shutdown()
    log = capsys.readouterr().err
    line = next(row for row in log.splitlines() if row.startswith("THEBOOTH_ERROR "))
    assert set(json.loads(line.removeprefix("THEBOOTH_ERROR "))) == {
        "level",
        "kind",
        "code",
        "frames",
    }
    assert card == []


def _whisper(
    monkeypatch: pytest.MonkeyPatch, *, load: Exception | None = None, run: Exception | None = None
) -> list[str]:
    """가짜 정렬 모델. 모델을 올린 장치를 돌려준다."""
    loaded: list[str] = []

    class Model:
        def set_alignment_heads(self, _heads: bytes) -> None:
            pass

        def to(self, _device: str) -> "Model":
            return self

        def align(self, *_args: object, **_kwargs: object) -> object:
            assert run is not None
            raise run

    def load_model(_path: str, *, device: str) -> Model:
        loaded.append(device)
        if load is not None:
            raise load
        return Model()

    stable, whisper = types.ModuleType("stable_whisper"), types.ModuleType("whisper")
    stable.load_model = load_model  # type: ignore[attr-defined]
    whisper._ALIGNMENT_HEADS = {"large-v3": b"heads"}  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "stable_whisper", stable)
    monkeypatch.setitem(sys.modules, "whisper", whisper)
    return loaded


@pytest.mark.parametrize("stage", ["separate", "pitch", "align_load", "align_run"])
def test_every_model_stage_reaches_the_job_detail(
    card: list[list[str]],
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    stage: str,
) -> None:
    fakes: dict[str, Any] = {
        "separator_factory": FakeSeparator().factory,
        "pitch_factory": FakePitch().factory,
        "aligner_factory": lambda: align.aligner_for(tmp_path, checkpoint=tmp_path / "model.pt"),
    }
    broken = accelerator(209)
    if stage == "separate":
        fakes["separator_factory"] = lambda: (_raise(broken), "cuda")
    elif stage == "pitch":
        fakes["pitch_factory"] = lambda: (_raise(broken), "cuda")
    else:
        _whisper(monkeypatch, **{stage.removeprefix("align_"): broken})
    with song_client(tmp_path, **fakes) as client:
        source = {"source_path": str(_song(tmp_path))}
        song_id = client.post("/songs", headers=HEADERS, json=source).json()["id"]
        lyric = {
            "text": "가\n나",
            "language": "ko",
            "ruby": False,
            "format": "lines",
            "blocks": [{"ruby": []}] * 2,
        }
        path = f"/songs/{song_id}/lyrics/editor"
        assert client.put(path, headers=HEADERS, json=lyric).status_code == 200
        job_id = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        snapshot = wait_for(client, job_id, "failed")
        events = client.get(f"/jobs/{job_id}/events", headers=HEADERS).text
    assert snapshot["error"] == gpu_failure.MESSAGE
    assert (snapshot["detail"]["kind"], snapshot["detail"]["cause"]) == ("gpu", "unsupported")
    assert snapshot["stage"] == stage.split("_")[0]
    assert PRIVATE not in json.dumps(snapshot, ensure_ascii=False) + events
    assert PRIVATE not in capsys.readouterr().err


def test_gpu_error_in_restart_keeps_a_usable_result(card: list[list[str]], tmp_path: Path) -> None:
    first = collapse(good(LONG_LINES), 5, 7)
    _, report, calls = align_with(tmp_path, [first, accelerator(719)])
    assert len(calls) == 2 and report.result == "partial"


def test_gpu_error_in_restart_wins_over_a_failed_result(
    card: list[list[str]], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    judge = lyric_alignment._judge_alignment

    def failing(*args: Any, **options: Any) -> Any:
        aligned, report = judge(*args, **options)
        report.result = "failure"
        return aligned, report

    monkeypatch.setattr(lyric_alignment, "_judge_alignment", failing)
    with pytest.raises(torch.AcceleratorError):
        align_with(tmp_path, [collapse(good(LONG_LINES), 5, 7), accelerator(719)])


def test_gpu_error_with_other_vocals_keeps_the_first_result(
    card: list[list[str]], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(lyric_alignment, "MAX_RESTARTS", 0)
    run = Run(tmp_path, song_make.KARAOKE_MODEL, [rows(LINES, 1), accelerator(719)])
    assert run.make()["report"]["failed_blocks"] == [2, 3, 4]
    assert len(run.sounds) == 2


def test_gpu_error_with_other_vocals_is_raised_without_a_first_result(
    card: list[list[str]], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(lyric_alignment, "MAX_RESTARTS", 0)
    run = Run(tmp_path, song_make.KARAOKE_MODEL, [rows(LINES, 0), accelerator(719)])
    with pytest.raises(torch.AcceleratorError):
        run.make()
    assert len(run.sounds) == 2


def test_gpu_error_is_not_recorded_as_an_alignment_failure(
    card: list[list[str]], tmp_path: Path
) -> None:
    run = Run(tmp_path, "htdemucs", [accelerator(209)])
    with pytest.raises(torch.AcceleratorError):
        run.make()
    assert run.lib.detail(run.lib.read(run.song_id))["last_alignment_result"] is None


@pytest.mark.parametrize(
    ("chosen", "cuda", "mps", "device", "align_device"),
    [
        ("cpu", True, False, "cpu", "cpu"),
        ("cpu", False, True, "cpu", "cpu"),
        ("", True, False, "cuda", "cuda"),
        ("gpu", True, False, "cuda", "cuda"),
        (None, True, False, "cuda", "cuda"),
        (None, False, True, "mps", "cpu"),
        (None, False, False, "cpu", "cpu"),
    ],
)
def test_device_choice(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    chosen: str | None,
    cuda: bool,
    mps: bool,
    device: str,
    align_device: str,
) -> None:
    if chosen is None:
        monkeypatch.delenv("THEBOOTH_DEVICE", raising=False)
    else:
        monkeypatch.setenv("THEBOOTH_DEVICE", chosen)
    monkeypatch.setattr(torch.cuda, "is_available", lambda: cuda)
    monkeypatch.setattr(torch.backends.mps, "is_available", lambda: mps)
    loaded = _whisper(monkeypatch)
    assert devices.select_device() == device
    _, used = align.aligner_for(tmp_path, checkpoint=tmp_path / "model.pt")
    assert used == align_device and loaded == [align_device]


@pytest.mark.parametrize(("chosen", "visible"), [("cpu", "-1"), ("", "0")])
def test_cpu_choice_hides_the_gpu_from_libraries(chosen: str, visible: str) -> None:
    code = "import os, thebooth.devices; print(os.environ['CUDA_VISIBLE_DEVICES'])"
    result = subprocess.run(
        [sys.executable, "-c", code],
        env={**os.environ, "THEBOOTH_DEVICE": chosen, "CUDA_VISIBLE_DEVICES": "0"},
        capture_output=True,
        text=True,
        check=True,
    )
    assert result.stdout.strip() == visible


def test_cli_prints_one_line_for_a_gpu_error(
    card: list[list[str]], monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(pipeline, "validate_make", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(pipeline, "make", _raise(accelerator(209)))
    command = ["make", str(_song(tmp_path)), "-o", str(tmp_path / "out.mp3")]
    result = CliRunner().invoke(cli.app, command)
    assert result.exit_code == 1 and result.output.strip() == gpu_failure.MESSAGE
