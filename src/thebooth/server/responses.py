"""여러 영역이 함께 쓰는 응답."""

from __future__ import annotations

import asyncio
import os
from collections.abc import AsyncIterator
from pathlib import Path

from fastapi.responses import JSONResponse, StreamingResponse
from starlette.background import BackgroundTask


def error(text: str, status: int) -> JSONResponse:
    return JSONResponse({"error": " ".join(text.splitlines())}, status_code=status)


def playback_response(path: Path, gain: float, reduction: float | None = None) -> StreamingResponse:
    # 경로의 교체·삭제 전에 핸들을 열어 놓고 응답 종료 시 닫는다.
    stream = path.open("rb")

    async def chunks() -> AsyncIterator[bytes]:
        try:
            while chunk := await asyncio.to_thread(stream.read, 65536):
                yield chunk
        finally:
            stream.close()

    headers = {
        "Cache-Control": "private, no-store",
        "X-Thebooth-Gain": str(gain),
        "Content-Length": str(os.fstat(stream.fileno()).st_size),
    }
    if reduction is not None:
        headers["X-Thebooth-Reduction"] = str(reduction)
    return StreamingResponse(
        chunks(),
        media_type="audio/wav",
        headers=headers,
        background=BackgroundTask(stream.close),
    )
