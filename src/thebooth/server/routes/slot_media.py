"""세로 화면의 칸에 넣는 사진과 영상."""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.responses import FileResponse

from thebooth import library, song_slot_media
from thebooth.screen_layout import MediaSlot
from thebooth.server.requests import SlotMediaRequest
from thebooth.server.responses import error
from thebooth.server.state import ServerState

BUSY = "작업 중에는 칸의 사진이나 영상을 바꿀 수 없습니다."


def add_slot_media(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library

    @app.put("/songs/{song_id}/slots/{slot}")
    def set_slot_media(song_id: str, slot: MediaSlot, body: SlotMediaRequest) -> object:
        with song_library.lock:
            song_library.read(song_id)
            if state.editing_job(song_id) is not None:
                return error(BUSY, 409)
        try:
            # 영상을 바꾸는 데 오래 걸리므로 그동안 락을 쥐지 않는다.
            with (
                song_slot_media.prepare(song_library, slot, body.path) as prepared,
                song_library.lock,
            ):
                song_library.read(song_id)
                if state.editing_job(song_id) is not None:
                    return error(BUSY, 409)
                song = song_slot_media.install(song_library, song_id, prepared)
            return state.song_detail(song)
        except (library.SongNotFound, library.UnreadableSong):
            raise
        except (ValueError, OSError) as exc:
            return error(str(exc), 400)

    @app.delete("/songs/{song_id}/slots/{slot}")
    def delete_slot_media(song_id: str, slot: MediaSlot) -> object:
        with song_library.lock:
            song_library.read(song_id)
            if state.editing_job(song_id) is not None:
                return error(BUSY, 409)
            try:
                return state.song_detail(song_slot_media.delete(song_library, song_id, slot))
            except (ValueError, OSError) as exc:
                return error(str(exc), 400)

    @app.get("/songs/{song_id}/preview/slots/{slot}")
    def preview_slot_media(song_id: str, slot: MediaSlot) -> object:
        with song_library.lock:
            media = song_library.read(song_id).slot_media.get(slot)
            path = song_library.folder(song_id) / media.filename if media is not None else None
        if path is None or not path.is_file():
            return error("칸에 넣은 파일이 없습니다.", 404)
        return FileResponse(path, headers={"Cache-Control": "private, no-store"})
