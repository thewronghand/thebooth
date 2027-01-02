"""줄마다 하나씩 차례로 도는 작업 대기열과 재연결 가능한 작업별 이벤트."""

from __future__ import annotations

import sys
import threading
import uuid
from collections import deque
from collections.abc import Callable
from dataclasses import asdict, dataclass, field, is_dataclass
from datetime import UTC, datetime
from pathlib import Path
from time import monotonic
from typing import Literal, TypedDict

from thebooth import gpu_failure, models
from thebooth.alignment_report import AlignmentFailed
from thebooth.failures import log_unexpected, report_failure
from thebooth.gpu_failure import GpuFailure
from thebooth.progress import JobCancelled, Progress
from thebooth.video import RenderError

JobStatus = Literal["queued", "running", "done", "failed", "cancelled"]
TERMINAL = {"done", "failed", "cancelled"}
# 줄이 다른 작업은 서로 기다리지 않는다. 내보내기는 몇 분씩 걸리지만 모델을 올리지 않아
# 그동안 녹음 점수 계산 같은 곡 작업을 함께 돌린다.
type Lane = Literal["download", "export", "song"]
LANES: tuple[Lane, ...] = ("download", "export", "song")
EVENT_LIMIT = 1000
COMPLETED_LIMIT = 100
CANCEL_MESSAGE = "취소 요청됨 — 현재 단계가 끝나면 중단합니다"


def _release_models() -> None:
    # torch를 올린 적 없으면 비울 것도 없다.
    if "torch" in sys.modules:
        from thebooth.devices import release_memory

        release_memory()


def _lane(kind: str) -> Lane:
    if kind == "pull":
        return "download"
    return "export" if kind == "export" else "song"


class QueueStopped(Exception):
    """서버 종료 중에는 새 작업을 받을 수 없다."""


class JobSnapshot(TypedDict):
    id: str
    kind: str
    created_at: str
    status: JobStatus
    stage: str | None
    progress: float | None
    message: str | None
    # 작업마다 다른 결과를 JSON으로 바꾼 값
    result: object
    error: str | None
    detail: dict[str, object] | GpuFailure | None
    cancel_requested: bool
    partial: dict[str, str] | None


@dataclass(frozen=True)
class JobEvent:
    id: int
    event: str
    data: JobSnapshot


@dataclass
class _Job:
    id: str
    kind: str
    created_at: str
    run: Callable[[Progress], object]
    # run이 끝나면 같은 작업에서 이어서 할 일
    follow: Callable[[Progress], object] | None = None
    status: JobStatus = "queued"
    stage: str | None = None
    progress: float | None = None
    message: str | None = None
    result: object = None
    error: str | None = None
    detail: dict[str, object] | GpuFailure | None = None
    total: int | None = None
    cancelled: bool = False
    # 지금까지 완성한 출력. 끝까지 만들지 못했을 때만 partial로 알린다.
    saved: dict[str, Path] = field(default_factory=dict)
    partial: dict[str, Path] | None = None
    emitted_progress: float | None = None
    next_event: int = 1
    events: deque[JobEvent] = field(default_factory=lambda: deque(maxlen=EVENT_LIMIT))


def _jsonable(value: object) -> object:
    if isinstance(value, Path):
        return str(value)
    if is_dataclass(value) and not isinstance(value, type):
        return _jsonable(asdict(value))
    if isinstance(value, dict):
        return {str(key): _jsonable(item) for key, item in value.items()}
    if isinstance(value, (tuple, list)):
        return [_jsonable(item) for item in value]
    return value


def _one_line(text: str) -> str:
    return " ".join(text.splitlines()).strip()


class _JobProgress:
    def __init__(self, queue: JobQueue, job: _Job) -> None:
        self.queue = queue
        self.job = job

    def stage(self, name: str, total: int | None = None) -> None:
        with self.queue.condition:
            self.queue._flush_progress(self.job)
            if self.job.stage != name:
                self.job.message = None
            self.job.stage = name
            self.job.total = total if total is not None and total > 0 else None
            self.job.progress = 0.0 if self.job.total is not None else None
            self.job.emitted_progress = self.job.progress
            self.queue._emit(self.job, "progress")

    def advance(self, done: int) -> None:
        with self.queue.condition:
            if self.job.total is None:
                return
            value = max(0.0, min(1.0, done / self.job.total))
            previous = self.job.progress
            if previous is not None and value <= previous:
                return
            self.job.progress = value
            emitted = self.job.emitted_progress
            if value >= 1.0 or emitted is None or value - emitted >= 0.01 - 1e-12:
                self.job.emitted_progress = value
                self.queue._emit(self.job, "progress")

    def message(self, text: str) -> None:
        with self.queue.condition:
            self.job.message = _one_line(text)
            self.queue._emit(self.job, "message")

    def saved(self, name: str, path: Path) -> None:
        with self.queue.condition:
            self.job.saved[name] = path

    def check_cancelled(self) -> None:
        with self.queue.condition:
            if self.job.cancelled:
                raise JobCancelled()


class JobQueue:
    def __init__(self) -> None:
        self.condition = threading.Condition()
        self._jobs: dict[str, _Job] = {}
        self._pending: dict[Lane, deque[_Job]] = {lane: deque() for lane in LANES}
        self._completed: deque[str] = deque()
        self._stopping = False
        self._workers = [
            threading.Thread(target=self._work, args=(lane,), name=f"thebooth-{lane}", daemon=True)
            for lane in LANES
        ]
        for worker in self._workers:
            worker.start()

    def _snapshot(self, job: _Job) -> JobSnapshot:
        return {
            "id": job.id,
            "kind": job.kind,
            "created_at": job.created_at,
            "status": job.status,
            "stage": job.stage,
            "progress": job.progress,
            "message": job.message,
            "result": _jsonable(job.result),
            "error": job.error,
            "detail": job.detail,
            "cancel_requested": job.cancelled,
            "partial": (
                {name: str(path) for name, path in job.partial.items()} if job.partial else None
            ),
        }

    def _emit(self, job: _Job, event: str) -> None:
        job.events.append(JobEvent(job.next_event, event, self._snapshot(job)))
        job.next_event += 1
        if event in TERMINAL:
            self._completed.append(job.id)
            while len(self._completed) > COMPLETED_LIMIT:
                del self._jobs[self._completed.popleft()]
        self.condition.notify_all()

    def _flush_progress(self, job: _Job) -> None:
        if job.stage is not None:
            job.emitted_progress = job.progress
            self._emit(job, "progress")

    def _request_cancel(self, job: _Job) -> None:
        if job.cancelled:
            return
        job.cancelled = True
        if job.status == "queued":
            self._pending[_lane(job.kind)].remove(job)
            job.status = "cancelled"
            self._emit(job, "cancelled")
        else:
            job.message = CANCEL_MESSAGE
            self._emit(job, "message")

    def submit(self, kind: str, run: Callable[[Progress], object]) -> str:
        with self.condition:
            if self._stopping:
                raise QueueStopped("서버가 종료 중입니다")
            job = _Job(uuid.uuid4().hex, kind, datetime.now(UTC).isoformat(), run)
            self._jobs[job.id] = job
            self._pending[_lane(kind)].append(job)
            self._emit(job, "status")
            return job.id

    def extend(self, job_id: str, kind: str, follow: Callable[[Progress], object]) -> bool:
        """끝나지 않은 작업의 종류를 바꾸고 뒷부분을 이어 붙인다.

        이미 끝났거나 취소를 요청한 작업이면 그대로 두고 False를 돌려준다.
        """
        with self.condition:
            job = self._jobs.get(job_id)
            if job is None or job.status in TERMINAL or job.cancelled or job.follow is not None:
                return False
            job.kind = kind
            job.follow = follow
            job.created_at = datetime.now(UTC).isoformat()
            self._emit(job, "status")
            return True

    def get(self, job_id: str) -> JobSnapshot | None:
        with self.condition:
            job = self._jobs.get(job_id)
            return self._snapshot(job) if job is not None else None

    def snapshot_with_sequence(self, job_id: str) -> tuple[JobSnapshot, int] | None:
        with self.condition:
            job = self._jobs.get(job_id)
            return (self._snapshot(job), job.next_event - 1) if job is not None else None

    def recent(self) -> list[JobSnapshot]:
        with self.condition:
            jobs = list(self._jobs.values())
            older = [job for job in jobs[:-50] if job.status not in TERMINAL]
            return [self._snapshot(job) for job in [*older, *jobs[-50:]][::-1]]

    def events_after(self, job_id: str, after: int) -> list[JobEvent]:
        with self.condition:
            job = self._jobs.get(job_id)
            return [event for event in job.events if event.id > after] if job is not None else []

    def wait_events(self, job_id: str, after: int, timeout: float) -> tuple[list[JobEvent], bool]:
        with self.condition:
            job = self._jobs.get(job_id)
            if job is None:
                return [], True
            if job.next_event - 1 <= after and job.status not in TERMINAL and not self._stopping:
                self.condition.wait_for(
                    lambda: job.next_event - 1 > after or job.status in TERMINAL or self._stopping,
                    timeout=timeout,
                )
            return (
                [event for event in job.events if event.id > after],
                job.status in TERMINAL or self._stopping,
            )

    def terminal_event(self, job_id: str) -> JobEvent | None:
        with self.condition:
            job = self._jobs.get(job_id)
            return (
                job.events[-1]
                if job is not None and job.status in TERMINAL and job.events
                else None
            )

    def cancel(self, job_id: str) -> bool | None:
        with self.condition:
            job = self._jobs.get(job_id)
            if job is None:
                return None
            if job.status in TERMINAL:
                return False
            self._request_cancel(job)
            return True

    def _start_next(self, lane: Lane) -> _Job | None:
        """그 줄의 다음 작업을 기다려 시작 상태로 바꾼다. 서버가 종료 중이면 None."""
        pending = self._pending[lane]
        while True:
            with self.condition:
                self.condition.wait_for(lambda: bool(pending) or self._stopping)
                if self._stopping and not pending:
                    return None
                job = pending.popleft()
                if job.cancelled:
                    continue
                job.status = "running"
                self._emit(job, "status")
                return job

    def _take_follow(self, job: _Job, result: object) -> Callable[[Progress], object] | None:
        """이어서 할 일. 없으면 같은 잠금 안에서 작업을 끝내, 그 사이에 이어 붙지 못하게 한다."""
        with self.condition:
            if job.follow is not None and not job.cancelled:
                follow, job.follow = job.follow, None
                return follow
            self._finish(job, result)
            return None

    def _finish(self, job: _Job, result: object) -> None:
        with self.condition:
            self._flush_progress(job)
            if (
                job.cancelled
                and job.kind == "make"
                and job.stage == "proxy"
                and isinstance(result, dict)
            ):
                result["warning"] = "미리보기 영상은 편집기를 열 때 다시 만듭니다."
                job.cancelled = False
            # 반환 직후 취소가 온 경우에도 완성된 출력 경로를 남긴다.
            if job.cancelled:
                job.partial = job.saved or None
                job.status = "cancelled"
                self._emit(job, "cancelled")
            else:
                job.result = result
                job.status = "done"
                self._emit(job, "done")

    def _work(self, lane: Lane) -> None:
        while (job := self._start_next(lane)) is not None:
            reporter = _JobProgress(self, job)
            try:
                run: Callable[[Progress], object] | None = job.run
                while run is not None:
                    run = self._take_follow(job, run(reporter))
            except JobCancelled:
                with self.condition:
                    self._flush_progress(job)
                    job.partial = job.saved or None
                    job.status = "cancelled"
                    self._emit(job, "cancelled")
            except RenderError as exc:
                # ffmpeg 오류 상세에는 자막 내용이 섞일 수 있다.
                report_failure(exc, "error")
                with self.condition:
                    self._flush_progress(job)
                    job.partial = job.saved or None
                    job.status = "failed"
                    job.error = f"실패: ffmpeg 렌더 실패 (종료 코드 {exc.code})"
                    self._emit(job, "failed")
            except AlignmentFailed as exc:
                with self.condition:
                    self._flush_progress(job)
                    job.status = "failed"
                    job.error = _one_line(f"실패: {exc.report.message}")
                    job.detail = exc.report.detail()
                    self._emit(job, "failed")
            except (
                models.DownloadError,
                models.ModelNotInstalledError,
                ValueError,
                OSError,
            ) as exc:
                report_failure(exc, "warning")
                with self.condition:
                    self._flush_progress(job)
                    job.partial = job.saved or None
                    job.status = "failed"
                    job.error = _one_line(f"실패: {exc}")
                    self._emit(job, "failed")
            except BaseException as exc:
                gpu = gpu_failure.describe(exc)
                log_unexpected(exc, gpu=gpu)
                with self.condition:
                    self._flush_progress(job)
                    job.partial = job.saved or None
                    job.status = "failed"
                    job.error = gpu_failure.MESSAGE if gpu else f"내부 오류({type(exc).__name__})"
                    job.detail = gpu
                    self._emit(job, "failed")
            finally:
                # 실패·취소로 끝난 작업은 예외가 모델을 붙잡고 있어 단계 끝에서 비우지 못한다.
                # 성공한 작업은 단계마다 이미 비웠다.
                # gc 한 번에 수십 ms라 모든 작업에 돌리지 않는다.
                # 다른 줄은 모델을 올리지 않고, 그때 도는 곡 작업의 메모리를 건드리면 안 된다.
                if lane == "song" and job.status != "done":
                    _release_models()

    def request_shutdown(self) -> None:
        with self.condition:
            self._stopping = True
            for job in list(self._jobs.values()):
                if job.status not in TERMINAL:
                    self._request_cancel(job)
            self.condition.notify_all()

    def shutdown(self, timeout: float = 5.0) -> None:
        """취소 요청 후 최대 5초 대기한다.

        Demucs 분리와 음높이 추출은 내부 취소 지점이 없다.
        제한 시간이 지나면 데몬 작업자를 기다리지 않으며 임시 파일이 남을 수 있다.
        """
        self.request_shutdown()
        deadline = monotonic() + timeout
        for worker in self._workers:
            worker.join(max(0.0, deadline - monotonic()))
