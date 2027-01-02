"""만들기와 내보내기 작업."""

from __future__ import annotations

from fastapi import FastAPI

from thebooth import export_estimate, library, models, write_access
from thebooth.make_options import Factories
from thebooth.progress import Progress
from thebooth.server.responses import error
from thebooth.server.state import ServerState, sound_choice
from thebooth.song_export import Drawing

BUSY = "이 곡에 대기 중이거나 실행 중인 작업이 있습니다."


def add_prepare(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library
    queue = state.queue
    factories = Factories(state.separator_factory, state.pitch_factory, state.aligner_factory)

    @app.post("/songs/{song_id}/prepare", status_code=202)
    def prepare_song(song_id: str) -> object:
        """가사를 넣는 동안 분리와 음표를 먼저 만든다. 같은 설정으로 도는 중이면 그 작업을 준다."""
        with song_library.lock:
            song = song_library.read(song_id)
            active = state.editing_job(song_id)
            if active is not None and active["kind"] != "prepare":
                return error(BUSY, 409)
            if active is not None and state.same_sound(song, active):
                return {"job_id": active["job_id"]}
            try:
                prepared = song_library.prepare_sound(song_id, factories)
            except (models.ModelNotInstalledError, KeyError, ValueError, OSError) as exc:
                return error(str(exc.args[0]) if isinstance(exc, KeyError) else str(exc), 400)
            choice = sound_choice(song)

            def run(progress: Progress) -> object:
                with song_library.lock:
                    progress.check_cancelled()
                    if sound_choice(song_library.read(song_id)) != choice:
                        # 곡 잠금 안에서 취소해야 그 사이에 make가 이어 붙지 않는다.
                        queue.cancel(job_id)
                    progress.check_cancelled()
                return song_library.make_sound(song_id, prepared, factories, progress)

            if active is not None:
                queue.cancel(active["job_id"])
            state.cancel_proxy(song_id)
            for taste_id in state.active_tastes(song_id).values():
                queue.cancel(taste_id)
            job_id = queue.submit("prepare", run)
            state.song_jobs[song_id] = job_id
            state.sound_choices[song_id] = choice
            return {"job_id": job_id}


def add_make(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library
    queue = state.queue

    @app.post("/songs/{song_id}/make", status_code=202)
    def make_song(song_id: str) -> object:
        with song_library.lock:
            song = song_library.read(song_id)
            active = state.editing_job(song_id)
            if active is not None and active["kind"] != "prepare":
                return error(BUSY, 409)
            try:
                prepared = song_library.prepare_make(
                    song_id,
                    separator_factory=state.separator_factory,
                    pitch_factory=state.pitch_factory,
                    aligner_factory=state.aligner_factory,
                )
            except (models.ModelNotInstalledError, KeyError, ValueError, OSError) as exc:
                return error(str(exc.args[0]) if isinstance(exc, KeyError) else str(exc), 400)

            def run(progress: Progress) -> object:
                return song_library.make(
                    song_id,
                    prepared,
                    progress=progress,
                    separator_factory=state.separator_factory,
                    pitch_factory=state.pitch_factory,
                    aligner_factory=state.aligner_factory,
                )

            if active is not None:
                if state.same_sound(song, active) and queue.extend(active["job_id"], "make", run):
                    return {"job_id": active["job_id"]}
                queue.cancel(active["job_id"])
            state.cancel_proxy(song_id)
            job_id = queue.submit("make", run)
            state.song_jobs[song_id] = job_id
            return {"job_id": job_id}


def add_export_estimate(app: FastAPI, state: ServerState) -> None:
    @app.post("/songs/{song_id}/export/estimate")
    def estimate_export(song_id: str, body: library.ExportRequest) -> object:
        try:
            seconds = export_estimate.estimate(
                state.song_library, song_id, body.settings(), body.orientation
            )
        except (library.SongNotFound, library.UnreadableSong):
            raise
        except (models.ModelNotInstalledError, ValueError, OSError) as exc:
            return error(str(exc), 400)
        return {"seconds": seconds}


def add_export(app: FastAPI, state: ServerState) -> None:
    video_renderer = state.video_renderer
    song_library = state.song_library
    queue = state.queue
    frame_requests = state.frame_requests
    song_jobs = state.song_jobs

    @app.post("/songs/{song_id}/export", status_code=202)
    def export_song(song_id: str, body: library.ExportRequest) -> object:
        options = body.settings()
        with song_library.lock:
            song_library.read(song_id)
            if state.editing_job(song_id) is not None:
                return error(BUSY, 409)
        try:
            prepared = song_library.prepare_export(
                song_id,
                options,
                video_renderer=video_renderer,
                orientation=body.orientation,
            )
        except (library.SongNotFound, library.UnreadableSong):
            raise
        except (models.ModelNotInstalledError, KeyError, ValueError, OSError) as exc:
            return error(str(exc.args[0]) if isinstance(exc, KeyError) else str(exc), 400)
        with song_library.lock:
            song_library.read(song_id)
            if state.editing_job(song_id) is not None:
                return error(BUSY, 409)
            try:
                song_library.recheck(prepared)
            except (models.ModelNotInstalledError, ValueError, OSError) as exc:
                return error(str(exc), 400)

            def run(progress: Progress) -> library.ExportResult:
                try:
                    return song_library.export(
                        song_id,
                        options,
                        prepared,
                        Drawing(
                            video_renderer=video_renderer,
                            live_frames=frame_requests,
                            visualizer_style=body.visualizer_style,
                        ),
                        progress=progress,
                        guide_revision=guide_revision,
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
            state.cancel_proxy(song_id)
            job_id = queue.submit("export", run)
            song_jobs[song_id] = job_id
            return {"job_id": job_id}
