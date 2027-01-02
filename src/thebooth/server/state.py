"""엔드포인트들이 함께 쓰는 상태와 작업 확인."""

from __future__ import annotations

import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from thebooth import library, paths, playback, playback_files, project, taste, waveform
from thebooth.jobs import JobQueue, JobSnapshot
from thebooth.make_options import AlignerFactory, PitchFactory, SeparatorFactory, VideoRenderer
from thebooth.project.workspace import ProjectState
from thebooth.song_status import ActiveJob, SongDetail
from thebooth.visualizer.live import FrameRequests

type SoundChoice = tuple[str, str]


def sound_choice(song: library.Song) -> SoundChoice:
    """분리와 음표 결과를 정하는 설정."""
    return song.make_settings.model_id, song.make_settings.pitch_extractor


class JobConflict(ValueError):
    pass


class OpenSong(SongDetail):
    """편집기가 여는 곡 하나."""

    last_job: JobSnapshot | None
    last_proxy_job: JobSnapshot | None
    project_state: ProjectState


@dataclass(frozen=True)
class Roots:
    """모델·캐시·곡 폴더. None이면 기본 위치를 쓴다."""

    models: Path | None = None
    cache: Path | None = None
    songs: Path | None = None


@dataclass(frozen=True)
class ServerState:
    """엔드포인트들이 함께 쓰는 상태."""

    song_library: library.Library
    model_dir: Path
    cache_dir: Path
    recent_path: Path
    separator_factory: SeparatorFactory | None
    pitch_factory: PitchFactory | None
    aligner_factory: AlignerFactory | None
    video_renderer: VideoRenderer | None
    queue: JobQueue = field(default_factory=JobQueue)
    # 앱 화면이 그려 보낼 비주얼라이저 레이어 요청(내보내기 작업이 연다).
    frame_requests: FrameRequests = field(default_factory=FrameRequests)
    song_jobs: dict[str, str] = field(default_factory=dict)
    # 곡마다 마지막 prepare 작업을 줄 세울 때의 설정
    sound_choices: dict[str, SoundChoice] = field(default_factory=dict)
    # 맛보기 작업은 곡의 편집 작업(song_jobs)과 따로 둔다 — 타이밍·화면 설정 저장을 막지 않는다.
    taste_jobs: dict[str, dict[str, str]] = field(default_factory=dict)
    proxy_jobs: dict[str, str] = field(default_factory=dict)
    # 모델 id → 마지막 받기 작업 id. 받는 중인 모델은 지우지 않는다.
    pull_jobs: dict[str, str] = field(default_factory=dict)
    key_preview_lock: threading.Lock = field(default_factory=threading.Lock)
    peak_cache: playback.PeakCache = field(default_factory=playback.PeakCache)

    def active_job(self, song_id: str) -> ActiveJob | None:
        for jobs in (self.song_jobs, self.proxy_jobs):
            job_id = jobs.get(song_id)
            snapshot = self.queue.get(job_id) if job_id is not None else None
            if job_id is None or snapshot is None:
                jobs.pop(song_id, None)
            elif snapshot["status"] in ("queued", "running"):
                return {"job_id": job_id, "kind": snapshot["kind"], "status": snapshot["status"]}
        return None

    def active_tastes(self, song_id: str) -> dict[str, str]:
        jobs = self.taste_jobs.get(song_id, {})
        for taste_id, job_id in list(jobs.items()):
            snapshot = self.queue.get(job_id)
            if snapshot is None or snapshot["status"] not in ("queued", "running"):
                del jobs[taste_id]
        if not jobs:
            self.taste_jobs.pop(song_id, None)
        return dict(jobs)

    def editing_job(self, song_id: str) -> ActiveJob | None:
        job = self.active_job(song_id)
        return job if job is not None and job["kind"] != "proxy" else None

    def same_sound(self, song: library.Song, job: ActiveJob) -> bool:
        """취소하지 않은 prepare 작업이 지금 곡 설정으로 도는지."""
        snapshot = self.queue.get(job["job_id"])
        return (
            snapshot is not None
            and not snapshot["cancel_requested"]
            and self.sound_choices.get(song.id) == sound_choice(song)
        )

    def cancel_proxy(self, song_id: str) -> None:
        proxy_id = self.proxy_jobs.get(song_id)
        if proxy_id is not None:
            self.queue.cancel(proxy_id)

    def song_detail(self, song: library.Song) -> OpenSong:
        detail = self.song_library.detail(song)
        job_id = self.song_jobs.get(song.id)
        proxy_id = self.proxy_jobs.get(song.id)
        return {
            **detail,
            "job": self.active_job(song.id),
            "last_job": self.queue.get(job_id) if job_id is not None else None,
            "last_proxy_job": self.queue.get(proxy_id) if proxy_id is not None else None,
            "project_state": project.state(self.song_library, song),
        }

    def no_active_job(self, song_id: str) -> None:
        if self.active_job(song_id) is not None:
            raise JobConflict("작업이 끝난 뒤에 음원을 바꿀 수 있습니다.")

    def no_source_change(self, song_id: str) -> None:
        self.no_active_job(song_id)
        if self.active_tastes(song_id):
            raise JobConflict("맛보기 작업이 끝난 뒤에 음원을 바꿀 수 있습니다.")

    def no_project_overwrite(self, song_id: str) -> None:
        if self.active_job(song_id) is not None:
            raise JobConflict("이 프로젝트의 작업이 끝난 뒤에 다시 열어 주세요.")
        if self.active_tastes(song_id):
            raise JobConflict("맛보기 작업이 끝난 뒤에 다시 열어 주세요.")

    def stem(
        self, song_id: str, name: Literal["vocals", "accompaniment"] = "vocals"
    ) -> tuple[Path, Path, str]:
        song = self.song_library.read(song_id)
        if self.song_library.status(song)["separation"] != "ready":
            raise ValueError("보컬 분리 결과가 없습니다. 먼저 만들기를 하세요.")
        folder = self.song_library.folder(song_id)
        path = folder / "stems" / f"{name}.npy"
        return folder, path, waveform.stem_key(path, song.results.separation)


def open_library(roots: Roots) -> library.Library:
    """곡 보관함을 열고 지난 실행이 남긴 임시 파일을 치운다."""
    song_library = library.Library(
        roots.songs if roots.songs is not None else paths.songs_dir(),
        roots.cache if roots.cache is not None else paths.cache_dir(),
        roots.models if roots.models is not None else paths.models_dir(),
    )
    playback_files.sweep_temp(song_library.root)
    taste.sweep_temp(song_library.root)
    library.sweep_source_temp(song_library.root, playback_files.TEMP_SWEEP_AGE_SECONDS)
    library.sweep_visualizer_previews(song_library.root)
    return song_library
