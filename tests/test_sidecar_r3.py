"""사이드카의 프로세스 격리와 결과·작업 기록 보존 검증."""

import hashlib
import io
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from tests.conftest import FileServer
from tests.fake_ffmpeg import FakeProcess
from tests.flat_options import make_options
from thebooth import cli, models, paths, server, tools, video
from thebooth.progress import JobCancelled, NullProgress
from thebooth.server import parent_watch


class FlagProgress(NullProgress):
    def __init__(self) -> None:
        self.cancelled = False

    def check_cancelled(self) -> None:
        if self.cancelled:
            raise JobCancelled()


def test_ffmpeg_process_has_no_stdin_or_token(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("THEBOOTH_TOKEN", "test-token")
    monkeypatch.setenv("thebooth_token", "test-token-lower")
    monkeypatch.setenv("THEBOOTH_TEST_KEEP", "kept")
    ass = tmp_path / "subtitle.ass"
    ass.write_text("[Script Info]\n", encoding="utf-8")
    captured: list[list[str]] = []

    def popen(args: list[str], **kwargs: Any) -> FakeProcess:
        captured.append(args)
        assert kwargs["stdin"] == subprocess.DEVNULL
        assert not any(key.upper() == "THEBOOTH_TOKEN" for key in kwargs["env"])
        assert kwargs["env"]["THEBOOTH_TEST_KEEP"] == "kept"
        return FakeProcess(args, stderr=kwargs["stderr"])

    monkeypatch.setattr(subprocess, "Popen", popen)
    monkeypatch.setattr(video, "audio_duration", lambda _audio, **_kwargs: 1.0)
    video.render(ass, tmp_path / "sound.mp3", tmp_path / "result.mp4", tmp_path / "ffmpeg")
    assert "-nostdin" in captured[0]

    def run(args: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
        assert "-nostdin" in args
        assert kwargs["stdin"] == subprocess.DEVNULL
        assert not any(key.upper() == "THEBOOTH_TOKEN" for key in kwargs["env"])
        assert kwargs["env"]["THEBOOTH_TEST_KEEP"] == "kept"
        return subprocess.CompletedProcess(args, 0, " ... ass V->V Render ASS\n", "")

    monkeypatch.setattr(subprocess, "run", run)
    tools.check_ass(tmp_path / "ffmpeg")


def test_windows_ffmpeg_creation_flags(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    executable = tmp_path / "ffmpeg"
    work = str(tmp_path)
    calls: list[int] = []

    class Process:
        stdout = io.StringIO("")
        returncode = 0

        def poll(self) -> int:
            return 0

    def popen(_args: list[str], **kwargs: Any) -> Process:
        calls.append(kwargs["creationflags"])
        return Process()

    def run(args: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
        calls.append(kwargs["creationflags"])
        return subprocess.CompletedProcess(args, 0, " ... ass V->V Render ASS\n", "")

    # os.name은 전역이라 Path를 미리 만들고 Windows 분기만 짧게 확인한다.
    with monkeypatch.context() as patch:
        patch.setattr(os, "name", "nt")
        patch.setattr(subprocess, "CREATE_NO_WINDOW", 0x08000000, raising=False)
        patch.setattr(subprocess, "Popen", popen)
        patch.setattr(subprocess, "run", run)
        video._run_ffmpeg(["ffmpeg"], work, NullProgress(), None)
        tools.check_ass(executable)
    assert calls == [0x08000000, 0x08000000]


def test_cli_pull_progress_is_stdout(
    monkeypatch: pytest.MonkeyPatch, file_server: FileServer, tmp_path: Path
) -> None:
    payload = b"synthetic model" * 100
    file_server.files["weights"] = payload
    file = models.ModelFile(
        "weights", file_server.url("weights"), len(payload), hashlib.sha256(payload).hexdigest()
    )
    spec = models.ModelSpec("synthetic", "test", "test", "test", "MIT", (file,))
    monkeypatch.setattr(models, "get_spec", lambda _id: spec)
    monkeypatch.setattr(paths, "models_dir", lambda: tmp_path / "models")
    result = CliRunner().invoke(cli.app, ["models", "pull", "synthetic"])
    assert result.exit_code == 0
    assert "받는 중: weights" in result.stdout and "100%" in result.stdout
    assert "받는 중" not in result.stderr and "100%" not in result.stderr


@pytest.mark.parametrize("missing", ["none", "fileno", "attribute", "runtime", "invalid"])
def test_parent_watch_without_stdin_warns_and_continues(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], missing: str
) -> None:
    class BadInput:
        def fileno(self) -> int:
            raise ValueError("unused")

    class RuntimeInput:
        def fileno(self) -> int:
            raise RuntimeError("unused")

    class InvalidInput:
        def fileno(self) -> Any:
            return None

    inputs: dict[str, object] = {
        "none": None,
        "fileno": BadInput(),
        "attribute": object(),
        "runtime": RuntimeInput(),
        "invalid": InvalidInput(),
    }
    monkeypatch.setattr(sys, "stdin", inputs[missing])
    notified: list[bool] = []
    server.watch_parent(lambda: notified.append(True))
    assert notified == []
    assert capsys.readouterr().err == "부모 감시 비활성\n"


def test_pitch_cancel_after_compute_saves_and_reuses_cache(tmp_path: Path) -> None:
    from tests.test_guide_pipeline import FakePitch
    from tests.test_pipeline import FakeSeparator, _song
    from thebooth import audio, pipeline, pitch
    from thebooth.progress import JobCancelled

    song = _song(tmp_path)
    reporter = FlagProgress()
    separator, extractor = FakeSeparator(), FakePitch()

    def factory() -> tuple[pitch.PitchExtractor, str]:
        run, device = extractor.factory()

        def extract(vocals: audio.Audio) -> pitch.F0Track:
            track = run(vocals)
            reporter.cancelled = True
            return track

        return extract, device

    roots: dict[str, Any] = {"models_root": tmp_path / "models", "cache_root": tmp_path / "cache"}
    options: dict[str, Any] = {
        "separator_factory": separator.factory,
        "pitch_factory": factory,
        "guide": True,
    }
    with pytest.raises(JobCancelled):
        pipeline.make(
            song, tmp_path / "one.mp3", 0, make_options(**options), progress=reporter, **roots
        )
    result = pipeline.make(song, tmp_path / "two.mp3", 0, make_options(**options), **roots)
    assert result.note_cache_hit and extractor.calls == 1
    assert result.cache_hit and separator.calls == 1


def test_align_cancel_after_compute_saves_and_reuses_cache(tmp_path: Path) -> None:
    from tests.test_lyrics_pipeline import FakeAligner
    from tests.test_pipeline import FakeSeparator, _song
    from thebooth import align, audio, pipeline
    from thebooth.progress import JobCancelled

    song = _song(tmp_path)
    lyric = tmp_path / "lyrics.txt"
    lyric.write_text("synthetic\n", encoding="utf-8")
    reporter = FlagProgress()
    separator, aligner = FakeSeparator(), FakeAligner()

    def factory() -> tuple[align.Aligner, str]:
        run, device = aligner.factory()

        def align_once(vocals: audio.Audio, lines: list[str], language: str) -> align.Alignment:
            result = run(vocals, lines, language)
            reporter.cancelled = True
            return result

        return align_once, device

    def render(_ass: Path, _audio: Path, out: Path) -> None:
        out.write_bytes(b"synthetic video")

    roots: dict[str, Any] = {"models_root": tmp_path / "models", "cache_root": tmp_path / "cache"}
    options: dict[str, Any] = {
        "separator_factory": separator.factory,
        "aligner_factory": factory,
        "lyrics": lyric,
        "video_output": tmp_path / "video.mp4",
        "video_renderer": render,
    }
    with pytest.raises(JobCancelled):
        pipeline.make(
            song, tmp_path / "one.mp3", 0, make_options(**options), progress=reporter, **roots
        )
    result = pipeline.make(song, tmp_path / "two.mp3", 0, make_options(**options), **roots)
    assert result.alignment_cache_hit and aligner.calls == 1
    assert result.cache_hit and separator.calls == 1


def test_invalid_alignment_is_not_cached_even_if_cancelled(tmp_path: Path) -> None:
    from tests.test_pipeline import FakeSeparator, _song
    from thebooth import align, audio, pipeline

    lyric = tmp_path / "lyrics.txt"
    lyric.write_text("synthetic\n", encoding="utf-8")
    reporter = FlagProgress()

    def factory() -> tuple[align.Aligner, str]:
        def invalid(_vocals: audio.Audio, _lines: list[str], _language: str) -> align.Alignment:
            reporter.cancelled = True
            return [[align.Word("synthetic", 1.0, 1.001, 0.5)]]

        return invalid, "fake"

    with pytest.raises(ValueError, match="정렬 실패"):
        pipeline.make(
            _song(tmp_path),
            tmp_path / "out.mp3",
            0,
            make_options(
                separator_factory=FakeSeparator().factory,
                lyrics=lyric,
                video_output=tmp_path / "video.mp4",
                aligner_factory=factory,
                video_renderer=lambda *_args: None,
            ),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
            progress=reporter,
        )
    assert not list((tmp_path / "cache" / "alignment").rglob("*.json"))


def test_extractors_do_not_check_cancel_after_compute(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    import types

    import numpy as np
    import torch
    import torchfcpe

    from thebooth import align, devices, pitch

    reporter = FlagProgress()

    class FCPE:
        def infer(self, _wav: Any, **_kwargs: Any) -> Any:
            reporter.cancelled = True
            return torch.tensor([[[220.0]]], dtype=torch.float32)

    monkeypatch.setattr(devices, "select_device", lambda: "cpu")
    monkeypatch.setattr(torchfcpe, "spawn_infer_model_from_pt", lambda *_a, **_kw: FCPE())
    extract, _ = pitch.extractor_for(
        "fcpe", tmp_path, progress=reporter, checkpoint=tmp_path / "fake.pt"
    )
    assert extract(np.zeros((2, 441), dtype=np.float32)).f0.tolist() == [220.0]
    assert reporter.cancelled

    reporter.cancelled = False

    class Whisper:
        def modules(self) -> list[torch.nn.Module]:
            return []

        def set_alignment_heads(self, _heads: bytes) -> None:
            pass

        def to(self, _device: str) -> "Whisper":
            return self

        def align(self, *_args: Any, **_kwargs: Any) -> Any:
            reporter.cancelled = True
            word = types.SimpleNamespace(word="synthetic", start=0.1, end=0.5, probability=0.9)
            return types.SimpleNamespace(segments=[types.SimpleNamespace(words=[word])])

    stable = types.ModuleType("stable_whisper")
    stable.load_model = lambda *_a, **_kw: Whisper()  # type: ignore[attr-defined]
    whisper = types.ModuleType("whisper")
    whisper._ALIGNMENT_HEADS = {"large-v3": b"heads"}  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "stable_whisper", stable)
    monkeypatch.setitem(sys.modules, "whisper", whisper)
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    aligner, _ = align.aligner_for(tmp_path, progress=reporter, checkpoint=tmp_path / "fake.pt")
    assert len(aligner(np.zeros(160, dtype=np.float32), ["synthetic"], "en")) == 1
    assert reporter.cancelled


def test_completed_history_prunes_oldest_but_keeps_active(tmp_path: Path) -> None:
    import threading

    from tests.test_server import HEADERS, client_for, wait_for
    from thebooth.jobs import COMPLETED_LIMIT
    from thebooth.progress import Progress

    started, release = threading.Event(), threading.Event()

    def block(_progress: Progress) -> None:
        started.set()
        assert release.wait(10)

    try:
        with client_for(tmp_path) as client:
            jobs = client.app.state.jobs  # type: ignore[attr-defined]
            running = jobs.submit("make", block)
            assert started.wait(5)
            queued = jobs.submit("make", lambda _progress: None)
            first_created = jobs.submit("make", lambda _progress: None)
            second_created = jobs.submit("make", lambda _progress: None)
            assert jobs.cancel(second_created) is True
            assert jobs.cancel(first_created) is True
            later: list[str] = []
            for _ in range(COMPLETED_LIMIT - 1):
                job = jobs.submit("make", lambda _progress: None)
                assert jobs.cancel(job) is True
                later.append(job)
            assert client.get(f"/jobs/{second_created}", headers=HEADERS).status_code == 404
            assert client.get(f"/jobs/{second_created}/events", headers=HEADERS).status_code == 404
            assert client.post(f"/jobs/{second_created}/cancel", headers=HEADERS).status_code == 404
            assert jobs.wait_events(second_created, 0, 0) == ([], True)
            assert jobs.get(first_created)["status"] == "cancelled"
            assert jobs.get(later[-1])["status"] == "cancelled"
            assert jobs.get(running)["status"] == "running"
            assert jobs.get(queued)["status"] == "queued"
            release.set()
            wait_for(client, queued, "done")
    finally:
        release.set()


def test_completed_history_prunes_successful_jobs(tmp_path: Path) -> None:
    from tests.test_server import HEADERS, client_for, wait_for
    from thebooth.jobs import COMPLETED_LIMIT

    with client_for(tmp_path) as client:
        jobs = client.app.state.jobs  # type: ignore[attr-defined]
        ids = [jobs.submit("pull", lambda _progress: None) for _ in range(COMPLETED_LIMIT + 1)]
        wait_for(client, ids[-1], "done")
        assert client.get(f"/jobs/{ids[0]}", headers=HEADERS).status_code == 404
        assert jobs.get(ids[1])["status"] == "done"
        assert jobs.get(ids[-1])["status"] == "done"


def test_parent_watch_keeps_running_when_stdin_cannot_be_replaced(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    source = os.open(os.devnull, os.O_RDONLY)
    copies: list[int] = []
    dup, dup2 = os.dup, os.dup2

    class Input:
        def fileno(self) -> int:
            return source

    def copied(descriptor: int) -> int:
        copy = dup(descriptor)
        if descriptor == source:
            copies.append(copy)
        return copy

    def refuse(origin: int, target: int, inheritable: bool = True) -> int:
        if target == source:
            raise OSError("dup2 refused")
        return dup2(origin, target, inheritable)

    monkeypatch.setattr(sys, "stdin", Input())
    monkeypatch.setattr(os, "dup", copied)
    monkeypatch.setattr(os, "dup2", refuse)
    try:
        server.watch_parent(lambda: None)
        assert capsys.readouterr().err == "부모 감시 비활성\n"
        assert len(copies) == 1
        with pytest.raises(OSError):
            os.fstat(copies[0])
    finally:
        os.close(source)


def test_parent_watch_on_windows_keeps_watching_when_std_handle_cannot_be_set(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import ctypes
    import types
    from ctypes import wintypes

    calls: list[tuple[int, int]] = []

    class SetStdHandle:
        argtypes: list[type] | None = None
        restype: type | None = None

        def __call__(self, which: int, handle: int) -> int:
            calls.append((which, handle))
            return 0

    function = SetStdHandle()
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setitem(
        sys.modules, "msvcrt", types.SimpleNamespace(get_osfhandle=lambda fd: 4100 + fd)
    )
    monkeypatch.setattr(
        ctypes,
        "WinDLL",
        lambda *_args, **_kwargs: types.SimpleNamespace(SetStdHandle=function),
        raising=False,
    )
    monkeypatch.setattr(ctypes, "get_last_error", lambda: 6, raising=False)
    monkeypatch.setattr(ctypes, "WinError", lambda code: OSError(code, "핸들 오류"), raising=False)

    class Input:
        def fileno(self) -> int:
            return 0

    saved = os.dup(0)
    monkeypatch.setattr(sys, "stdin", Input())
    try:
        watched = parent_watch._detach_stdin()
        assert watched is not None
        os.close(watched)
    finally:
        os.dup2(saved, 0)
        os.close(saved)
    assert function.argtypes == [wintypes.DWORD, wintypes.HANDLE]
    assert function.restype is wintypes.BOOL
    assert calls == [(0xFFFFFFF6, 4100)]
    assert "표준 입력 핸들을 바꾸지 못함" in capsys.readouterr().err


def test_parent_watch_closes_its_copy_of_stdin() -> None:
    read, write = os.pipe()
    os.close(write)
    notified: list[bool] = []
    parent_watch._watch_parent(read, lambda: notified.append(True))
    assert notified == [True]
    with pytest.raises(OSError):
        os.fstat(read)
