"""화면 미리보기용 글꼴."""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI
from fastapi.responses import FileResponse

from thebooth import fonts
from thebooth.server.responses import error
from thebooth.server.state import ServerState


def add_font_routes(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library

    @app.get("/fonts")
    def get_fonts() -> dict[str, object]:
        return fonts.list_fonts()

    @app.get("/fonts/{key}")
    def get_font(key: str) -> Any:
        result = fonts.face_file(key, song_library.root.parent / "font-cache")
        if result is None:
            return error("미리보기에 필요한 글꼴을 찾을 수 없습니다.", 404)
        path, media = result
        return FileResponse(path, media_type=media, headers={"Cache-Control": "private, no-store"})
