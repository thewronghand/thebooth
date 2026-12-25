"""작업 상태·진행 이벤트·취소."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi import FastAPI
from fastapi.responses import StreamingResponse

from thebooth.jobs import JobEvent
from thebooth.server.responses import error
from thebooth.server.state import ServerState


def _sse(event: str, data: dict[str, Any], event_id: int | None = None) -> str:
    prefix = f"id: {event_id}\n" if event_id is not None else ""
    return f"{prefix}event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _event(event: JobEvent) -> str:
    return _sse(event.event, event.data, event.id)


def add_job_routes(app: FastAPI, state: ServerState) -> None:
    queue = state.queue

    @app.get("/jobs")
    def list_jobs() -> list[dict[str, Any]]:
        return queue.recent()

    @app.get("/jobs/{job_id}")
    def get_job(job_id: str) -> Any:
        snapshot = queue.get(job_id)
        return snapshot if snapshot is not None else error("작업을 찾을 수 없습니다.", 404)

    @app.get("/jobs/{job_id}/events")
    def events(job_id: str) -> Any:
        initial = queue.snapshot_with_sequence(job_id)
        if initial is None:
            return error("작업을 찾을 수 없습니다.", 404)
        snapshot, cursor = initial

        async def stream() -> AsyncIterator[str]:
            nonlocal cursor
            yield _sse("status", snapshot, cursor)
            terminal_sent = False
            while True:
                items, finished = await asyncio.to_thread(queue.wait_events, job_id, cursor, 15.0)
                for item in items:
                    cursor = item.id
                    terminal_sent = item.event in ("done", "failed", "cancelled")
                    yield _event(item)
                if finished:
                    if not terminal_sent:
                        terminal = queue.terminal_event(job_id)
                        if terminal is not None:
                            yield _event(terminal)
                    return
                if not items:
                    yield ": ping\n\n"

        return StreamingResponse(
            stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"}
        )

    @app.post("/jobs/{job_id}/cancel", status_code=202)
    def cancel(job_id: str) -> Any:
        result = queue.cancel(job_id)
        if result is None:
            return error("작업을 찾을 수 없습니다.", 404)
        if not result:
            return error("이미 끝난 작업입니다.", 409)
        return {"ok": True}
