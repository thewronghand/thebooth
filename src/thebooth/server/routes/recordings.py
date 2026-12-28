"""연습 녹음의 분석·재생·내보내기."""

from __future__ import annotations

from pathlib import Path
from typing import TYPE_CHECKING, Literal

import numpy as np
from fastapi import FastAPI
from fastapi.responses import Response

from thebooth import audio, library, recording, write_access
from thebooth.progress import Progress
from thebooth.server.requests import RecordingExportRequest, RecordingRequest
from thebooth.server.responses import error
from thebooth.server.state import ServerState

if TYPE_CHECKING:
    from thebooth.pitch import PitchExtractor


def _recorded(state: ServerState, song_id: str, recording_id: str) -> tuple[library.Song, Path]:
    with state.song_library.lock:
        song = state.song_library.read(song_id)
    return song, recording.folder(state.cache_dir, recording_id)


def add_recording_analysis(app: FastAPI, state: ServerState) -> None:
    pitch_factory = state.pitch_factory
    song_library = state.song_library
    queue = state.queue
    model_dir = state.model_dir

    @app.post("/songs/{song_id}/recordings/{recording_id}/analyze", status_code=202)
    def analyze_recording(song_id: str, recording_id: str, body: RecordingRequest) -> object:
        song, target = _recorded(state, song_id, recording_id)
        try:
            with song_library.lock:
                _folder, vocals, _key = state.stem(song_id)
                length = np.load(vocals, mmap_mode="r").shape[1] / audio.SAMPLE_RATE
        except (ValueError, OSError) as exc:
            if isinstance(exc, (library.SongNotFound, library.UnreadableSong)):
                raise
            return error(str(exc), 400)
        if any(take.position > length for take in body.takes):
            return error("녹음 위치가 곡 길이를 벗어났습니다.", 400)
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
    def recorded_pitch(song_id: str, recording_id: str) -> object:
        _song, target = _recorded(state, song_id, recording_id)
        return recording.pitch_of(target)


def add_recording_sound(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library
    queue = state.queue

    @app.get("/songs/{song_id}/recordings/{recording_id}/sound")
    def recorded_sound(
        song_id: str,
        recording_id: str,
        kind: Literal["voice", "backing"],
        frame: int,
        frames: int,
    ) -> object:
        _song, target = _recorded(state, song_id, recording_id)
        if frame < 0 or not 0 < frames <= recording.MAX_READ_FRAMES:
            return error("읽을 구간이 올바르지 않습니다.", 400)
        return Response(
            recording.read_sound(target, kind, frame, frames),
            media_type="application/octet-stream",
            headers={"Cache-Control": "private, no-store"},
        )

    @app.post("/songs/{song_id}/recordings/{recording_id}/export", status_code=202)
    def export_recording(song_id: str, recording_id: str, body: RecordingExportRequest) -> object:
        song, target = _recorded(state, song_id, recording_id)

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
