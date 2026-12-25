"""예외를 오류 응답으로 바꾸는 처리기."""

from __future__ import annotations

import re

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from thebooth import library, recording
from thebooth.jobs import QueueStopped
from thebooth.server.responses import error


def add_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(RequestValidationError)
    async def validation_error(_request: Request, _exc: RequestValidationError) -> JSONResponse:
        if _request.method == "PUT" and re.fullmatch(r"/songs/[^/]+/timing", _request.url.path):
            problems = []
            for item in _exc.errors():
                loc = item.get("loc", ())
                position = loc[2] if len(loc) > 2 and loc[1] == "blocks" else None
                body = _exc.body
                blocks = body.get("blocks", []) if isinstance(body, dict) else []
                entry = (
                    blocks[position]
                    if isinstance(position, int) and position < len(blocks)
                    else None
                )
                index = entry.get("index", -1) if isinstance(entry, dict) else -1
                if type(index) is not int:
                    index = -1
                problems.append(
                    {
                        "index": index,
                        "level": "error",
                        "code": "invalid_request",
                        "message": (
                            f"{index + 1}번째 블록의 요청 형식이 올바르지 않습니다."
                            if index >= 0
                            else "블록 요청 형식이 올바르지 않습니다."
                        ),
                    }
                )
            return JSONResponse(
                {"error": "요청 형식이 올바르지 않습니다.", "problems": problems}, status_code=400
            )
        return error("요청 형식 또는 옵션이 올바르지 않습니다.", 400)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        return error("요청한 경로 또는 메서드를 사용할 수 없습니다.", exc.status_code)

    @app.exception_handler(QueueStopped)
    async def queue_stopped(_request: Request, _exc: QueueStopped) -> JSONResponse:
        return error("서버가 종료 중입니다", 503)

    @app.exception_handler(library.SongNotFound)
    async def song_not_found(_request: Request, _exc: library.SongNotFound) -> JSONResponse:
        return error("곡을 찾을 수 없습니다.", 404)

    @app.exception_handler(library.UnreadableSong)
    async def unreadable_song(_request: Request, _exc: library.UnreadableSong) -> JSONResponse:
        return error("읽을 수 없는 곡입니다.", 400)

    @app.exception_handler(recording.RecordingNotFound)
    async def recording_not_found(
        _request: Request, exc: recording.RecordingNotFound
    ) -> JSONResponse:
        return error(str(exc), 404)
