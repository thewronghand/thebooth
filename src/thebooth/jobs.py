"""단일 작업자 FIFO 대기열과 재연결 가능한 작업별 이벤트."""

from __future__ import annotations

import errno
import json
import os
import sys
import threading
import traceback
import uuid
from collections import deque
from collections.abc import Callable
from dataclasses import asdict, dataclass, field, is_dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from thebooth import models, write_access
from thebooth.alignment_report import AlignmentFailed
from thebooth.library import ExportResult
from thebooth.pipeline import MakeResult
from thebooth.progress import JobCancelled, Progress
from thebooth.video import RenderError

JobStatus = Literal["queued", "running", "done", "failed", "cancelled"]
TERMINAL = {"done", "failed", "cancelled"}
EVENT_LIMIT = 1000
COMPLETED_LIMIT = 100
CANCEL_MESSAGE = "취소 요청됨 — 현재 단계가 끝나면 중단합니다"


def _release_models() -> None:
    # torch를 올린 적 없는 작업(모델 받기 등)은 건드리지 않는다.
    if "torch" in sys.modules:
        from thebooth.devices import release_memory

        release_memory()


class QueueStopped(Exception):
    """서버 종료 중에는 새 작업을 받을 수 없다."""


@dataclass(frozen=True)
class JobEvent:
    id: int
    event: str
    data: dict[str, Any]


@dataclass
class _Job:
    id: str
    kind: str
    created_at: str
    run: Callable[[Progress], object]
    status: JobStatus = "queued"
    stage: str | None = None
    progress: float | None = None
    message: str | None = None
    result: object = None
    error: str | None = None
    detail: dict[str, Any] | None = None
    total: int | None = None
    cancelled: bool = False
    partial: dict[str, Path] | None = None
    emitted_progress: float | None = None
    next_event: int = 1
    events: deque[JobEvent] = field(default_factory=lambda: deque(maxlen=EVENT_LIMIT))


def _jsonable(value: object) -> Any:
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


def _failure_partial(exc: BaseException) -> dict[str, Path] | None:
    value = getattr(exc, "_thebooth_partial", None)
    if not isinstance(value, dict):
        return None
    allowed = {"output", "vocals_output", "video_output", "ass_output", "ass_backup"}
    paths = {
        key: path
        for key, path in value.items()
        if isinstance(key, str)
        and (key in allowed or key.startswith("export_"))
        and isinstance(path, Path)
    }
    return paths or None


def log_unexpected(exc: BaseException) -> None:
    # 프레임의 소스 줄과 예외 메시지에는 사용자 내용이 들어갈 수 있다.
    print("Traceback (most recent call last):", file=sys.stderr)
    for frame, line in traceback.walk_tb(exc.__traceback__):
        code = frame.f_code
        print(f'  File "{code.co_filename}", line {line}, in {code.co_name}', file=sys.stderr)
    print(type(exc).__name__, file=sys.stderr, flush=True)
    report_failure(exc, "error")


ERROR_PREFIX = "THEBOOTH_ERROR "


def report_failure(exc: BaseException, level: Literal["error", "warning"]) -> None:
    """앱이 띄운 처리 엔진이면 예외 종류와 코드 위치만 한 줄로 알린다. 예외 메시지는 싣지 않는다."""
    if os.environ.get("THEBOOTH_ERROR_LINES") != "1":
        return
    origin = write_access.original(exc)
    code: int | str | None = None
    if isinstance(origin, RenderError):
        code = origin.code
    elif isinstance(origin, OSError) and origin.errno is not None:
        code = errno.errorcode.get(origin.errno, origin.errno)
    frames = [
        {"file": frame.f_code.co_filename, "line": line, "call": frame.f_code.co_name}
        for frame, line in traceback.walk_tb(origin.__traceback__)
    ]
    report = {
        "level": level,
        "kind": type(origin).__name__,
        "code": code,
        "frames": [
            {**item, "file": Path(str(item["file"])).name} for item in reversed(frames[-30:])
        ],
    }
    print(ERROR_PREFIX + json.dumps(report), file=sys.stderr, flush=True)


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

    def check_cancelled(self) -> None:
        with self.queue.condition:
            if self.job.cancelled:
                raise JobCancelled()


class JobQueue:
    def __init__(self) -> None:
        self.condition = threading.Condition()
        self._jobs: dict[str, _Job] = {}
        self._pending: deque[_Job] = deque()
        self._completed: deque[str] = deque()
        self._stopping = False
        self._worker = threading.Thread(target=self._work, name="thebooth-worker", daemon=True)
        self._worker.start()

    def _snapshot(self, job: _Job) -> dict[str, Any]:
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
            "partial": _jsonable(job.partial),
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
            self._pending.remove(job)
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
            self._pending.append(job)
            self._emit(job, "status")
            return job.id

    def get(self, job_id: str) -> dict[str, Any] | None:
        with self.condition:
            job = self._jobs.get(job_id)
            return self._snapshot(job) if job is not None else None

    def snapshot_with_sequence(self, job_id: str) -> tuple[dict[str, Any], int] | None:
        with self.condition:
            job = self._jobs.get(job_id)
            return (self._snapshot(job), job.next_event - 1) if job is not None else None

    def recent(self) -> list[dict[str, Any]]:
        with self.condition:
            return [self._snapshot(job) for job in list(self._jobs.values())[-50:][::-1]]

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

    def _start_next(self) -> _Job | None:
        """다음 작업을 기다려 시작 상태로 바꾼다. 서버가 종료 중이면 None."""
        while True:
            with self.condition:
                self.condition.wait_for(lambda: bool(self._pending) or self._stopping)
                if self._stopping and not self._pending:
                    return None
                job = self._pending.popleft()
                if job.cancelled:
                    continue
                job.status = "running"
                self._emit(job, "status")
                return job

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
                if isinstance(result, MakeResult):
                    job.partial = {
                        name: path
                        for name in (
                            "output",
                            "vocals_output",
                            "video_output",
                            "ass_output",
                            "ass_backup",
                        )
                        if (path := getattr(result, name)) is not None
                    }
                elif isinstance(result, ExportResult):
                    job.partial = result.partial_paths() or None
                job.status = "cancelled"
                self._emit(job, "cancelled")
            else:
                job.result = result
                job.status = "done"
                self._emit(job, "done")

    def _work(self) -> None:
        while (job := self._start_next()) is not None:
            reporter = _JobProgress(self, job)
            try:
                result = job.run(reporter)
            except JobCancelled as exc:
                with self.condition:
                    self._flush_progress(job)
                    job.partial = exc.partial
                    job.status = "cancelled"
                    self._emit(job, "cancelled")
            except RenderError as exc:
                # ffmpeg 오류 상세에는 자막 내용이 섞일 수 있다.
                report_failure(exc, "error")
                with self.condition:
                    self._flush_progress(job)
                    job.partial = _failure_partial(exc)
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
                    job.partial = _failure_partial(exc)
                    job.status = "failed"
                    job.error = _one_line(f"실패: {exc}")
                    self._emit(job, "failed")
            except BaseException as exc:
                log_unexpected(exc)
                with self.condition:
                    self._flush_progress(job)
                    job.partial = _failure_partial(exc)
                    job.status = "failed"
                    job.error = f"내부 오류({type(exc).__name__})"
                    self._emit(job, "failed")
            else:
                self._finish(job, result)
            finally:
                # 실패·취소로 끝난 작업은 예외가 모델을 붙잡고 있어 단계 끝에서 비우지 못한다.
                # 성공한 작업은 단계마다 이미 비웠다.
                # gc 한 번에 수십 ms라 모든 작업에 돌리지 않는다.
                if job.status != "done":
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

        Demucs 분리, 음높이 추출, Whisper 정렬은 내부 취소 지점이 없다.
        제한 시간이 지나면 데몬 작업자를 기다리지 않으며 임시 파일이 남을 수 있다.
        """
        self.request_shutdown()
        self._worker.join(timeout)
