"""편집기에서 듣고 보는 소리: 파형·음표·재생·키 미리듣기."""

from __future__ import annotations

import math
from typing import Literal

from fastapi import FastAPI
from fastapi.responses import FileResponse

from thebooth import library, make_options, playback, waveform
from thebooth.note import Note
from thebooth.note_ranges import Flattening
from thebooth.server.requests import FlattenRequest, KeyPreviewRequest, NotesRequest
from thebooth.server.responses import error, playback_response
from thebooth.server.state import ServerState
from thebooth.stems import TRACKS
from thebooth.visualizer.payload import note_rows


def _original_waveform(state: ServerState, song_id: str, points: int) -> waveform.Waveform:
    def key(song: library.Song) -> str:
        source = library.require_source(song)
        return source.audio_sha256 or source.sha256

    with state.song_library.lock:
        song = state.song_library.read(song_id)
        path = state.song_library.folder(song_id) / "waveform-original.json"
        saved = waveform.cached_waveform(path, key(song), points)
    if saved is not None:
        return saved
    # 압축 음원은 디코딩에 몇 초가 걸려 잠금 밖에서 읽는다
    mix = state.song_library.load_source_audio(song)
    if mix.size == 0:
        raise ValueError("원곡 음원을 읽을 수 없습니다.")
    result = waveform.build_waveform(mix, key(song), points)
    with state.song_library.lock:
        state.song_library.read(song_id)
        waveform.save_waveform(path, result)
    return result


def _vocal_notes(value: library.VocalNotes) -> object:
    return {
        "notes": note_rows(value.notes),
        "auto": note_rows(value.auto),
        "edited": value.edited,
    }


def add_waveform(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library

    @app.get("/songs/{song_id}/waveform")
    def get_waveform(
        song_id: str,
        points: int = 1200,
        start: float | None = None,
        end: float | None = None,
        kind: Literal["vocals", "mr", "original"] = "vocals",
    ) -> object:
        try:
            ranged = start is not None or end is not None
            if ranged and kind != "vocals":
                raise ValueError("구간 파형은 보컬만 볼 수 있습니다.")
            if kind == "original":
                return _original_waveform(state, song_id, points)
            # 스템을 읽는 동안 만들기 작업이 스템을 바꾸지 못하게 잠금 안에서 계산한다
            # (Windows는 열린 파일을 os.replace로 바꾸지 못한다). 결과는 곡 폴더에 캐시된다.
            with song_library.lock:
                if kind == "mr":
                    folder, path, key = state.stem(song_id, "accompaniment")
                    return waveform.waveform(path, folder / "waveform-mr.json", key, points)
                folder, path, key = state.stem(song_id)
                if ranged:
                    if start is None or end is None:
                        raise ValueError("파형 구간의 시작과 끝을 모두 입력하세요.")
                    return waveform.waveform_range(path, key, start, end, points)
                return waveform.waveform(path, folder / "waveform.json", key, points)
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return error(str(exc), 400)


def add_vocal_notes(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library

    @app.get("/songs/{song_id}/notes")
    def get_notes(song_id: str) -> object:
        try:
            notes = song_library.vocal_notes(song_id)
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return error(str(exc), 400)
        return _vocal_notes(notes)

    @app.put("/songs/{song_id}/notes")
    def put_notes(song_id: str, body: NotesRequest) -> object:
        with song_library.lock:
            song_library.read(song_id)
            if state.editing_job(song_id) is not None:
                return error("작업 중에는 음정을 바꿀 수 없습니다.", 409)
            try:
                notes = None if body.notes is None else [Note(*row) for row in body.notes]
                return _vocal_notes(song_library.save_notes(song_id, notes))
            except (ValueError, OSError) as exc:
                return error(str(exc), 400)

    @app.post("/songs/{song_id}/notes/flatten")
    def flatten_notes(song_id: str, body: FlattenRequest) -> object:
        request = Flattening(
            [Note(*row) for row in body.notes], body.ranges, body.strength, body.lyrics
        )
        try:
            notes, picked = song_library.flatten_notes(song_id, request)
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return error(str(exc), 400)
        return {"notes": note_rows(notes), "picked": picked}


def add_playback(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library
    peak_cache = state.peak_cache

    @app.get("/songs/{song_id}/audio")
    def get_audio(
        song_id: str,
        kind: Literal["vocals", "mix", "mr", "guide", "original"] = "mix",
        mr_method: Literal["stems", "subtract"] = "stems",
        scaled: bool = False,
        semitones: int = 0,
    ) -> object:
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
                            return playback_response(path, gain)
                raise ValueError("재생 결과가 변경되었습니다. 다시 시도해 주세요.")
            with song_library.lock:
                song = song_library.read(song_id)
                folder = song_library.folder(song_id)
                if kind == "vocals":
                    folder, path, key = state.stem(song_id)
                    path = waveform.vocal_wav(path, folder / ".playback" / "vocals.wav", key)
                else:
                    path = song_library.source_audio_path(song)
                if not path.is_file():
                    raise ValueError("재생할 음원 파일이 없습니다.")
                return FileResponse(path, headers={"Cache-Control": "private, no-store"})
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return error(str(exc), 400)

    @app.get("/songs/{song_id}/preview/peak")
    def preview_peak(
        song_id: str,
        guide_db: float = make_options.GUIDE_LEVEL_DEFAULT_DB,
        mr_method: Literal["stems", "subtract"] = "stems",
        guide: bool = False,
        semitones: int = 0,
    ) -> object:
        if (
            not math.isfinite(guide_db)
            or not make_options.GUIDE_LEVEL_MIN_DB <= guide_db <= make_options.GUIDE_LEVEL_MAX_DB
        ):
            return error("가이드 음량 범위가 올바르지 않습니다.", 400)
        try:
            playback.check_semitones(semitones)
        except ValueError as exc:
            return error(str(exc), 400)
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
            return error(str(exc), 400)


def add_key_preview(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library
    key_preview_lock = state.key_preview_lock
    peak_cache = state.peak_cache

    @app.get("/songs/{song_id}/playback/keys")
    def playback_keys(song_id: str, mr_method: Literal["stems", "subtract"] = "stems") -> object:
        """편집기에서 곡 전체를 이미 만들어 둔 키(최종 반음). 바로 바꿔 들을 수 있다."""
        try:
            with song_library.lock:
                song = song_library.read(song_id)
            return {"semitones": playback.cached_keys(song_library, song, mr_method)}
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return error(str(exc), 400)

    @app.post("/songs/{song_id}/preview/key")
    def preview_key(song_id: str, body: KeyPreviewRequest) -> object:
        if not key_preview_lock.acquire(blocking=False):
            return error("앞선 키 미리듣기 계산이 끝나는 중입니다. 잠시 뒤 다시 눌러 주세요.", 409)
        try:
            try:
                with song_library.lock:
                    song = song_library.read(song_id)
                path, gain, reduction = playback.key_preview(
                    song_library,
                    song,
                    playback.KeyClip(
                        steps=body.semitones,
                        gender=body.gender,
                        start=body.start,
                        duration=body.duration,
                        method=body.mr_method,
                        guide=body.guide,
                        guide_db=body.guide_db,
                        tracks=tuple(track for track in TRACKS if track in body.tracks),
                    ),
                    peak_cache,
                )
                with song_library.lock:
                    return playback_response(path, gain, reduction)
            except (ValueError, OSError) as exc:
                if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                    raise
                return error(str(exc), 400)
        finally:
            key_preview_lock.release()
