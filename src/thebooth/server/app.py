"""사이드카 앱 조립."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from importlib.metadata import version

from fastapi import FastAPI

from thebooth.make_options import AlignerFactory, PitchFactory, SeparatorFactory, VideoRenderer
from thebooth.server.auth import add_auth, valid_token
from thebooth.server.errors import add_error_handlers
from thebooth.server.routes import (
    fonts,
    frames,
    jobs,
    listening,
    lyrics,
    making,
    models,
    preview,
    projects,
    recordings,
    slot_media,
    songs,
    tastes,
)
from thebooth.server.state import Roots, ServerState, open_library


def package_version() -> str:
    return version("thebooth")


# 등록 순서대로 경로를 맞춰 보므로 순서를 바꾸지 않는다.
ROUTES: tuple[Callable[[FastAPI, ServerState], None], ...] = (
    models.add_model_list,
    models.add_model_files,
    fonts.add_font_routes,
    songs.add_song_source,
    projects.add_project_files,
    projects.add_project_lists,
    projects.add_project_migration,
    songs.add_song_list,
    lyrics.add_lyrics_text,
    songs.add_song_detail,
    songs.add_song_background,
    slot_media.add_slot_media,
    lyrics.add_song_lyrics,
    lyrics.add_song_timing,
    listening.add_waveform,
    listening.add_vocal_notes,
    listening.add_playback,
    listening.add_key_preview,
    preview.add_screen_preview,
    preview.add_preview_video,
    preview.add_visualizer_scene,
    making.add_prepare,
    making.add_make,
    making.add_export_estimate,
    making.add_export,
    tastes.add_taste_job,
    tastes.add_taste_results,
    recordings.add_recording_analysis,
    recordings.add_recording_sound,
    songs.add_song_delete,
    frames.add_frame_routes,
    jobs.add_job_routes,
)


def create_app(
    token: str,
    *,
    origins: list[str] | None = None,
    roots: Roots | None = None,
    separator_factory: SeparatorFactory | None = None,
    pitch_factory: PitchFactory | None = None,
    aligner_factory: AlignerFactory | None = None,
    video_renderer: VideoRenderer | None = None,
    shutdown: Callable[[], None] | None = None,
) -> FastAPI:
    if not valid_token(token):
        raise ValueError("THEBOOTH_TOKEN은 32자 이상이어야 합니다.")
    allowed = set(origins or [])
    if "*" in allowed or "null" in allowed:
        raise ValueError("출처에 * 또는 null을 사용할 수 없습니다.")
    song_library = open_library(roots or Roots())
    state = ServerState(
        song_library=song_library,
        model_dir=song_library.models_root,
        cache_dir=song_library.cache_root,
        recent_path=song_library.root.parent / "recent.json",
        separator_factory=separator_factory,
        pitch_factory=pitch_factory,
        aligner_factory=aligner_factory,
        video_renderer=video_renderer,
    )
    queue = state.queue
    frame_requests = state.frame_requests

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        yield
        frame_requests.stop()
        await asyncio.to_thread(queue.shutdown)

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.jobs = queue
    app.state.frames = frame_requests
    add_auth(app, token, allowed)
    add_error_handlers(app)

    @app.get("/health")
    def health() -> object:
        return {"ok": True, "version": package_version()}

    for add_routes in ROUTES:
        add_routes(app, state)

    @app.post("/shutdown")
    def stop() -> dict[str, bool]:
        queue.request_shutdown()
        frame_requests.stop()
        if shutdown is not None:
            shutdown()
        return {"ok": True}

    return app
