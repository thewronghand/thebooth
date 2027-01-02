"""모델을 쓴 단계와 작업이 끝나면 메모리를 돌려주는지 확인한다."""

import gc
import time
import weakref
from pathlib import Path
from types import SimpleNamespace
from typing import NoReturn

import numpy as np
import pytest

from thebooth import audio, devices, jobs, lyric_alignment, pipeline
from thebooth.jobs import JobQueue
from thebooth.lyric_alignment import LyricLines
from thebooth.make_options import Separator
from thebooth.progress import JobCancelled, NullProgress, Progress
from thebooth.stems import Stems


class _Model:
    """훅·클로저 때문에 순환 참조가 생기는 모델 흉내."""

    def __init__(self) -> None:
        self.hook = lambda: self


def test_release_memory_frees_cyclic_model() -> None:
    gc.disable()
    try:
        model = _Model()
        alive = weakref.ref(model)
        del model
        assert alive() is not None  # 순환 참조라 변수를 놓는 것만으로는 사라지지 않는다
        devices.release_memory()
        assert alive() is None
    finally:
        gc.enable()


@pytest.fixture
def releases(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    calls: list[str] = []
    monkeypatch.setattr(devices, "release_memory", lambda: calls.append("release"))
    return calls


def test_model_stages_release_after_success(releases: list[str], tmp_path: Path) -> None:
    mix = np.zeros((2, audio.SAMPLE_RATE), dtype=np.float32)
    stems = Stems(vocals=mix, accompaniment=mix)
    result, device = pipeline.separate_audio(
        mix, "htdemucs", tmp_path, NullProgress(), lambda: ((lambda _mix: stems), "fake")
    )
    assert result is stems and device == "fake"
    assert releases == ["release"]


def test_model_stages_release_after_failure(releases: list[str], tmp_path: Path) -> None:
    mix = np.zeros((2, audio.SAMPLE_RATE), dtype=np.float32)

    def broken() -> tuple[Separator, str]:
        raise ValueError("모델을 읽지 못함")

    with pytest.raises(ValueError, match="모델을 읽지 못함"):
        pipeline.separate_audio(mix, "htdemucs", tmp_path, NullProgress(), broken)
    assert releases == ["release"]


def _broken_loader() -> NoReturn:
    raise ValueError("모델을 읽지 못함")


def test_pitch_and_align_stages_release_after_failure(releases: list[str], tmp_path: Path) -> None:
    vocals = np.zeros((2, audio.SAMPLE_RATE), dtype=np.float32)

    with pytest.raises(ValueError, match="모델을 읽지 못함"):
        pipeline.extract_notes(vocals, "fcpe", tmp_path, NullProgress(), _broken_loader)
    assert releases == ["release"]

    with pytest.raises(ValueError, match="모델을 읽지 못함"):
        lyric_alignment.align_lyrics(
            vocals, LyricLines(["가"], [], "ko"), tmp_path, NullProgress(), _broken_loader
        )
    assert releases == ["release", "release"]


def _boom() -> int:
    raise RuntimeError("CUDA error: device-side assert triggered")


def test_release_failure_keeps_stage_result_and_error(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    # 오류 난 가속기 컨텍스트처럼 해제 자체가 실패해도 단계 결과·오류는 그대로 나가야 한다
    monkeypatch.setattr(devices, "gc", SimpleNamespace(collect=_boom))
    mix = np.zeros((2, audio.SAMPLE_RATE), dtype=np.float32)
    stems = Stems(vocals=mix, accompaniment=mix)

    result, _ = pipeline.separate_audio(
        mix, "htdemucs", tmp_path, NullProgress(), lambda: ((lambda _mix: stems), "fake")
    )
    assert result is stems

    with pytest.raises(ValueError, match="모델을 읽지 못함"):
        pipeline.extract_notes(mix, "fcpe", tmp_path, NullProgress(), _broken_loader)

    err = capsys.readouterr().err
    assert "메모리 해제 실패: RuntimeError" in err
    assert "device-side" not in err  # 예외 메시지는 남기지 않는다


def _wait_terminal(queue: JobQueue, ids: list[str]) -> list[str | None]:
    # 상태는 finally보다 먼저 기록된다. 마지막 작업이 끝났으면 앞 작업들의 finally는 다 돌았다.
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        last = queue.get(ids[-1])
        if last is not None and last["status"] in jobs.TERMINAL:
            break
        time.sleep(0.01)
    states = [queue.get(job_id) for job_id in ids]
    return [None if state is None else str(state["status"]) for state in states]


def _ok(_progress: Progress) -> None:
    return None


def _fails(_progress: Progress) -> None:
    raise ValueError("실패")


def _cancelled(_progress: Progress) -> None:
    raise JobCancelled()


def test_job_queue_releases_after_failed_or_cancelled_job(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 성공한 작업은 단계마다 이미 비웠으니 작업 끝에서는 실패·취소만 비운다(gc 비용)
    calls: list[str] = []
    monkeypatch.setattr(jobs, "_release_models", lambda: calls.append("release"))
    queue = JobQueue()
    try:
        ids = [queue.submit("make", job) for job in (_ok, _fails, _cancelled, _ok)]
        assert _wait_terminal(queue, ids) == ["done", "failed", "cancelled", "done"]
        assert calls == ["release", "release"]
    finally:
        queue.shutdown()


@pytest.mark.parametrize("kind", ["pull", "export"])
def test_failed_job_without_models_leaves_song_job_memory_alone(
    kind: str, releases: list[str]
) -> None:
    queue = JobQueue()
    try:
        _wait_terminal(queue, [queue.submit(kind, job) for job in (_fails, _cancelled)])
    finally:
        queue.shutdown()
    assert releases == []


def test_job_queue_survives_release_failure(monkeypatch: pytest.MonkeyPatch) -> None:
    # 해제가 실패해도 작업자 스레드가 살아 있어 다음 작업이 끝까지 돈다
    monkeypatch.setattr(devices, "gc", SimpleNamespace(collect=_boom))
    monkeypatch.setattr(jobs, "_release_models", devices.release_memory)
    queue = JobQueue()
    try:
        ids = [queue.submit("make", job) for job in (_fails, _ok)]
        assert _wait_terminal(queue, ids) == ["failed", "done"]
    finally:
        queue.shutdown()
