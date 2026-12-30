"""토큰 인증과 출처 허용."""

from __future__ import annotations

import hmac
import re

from fastapi import FastAPI, Request
from fastapi.responses import Response
from starlette.middleware.base import RequestResponseEndpoint

from thebooth.failures import log_unexpected
from thebooth.server.responses import error


def valid_token(token: str | None) -> bool:
    return token is not None and len(token) >= 32


def allowed_origins(value: str) -> list[str]:
    origins = [origin.strip() for origin in value.split(",") if origin.strip()]
    if "*" in origins or "null" in origins:
        raise ValueError("THEBOOTH_ALLOWED_ORIGINS에 * 또는 null을 사용할 수 없습니다.")
    return origins


def add_auth(app: FastAPI, token: str, allowed: set[str]) -> None:
    @app.middleware("http")
    async def authorize(request: Request, call_next: RequestResponseEndpoint) -> Response:
        origin = request.headers.get("origin")
        if request.method == "OPTIONS":
            if origin in allowed and request.headers.get("access-control-request-method"):
                response = Response(status_code=204)
            else:
                response = error("인증이 필요합니다.", 401)
        else:
            authorization = request.headers.get("authorization", "")
            scheme, separator, credentials = authorization.partition(" ")
            candidate = credentials if separator and scheme.lower() == "bearer" else ""
            # EventSource와 미디어 요소는 인증 헤더를 직접 설정할 수 없다.
            query_token = (
                request.query_params.get("token", "")
                if request.method == "GET"
                and re.fullmatch(
                    r"/jobs/[^/]+/events|/songs/[0-9]{8}-[0-9a-f]{6}/"
                    r"(?:audio|preview/video|preview/background|preview/slots/[a-z]+|taste/source|taste/[^/]+/audio)",
                    request.url.path,
                )
                else ""
            )
            authorized = any(
                hmac.compare_digest(item.encode("utf-8"), token.encode("utf-8"))
                for item in (candidate, query_token)
                if item
            )
            if not authorized:
                response = error("인증이 필요합니다.", 401)
            else:
                try:
                    response = await call_next(request)
                except Exception as exc:
                    log_unexpected(exc)
                    response = error(f"내부 오류({type(exc).__name__})", 500)
        if origin in allowed:
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Vary"] = "Origin"
            response.headers["Access-Control-Expose-Headers"] = (
                "X-Thebooth-Gain, X-Thebooth-Reduction"
            )
            if request.method == "OPTIONS":
                response.headers["Access-Control-Allow-Methods"] = (
                    "GET, POST, PATCH, PUT, DELETE, OPTIONS"
                )
                response.headers["Access-Control-Allow-Headers"] = (
                    "Authorization, Content-Type, Last-Event-ID"
                )
        return response
