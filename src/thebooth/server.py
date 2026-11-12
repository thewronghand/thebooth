"""Electron이 사용하는 127.0.0.1 전용 HTTP 사이드카."""

from __future__ import annotations

import asyncio
import hmac
import json
import os
import socket
import sys
import threading
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from importlib.metadata import version
from pathlib import Path
from typing import TYPE_CHECKING, Any, Literal, TypedDict, cast

import uvicorn
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from starlette.exceptions import HTTPException as StarletteHTTPException

from thebooth import keys, models, paths, pipeline
from thebooth.jobs import JobEvent, JobQueue, QueueStopped, log_unexpected
from thebooth.progress import Progress

if TYPE_CHECKING:
    from thebooth.align import Aligner
    from thebooth.pitch import PitchExtractor


def package_version() -> str:
    return version("thebooth")


def valid_token(token: str | None) -> bool:
    return token is not None and len(token) >= 32


def allowed_origins(value: str) -> list[str]:
    origins = [origin.strip() for origin in value.split(",") if origin.strip()]
    if "*" in origins or "null" in origins:
        raise ValueError("THEBOOTH_ALLOWED_ORIGINS에 * 또는 null을 사용할 수 없습니다.")
    return origins


class MakeOptions(TypedDict):
    models_root: Path
    vocals_output: Path | None
    mr_method: Literal["stems", "subtract"]
    model_id: str
    separator_factory: Callable[[], tuple[pipeline.Separator, str]] | None
    guide: bool
    guide_level_db: float
    pitch_extractor: Literal["fcpe", "rmvpe"]
    pitch_factory: Callable[[], tuple[PitchExtractor, str]] | None
    lyrics: Path | None
    lyrics_extra: Path | None
    lyrics_lang: str
    video_output: Path | None
    aligner_factory: Callable[[], tuple[Aligner, str]] | None
    video_renderer: Callable[[Path, Path, Path], None] | None


class MakeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    input_path: Path
    output_path: Path
    key: int = Field(default=0, ge=-12, le=12)
    gender: str | None = None
    vocals_output: Path | None = None
    mr_method: str = "stems"
    model_id: str = pipeline.DEFAULT_MODEL_ID
    guide: bool = False
    guide_level_db: float = Field(
        default=pipeline.GUIDE_LEVEL_DEFAULT_DB,
        ge=pipeline.GUIDE_LEVEL_MIN_DB,
        le=pipeline.GUIDE_LEVEL_MAX_DB,
    )
    pitch_extractor: str = "fcpe"
    lyrics: Path | None = None
    lyrics_extra: Path | None = None
    lyrics_lang: str = "ja"
    video_output: Path | None = None

    @field_validator(
        "input_path", "output_path", "vocals_output", "lyrics", "lyrics_extra", "video_output"
    )
    @classmethod
    def absolute_paths(cls, value: Path | None) -> Path | None:
        if value is not None and not value.is_absolute():
            raise ValueError("경로는 절대 경로여야 합니다.")
        return value


def _error(text: str, status: int) -> JSONResponse:
    return JSONResponse({"error": " ".join(text.splitlines())}, status_code=status)


def _sse(event: str, data: dict[str, Any], event_id: int | None = None) -> str:
    prefix = f"id: {event_id}\n" if event_id is not None else ""
    return f"{prefix}event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _event(event: JobEvent) -> str:
    return _sse(event.event, event.data, event.id)


def create_app(
    token: str,
    *,
    origins: list[str] | None = None,
    models_root: Path | None = None,
    cache_root: Path | None = None,
    separator_factory: Callable[[], tuple[pipeline.Separator, str]] | None = None,
    pitch_factory: Callable[[], tuple[PitchExtractor, str]] | None = None,
    aligner_factory: Callable[[], tuple[Aligner, str]] | None = None,
    video_renderer: Callable[[Path, Path, Path], None] | None = None,
    shutdown: Callable[[], None] | None = None,
) -> FastAPI:
    if not valid_token(token):
        raise ValueError("THEBOOTH_TOKEN은 32자 이상이어야 합니다.")
    allowed = set(origins or [])
    if "*" in allowed or "null" in allowed:
        raise ValueError("출처에 * 또는 null을 사용할 수 없습니다.")
    model_dir = models_root if models_root is not None else paths.models_dir()
    cache_dir = cache_root if cache_root is not None else paths.cache_dir()
    queue = JobQueue()

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        yield
        await asyncio.to_thread(queue.shutdown)

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.jobs = queue

    @app.middleware("http")
    async def authorize(request: Request, call_next: Any) -> Any:
        origin = request.headers.get("origin")
        if request.method == "OPTIONS":
            if origin in allowed and request.headers.get("access-control-request-method"):
                response = Response(status_code=204)
            else:
                response = _error("인증이 필요합니다.", 401)
        else:
            authorization = request.headers.get("authorization", "")
            scheme, separator, credentials = authorization.partition(" ")
            candidate = credentials if separator and scheme.lower() == "bearer" else ""
            # 쿼리 토큰은 EventSource 엔드포인트에만 허용한다.
            query_token = (
                request.query_params.get("token", "")
                if request.url.path.endswith("/events")
                else ""
            )
            authorized = any(
                hmac.compare_digest(item.encode("utf-8"), token.encode("utf-8"))
                for item in (candidate, query_token)
                if item
            )
            if not authorized:
                response = _error("인증이 필요합니다.", 401)
            else:
                try:
                    response = await call_next(request)
                except Exception as exc:
                    log_unexpected(exc)
                    response = _error(f"내부 오류({type(exc).__name__})", 500)
        if origin in allowed:
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Vary"] = "Origin"
            if request.method == "OPTIONS":
                response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
                response.headers["Access-Control-Allow-Headers"] = (
                    "Authorization, Content-Type, Last-Event-ID"
                )
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_error(_request: Request, _exc: RequestValidationError) -> JSONResponse:
        return _error("요청 형식 또는 옵션이 올바르지 않습니다.", 400)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        return _error("요청한 경로 또는 메서드를 사용할 수 없습니다.", exc.status_code)

    @app.exception_handler(QueueStopped)
    async def queue_stopped(_request: Request, _exc: QueueStopped) -> JSONResponse:
        return _error("서버가 종료 중입니다", 503)

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {"ok": True, "version": package_version()}

    @app.get("/models")
    def model_list() -> list[dict[str, Any]]:
        return [
            {
                "id": spec.id,
                "arch": spec.arch,
                "purpose": spec.purpose,
                "description": spec.description,
                "license": spec.license,
                "size": spec.total_size,
                "installed": models.is_installed(spec, model_dir),
                "supported": models.supports_platform(spec),
            }
            for spec in models.load_manifest()
        ]

    @app.post("/models/{model_id}/pull", status_code=202)
    def pull(model_id: str) -> Any:
        try:
            spec = models.get_spec(model_id)
        except KeyError as exc:
            return _error(str(exc.args[0]), 404)
        if not models.supports_platform(spec):
            return _error(f"{model_id}: 이 플랫폼을 지원하지 않습니다.", 400)
        job_id = queue.submit(
            "pull", lambda progress: models.pull(spec, model_dir, progress=progress)
        )
        return {"job_id": job_id}

    @app.post("/jobs/make", status_code=202)
    def make(body: MakeRequest) -> Any:
        try:
            semitones = keys.total_semitones(cast(keys.GenderSwitch | None, body.gender), body.key)
            options: MakeOptions = {
                "models_root": model_dir,
                "vocals_output": body.vocals_output,
                "mr_method": cast(Literal["stems", "subtract"], body.mr_method),
                "model_id": body.model_id,
                "separator_factory": separator_factory,
                "guide": body.guide,
                "guide_level_db": body.guide_level_db,
                "pitch_extractor": cast(Literal["fcpe", "rmvpe"], body.pitch_extractor),
                "pitch_factory": pitch_factory,
                "lyrics": body.lyrics,
                "lyrics_extra": body.lyrics_extra,
                "lyrics_lang": body.lyrics_lang,
                "video_output": body.video_output,
                "aligner_factory": aligner_factory,
                "video_renderer": video_renderer,
            }
            # 서버는 입력을 읽기 전에 분리 캐시의 존재를 알 수 없어 모델 설치를 요구한다.
            prepared = pipeline.validate_make(
                body.input_path, body.output_path, semitones, **options, check_separator=True
            )
            required_files = tuple(
                (path, path.stat().st_size)
                for path in (prepared.pitch_checkpoint, prepared.align_checkpoint, prepared.ffmpeg)
                if path is not None
            )
        except KeyError as exc:
            return _error(str(exc.args[0]), 400)
        except (models.ModelNotInstalledError, ValueError, OSError) as exc:
            return _error(str(exc), 400)

        def run(progress: Progress) -> pipeline.MakeResult:
            # 큐 대기 중 파일이 사라질 수 있으므로 무거운 사전 검사 대신 존재·크기만 재확인한다.
            progress.check_cancelled()
            if separator_factory is None:
                models.require_installed(body.model_id, model_dir)
            if prepared.ffmpeg is not None:
                from thebooth import tools

                if tools.ffmpeg_path(model_dir) != prepared.ffmpeg:
                    raise models.ModelNotInstalledError("준비된 ffmpeg 경로가 바뀌었습니다.")
            for path, size in required_files:
                if not path.is_file() or path.stat().st_size != size:
                    raise models.ModelNotInstalledError(
                        f"준비된 파일이 없거나 크기가 바뀌었습니다: {path}"
                    )
            return pipeline.make(
                body.input_path,
                body.output_path,
                semitones,
                cache_root=cache_dir,
                progress=progress,
                prepared=prepared,
                **options,
            )

        return {"job_id": queue.submit("make", run)}

    @app.get("/jobs")
    def list_jobs() -> list[dict[str, Any]]:
        return queue.recent()

    @app.get("/jobs/{job_id}")
    def get_job(job_id: str) -> Any:
        snapshot = queue.get(job_id)
        return snapshot if snapshot is not None else _error("작업을 찾을 수 없습니다.", 404)

    @app.get("/jobs/{job_id}/events")
    def events(job_id: str, request: Request) -> Any:
        snapshot = queue.get(job_id)
        if snapshot is None:
            return _error("작업을 찾을 수 없습니다.", 404)
        last_id = request.headers.get("last-event-id", "0")
        try:
            cursor = int(last_id)
            if cursor < 0:
                raise ValueError
        except ValueError:
            return _error("Last-Event-ID가 올바르지 않습니다.", 400)

        async def stream() -> AsyncIterator[str]:
            nonlocal cursor
            yield _sse("status", snapshot)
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
            return _error("작업을 찾을 수 없습니다.", 404)
        if not result:
            return _error("이미 끝난 작업입니다.", 409)
        return {"ok": True}

    @app.post("/shutdown")
    def stop() -> dict[str, bool]:
        queue.request_shutdown()
        if shutdown is not None:
            shutdown()
        return {"ok": True}

    return app


def _watch_parent(on_eof: Callable[[], None]) -> None:
    try:
        descriptor = sys.stdin.fileno()
    except Exception:
        print("부모 감시 비활성", file=sys.stderr, flush=True)
        return
    try:
        while os.read(descriptor, 4096):
            pass
    except (OSError, TypeError, ValueError):
        print("부모 감시 비활성", file=sys.stderr, flush=True)
        return
    on_eof()


def serve(port: int = 0) -> None:
    token = os.environ.get("THEBOOTH_TOKEN")
    if not valid_token(token):
        raise ValueError("THEBOOTH_TOKEN은 32자 이상이어야 합니다.")
    assert token is not None
    origins = allowed_origins(os.environ.get("THEBOOTH_ALLOWED_ORIGINS", ""))
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        if os.name == "nt":
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)  # type: ignore[attr-defined]
        sock.bind(("127.0.0.1", port))
        sock.listen(128)
        actual_port = sock.getsockname()[1]
        holder: list[uvicorn.Server] = []
        app = create_app(
            token, origins=origins, shutdown=lambda: setattr(holder[0], "should_exit", True)
        )

        class ReadyServer(uvicorn.Server):
            async def shutdown(self, sockets: list[socket.socket] | None = None) -> None:
                app.state.jobs.request_shutdown()
                await super().shutdown(sockets=sockets)

            async def startup(self, sockets: list[socket.socket] | None = None) -> None:
                await super().startup(sockets=sockets)
                if not self.should_exit:
                    print(
                        json.dumps(
                            {"event": "ready", "port": actual_port, "version": package_version()}
                        ),
                        flush=True,
                    )
                    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
                    sys.stdout = sys.stderr

        server = ReadyServer(
            uvicorn.Config(app, host="127.0.0.1", port=actual_port, access_log=False)
        )
        holder.append(server)

        def parent_closed() -> None:
            app.state.jobs.request_shutdown()
            server.should_exit = True

        threading.Thread(
            target=_watch_parent, args=(parent_closed,), name="thebooth-stdin", daemon=True
        ).start()
        server.run(sockets=[sock])
    finally:
        sock.close()
