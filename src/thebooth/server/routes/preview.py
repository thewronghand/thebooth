"""편집기 화면 미리보기: 자막·배경·영상·비주얼라이저."""

from __future__ import annotations

from typing import Annotated

from fastapi import FastAPI, Query
from fastapi.responses import FileResponse, JSONResponse

from thebooth import library, preview_video, song_preview
from thebooth.progress import Progress
from thebooth.server.requests import PreviewSubtitlesRequest, VisualizerSceneQuery
from thebooth.server.responses import error
from thebooth.server.state import ServerState
from thebooth.song_preview import PreviewScreen, SceneChoice
from thebooth.visualizer.common import SlotSources


def add_screen_preview(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library

    @app.post("/songs/{song_id}/preview/subtitles")
    def get_preview_subtitles(song_id: str, body: PreviewSubtitlesRequest) -> object:
        try:
            screen = PreviewScreen(
                resolution=body.resolution,
                box=body.box,
                box_opacity=body.box_opacity,
                ruby=body.ruby,
                title_card=body.title_card,
                countdown=body.countdown,
                pitch_bars=body.pitch_bars,
                square_view=body.square_view,
                wide_view=body.wide_view,
                box_tone=body.box_tone,
                background=body.background,
                visualizer_style=body.visualizer_style,
                dots=body.screen_dots,
                layout=body.layout,
                second_view=body.second_view,
                small_views=(
                    body.third_view,
                    body.fourth_view,
                    body.fifth_view,
                    body.sixth_view,
                ),
                lyric_scale=body.lyric_scale,
                outlines_off=tuple(body.outlines_off or ()),
                media_slots=tuple(body.media_slots or ()),
                lyrics=body.lyrics,
            )
            ass, overflow, problems, words, areas = song_library.preview_subtitles(
                song_id, screen, [item.update() for item in body.draft]
            )
            if any(item["level"] == "error" for item in problems):
                return JSONResponse(
                    {"error": "미리보기 타이밍을 배치할 수 없습니다.", "problems": problems},
                    status_code=400,
                )
            layout = song_preview.preview_layout(song_library, song_id, screen)
            drawn = {"layout": layout} if layout is not None else {}
            frame = song_preview.preview_frame(screen)
            framed = {"frame": frame} if frame is not None else {}
            lettered = {"words": words} if words is not None else {}
            return {
                "ass": ass,
                "overflow": overflow,
                "areas": areas,
                **drawn,
                **framed,
                **lettered,
            }
        except (library.SongNotFound, library.UnreadableSong):
            raise
        except (ValueError, OSError) as exc:
            return JSONResponse({"error": str(exc), "problems": []}, status_code=400)

    @app.get("/songs/{song_id}/preview/background")
    def preview_background(song_id: str) -> object:
        with song_library.lock:
            song = song_library.read(song_id)
            if song.background is None:
                return error("배경 이미지가 없습니다.", 404)
            image = song_library.folder(song_id) / song.background.filename
            if not image.is_file():
                return error("배경 이미지가 없습니다.", 404)
            return FileResponse(image, headers={"Cache-Control": "private, no-store"})


def add_preview_video(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library
    queue = state.queue
    proxy_jobs = state.proxy_jobs

    @app.get("/songs/{song_id}/preview/video")
    def get_preview_video(song_id: str) -> object:
        with song_library.lock:
            song = song_library.read(song_id)
            folder = song_library.folder(song_id)
            if preview_video.status(folder, song) != "ready":
                return error("미리보기 영상이 없거나 오래됐습니다.", 404)
            return FileResponse(
                folder / "preview" / "video.mp4",
                media_type="video/mp4",
                headers={"Cache-Control": "private, no-store"},
            )

    @app.post("/songs/{song_id}/preview/video")
    def start_preview_video(song_id: str) -> object:
        with song_library.lock:
            song = song_library.read(song_id)
            if not library.require_source(song).video:
                return error("영상 원본 곡에서만 미리보기 영상을 만들 수 있습니다.", 400)
            if preview_video.status(song_library.folder(song_id), song) == "ready":
                return {"ready": True}
            active = state.active_job(song_id)
            if active is not None:
                if active["kind"] == "proxy":
                    return JSONResponse({"job_id": active["job_id"]}, status_code=202)
                return error("이 곡에 대기 중이거나 실행 중인 작업이 있습니다.", 409)

            def run(progress: Progress) -> object:
                preview_video.create(song_library, song, progress)
                return {"song_id": song_id, "ready": True}

            job_id = queue.submit("proxy", run)
            proxy_jobs[song_id] = job_id
            return JSONResponse({"job_id": job_id}, status_code=202)


def add_visualizer_scene(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library

    @app.get("/songs/{song_id}/visualizer")
    def get_visualizer_scene(
        song_id: str, query: Annotated[VisualizerSceneQuery, Query()]
    ) -> object:
        """앱 화면이 비주얼라이저를 실시간으로 그리는 데 쓰는 음표·소리·바탕 전환·칸 자리."""
        try:
            return song_library.visualizer_scene(
                song_id,
                SceneChoice(
                    square_view=query.square_view,
                    wide_view=query.wide_view,
                    box_tone=query.box_tone,
                    background=query.background,
                    layout=query.layout,
                    second_view=query.second_view,
                    small_views=(
                        query.third_view,
                        query.fourth_view,
                        query.fifth_view,
                        query.sixth_view,
                    ),
                    sources=SlotSources.chosen(
                        query.square_source,
                        query.second_source,
                        query.third_source,
                        query.fourth_source,
                        query.fifth_source,
                        query.sixth_source,
                    ),
                ),
            )
        except (library.SongNotFound, library.UnreadableSong):
            raise
        except (ValueError, OSError) as exc:
            return error(str(exc), 400)
