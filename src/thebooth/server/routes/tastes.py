"""모델 맛보기."""

from __future__ import annotations

from typing import Literal

from fastapi import FastAPI
from fastapi.responses import JSONResponse, Response

from thebooth import library, taste
from thebooth.progress import Progress
from thebooth.server.requests import TasteRequest
from thebooth.server.responses import error, playback_response
from thebooth.server.state import ServerState


def add_taste_job(app: FastAPI, state: ServerState) -> None:
    separator_factory = state.separator_factory
    song_library = state.song_library
    queue = state.queue
    taste_jobs = state.taste_jobs

    @app.post("/songs/{song_id}/taste")
    def start_taste(song_id: str, body: TasteRequest) -> object:
        busy = error("만들기·내보내기 작업 중에는 맛보기를 할 수 없습니다.", 409)
        with song_library.lock:
            song = song_library.read(song_id)
            active = state.active_job(song_id)
            if active is not None and active["kind"] in ("make", "prepare", "export"):
                return busy
        # 원곡 길이를 재는 파일 읽기는 잠금 밖에서 한다.
        try:
            item = taste.plan(
                song_library,
                song,
                body.model_id,
                body.start,
                installed=separator_factory is None,
            )
        except taste.TasteModelError as exc:
            return error(str(exc), exc.status)
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return error(str(exc), 400)
        with song_library.lock:
            song = song_library.read(song_id)
            active = state.active_job(song_id)
            if active is not None and active["kind"] in ("make", "prepare", "export"):
                return busy
            if not taste.unchanged(song_library, song, item):
                return error("원곡이나 설정이 바뀌었습니다. 다시 눌러 주세요.", 409)
            if taste.ready(song_library, song, item):
                return {"taste_id": item.taste_id, "job_id": None}
            existing = state.active_tastes(song_id).get(item.taste_id)
            if existing is not None:
                return JSONResponse(
                    {"taste_id": item.taste_id, "job_id": existing}, status_code=202
                )

            def run(progress: Progress) -> object:
                return taste.run(song_library, item, progress, separator_factory)

            job_id = queue.submit("taste", run)
            taste_jobs.setdefault(song_id, {})[item.taste_id] = job_id
            return JSONResponse({"taste_id": item.taste_id, "job_id": job_id}, status_code=202)


def add_taste_results(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library

    @app.get("/songs/{song_id}/taste")
    def list_tastes(song_id: str) -> object:
        with song_library.lock:
            song = song_library.read(song_id)
            return {"items": taste.results(song_library, song), "mr_method": taste.MR_METHOD}

    @app.get("/songs/{song_id}/taste/source")
    def taste_source(song_id: str, start: float) -> object:
        try:
            with song_library.lock:
                song = song_library.read(song_id)
            data, gain = taste.source_excerpt(song_library, song, start)
        except (ValueError, OSError, RuntimeError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return error(
                str(exc) if isinstance(exc, ValueError) else "원곡을 읽지 못했습니다.", 400
            )
        return Response(
            data,
            media_type="audio/wav",
            headers={"Cache-Control": "private, no-store", "X-Thebooth-Gain": str(gain)},
        )

    @app.get("/songs/{song_id}/taste/{taste_id}/audio")
    def taste_audio(song_id: str, taste_id: str, kind: Literal["mr", "vocals", "mix"]) -> object:
        try:
            with song_library.lock:
                path, gain = taste.track(song_library, song_id, taste_id, kind)
                return playback_response(path, gain)
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return error("맛보기 결과를 찾을 수 없습니다.", 404)
