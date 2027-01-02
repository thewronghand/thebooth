"""곡 목록·정보·음원·배경 이미지."""

from __future__ import annotations

from fastapi import FastAPI

from thebooth import library
from thebooth.export_settings import LAYOUT_FIELDS
from thebooth.server.requests import (
    BackgroundRequest,
    SongCreateRequest,
    SongPatchRequest,
    SourceRequest,
)
from thebooth.server.responses import error
from thebooth.server.state import JobConflict, ServerState


def add_song_source(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library

    @app.put("/songs/{song_id}/source")
    def set_source(song_id: str, body: SourceRequest) -> object:
        try:
            with song_library.lock:
                song_library.read(song_id)
                state.no_source_change(song_id)
            song = song_library.set_source(
                song_id, body.path, guard=lambda: state.no_source_change(song_id)
            )
            with song_library.lock:
                return state.song_detail(song)
        except JobConflict as exc:
            return error(str(exc), 409)
        except library.SongNotFound as exc:
            return error(str(exc), 404)
        except (ValueError, OSError) as exc:
            return error(str(exc), 400)


def add_song_list(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library

    @app.get("/songs")
    def list_songs() -> object:
        items = song_library.list()
        with song_library.lock:
            for item in items:
                item["job"] = state.active_job(item["id"])
        return items

    @app.post("/songs", status_code=201)
    def create_song(body: SongCreateRequest) -> object:
        try:
            song = song_library.create(body.source_path, body.title)
            with song_library.lock:
                return state.song_detail(song)
        except (ValueError, OSError) as exc:
            return error(str(exc), 400)


def _screen_patch(settings: library.ScreenSettings | None) -> dict[str, object] | None:
    """요청이 정한 화면 설정. 기본으로 되돌린 레이아웃 값은 직렬화에서 빠지므로 직접 넣는다."""
    if settings is None:
        return None
    cleared = {
        name: None
        for name in LAYOUT_FIELDS
        if name in settings.model_fields_set and getattr(settings, name) is None
    }
    return {**settings.model_dump(exclude_unset=True), **cleared}


def add_song_detail(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library

    @app.get("/songs/{song_id}")
    def get_song(song_id: str) -> object:
        with song_library.lock:
            return state.song_detail(song_library.read(song_id))

    @app.patch("/songs/{song_id}")
    def update_song(song_id: str, body: SongPatchRequest) -> object:
        with song_library.lock:
            song_library.read(song_id)
            active = state.active_job(song_id)
            settings = (
                body.make_settings.model_dump(exclude_unset=True)
                if body.make_settings is not None
                else None
            )
            screen = _screen_patch(body.export_defaults)
            if settings and active is not None and active["kind"] == "make":
                return error("만들기 작업 중에는 설정을 바꿀 수 없습니다.", 409)
            if (
                screen
                and not set(screen) <= library.MIXER_FIELDS
                and active is not None
                and active["kind"] != "proxy"
            ):
                return error("작업 중에는 화면 설정을 바꿀 수 없습니다.", 409)
            if (
                ("title" in body.model_fields_set and body.title is None)
                or ("make_settings" in body.model_fields_set and body.make_settings is None)
                or ("export_defaults" in body.model_fields_set and body.export_defaults is None)
                or ("mixer_key" in body.model_fields_set and body.mixer_key is None)
                # 키 목록을 바꾸는 길은 한 요청에 하나만
                or (body.mixer_key is not None and screen is not None and "variants" in screen)
                or (settings is not None and any(value is None for value in settings.values()))
            ):
                return error("요청 형식 또는 옵션이 올바르지 않습니다.", 400)
            try:
                return state.song_detail(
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
                return error(str(exc.args[0]) if isinstance(exc, KeyError) else str(exc), 400)


def add_song_background(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library

    @app.put("/songs/{song_id}/background")
    def set_song_background(song_id: str, body: BackgroundRequest) -> object:
        with song_library.lock:
            song_library.read(song_id)
            if state.editing_job(song_id) is not None:
                return error("작업 중에는 배경 이미지를 바꿀 수 없습니다.", 409)
        try:
            with song_library.prepare_background(body.image_path) as prepared, song_library.lock:
                song_library.read(song_id)
                if state.editing_job(song_id) is not None:
                    return error("작업 중에는 배경 이미지를 바꿀 수 없습니다.", 409)
                song = song_library.install_background(song_id, prepared)
            return state.song_detail(song)
        except (library.SongNotFound, library.UnreadableSong):
            raise
        except (ValueError, OSError) as exc:
            return error(str(exc), 400)

    @app.delete("/songs/{song_id}/background")
    def delete_song_background(song_id: str) -> object:
        with song_library.lock:
            song_library.read(song_id)
            if state.editing_job(song_id) is not None:
                return error("작업 중에는 배경 이미지를 바꿀 수 없습니다.", 409)
            try:
                return state.song_detail(song_library.delete_background(song_id))
            except (ValueError, OSError) as exc:
                return error(str(exc), 400)


def add_song_delete(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library
    song_jobs = state.song_jobs
    taste_jobs = state.taste_jobs
    proxy_jobs = state.proxy_jobs

    @app.delete("/songs/{song_id}")
    def delete_song(song_id: str) -> object:
        with song_library.lock:
            folder = song_library.folder(song_id)
            if not folder.is_dir():
                raise library.SongNotFound("곡을 찾을 수 없습니다.")
            active = state.active_job(song_id)
            if active is not None and active["kind"] == "proxy":
                return error("미리보기 영상을 만드는 중입니다. 끝난 뒤 다시 시도하세요.", 409)
            if active is not None:
                return error("이 곡에 대기 중이거나 실행 중인 작업이 있습니다.", 409)
            if state.active_tastes(song_id):
                return error("맛보기 작업이 끝난 뒤 다시 시도하세요.", 409)
            try:
                deleted = song_library.delete(song_id)
                song_jobs.pop(song_id, None)
                state.sound_choices.pop(song_id, None)
                proxy_jobs.pop(song_id, None)
                taste_jobs.pop(song_id, None)
                return {"deleted_path": str(deleted)}
            except (ValueError, OSError) as exc:
                return error(str(exc), 400)
