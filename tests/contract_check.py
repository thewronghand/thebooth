"""테스트가 부른 서버의 JSON 응답을 `server.contract`와 비교한다."""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable, MutableMapping
from functools import cache
from typing import Any

import pytest
from fastapi import FastAPI
from pydantic import TypeAdapter, ValidationError

from thebooth.server import contract

type Scope = MutableMapping[str, Any]
type Message = MutableMapping[str, Any]
type Receive = Callable[[], Awaitable[Message]]
type Send = Callable[[Message], Awaitable[None]]

mismatches: list[str] = []


@cache
def _adapter(key: str) -> TypeAdapter[Any]:
    shape: Any = contract.RESPONSES[key]
    return TypeAdapter(shape)


def problem(key: str, body: str) -> str | None:
    """응답이 약속과 다르면 그 이유."""
    if key not in contract.RESPONSES:
        return f"{key}: contract.RESPONSES에 없는 JSON 응답입니다."
    try:
        value = _adapter(key).validate_json(body, strict=True)
    except ValidationError as exc:
        return f"{key}: {exc}"
    # 모르는 필드는 검증에서 빠지므로 되돌린 값이 원래 응답과 달라진다.
    kept, sent = _adapter(key).dump_python(value, mode="json"), json.loads(body)
    return None if kept == sent else f"{key}: 약속에 없는 필드가 있습니다. {_extra(sent, kept)}"


def _extra(sent: Any, kept: Any, path: str = "") -> list[str]:
    if isinstance(sent, dict) and isinstance(kept, dict):
        found = [f"{path}.{name}" for name in sent if name not in kept]
        return found + [
            item
            for name in kept
            if name in sent
            for item in _extra(sent[name], kept[name], f"{path}.{name}")
        ]
    if isinstance(sent, list) and isinstance(kept, list):
        return [
            item
            for index, (left, right) in enumerate(zip(sent, kept, strict=True))
            for item in _extra(left, right, f"{path}[{index}]")
        ]
    return []


def _bodies(kind: str, body: bytes) -> list[str]:
    text = body.decode("utf-8")
    if kind.startswith("application/json"):
        return [text]
    if kind.startswith("text/event-stream"):
        return [line[6:] for line in text.split("\n") if line.startswith("data: ")]
    return []


def install(patch: pytest.MonkeyPatch) -> None:
    call = FastAPI.__call__

    async def checked(app: FastAPI, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await call(app, scope, receive, send)
            return
        status, kind, body = 0, "", bytearray()

        async def watched(message: Message) -> None:
            nonlocal status, kind
            if message["type"] == "http.response.start":
                status = message["status"]
                kind = dict(message["headers"]).get(b"content-type", b"").decode()
            elif kind.startswith(("application/json", "text/event-stream")):
                body.extend(message.get("body", b""))
                # 받는 쪽이 응답을 다 받기 전에 비교해야 그 테스트의 결과로 남는다.
                if not message.get("more_body", False):
                    compare()
            await send(message)

        def compare() -> None:
            route = scope.get("route")
            if route is not None and 200 <= status < 300:
                key = f"{scope['method']} {route.path}"
                found = [problem(key, item) for item in _bodies(kind, bytes(body))]
                mismatches.extend(item for item in found if item is not None)

        await call(app, scope, receive, watched)

    patch.setattr(FastAPI, "__call__", checked)
