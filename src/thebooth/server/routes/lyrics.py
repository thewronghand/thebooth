"""가사와 음절 타이밍."""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from thebooth import library, lyrics, lyrics_editor
from thebooth.server.requests import (
    EditorRequest,
    LyricsRequest,
    ParseLyricsRequest,
    SourceRequest,
    TimingBatchRequest,
)
from thebooth.server.responses import error
from thebooth.server.state import ServerState


def add_lyrics_text(app: FastAPI, state: ServerState) -> None:

    @app.post("/lyrics/parse")
    def parse_lyrics(body: ParseLyricsRequest) -> object:
        try:
            return lyrics_editor.parse(body.text, body.language, body.ruby, body.format)
        except ValueError as exc:
            return error(str(exc), 400)

    @app.post("/lyrics/read")
    def read_lyrics_file(body: SourceRequest) -> object:
        try:
            return {"text": lyrics.read_text(body.path, "가사 파일")}
        except ValueError as exc:
            return error(str(exc), 400)
        except OSError:
            return error(f"가사 파일을 읽을 수 없습니다: {body.path}", 400)


def add_song_lyrics(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library

    @app.put("/songs/{song_id}/lyrics")
    def set_song_lyrics(song_id: str, body: LyricsRequest) -> object:
        with song_library.lock:
            song_library.read(song_id)
            active = state.active_job(song_id)
            if active is not None and active["kind"] == "make":
                return error("만들기 작업 중에는 가사를 바꿀 수 없습니다.", 409)
            try:
                return state.song_detail(
                    song_library.set_lyrics(
                        song_id, body.lyrics_path, body.lyrics_extra_path, body.lyrics_lang
                    )
                )
            except (ValueError, OSError) as exc:
                return error(str(exc), 400)

    @app.delete("/songs/{song_id}/lyrics")
    def delete_song_lyrics(song_id: str) -> object:
        with song_library.lock:
            song_library.read(song_id)
            active = state.active_job(song_id)
            if active is not None and active["kind"] == "make":
                return error("만들기 작업 중에는 가사를 바꿀 수 없습니다.", 409)
            try:
                return state.song_detail(song_library.delete_lyrics(song_id))
            except (ValueError, OSError) as exc:
                return error(str(exc), 400)

    @app.get("/songs/{song_id}/lyrics/editor")
    def get_lyrics_editor(song_id: str) -> object:
        try:
            return song_library.editor(song_id)
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return error(str(exc), 400)

    @app.put("/songs/{song_id}/lyrics/editor")
    def put_lyrics_editor(song_id: str, body: EditorRequest) -> object:
        with song_library.lock:
            song_library.read(song_id)
            active = state.editing_job(song_id)
            if active is not None and active["kind"] != "prepare":
                return error("작업 중에는 가사를 바꿀 수 없습니다.", 409)
            try:
                song = song_library.save_editor(
                    song_id,
                    body.text,
                    body.language,
                    [row.ruby for row in body.blocks],
                    body.ruby,
                    body.format,
                )
                return state.song_detail(song)
            except (ValueError, OSError) as exc:
                return error(str(exc), 400)


def add_song_timing(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library

    @app.get("/songs/{song_id}/timing")
    def get_timing(song_id: str) -> object:
        try:
            return {"blocks": song_library.timing_blocks(song_id, allow_unplaceable=True)}
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return error(str(exc), 400)

    @app.put("/songs/{song_id}/timing")
    def put_timing_blocks(song_id: str, body: TimingBatchRequest) -> object:
        with song_library.lock:
            song_library.read(song_id)
            if state.editing_job(song_id) is not None:
                return error("작업 중에는 타이밍을 바꿀 수 없습니다.", 409)
            try:
                rows, problems = song_library.save_timing_blocks(
                    song_id, [item.update() for item in body.blocks]
                )
                if any(problem["level"] == "error" for problem in problems):
                    return JSONResponse(
                        {"error": "타이밍을 저장할 수 없습니다.", "problems": problems},
                        status_code=400,
                    )
                return {"blocks": rows, "problems": problems}
            except (ValueError, OSError) as exc:
                return JSONResponse({"error": str(exc), "problems": []}, status_code=400)
