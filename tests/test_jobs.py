import json
import sys
import threading
import time
from collections.abc import Callable
from functools import partial
from pathlib import Path

import pytest

from thebooth import failures
from thebooth.jobs import EVENT_LIMIT, JobQueue, JobSnapshot
from thebooth.progress import JobCancelled, Progress
from thebooth.video import RenderError


def wait_for(queue: JobQueue, job_id: str, status: str) -> JobSnapshot:
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        snapshot = queue.get(job_id)
        assert snapshot is not None
        if snapshot["status"] == status:
            return snapshot
        time.sleep(0.01)
    raise AssertionError(f"작업이 {status} 상태가 되지 않았습니다")


def test_fifo_one_worker_and_queued_cancellation() -> None:
    queue = JobQueue()
    started, release = threading.Event(), threading.Event()
    order: list[str] = []
    active = 0
    max_active = 0
    lock = threading.Lock()

    def run(name: str, block: bool = False) -> object:
        nonlocal active, max_active
        with lock:
            active += 1
            max_active = max(max_active, active)
            order.append(name)
        if block:
            started.set()
            assert release.wait(5)
        with lock:
            active -= 1
        return name

    try:
        first = queue.submit("make", lambda _p: run("first", True))
        assert started.wait(5)
        second = queue.submit("make", lambda _p: run("second"))
        third = queue.submit("make", lambda _p: run("third"))
        fourth = queue.submit("make", lambda _p: run("fourth"))
        assert queue.cancel(second) is True
        assert queue.get(second)["status"] == "cancelled"  # type: ignore[index]
        release.set()
        wait_for(queue, fourth, "done")
        assert order == ["first", "third", "fourth"] and max_active == 1
        assert queue.get(first)["status"] == "done"  # type: ignore[index]
        assert queue.get(third)["status"] == "done"  # type: ignore[index]
    finally:
        release.set()
        queue.shutdown()


@pytest.mark.parametrize(
    ("busy", "other"),
    [
        ("pull", "make"),
        ("make", "pull"),
        ("export", "recording"),
        ("export", "pull"),
        ("make", "export"),
    ],
)
def test_jobs_in_different_lanes_do_not_wait_for_each_other(busy: str, other: str) -> None:
    queue = JobQueue()
    started, release = threading.Event(), threading.Event()

    def block(_progress: Progress) -> None:
        started.set()
        assert release.wait(5)

    try:
        first = queue.submit(busy, block)
        assert started.wait(5)
        waiting = queue.submit(busy, lambda _progress: None)
        wait_for(queue, queue.submit(other, lambda _progress: None), "done")
        assert queue.get(first)["status"] == "running"  # type: ignore[index]
        assert queue.get(waiting)["status"] == "queued"  # type: ignore[index]
        assert queue.cancel(waiting) is True
        assert queue.get(waiting)["status"] == "cancelled"  # type: ignore[index]
        release.set()
        wait_for(queue, first, "done")
    finally:
        release.set()
        queue.shutdown()


def test_recent_keeps_long_pull_behind_many_song_jobs() -> None:
    queue = JobQueue()
    release = threading.Event()
    try:
        pull = queue.submit("pull", lambda _progress: release.wait(5))
        finished = [queue.submit("make", lambda _progress: None) for _ in range(51)]
        wait_for(queue, finished[-1], "done")
        assert [job["id"] for job in queue.recent()] == [*finished[:0:-1], pull]
    finally:
        release.set()
        queue.shutdown()


def test_error_report_starts_a_line_after_unfinished_progress_bar(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("THEBOOTH_ERROR_LINES", "1")
    sys.stderr.write("\rAlign:  45%|####")
    failures.report_failure(OSError("private"), "warning")
    lines = capsys.readouterr().err.splitlines()
    assert lines[-1].startswith(failures.ERROR_PREFIX)


def test_shutdown_stops_every_lane() -> None:
    queue = JobQueue()
    running = threading.Barrier(4)

    def until_cancelled(progress: Progress) -> None:
        running.wait(5)
        while True:
            progress.check_cancelled()
            time.sleep(0.01)

    job_ids = [queue.submit(kind, until_cancelled) for kind in ("pull", "export", "make")]
    running.wait(5)
    queue.shutdown()
    assert [queue.get(job_id)["status"] for job_id in job_ids] == ["cancelled"] * 3  # type: ignore[index]


def test_running_cancel_and_failure_messages(capsys: pytest.CaptureFixture[str]) -> None:
    queue = JobQueue()
    started = threading.Event()

    def run(progress: Progress) -> None:
        started.set()
        while True:
            progress.check_cancelled()
            time.sleep(0.005)

    try:
        job = queue.submit("make", run)
        assert started.wait(5)
        assert queue.cancel(job) is True
        requested = queue.get(job)
        assert requested is not None and requested["cancel_requested"] is True
        assert requested["message"] == "취소 요청됨 — 현재 단계가 끝나면 중단합니다"
        wait_for(queue, job, "cancelled")
        assert queue.cancel(job) is False

        def expected(_progress: Progress) -> None:
            raise ValueError("첫 줄\n둘째 줄")

        def unexpected(_progress: Progress) -> None:
            raise RuntimeError("비공개 예외 내용")

        first = queue.submit("make", expected)
        second = queue.submit("make", unexpected)
        assert wait_for(queue, first, "failed")["error"] == "실패: 첫 줄 둘째 줄"
        assert wait_for(queue, second, "failed")["error"] == "내부 오류(RuntimeError)"
        assert "비공개 예외 내용" not in capsys.readouterr().err
    finally:
        queue.shutdown()


def test_only_unfinished_jobs_report_the_files_they_saved(tmp_path: Path) -> None:
    queue = JobQueue()

    def run(progress: Progress, error: Exception | None) -> None:
        progress.saved("export_1_mp3", tmp_path / "one.mp3")
        if error is not None:
            raise error

    try:
        for error in (ValueError("입력"), RenderError(1, ""), RuntimeError("버그"), JobCancelled()):
            job = queue.submit("export", partial(run, error=error))
            status = "cancelled" if isinstance(error, JobCancelled) else "failed"
            assert wait_for(queue, job, status)["partial"] == {
                "export_1_mp3": str(tmp_path / "one.mp3")
            }
        done = queue.submit("export", partial(run, error=None))
        assert wait_for(queue, done, "done")["partial"] is None
    finally:
        queue.shutdown()


def test_event_numbers_resume_and_history_limit() -> None:
    queue = JobQueue()

    def run(progress: Progress) -> Path:
        progress.stage("download", 1500)
        for done in range(1, 1501):
            progress.advance(done)
        for _ in range(EVENT_LIMIT + 10):
            progress.message("진행")
        return Path("/tmp/model")

    try:
        job = queue.submit("pull", run)
        snapshot = wait_for(queue, job, "done")
        assert snapshot["result"] == str(Path("/tmp/model"))
        events = queue.events_after(job, 0)
        assert len(events) == EVENT_LIMIT
        ids = [event.id for event in events]
        assert ids == list(range(ids[0], ids[-1] + 1))
        assert ids[0] > 1
        cursor = ids[-4]
        assert [event.id for event in queue.events_after(job, cursor)] == ids[-3:]
        assert events[-1].event == "done"
    finally:
        queue.shutdown()


def test_shutdown_cancels_running_and_wakes_event_waiters() -> None:
    queue = JobQueue()
    started, release, waiter_awake = threading.Event(), threading.Event(), threading.Event()

    def run(progress: Progress) -> None:
        started.set()
        assert release.wait(5)
        progress.check_cancelled()

    try:
        job = queue.submit("make", run)
        assert started.wait(5)
        cursor = queue.events_after(job, 0)[-1].id

        def wait() -> None:
            _, finished = queue.wait_events(job, cursor, 20)
            assert finished
            waiter_awake.set()

        threading.Thread(target=wait, daemon=True).start()
        queue.request_shutdown()
        assert waiter_awake.wait(1)
        release.set()
        wait_for(queue, job, "cancelled")
    finally:
        release.set()
        queue.shutdown()


def test_error_lines_carry_only_kind_code_and_position(
    capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    from thebooth.failures import ERROR_PREFIX
    from thebooth.video import RenderError

    def failing(exc: Exception) -> Callable[[Progress], None]:
        def run(_progress: Progress) -> None:
            raise exc

        return run

    def reports() -> list[dict[str, object]]:
        lines = capsys.readouterr().err.splitlines()
        assert "비공개" not in "\n".join(lines)
        return [
            json.loads(line.removeprefix(ERROR_PREFIX))
            for line in lines
            if line.startswith(ERROR_PREFIX)
        ]

    failures = [
        RenderError(1, "비공개 자막"),
        FileNotFoundError(2, "없음", "/비공개/노래.mp3"),
        RuntimeError("비공개 내용"),
    ]
    queue = JobQueue()
    try:
        wait_for(queue, queue.submit("make", failing(failures[2])), "failed")
        assert reports() == []
        monkeypatch.setenv("THEBOOTH_ERROR_LINES", "1")
        for exc in failures:
            wait_for(queue, queue.submit("make", failing(exc)), "failed")
        found = reports()
    finally:
        queue.shutdown()
    assert [(item["level"], item["kind"], item["code"]) for item in found] == [
        ("error", "RenderError", 1),
        ("warning", "FileNotFoundError", "ENOENT"),
        ("error", "RuntimeError", None),
    ]
    frames = found[0]["frames"]
    assert isinstance(frames, list)
    assert frames[0]["file"] == "test_jobs.py"
    assert frames[0]["call"] == "run"


def test_ffmpeg_failure_does_not_publish_error_detail(capsys: pytest.CaptureFixture[str]) -> None:
    from thebooth.video import RenderError

    queue = JobQueue()

    def run(_progress: Progress) -> None:
        raise RenderError(1, "비공개 자막 내용")

    try:
        job = queue.submit("make", run)
        snapshot = wait_for(queue, job, "failed")
        assert snapshot["error"] == "실패: ffmpeg 렌더 실패 (종료 코드 1)"
        assert "비공개 자막 내용" not in capsys.readouterr().err
        assert "비공개 자막 내용" not in str(queue.events_after(job, 0))
    finally:
        queue.shutdown()


def test_progress_coalesces_but_flushes_stage_end_and_completion() -> None:
    queue = JobQueue()

    def run(progress: Progress) -> None:
        progress.stage("download", 1000)
        for done in range(1, 26):
            progress.advance(done)
        progress.stage("separate", 1000)
        for done in range(1, 1001):
            progress.advance(done)

    try:
        job = queue.submit("pull", run)
        wait_for(queue, job, "done")
        events = [e.data for e in queue.events_after(job, 0) if e.event == "progress"]
        download = [e["progress"] for e in events if e["stage"] == "download"]
        separate = [e["progress"] for e in events if e["stage"] == "separate"]
        assert download == [0.0, 0.01, 0.02, 0.025]
        assert separate[0] == 0.0 and separate[-1] == 1.0
        assert len(separate) <= 102
        assert separate[-2:] == [1.0, 1.0]
    finally:
        queue.shutdown()


def test_stage_changes_clear_message_and_later_messages_are_retained() -> None:
    queue = JobQueue()

    def run(progress: Progress) -> None:
        progress.stage("pitch")
        progress.message("첫 단계")
        progress.stage("pitch", 100)
        progress.advance(1)
        progress.stage("write")
        progress.message("다음 단계")
        progress.stage("align")
        progress.message("마지막 단계")

    try:
        job = queue.submit("make", run)
        snapshot = wait_for(queue, job, "done")
        events = queue.events_after(job, 0)
        pitch = [
            event.data
            for event in events
            if event.event == "progress" and event.data["stage"] == "pitch"
        ]
        assert pitch[-1]["message"] == "첫 단계"
        write = next(
            event
            for event in events
            if event.event == "progress" and event.data["stage"] == "write"
        )
        alignment = next(
            event
            for event in events
            if event.event == "progress" and event.data["stage"] == "align"
        )
        assert write.data["message"] is None and alignment.data["message"] is None
        assert any(
            event.event == "message" and event.data["message"] == "다음 단계" for event in events
        )
        assert snapshot["message"] == "마지막 단계"
    finally:
        queue.shutdown()


@pytest.mark.parametrize("error", [KeyboardInterrupt, SystemExit])
def test_base_exception_fails_job_without_stopping_worker(error: type[BaseException]) -> None:
    queue = JobQueue()

    def fail(_progress: Progress) -> None:
        raise error("private")

    try:
        failed = queue.submit("make", fail)
        later = queue.submit("make", lambda _progress: Path("/tmp/model"))
        assert wait_for(queue, failed, "failed")["error"] == f"내부 오류({error.__name__})"
        assert wait_for(queue, later, "done")["result"] == str(Path("/tmp/model"))
    finally:
        queue.shutdown()


def test_shutdown_stops_waiting_for_uninterruptible_work() -> None:
    queue = JobQueue()
    started, release = threading.Event(), threading.Event()

    def run(_progress: Progress) -> None:
        started.set()
        assert release.wait(5)

    try:
        job = queue.submit("make", run)
        assert started.wait(5)
        before = time.monotonic()
        queue.shutdown(timeout=0.05)
        assert time.monotonic() - before < 1
        snapshot = queue.get(job)
        assert snapshot is not None and snapshot["status"] == "running"
        assert snapshot["cancel_requested"] is True
        release.set()
        wait_for(queue, job, "cancelled")
    finally:
        release.set()
        queue.shutdown()
