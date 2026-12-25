"""Electron이 사용하는 127.0.0.1 전용 HTTP 사이드카."""

from __future__ import annotations

import asyncio
import dataclasses
import errno
import hmac
import json
import math
import os
import re
import socket
import sys
import threading
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager, suppress
from importlib.metadata import version
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, Any, Literal

import numpy as np
import uvicorn
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from starlette.background import BackgroundTask
from starlette.exceptions import HTTPException as StarletteHTTPException

from thebooth import (
    audio,
    fonts,
    library,
    lyrics,
    lyrics_editor,
    models,
    paths,
    pipeline,
    playback,
    preview_video,
    project,
    recent,
    recording,
    taste,
    timing,
    video_options,
    write_access,
)
from thebooth.jobs import JobEvent, JobQueue, QueueStopped, log_unexpected
from thebooth.note import Note
from thebooth.progress import Progress
from thebooth.tone import ToneChoice
from thebooth.visualizer.common import SquareView, VisualizerStyle, WideView
from thebooth.visualizer.live import FrameRequests, Rejected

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


class SongCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # 없으면 음원 없는 새 프로젝트
    source_path: Path | None = None
    title: str | None = None

    @field_validator("source_path")
    @classmethod
    def absolute_path(cls, value: Path | None) -> Path | None:
        if value is not None and not value.is_absolute():
            raise ValueError("경로는 절대 경로여야 합니다.")
        return value


class SourceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    path: Path

    @field_validator("path")
    @classmethod
    def absolute_path(cls, value: Path) -> Path:
        if not value.is_absolute():
            raise ValueError("경로는 절대 경로여야 합니다.")
        return value


class ProjectSaveRequest(SourceRequest):
    song_id: str


class ProjectOpenRequest(SourceRequest):
    # 원곡을 찾지 못했을 때 사용자가 고른 파일
    relink: Path | None = None
    # 저장 안 한 작업 공간과 파일 내용이 다를 때(workspace_dirty) 사용자가 고른 쪽
    on_conflict: Literal["keep_workspace", "use_file"] | None = None

    @field_validator("relink")
    @classmethod
    def absolute_relink(cls, value: Path | None) -> Path | None:
        if value is not None and not value.is_absolute():
            raise ValueError("경로는 절대 경로여야 합니다.")
        return value


class RecentRemoveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    path: str


class MigrateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    song_id: str
    directory: Path


class TakeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    frame: int = Field(ge=0)
    frames: int = Field(gt=0)
    position: float = Field(ge=0, allow_inf_nan=False)
    semitones: int = Field(ge=-playback.MAX_SEMITONES, le=playback.MAX_SEMITONES)


class RecordingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    takes: list[TakeRequest] = Field(min_length=1)
    mr_method: Literal["stems", "subtract"] = "stems"


class RecordingExportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    output_dir: Path
    voice_db: float = Field(ge=-24, le=24, allow_inf_nan=False)

    @field_validator("output_dir")
    @classmethod
    def absolute_path(cls, value: Path) -> Path:
        if not value.is_absolute():
            raise ValueError("경로는 절대 경로여야 합니다.")
        return value


class ProbeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    directory: Path


class MakeSettingsPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model_id: str | None = None
    pitch_extractor: Literal["fcpe", "rmvpe"] | None = None
    lyrics_lang: str | None = None


class SongPatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = None
    artist: str | None = Field(default=None, max_length=200)
    make_settings: MakeSettingsPatch | None = None
    export_defaults: library.ScreenSettings | None = None
    # 편집기 믹서의 키: 내보내기 키 목록의 첫 항목을 서버에서 바꾼다
    mixer_key: library.Variant | None = None


class BackgroundRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    image_path: Path

    @field_validator("image_path")
    @classmethod
    def absolute_path(cls, value: Path) -> Path:
        if not value.is_absolute():
            raise ValueError("배경 이미지 경로는 절대 경로여야 합니다.")
        return value


class LyricsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lyrics_path: Path
    lyrics_extra_path: Path | None = None
    lyrics_lang: str = "ja"

    @field_validator("lyrics_path", "lyrics_extra_path")
    @classmethod
    def absolute_paths(cls, value: Path | None) -> Path | None:
        if value is not None and not value.is_absolute():
            raise ValueError("경로는 절대 경로여야 합니다.")
        return value


class ParseLyricsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str
    language: Literal["ja", "ko", "en", "zh"]
    ruby: bool = False
    format: Literal["auto", "three_line", "lines"] = "auto"


class RubyDecision(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    ruby: list[int]


class EditorRequest(ParseLyricsRequest):
    blocks: list[RubyDecision]


class TimingBatchItem(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    index: int
    chars: list[list[float]] | None = None
    span: list[float] | None = None


class TimingBatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    blocks: list[TimingBatchItem]


class NotesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    # null이면 고친 음표를 버리고 자동 결과로 돌아간다.
    # JSON 배열은 list라 strict 모델이 tuple로 받지 않는다. 배열 자리만 느슨하게 받는다.
    notes: list[Annotated[tuple[float, float, int], Field(strict=False)]] | None


def _vocal_notes(value: library.VocalNotes) -> dict[str, Any]:
    def rows(notes: list[Note]) -> list[list[float]]:
        return [[note.start, note.end, note.midi] for note in notes]

    return {"notes": rows(value.notes), "auto": rows(value.auto), "edited": value.edited}


class PreviewSubtitlesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    resolution: Literal["1280x720", "1920x1080"]
    box: bool
    box_opacity: int = Field(ge=10, le=100)
    draft: list[TimingBatchItem]
    ruby: bool | None = None
    title_card: library.TitleCard | None = None
    countdown: library.Countdown | None = None
    pitch_bars: bool | None = None
    square_view: SquareView | None = None
    wide_view: WideView | None = None
    box_tone: ToneChoice | None = None
    background: video_options.Background | None = None
    visualizer_style: VisualizerStyle = "smooth"


class VisualizerFailure(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str = Field(max_length=500)


class KeyPreviewRequest(library.StrictModel):
    semitones: int = Field(ge=-12, le=12)
    gender: Literal["m2f", "f2m"] | None = None
    start: float = Field(ge=0)
    duration: float = Field(default=20, gt=0, le=20)
    mr_method: Literal["stems", "subtract"] = "stems"
    guide: bool = False
    guide_db: float = Field(
        default=pipeline.GUIDE_LEVEL_DEFAULT_DB,
        ge=pipeline.GUIDE_LEVEL_MIN_DB,
        le=pipeline.GUIDE_LEVEL_MAX_DB,
    )


class TasteRequest(library.StrictModel):
    model_id: str = Field(min_length=1, max_length=100)
    start: float = Field(ge=0, le=86400)


class JobConflict(ValueError):
    pass


def _error(text: str, status: int) -> JSONResponse:
    return JSONResponse({"error": " ".join(text.splitlines())}, status_code=status)


MODEL_FILE_IN_USE = (
    "다른 프로그램이 모델 파일을 쓰고 있어요. 그 프로그램(백신 검사·탐색기 미리보기 등)을 닫은 뒤 "
    "다시 시도해 주세요."
)
MODEL_DELETE_FAILED = "모델 파일을 지우지 못했어요. 잠시 후 다시 시도해 주세요."


def _model_delete_error(exc: ValueError | OSError) -> JSONResponse:
    """모델 파일 삭제(삭제·재설치) 실패 응답.

    ValueError는 경로 검사 거부라 모델 id만 담긴 문구를 그대로 보인다. OSError 원문(전체 경로,
    WinError 32 등)은 stderr에만 남기고 사용자에게는 줄인 문구를 보인다. Windows 공유 위반(32·33)과
    사용 중(EBUSY)·권한 거부는 다른 프로그램이 파일을 잡고 있는 경우로 본다.
    """
    if not isinstance(exc, OSError):
        return _error(str(exc), 400)
    print(f"모델 파일 삭제 실패: {type(exc).__name__}: {exc}", file=sys.stderr, flush=True)
    winerror = getattr(exc, "winerror", None)
    in_use = winerror in (32, 33) or exc.errno == errno.EBUSY or isinstance(exc, PermissionError)
    return _error(MODEL_FILE_IN_USE if in_use else MODEL_DELETE_FAILED, 409 if in_use else 400)


SAVED_BUT_UNREADABLE = "저장은 됐지만 곡 정보를 다시 읽지 못했어요. 프로젝트를 다시 열어 주세요."


def _write_error(action: str, directory: Path, exc: Exception) -> JSONResponse:
    """쓰기 경로(.booth 저장·옮기기·쓰기 확인)의 실패 응답.

    기록 파일에는 파일 입출력 실패(guard가 바꾼 WriteBlocked·WriteFailed, 그 밖의 OSError)만
    원문으로 남긴다. "원곡을 찾을 수 없음" 같은 일반 ValueError는 기록하지 않는다.

    권한 차단은 실제 쓰기 지점(write_access.guard)이 판정한 WriteBlocked만 본다.
    guard 밖의 PermissionError(원본 읽기 등)까지 차단으로 보면 허용 안내가 엉뚱하게 뜬다.
    """
    if isinstance(exc, (write_access.WriteBlocked, write_access.WriteFailed, OSError)):
        write_access.log_failure(action, directory, write_access.original(exc))
    if isinstance(exc, write_access.WriteBlocked):
        return JSONResponse(
            {
                "error": write_access.message(),
                "code": write_access.CODE,
                "executable": write_access.executable(),
            },
            status_code=400,
        )
    return _error(write_access.user_message(exc), 400)


def _playback_response(
    path: Path, gain: float, reduction: float | None = None
) -> StreamingResponse:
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
    songs_root: Path | None = None,
    separator_factory: Callable[[], tuple[pipeline.Separator, str]] | None = None,
    pitch_factory: Callable[[], tuple[PitchExtractor, str]] | None = None,
    aligner_factory: Callable[[], tuple[Aligner, str]] | None = None,
    video_renderer: Callable[[Path | None, Path, Path], None] | None = None,
    shutdown: Callable[[], None] | None = None,
) -> FastAPI:
    if not valid_token(token):
        raise ValueError("THEBOOTH_TOKEN은 32자 이상이어야 합니다.")
    allowed = set(origins or [])
    if "*" in allowed or "null" in allowed:
        raise ValueError("출처에 * 또는 null을 사용할 수 없습니다.")
    model_dir = models_root if models_root is not None else paths.models_dir()
    cache_dir = cache_root if cache_root is not None else paths.cache_dir()
    song_library = library.Library(
        songs_root if songs_root is not None else paths.songs_dir(), cache_dir, model_dir
    )
    recent_path = song_library.root.parent / "recent.json"
    playback.sweep_temp(song_library.root)
    taste.sweep_temp(song_library.root)
    library.sweep_source_temp(song_library.root, playback.TEMP_SWEEP_AGE_SECONDS)
    library.sweep_visualizer_previews(song_library.root)
    queue = JobQueue()
    # 앱 화면이 그려 보낼 비주얼라이저 레이어 요청(내보내기 작업이 연다).
    frame_requests = FrameRequests()
    song_jobs: dict[str, str] = {}
    # 맛보기 작업은 곡의 편집 작업(song_jobs)과 따로 둔다 — 타이밍·화면 설정 저장을 막지 않는다.
    taste_jobs: dict[str, dict[str, str]] = {}
    proxy_jobs: dict[str, str] = {}
    # 모델 id → 마지막 받기 작업 id. 받는 중인 모델은 지우지 않는다.
    pull_jobs: dict[str, str] = {}
    key_preview_lock = threading.Lock()
    peak_cache = playback.PeakCache()

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        yield
        frame_requests.stop()
        await asyncio.to_thread(queue.shutdown)

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.jobs = queue
    app.state.frames = frame_requests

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
            # EventSource와 미디어 요소는 인증 헤더를 직접 설정할 수 없다.
            query_token = (
                request.query_params.get("token", "")
                if request.method == "GET"
                and re.fullmatch(
                    r"/jobs/[^/]+/events|/songs/[0-9]{8}-[0-9a-f]{6}/"
                    r"(?:audio|preview/video|preview/background|taste/source|taste/[^/]+/audio)",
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
        return _error("요청 형식 또는 옵션이 올바르지 않습니다.", 400)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        return _error("요청한 경로 또는 메서드를 사용할 수 없습니다.", exc.status_code)

    @app.exception_handler(QueueStopped)
    async def queue_stopped(_request: Request, _exc: QueueStopped) -> JSONResponse:
        return _error("서버가 종료 중입니다", 503)

    @app.exception_handler(library.SongNotFound)
    async def song_not_found(_request: Request, _exc: library.SongNotFound) -> JSONResponse:
        return _error("곡을 찾을 수 없습니다.", 404)

    @app.exception_handler(library.UnreadableSong)
    async def unreadable_song(_request: Request, _exc: library.UnreadableSong) -> JSONResponse:
        return _error("읽을 수 없는 곡입니다.", 400)

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {"ok": True, "version": package_version()}

    def model_busy(model_id: str) -> str | None:
        """모델을 지우면 안 되는 이유.

        그 모델을 받는 중이거나, 모델을 쓸 수 있는 작업이 남아 있으면 이유를 돌려준다.

        곡 작업(만들기·내보내기·미리보기 영상·맛보기)은 어떤 모델을 쓸지 작업 안에서 정해지므로
        종류와 상관없이 대기·실행 중인 작업이 하나라도 있으면 막는다(보수적 판정).
        """

        def active(job_id: str | None) -> bool:
            snapshot = queue.get(job_id) if job_id is not None else None
            return snapshot is not None and snapshot["status"] in ("queued", "running")

        if active(pull_jobs.get(model_id)):
            return "이 모델을 받는 중입니다. 받기가 끝나거나 취소한 뒤 다시 시도해 주세요."
        song_job_ids = [*song_jobs.values(), *proxy_jobs.values()]
        song_job_ids += [job for jobs in taste_jobs.values() for job in jobs.values()]
        if any(active(job_id) for job_id in song_job_ids):
            return (
                "진행 중인 작업이 있어 지금은 모델을 지울 수 없습니다. "
                "작업이 끝난 뒤 다시 시도해 주세요."
            )
        return None

    @app.get("/models")
    def model_list() -> list[dict[str, Any]]:
        return [
            {
                "id": spec.id,
                "arch": spec.arch,
                "purpose": spec.purpose,
                "description": spec.description,
                "details": dataclasses.asdict(spec.details) if spec.details else None,
                "license": spec.license,
                "license_name": spec.license_name,
                "license_url": spec.license_url,
                "size": spec.total_size,
                "installed": models.is_installed(spec, model_dir),
                "supported": models.supports_platform(spec),
            }
            for spec in models.load_manifest()
        ]

    @app.post("/models/{model_id}/pull", status_code=202)
    def pull(model_id: str, force: bool = False) -> Any:
        """모델을 받는다. force면 manifest가 아는 기존 파일을 지우고 다시 받는다(재설치).

        같은 모델을 받는 중(대기·실행)이면 새 작업 없이 그 작업 id를 돌려준다(202).
        force도 마찬가지로 받는 중인 작업에 합류하며 파일을 지우지 않는다.
        받는 중이어도 취소를 요청한 작업이면 곧 끝나므로 합류시키지 않고 409로 거절한다.
        """
        try:
            spec = models.get_spec(model_id)
        except KeyError as exc:
            return _error(str(exc.args[0]), 404)
        if not models.supports_platform(spec):
            return _error(f"{model_id}: 이 플랫폼을 지원하지 않습니다.", 400)
        # 곡 작업 시작과 같은 잠금 안에서 확인·삭제·등록해 그 사이에 작업이 끼어들지 않게 한다.
        with song_library.lock:
            # 같은 모델을 받는 중이면(만들기 창·환경 설정에서 각각 눌러도) 새 작업 대신
            # 그 작업을 돌려준다. 재설치(force)도 마찬가지 — 받는 중인 파일을 지우지 않는다.
            current = pull_jobs.get(model_id)
            snapshot = queue.get(current) if current is not None else None
            if snapshot is not None and snapshot["status"] in ("queued", "running"):
                if snapshot["cancel_requested"]:
                    return _error(
                        "이 모델 받기를 취소하는 중입니다. 취소가 끝난 뒤 다시 시도해 주세요.", 409
                    )
                return {"job_id": current}
            if force:
                busy = model_busy(model_id)
                if busy is not None:
                    return _error(busy, 409)
                try:
                    models.delete_model(spec, model_dir)
                except (ValueError, OSError) as exc:
                    return _model_delete_error(exc)
            job_id = queue.submit(
                "pull", lambda progress: models.pull(spec, model_dir, progress=progress)
            )
            pull_jobs[model_id] = job_id
        return {"job_id": job_id}

    @app.delete("/models/{model_id}")
    def delete_model(model_id: str) -> Any:
        """manifest가 아는 그 모델 파일만 지운다.

        패키지에 들어 있는 가중치(FCPE)는 manifest에 없어 404가 된다.
        """
        try:
            spec = models.get_spec(model_id)
        except KeyError as exc:
            return _error(str(exc.args[0]), 404)
        with song_library.lock:
            busy = model_busy(model_id)
            if busy is not None:
                return _error(busy, 409)
            try:
                deleted = models.delete_model(spec, model_dir)
            except (ValueError, OSError) as exc:
                return _model_delete_error(exc)
        if not deleted:
            return _error("설치되지 않은 모델입니다.", 404)
        return {"deleted": len(deleted)}

    def active_job(song_id: str) -> dict[str, Any] | None:
        for jobs in (song_jobs, proxy_jobs):
            job_id = jobs.get(song_id)
            snapshot = queue.get(job_id) if job_id is not None else None
            if snapshot is None:
                jobs.pop(song_id, None)
            elif snapshot["status"] in ("queued", "running"):
                return {"job_id": job_id, "kind": snapshot["kind"], "status": snapshot["status"]}
        return None

    def active_tastes(song_id: str) -> dict[str, str]:
        jobs = taste_jobs.get(song_id, {})
        for taste_id, job_id in list(jobs.items()):
            snapshot = queue.get(job_id)
            if snapshot is None or snapshot["status"] not in ("queued", "running"):
                del jobs[taste_id]
        if not jobs:
            taste_jobs.pop(song_id, None)
        return dict(jobs)

    def editing_job(song_id: str) -> dict[str, Any] | None:
        job = active_job(song_id)
        return job if job is not None and job["kind"] != "proxy" else None

    @app.get("/fonts")
    def get_fonts() -> dict[str, object]:
        return fonts.list_fonts()

    @app.get("/fonts/{key}")
    def get_font(key: str) -> Any:
        result = fonts.face_file(key, song_library.root.parent / "font-cache")
        if result is None:
            return _error("미리보기에 필요한 글꼴을 찾을 수 없습니다.", 404)
        path, media = result
        return FileResponse(path, media_type=media, headers={"Cache-Control": "private, no-store"})

    def song_detail(song: library.Song) -> dict[str, Any]:
        detail = song_library.detail(song)
        detail["job"] = active_job(song.id)
        job_id = song_jobs.get(song.id)
        detail["last_job"] = queue.get(job_id) if job_id is not None else None
        proxy_id = proxy_jobs.get(song.id)
        detail["last_proxy_job"] = queue.get(proxy_id) if proxy_id is not None else None
        detail["project_state"] = project.state(song_library, song)
        return detail

    def no_active_job(song_id: str) -> None:
        if active_job(song_id) is not None:
            raise JobConflict("작업이 끝난 뒤에 음원을 바꿀 수 있습니다.")

    def no_source_change(song_id: str) -> None:
        no_active_job(song_id)
        if active_tastes(song_id):
            raise JobConflict("맛보기 작업이 끝난 뒤에 음원을 바꿀 수 있습니다.")

    def no_project_overwrite(song_id: str) -> None:
        if active_job(song_id) is not None:
            raise JobConflict("이 프로젝트의 작업이 끝난 뒤에 다시 열어 주세요.")
        if active_tastes(song_id):
            raise JobConflict("맛보기 작업이 끝난 뒤에 다시 열어 주세요.")

    def touch_recent(path: Path, song: library.Song) -> None:
        # 최근 목록 기록 실패가 저장·열기 성공을 뒤집지 않게 한다
        try:
            recent.touch(recent_path, path, song.title, song.artist)
        except (OSError, ValueError) as exc:
            print(f"최근 프로젝트 기록 실패: {type(exc).__name__}", file=sys.stderr, flush=True)

    @app.put("/songs/{song_id}/source")
    def set_source(song_id: str, body: SourceRequest) -> Any:
        try:
            with song_library.lock:
                song_library.read(song_id)
                no_source_change(song_id)
            song = song_library.set_source(
                song_id, body.path, guard=lambda: no_source_change(song_id)
            )
            with song_library.lock:
                return song_detail(song)
        except JobConflict as exc:
            return _error(str(exc), 409)
        except library.SongNotFound as exc:
            return _error(str(exc), 404)
        except (ValueError, OSError) as exc:
            return _error(str(exc), 400)

    @app.post("/projects/save")
    def save_project(body: ProjectSaveRequest) -> Any:
        try:
            song = project.save(song_library, body.song_id, body.path)
        except library.SongNotFound as exc:
            return _error(str(exc), 404)
        except (ValueError, OSError) as exc:
            return _write_error("save", body.path.parent, exc)
        # 저장은 끝났다. 최근 목록 기록 같은 부가 단계가 실패해도 실패로 세지 않게 로그만 남긴다.
        try:
            touch_recent(body.path, song)
        except Exception as exc:  # 성공한 저장을 뒤집지 않는다
            print(f"저장 뒤 최근 목록 기록 실패: {type(exc).__name__}", file=sys.stderr, flush=True)
        try:
            with song_library.lock:
                return song_detail(song)
        except library.SongNotFound as exc:
            return _error(str(exc), 404)
        except (ValueError, OSError) as exc:
            # .booth와 링크 저장은 이미 끝났다. 원문은 stderr에만, 사용자에게는 줄인 문구.
            # 쓰기 실패가 아니므로 write-failures.log에는 남기지 않는다.
            print(f"저장 뒤 곡 정보 읽기 실패: {type(exc).__name__}", file=sys.stderr, flush=True)
            return _error(SAVED_BUT_UNREADABLE, 400)

    @app.post("/projects/open")
    def open_project(body: ProjectOpenRequest) -> Any:
        try:
            result = project.open_file(
                song_library,
                body.path,
                body.relink,
                on_conflict=body.on_conflict,
                guard=no_project_overwrite,
            )
        except project.WorkspaceDirty as exc:
            return JSONResponse(
                {
                    "error": str(exc),
                    "code": "workspace_dirty",
                    "song_id": exc.song_id,
                    "other_source": exc.other_source,
                },
                status_code=409,
            )
        except JobConflict as exc:
            return _error(str(exc), 409)
        except project.SourceMissing as exc:
            return JSONResponse(
                {
                    "error": str(exc),
                    "code": "source_missing",
                    "source": exc.ref.model_dump(mode="json"),
                },
                status_code=409,
            )
        except (ValueError, OSError) as exc:
            return _error(str(exc), 400)
        with song_library.lock:
            song = song_library.read(result.song_id)
            touch_recent(body.path, song)
            return {
                "song": song_detail(song),
                "recovered": result.recovered,
                "restored": result.restored,
            }

    @app.get("/projects/recent")
    def recent_projects() -> list[dict[str, Any]]:
        return recent.entries(recent_path)

    @app.post("/projects/recent/remove")
    def remove_recent(body: RecentRemoveRequest) -> list[dict[str, Any]]:
        recent.remove(recent_path, body.path)
        return recent.entries(recent_path)

    @app.get("/projects/legacy")
    def legacy_songs() -> list[dict[str, Any]]:
        """프로젝트 파일이 생기기 전에 보관함에 만든 곡.

        제약: project 링크가 있는데 .booth가 없는 작업 공간은 여기에도 최근 목록에도
        나오지 않아 UI로 다시 갈 수 없다.
        - 새로 만들기(링크 path 없음) 후 떠날 때 "저장 안 함"을 고른 작업 공간
        - 열기 use_file(원곡이 다름)로 파일과 연결이 끊긴 기존 작업 공간
          (새 project id, path 없음)
        이 목록은 "옮길 이전 곡"만 보여 주므로 이들을 섞지 않는다.
        남은 작업 공간의 정리(복구 목록·삭제)는 4단계(파일 연결·복구·정리)에서 한다.
        """
        return [
            item
            for item in song_library.list()
            if not item.get("unreadable") and item.get("project") is None
        ]

    @app.post("/projects/migrate")
    def migrate_song(body: MigrateRequest) -> Any:
        try:
            with song_library.lock:
                no_active_job(body.song_id)
            path = project.export_legacy(song_library, body.song_id, body.directory)
        except JobConflict:
            return _error("작업이 끝난 뒤에 옮길 수 있습니다.", 409)
        except library.SongNotFound as exc:
            return _error(str(exc), 404)
        except (ValueError, OSError) as exc:
            return _write_error("migrate", body.directory, exc)
        # 옮기기는 끝났다. 최근 목록 기록 같은 부가 단계가 실패해도 실패로 세지 않게 로그만 남긴다.
        try:
            touch_recent(path, song_library.read(body.song_id))
        except Exception as exc:  # 성공한 옮기기를 뒤집지 않는다
            print(f"옮긴 곡 최근 목록 기록 실패: {type(exc).__name__}", file=sys.stderr, flush=True)
        return {"path": str(path)}

    @app.post("/fs/probe")
    def probe_folder(body: ProbeRequest) -> Any:
        """사이드카 프로세스로 폴더에 시험 파일을 쓰고 지운다.

        폴더를 고를 때마다 렌더러가 부른다.
        """
        try:
            write_access.probe(body.directory)
        except (ValueError, OSError) as exc:
            return _write_error("probe", body.directory, exc)
        return {"ok": True, "executable": write_access.executable()}

    @app.get("/songs")
    def list_songs() -> list[dict[str, Any]]:
        items = song_library.list()
        with song_library.lock:
            for item in items:
                item["job"] = active_job(item["id"])
        return items

    @app.post("/songs", status_code=201)
    def create_song(body: SongCreateRequest) -> Any:
        try:
            song = song_library.create(body.source_path, body.title)
            with song_library.lock:
                return song_detail(song)
        except (ValueError, OSError) as exc:
            return _error(str(exc), 400)

    @app.post("/lyrics/parse")
    def parse_lyrics(body: ParseLyricsRequest) -> Any:
        try:
            return lyrics_editor.parse(body.text, body.language, body.ruby, body.format)
        except ValueError as exc:
            return _error(str(exc), 400)

    @app.post("/lyrics/read")
    def read_lyrics_file(body: SourceRequest) -> Any:
        try:
            return {"text": lyrics.read_text(body.path, "가사 파일")}
        except ValueError as exc:
            return _error(str(exc), 400)
        except OSError:
            return _error(f"가사 파일을 읽을 수 없습니다: {body.path}", 400)

    @app.get("/songs/{song_id}")
    def get_song(song_id: str) -> dict[str, Any]:
        with song_library.lock:
            return song_detail(song_library.read(song_id))

    @app.patch("/songs/{song_id}")
    def update_song(song_id: str, body: SongPatchRequest) -> Any:
        with song_library.lock:
            song_library.read(song_id)
            active = active_job(song_id)
            settings = (
                body.make_settings.model_dump(exclude_unset=True)
                if body.make_settings is not None
                else None
            )
            screen = (
                body.export_defaults.model_dump(exclude_unset=True)
                if body.export_defaults is not None
                else None
            )
            if settings and active is not None and active["kind"] == "make":
                return _error("만들기 작업 중에는 설정을 바꿀 수 없습니다.", 409)
            if (
                screen
                and not set(screen) <= library.MIXER_FIELDS
                and active is not None
                and active["kind"] != "proxy"
            ):
                return _error("작업 중에는 화면 설정을 바꿀 수 없습니다.", 409)
            if (
                ("title" in body.model_fields_set and body.title is None)
                or ("make_settings" in body.model_fields_set and body.make_settings is None)
                or ("export_defaults" in body.model_fields_set and body.export_defaults is None)
                or ("mixer_key" in body.model_fields_set and body.mixer_key is None)
                # 키 목록을 바꾸는 길은 한 요청에 하나만
                or (body.mixer_key is not None and screen is not None and "variants" in screen)
                or (settings is not None and any(value is None for value in settings.values()))
            ):
                return _error("요청 형식 또는 옵션이 올바르지 않습니다.", 400)
            try:
                return song_detail(
                    song_library.update(
                        song_id,
                        title=body.title,
                        artist=body.artist,
                        update_artist="artist" in body.model_fields_set,
                        settings=settings,
                        screen=screen,
                        mixer_key=body.mixer_key,
                    )
                )
            except (KeyError, ValueError, OSError) as exc:
                return _error(str(exc.args[0]) if isinstance(exc, KeyError) else str(exc), 400)

    @app.put("/songs/{song_id}/background")
    def set_song_background(song_id: str, body: BackgroundRequest) -> Any:
        with song_library.lock:
            song_library.read(song_id)
            if editing_job(song_id) is not None:
                return _error("작업 중에는 배경 이미지를 바꿀 수 없습니다.", 409)
        try:
            with song_library.prepare_background(body.image_path) as prepared, song_library.lock:
                song_library.read(song_id)
                if editing_job(song_id) is not None:
                    return _error("작업 중에는 배경 이미지를 바꿀 수 없습니다.", 409)
                song = song_library.install_background(song_id, prepared)
            return song_detail(song)
        except (library.SongNotFound, library.UnreadableSong):
            raise
        except (ValueError, OSError) as exc:
            return _error(str(exc), 400)

    @app.delete("/songs/{song_id}/background")
    def delete_song_background(song_id: str) -> Any:
        with song_library.lock:
            song_library.read(song_id)
            if editing_job(song_id) is not None:
                return _error("작업 중에는 배경 이미지를 바꿀 수 없습니다.", 409)
            try:
                return song_detail(song_library.delete_background(song_id))
            except (ValueError, OSError) as exc:
                return _error(str(exc), 400)

    @app.put("/songs/{song_id}/lyrics")
    def set_song_lyrics(song_id: str, body: LyricsRequest) -> Any:
        with song_library.lock:
            song_library.read(song_id)
            active = active_job(song_id)
            if active is not None and active["kind"] == "make":
                return _error("만들기 작업 중에는 가사를 바꿀 수 없습니다.", 409)
            try:
                return song_detail(
                    song_library.set_lyrics(
                        song_id, body.lyrics_path, body.lyrics_extra_path, body.lyrics_lang
                    )
                )
            except (ValueError, OSError) as exc:
                return _error(str(exc), 400)

    @app.delete("/songs/{song_id}/lyrics")
    def delete_song_lyrics(song_id: str) -> Any:
        with song_library.lock:
            song_library.read(song_id)
            active = active_job(song_id)
            if active is not None and active["kind"] == "make":
                return _error("만들기 작업 중에는 가사를 바꿀 수 없습니다.", 409)
            try:
                return song_detail(song_library.delete_lyrics(song_id))
            except (ValueError, OSError) as exc:
                return _error(str(exc), 400)

    @app.get("/songs/{song_id}/lyrics/editor")
    def get_lyrics_editor(song_id: str) -> Any:
        try:
            return song_library.editor(song_id)
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return _error(str(exc), 400)

    @app.put("/songs/{song_id}/lyrics/editor")
    def put_lyrics_editor(song_id: str, body: EditorRequest) -> Any:
        with song_library.lock:
            song_library.read(song_id)
            if editing_job(song_id) is not None:
                return _error("작업 중에는 가사를 바꿀 수 없습니다.", 409)
            try:
                song = song_library.save_editor(
                    song_id,
                    body.text,
                    body.language,
                    [row.ruby for row in body.blocks],
                    body.ruby,
                    body.format,
                )
                return song_detail(song)
            except (ValueError, OSError) as exc:
                return _error(str(exc), 400)

    @app.get("/songs/{song_id}/timing")
    def get_timing(song_id: str) -> Any:
        try:
            return {"blocks": song_library.timing_blocks(song_id, allow_unplaceable=True)}
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return _error(str(exc), 400)

    @app.put("/songs/{song_id}/timing")
    def put_timing_blocks(song_id: str, body: TimingBatchRequest) -> Any:
        with song_library.lock:
            song_library.read(song_id)
            if editing_job(song_id) is not None:
                return _error("작업 중에는 타이밍을 바꿀 수 없습니다.", 409)
            try:
                rows, problems = song_library.save_timing_blocks(
                    song_id, [item.model_dump() for item in body.blocks]
                )
                if any(problem["level"] == "error" for problem in problems):
                    return JSONResponse(
                        {"error": "타이밍을 저장할 수 없습니다.", "problems": problems},
                        status_code=400,
                    )
                return {"blocks": rows, "problems": problems}
            except (ValueError, OSError) as exc:
                return JSONResponse({"error": str(exc), "problems": []}, status_code=400)

    def stem(
        song_id: str, name: Literal["vocals", "accompaniment"] = "vocals"
    ) -> tuple[Path, Path, str]:
        song = song_library.read(song_id)
        if song_library.status(song)["separation"] != "ready":
            raise ValueError("보컬 분리 결과가 없습니다. 먼저 만들기를 하세요.")
        folder = song_library.folder(song_id)
        path = folder / "stems" / f"{name}.npy"
        return folder, path, timing.stem_key(path, song.results.separation)

    def original_waveform(song_id: str, points: int) -> dict[str, Any]:
        def key(song: library.Song) -> str:
            source = library.require_source(song)
            return source.audio_sha256 or source.sha256

        with song_library.lock:
            song = song_library.read(song_id)
            path = song_library.folder(song_id) / "waveform-original.json"
            saved = timing.cached_waveform(path, key(song), points)
        if saved is not None:
            return saved
        # 압축 음원은 디코딩에 몇 초가 걸려 잠금 밖에서 읽는다
        mix = song_library.load_source_audio(song)
        if mix.size == 0:
            raise ValueError("원곡 음원을 읽을 수 없습니다.")
        result = timing.build_waveform(mix, key(song), points)
        with song_library.lock:
            song_library.read(song_id)
            timing.save_waveform(path, result)
        return result

    @app.get("/songs/{song_id}/waveform")
    def get_waveform(
        song_id: str,
        points: int = 1200,
        start: float | None = None,
        end: float | None = None,
        kind: Literal["vocals", "mr", "original"] = "vocals",
    ) -> Any:
        try:
            ranged = start is not None or end is not None
            if ranged and kind != "vocals":
                raise ValueError("구간 파형은 보컬만 볼 수 있습니다.")
            if kind == "original":
                return original_waveform(song_id, points)
            # 스템을 읽는 동안 만들기 작업이 스템을 바꾸지 못하게 잠금 안에서 계산한다
            # (Windows는 열린 파일을 os.replace로 바꾸지 못한다). 결과는 곡 폴더에 캐시된다.
            with song_library.lock:
                if kind == "mr":
                    folder, path, key = stem(song_id, "accompaniment")
                    return timing.waveform(path, folder / "waveform-mr.json", key, points)
                folder, path, key = stem(song_id)
                if ranged:
                    if start is None or end is None:
                        raise ValueError("파형 구간의 시작과 끝을 모두 입력하세요.")
                    return timing.waveform_range(path, key, start, end, points)
                return timing.waveform(path, folder / "waveform.json", key, points)
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return _error(str(exc), 400)

    @app.get("/songs/{song_id}/notes")
    def get_notes(song_id: str) -> Any:
        try:
            notes = song_library.vocal_notes(song_id)
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return _error(str(exc), 400)
        return _vocal_notes(notes)

    @app.put("/songs/{song_id}/notes")
    def put_notes(song_id: str, body: NotesRequest) -> Any:
        with song_library.lock:
            song_library.read(song_id)
            if editing_job(song_id) is not None:
                return _error("작업 중에는 음정을 바꿀 수 없습니다.", 409)
            try:
                notes = None if body.notes is None else [Note(*row) for row in body.notes]
                return _vocal_notes(song_library.save_notes(song_id, notes))
            except (ValueError, OSError) as exc:
                return _error(str(exc), 400)

    @app.get("/songs/{song_id}/audio")
    def get_audio(
        song_id: str,
        kind: Literal["vocals", "mix", "mr", "guide", "original"] = "mix",
        mr_method: Literal["stems", "subtract"] = "stems",
        scaled: bool = False,
        semitones: int = 0,
    ) -> Any:
        try:
            if semitones and not (kind in ("mr", "guide") or (kind == "vocals" and scaled)):
                raise ValueError("키를 바꾼 재생은 믹서 트랙에서만 쓸 수 있습니다.")
            if kind in ("mr", "guide", "original") or (kind == "vocals" and scaled):
                # 결과 교체와 파일 열기 사이 삭제될 수 있으므로 필요한 경우 다시 조회한다.
                for _ in range(3):
                    with song_library.lock:
                        song = song_library.read(song_id)
                    path, gain = playback.track(song_library, song, kind, mr_method, semitones)
                    with song_library.lock:
                        if path.is_file():
                            return _playback_response(path, gain)
                raise ValueError("재생 결과가 변경되었습니다. 다시 시도해 주세요.")
            with song_library.lock:
                song = song_library.read(song_id)
                folder = song_library.folder(song_id)
                if kind == "vocals":
                    folder, path, key = stem(song_id)
                    path = timing.vocal_wav(path, folder / ".playback" / "vocals.wav", key)
                else:
                    path = song_library.source_audio_path(song)
                if not path.is_file():
                    raise ValueError("재생할 음원 파일이 없습니다.")
                return FileResponse(path, headers={"Cache-Control": "private, no-store"})
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return _error(str(exc), 400)

    @app.get("/songs/{song_id}/preview/peak")
    def preview_peak(
        song_id: str,
        guide_db: float = pipeline.GUIDE_LEVEL_DEFAULT_DB,
        mr_method: Literal["stems", "subtract"] = "stems",
        guide: bool = False,
        semitones: int = 0,
    ) -> Any:
        if (
            not math.isfinite(guide_db)
            or not pipeline.GUIDE_LEVEL_MIN_DB <= guide_db <= pipeline.GUIDE_LEVEL_MAX_DB
        ):
            return _error("가이드 음량 범위가 올바르지 않습니다.", 400)
        try:
            playback.check_semitones(semitones)
        except ValueError as exc:
            return _error(str(exc), 400)
        try:
            with song_library.lock:
                song = song_library.read(song_id)
            return {
                "reduction_db": playback.reduction(
                    song_library, song, mr_method, guide, guide_db, peak_cache, semitones
                )
            }
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return _error(str(exc), 400)

    @app.get("/songs/{song_id}/playback/keys")
    def playback_keys(song_id: str, mr_method: Literal["stems", "subtract"] = "stems") -> Any:
        """편집기에서 곡 전체를 이미 만들어 둔 키(최종 반음). 바로 바꿔 들을 수 있다."""
        try:
            with song_library.lock:
                song = song_library.read(song_id)
            return {"semitones": playback.cached_keys(song_library, song, mr_method)}
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return _error(str(exc), 400)

    @app.post("/songs/{song_id}/preview/key")
    def preview_key(song_id: str, body: KeyPreviewRequest) -> Any:
        if not key_preview_lock.acquire(blocking=False):
            return _error("앞선 키 미리듣기 계산이 끝나는 중입니다. 잠시 뒤 다시 눌러 주세요.", 409)
        try:
            try:
                with song_library.lock:
                    song = song_library.read(song_id)
                path, gain, reduction = playback.key_preview(
                    song_library,
                    song,
                    body.semitones,
                    body.gender,
                    body.start,
                    body.duration,
                    body.mr_method,
                    body.guide,
                    body.guide_db,
                    peak_cache,
                )
                with song_library.lock:
                    return _playback_response(path, gain, reduction)
            except (ValueError, OSError) as exc:
                if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                    raise
                return _error(str(exc), 400)
        finally:
            key_preview_lock.release()

    @app.post("/songs/{song_id}/preview/subtitles")
    def get_preview_subtitles(song_id: str, body: PreviewSubtitlesRequest) -> Any:
        try:
            ass, overflow, problems = song_library.preview_subtitles(
                song_id,
                body.resolution,
                body.box,
                body.box_opacity,
                [item.model_dump() for item in body.draft],
                ruby=body.ruby,
                title_card=body.title_card,
                countdown=body.countdown,
                pitch_bars=body.pitch_bars,
                square_view=body.square_view,
                wide_view=body.wide_view,
                box_tone=body.box_tone,
                background=body.background,
                visualizer_style=body.visualizer_style,
            )
            if any(item["level"] == "error" for item in problems):
                return JSONResponse(
                    {"error": "미리보기 타이밍을 배치할 수 없습니다.", "problems": problems},
                    status_code=400,
                )
            return {"ass": ass, "overflow": overflow}
        except (library.SongNotFound, library.UnreadableSong):
            raise
        except (ValueError, OSError) as exc:
            return JSONResponse({"error": str(exc), "problems": []}, status_code=400)

    @app.get("/songs/{song_id}/preview/background")
    def preview_background(song_id: str) -> Any:
        with song_library.lock:
            song = song_library.read(song_id)
            if song.background is None:
                return _error("배경 이미지가 없습니다.", 404)
            image = song_library.folder(song_id) / song.background.filename
            if not image.is_file():
                return _error("배경 이미지가 없습니다.", 404)
            return FileResponse(image, headers={"Cache-Control": "private, no-store"})

    @app.get("/songs/{song_id}/preview/video")
    def get_preview_video(song_id: str) -> Any:
        with song_library.lock:
            song = song_library.read(song_id)
            folder = song_library.folder(song_id)
            if preview_video.status(folder, song) != "ready":
                return _error("미리보기 영상이 없거나 오래됐습니다.", 404)
            return FileResponse(
                folder / "preview" / "video.mp4",
                media_type="video/mp4",
                headers={"Cache-Control": "private, no-store"},
            )

    @app.post("/songs/{song_id}/preview/video")
    def start_preview_video(song_id: str) -> Any:
        with song_library.lock:
            song = song_library.read(song_id)
            if not library.require_source(song).video:
                return _error("영상 원본 곡에서만 미리보기 영상을 만들 수 있습니다.", 400)
            if preview_video.status(song_library.folder(song_id), song) == "ready":
                return {"ready": True}
            active = active_job(song_id)
            if active is not None:
                if active["kind"] == "proxy":
                    return JSONResponse({"job_id": active["job_id"]}, status_code=202)
                return _error("이 곡에 대기 중이거나 실행 중인 작업이 있습니다.", 409)

            def run(progress: Progress) -> dict[str, Any]:
                preview_video.create(song_library, song, progress)
                return {"song_id": song_id, "ready": True}

            job_id = queue.submit("proxy", run)
            proxy_jobs[song_id] = job_id
            return JSONResponse({"job_id": job_id}, status_code=202)

    @app.get("/songs/{song_id}/visualizer")
    def get_visualizer_scene(
        song_id: str,
        square_view: SquareView | None = None,
        wide_view: WideView | None = None,
        box_tone: ToneChoice | None = None,
        background: video_options.Background | None = None,
    ) -> Any:
        """앱 화면이 비주얼라이저를 실시간으로 그리는 데 쓰는 음표·음량·바탕 전환·칸 자리."""
        try:
            return song_library.visualizer_scene(
                song_id,
                square_view=square_view,
                wide_view=wide_view,
                box_tone=box_tone,
                background=background,
            )
        except (library.SongNotFound, library.UnreadableSong):
            raise
        except (ValueError, OSError) as exc:
            return _error(str(exc), 400)

    @app.post("/songs/{song_id}/make", status_code=202)
    def make_song(song_id: str) -> Any:
        with song_library.lock:
            song_library.read(song_id)
            if editing_job(song_id) is not None:
                return _error("이 곡에 대기 중이거나 실행 중인 작업이 있습니다.", 409)
            try:
                prepared = song_library.prepare_make(
                    song_id,
                    separator_factory=separator_factory,
                    pitch_factory=pitch_factory,
                    aligner_factory=aligner_factory,
                )
            except (models.ModelNotInstalledError, KeyError, ValueError, OSError) as exc:
                return _error(str(exc.args[0]) if isinstance(exc, KeyError) else str(exc), 400)

            def run(progress: Progress) -> dict[str, Any]:
                return song_library.make(
                    song_id,
                    prepared,
                    progress=progress,
                    separator_factory=separator_factory,
                    pitch_factory=pitch_factory,
                    aligner_factory=aligner_factory,
                )

            proxy_id = proxy_jobs.get(song_id)
            if proxy_id is not None:
                queue.cancel(proxy_id)
            job_id = queue.submit("make", run)
            song_jobs[song_id] = job_id
            return {"job_id": job_id}

    @app.post("/songs/{song_id}/export", status_code=202)
    def export_song(song_id: str, body: library.ExportRequest) -> Any:
        options = body.settings()
        with song_library.lock:
            song_library.read(song_id)
            if editing_job(song_id) is not None:
                return _error("이 곡에 대기 중이거나 실행 중인 작업이 있습니다.", 409)
        try:
            prepared = song_library.prepare_export(song_id, options, video_renderer=video_renderer)
        except (library.SongNotFound, library.UnreadableSong):
            raise
        except (models.ModelNotInstalledError, KeyError, ValueError, OSError) as exc:
            return _error(str(exc.args[0]) if isinstance(exc, KeyError) else str(exc), 400)
        with song_library.lock:
            song_library.read(song_id)
            if editing_job(song_id) is not None:
                return _error("이 곡에 대기 중이거나 실행 중인 작업이 있습니다.", 409)
            try:
                song_library.recheck(prepared)
            except (models.ModelNotInstalledError, ValueError, OSError) as exc:
                return _error(str(exc), 400)

            def run(progress: Progress) -> library.ExportResult:
                try:
                    return song_library.export(
                        song_id,
                        options,
                        prepared,
                        progress=progress,
                        video_renderer=video_renderer,
                        guide_revision=guide_revision,
                        live_frames=frame_requests,
                        visualizer_style=body.visualizer_style,
                    )
                except (write_access.WriteBlocked, write_access.WriteFailed) as exc:
                    # 내보내기 폴더 쓰기 지점(library의 guard)에서 난 실패만 기록한다.
                    # 원문(임시 파일 이름 포함)은 기록 파일에만, 작업 오류에는 줄인 문구만.
                    # 읽기·ffmpeg 실패는 쓰기 실패 기록에 섞지 않는다.
                    write_access.log_failure(
                        "export", options.output_dir, write_access.original(exc)
                    )
                    raise

            guide_revision = song_library.guide_revision(song_id)
            proxy_id = proxy_jobs.get(song_id)
            if proxy_id is not None:
                queue.cancel(proxy_id)
            job_id = queue.submit("export", run)
            song_jobs[song_id] = job_id
            return {"job_id": job_id}

    @app.post("/songs/{song_id}/taste")
    def start_taste(song_id: str, body: TasteRequest) -> Any:
        busy = _error("만들기·내보내기 작업 중에는 맛보기를 할 수 없습니다.", 409)
        with song_library.lock:
            song = song_library.read(song_id)
            active = active_job(song_id)
            if active is not None and active["kind"] in ("make", "export"):
                return busy
        # 원곡 길이를 재는 파일 읽기는 잠금 밖에서 한다.
        try:
            item = taste.plan(
                song_library, song, body.model_id, body.start, installed=separator_factory is None
            )
        except taste.TasteModelError as exc:
            return _error(str(exc), exc.status)
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return _error(str(exc), 400)
        with song_library.lock:
            song = song_library.read(song_id)
            active = active_job(song_id)
            if active is not None and active["kind"] in ("make", "export"):
                return busy
            if not taste.unchanged(song_library, song, item):
                return _error("원곡이나 설정이 바뀌었습니다. 다시 눌러 주세요.", 409)
            if taste.ready(song_library, song, item):
                return {"taste_id": item.taste_id, "job_id": None}
            existing = active_tastes(song_id).get(item.taste_id)
            if existing is not None:
                return JSONResponse(
                    {"taste_id": item.taste_id, "job_id": existing}, status_code=202
                )

            def run(progress: Progress) -> dict[str, Any]:
                return taste.run(song_library, item, progress, separator_factory)

            job_id = queue.submit("taste", run)
            taste_jobs.setdefault(song_id, {})[item.taste_id] = job_id
            return JSONResponse({"taste_id": item.taste_id, "job_id": job_id}, status_code=202)

    @app.get("/songs/{song_id}/taste")
    def list_tastes(song_id: str) -> Any:
        with song_library.lock:
            song = song_library.read(song_id)
            return {"items": taste.results(song_library, song), "mr_method": taste.mr_method(song)}

    @app.get("/songs/{song_id}/taste/source")
    def taste_source(song_id: str, start: float) -> Any:
        try:
            with song_library.lock:
                song = song_library.read(song_id)
            data, gain = taste.source_excerpt(song_library, song, start)
        except (ValueError, OSError, RuntimeError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return _error(
                str(exc) if isinstance(exc, ValueError) else "원곡을 읽지 못했습니다.", 400
            )
        return Response(
            data,
            media_type="audio/wav",
            headers={"Cache-Control": "private, no-store", "X-Thebooth-Gain": str(gain)},
        )

    @app.get("/songs/{song_id}/taste/{taste_id}/audio")
    def taste_audio(song_id: str, taste_id: str, kind: Literal["mr", "vocals", "mix"]) -> Any:
        try:
            with song_library.lock:
                path, gain = taste.track(song_library, song_id, taste_id, kind)
                return _playback_response(path, gain)
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return _error("맛보기 결과를 찾을 수 없습니다.", 404)

    def recorded(song_id: str, recording_id: str) -> tuple[library.Song, Path]:
        with song_library.lock:
            song = song_library.read(song_id)
        return song, recording.folder(cache_dir, recording_id)

    @app.exception_handler(recording.RecordingNotFound)
    async def recording_not_found(
        _request: Request, exc: recording.RecordingNotFound
    ) -> JSONResponse:
        return _error(str(exc), 404)

    @app.post("/songs/{song_id}/recordings/{recording_id}/analyze", status_code=202)
    def analyze_recording(song_id: str, recording_id: str, body: RecordingRequest) -> Any:
        song, target = recorded(song_id, recording_id)
        try:
            with song_library.lock:
                _folder, vocals, _key = stem(song_id)
                length = np.load(vocals, mmap_mode="r").shape[1] / audio.SAMPLE_RATE
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return _error(str(exc), 400)
        if any(take.position > length for take in body.takes):
            return _error("녹음 위치가 곡 길이를 벗어났습니다.", 400)
        takes = [recording.Take(**take.model_dump()) for take in body.takes]

        def extractor() -> tuple[PitchExtractor, str]:
            from thebooth.pitch import extractor_for

            return pitch_factory() if pitch_factory else extractor_for("fcpe", model_dir)

        def run(progress: Progress) -> recording.Analysis:
            return recording.analyze(
                song_library, song, target, takes, body.mr_method, extractor, progress
            )

        return {"job_id": queue.submit("recording", run)}

    @app.get("/songs/{song_id}/recordings/{recording_id}/pitch")
    def recorded_pitch(song_id: str, recording_id: str) -> Any:
        _song, target = recorded(song_id, recording_id)
        return recording.pitch_of(target)

    @app.get("/songs/{song_id}/recordings/{recording_id}/sound")
    def recorded_sound(
        song_id: str,
        recording_id: str,
        kind: Literal["voice", "backing"],
        frame: int,
        frames: int,
    ) -> Any:
        _song, target = recorded(song_id, recording_id)
        if frame < 0 or not 0 < frames <= recording.MAX_READ_FRAMES:
            return _error("읽을 구간이 올바르지 않습니다.", 400)
        return Response(
            recording.read_sound(target, kind, frame, frames),
            media_type="application/octet-stream",
            headers={"Cache-Control": "private, no-store"},
        )

    @app.post("/songs/{song_id}/recordings/{recording_id}/export", status_code=202)
    def export_recording(song_id: str, recording_id: str, body: RecordingExportRequest) -> Any:
        song, target = recorded(song_id, recording_id)

        def run(progress: Progress) -> dict[str, Path]:
            try:
                path = recording.export(
                    song_library, song, target, body.output_dir, body.voice_db, progress
                )
            except (write_access.WriteBlocked, write_access.WriteFailed) as exc:
                write_access.log_failure("export", body.output_dir, write_access.original(exc))
                raise
            return {"path": path}

        return {"job_id": queue.submit("recording_export", run)}

    @app.delete("/songs/{song_id}")
    def delete_song(song_id: str) -> Any:
        with song_library.lock:
            folder = song_library.folder(song_id)
            if not folder.is_dir():
                raise library.SongNotFound("곡을 찾을 수 없습니다.")
            active = active_job(song_id)
            if active is not None and active["kind"] == "proxy":
                return _error("미리보기 영상을 만드는 중입니다. 끝난 뒤 다시 시도하세요.", 409)
            if active is not None:
                return _error("이 곡에 대기 중이거나 실행 중인 작업이 있습니다.", 409)
            if active_tastes(song_id):
                return _error("맛보기 작업이 끝난 뒤 다시 시도하세요.", 409)
            try:
                deleted = song_library.delete(song_id)
                song_jobs.pop(song_id, None)
                proxy_jobs.pop(song_id, None)
                taste_jobs.pop(song_id, None)
                return {"deleted_path": str(deleted)}
            except (ValueError, OSError) as exc:
                return _error(str(exc), 400)

    @app.get("/visualizer/requests")
    async def visualizer_requests(after: int = -1) -> dict[str, Any]:
        return await asyncio.to_thread(frame_requests.wait, after)

    @app.get("/visualizer/requests/{request_id}")
    def visualizer_request(request_id: str) -> Any:
        request = frame_requests.get(request_id)
        if request is None:
            return _error("끝났거나 없는 요청입니다.", 409)
        return request.spec

    @app.post("/visualizer/requests/{request_id}/frames")
    async def visualizer_frames(request_id: str, seq: int, request: Request) -> Any:
        frames = frame_requests.get(request_id)
        if frames is None:
            return _error("끝났거나 없는 요청입니다.", 409)
        try:
            length = int(request.headers.get("content-length", "-1"))
        except ValueError:
            length = -1
        try:
            frames.expect(seq, length)
            body = await request.body()
            await asyncio.to_thread(frames.write, seq, body)
        except Rejected as exc:
            return _error(str(exc), exc.status)
        return {"ok": True}

    @app.post("/visualizer/requests/{request_id}/fail")
    def visualizer_failed(request_id: str, body: VisualizerFailure) -> Any:
        frames = frame_requests.get(request_id)
        if frames is None:
            return _error("끝났거나 없는 요청입니다.", 409)
        frames.fail(body.message)
        return {"ok": True}

    @app.get("/jobs")
    def list_jobs() -> list[dict[str, Any]]:
        return queue.recent()

    @app.get("/jobs/{job_id}")
    def get_job(job_id: str) -> Any:
        snapshot = queue.get(job_id)
        return snapshot if snapshot is not None else _error("작업을 찾을 수 없습니다.", 404)

    @app.get("/jobs/{job_id}/events")
    def events(job_id: str) -> Any:
        initial = queue.snapshot_with_sequence(job_id)
        if initial is None:
            return _error("작업을 찾을 수 없습니다.", 404)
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
            return _error("작업을 찾을 수 없습니다.", 404)
        if not result:
            return _error("이미 끝난 작업입니다.", 409)
        return {"ok": True}

    @app.post("/shutdown")
    def stop() -> dict[str, bool]:
        queue.request_shutdown()
        frame_requests.stop()
        if shutdown is not None:
            shutdown()
        return {"ok": True}

    return app


_STD_INPUT_HANDLE = -10


def watch_parent(on_eof: Callable[[], None]) -> None:
    """부모(앱)가 표준 입력을 닫으면 `on_eof`를 부른다. 감시는 표준 입력을 떼어 낸 사본으로 한다.

    표준 입력 자리는 빈 장치로 바꿔, 이 뒤에 띄우는 자식 프로세스가 감시 중인 파이프를 물려받지
    않게 한다. Windows에서는 동기 파이프에 읽기가 걸려 있으면 같은 파이프에 대한 다른 동작이 그
    읽기가 끝날 때까지 막혀서, 파이프를 물려받은 spawn 자식이 시작하다 멈춘다.
    """
    descriptor = _detach_stdin()
    if descriptor is None:
        print("부모 감시 비활성", file=sys.stderr, flush=True)
        return
    threading.Thread(
        target=_watch_parent, args=(descriptor, on_eof), name="thebooth-stdin", daemon=True
    ).start()


def _detach_stdin() -> int | None:
    """표준 입력을 상속되지 않는 사본으로 옮기고, 표준 입력 자리에는 빈 장치를 둔다."""
    try:
        descriptor = sys.stdin.fileno()
        watched = os.dup(descriptor)
    except Exception:
        return None
    try:
        empty = os.open(os.devnull, os.O_RDONLY)
        try:
            os.dup2(empty, descriptor)
        finally:
            os.close(empty)
    except OSError:
        os.close(watched)
        return None
    if sys.platform == "win32" and descriptor == 0:
        # 외부 제약: CreateProcess는 fd가 아니라 Win32 표준 입력 핸들을 본다.
        try:
            _set_std_input(0)
        except Exception as exc:
            # 감시는 그대로 하고, 자식이 감시 중인 파이프를 물려받을 수 있다는 것만 남긴다.
            print(f"표준 입력 핸들을 바꾸지 못함: {exc!r}", file=sys.stderr, flush=True)
    return watched


def _set_std_input(descriptor: int) -> None:
    """Win32 표준 입력 핸들을 `descriptor`의 핸들로 바꾼다. 실패하면 OSError."""
    if sys.platform != "win32":
        raise OSError("Windows에서만 쓸 수 있습니다.")
    import ctypes
    import msvcrt
    from ctypes import wintypes

    set_std_handle = ctypes.WinDLL("kernel32", use_last_error=True).SetStdHandle
    # 외부 제약: argtypes가 없으면 ctypes가 64비트 HANDLE을 C int로 넘긴다.
    set_std_handle.argtypes = [wintypes.DWORD, wintypes.HANDLE]
    set_std_handle.restype = wintypes.BOOL
    if not set_std_handle(_STD_INPUT_HANDLE & 0xFFFFFFFF, msvcrt.get_osfhandle(descriptor)):
        raise ctypes.WinError(ctypes.get_last_error())


def _watch_parent(descriptor: int, on_eof: Callable[[], None]) -> None:
    try:
        while os.read(descriptor, 4096):
            pass
    except (OSError, TypeError, ValueError):
        print("부모 감시 비활성", file=sys.stderr, flush=True)
        return
    finally:
        with suppress(OSError):
            os.close(descriptor)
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
                app.state.frames.stop()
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
            app.state.frames.stop()
            server.should_exit = True

        watch_parent(parent_closed)
        server.run(sockets=[sock])
    finally:
        sock.close()
