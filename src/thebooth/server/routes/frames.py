"""앱 화면이 그려 보내는 비주얼라이저 프레임."""

from __future__ import annotations

import asyncio
from typing import Any

from fastapi import FastAPI, Request

from thebooth.server.requests import VisualizerFailure
from thebooth.server.responses import error
from thebooth.server.state import ServerState
from thebooth.visualizer.live import Rejected


def add_frame_routes(app: FastAPI, state: ServerState) -> None:
    frame_requests = state.frame_requests

    @app.get("/visualizer/requests")
    async def visualizer_requests(after: int = -1) -> dict[str, Any]:
        return await asyncio.to_thread(frame_requests.wait, after)

    @app.get("/visualizer/requests/{request_id}")
    def visualizer_request(request_id: str) -> Any:
        request = frame_requests.get(request_id)
        if request is None:
            return error("끝났거나 없는 요청입니다.", 409)
        return request.spec

    @app.post("/visualizer/requests/{request_id}/frames")
    async def visualizer_frames(request_id: str, seq: int, request: Request) -> Any:
        frames = frame_requests.get(request_id)
        if frames is None:
            return error("끝났거나 없는 요청입니다.", 409)
        try:
            length = int(request.headers.get("content-length", "-1"))
        except ValueError:
            length = -1
        try:
            frames.expect(seq, length)
            body = await request.body()
            await asyncio.to_thread(frames.write, seq, body)
        except Rejected as exc:
            return error(str(exc), exc.status)
        return {"ok": True}

    @app.post("/visualizer/requests/{request_id}/fail")
    def visualizer_failed(request_id: str, body: VisualizerFailure) -> Any:
        frames = frame_requests.get(request_id)
        if frames is None:
            return error("끝났거나 없는 요청입니다.", 409)
        frames.fail(body.message)
        return {"ok": True}
