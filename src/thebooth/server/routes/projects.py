"""프로젝트 파일(.booth) 저장·열기와 최근 목록."""

from __future__ import annotations

import sys
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from thebooth import library, project, recent, write_access
from thebooth.server.requests import (
    MigrateRequest,
    ProbeRequest,
    ProjectOpenRequest,
    ProjectSaveRequest,
    RecentRemoveRequest,
)
from thebooth.server.responses import error
from thebooth.server.state import JobConflict, ServerState

SAVED_BUT_UNREADABLE = "저장은 됐지만 곡 정보를 다시 읽지 못했어요. 프로젝트를 다시 열어 주세요."


def _write_error(action: str, directory: Path, exc: Exception) -> JSONResponse:
    """쓰기 경로(.booth 저장·옮기기·쓰기 확인)의 실패 응답.

    기록 파일에는 파일 입출력 실패(guard가 바꾼 WriteBlocked·WriteFailed, 그 밖의 OSError)만
    원문으로 남긴다. "원곡을 찾을 수 없음" 같은 일반 ValueError는 기록하지 않는다.

    권한 차단은 실제 쓰기 지점(write_access.guard)이 판정한 WriteBlocked만 본다.
    guard 밖의 PermissionError(원본 읽기 등)까지 차단으로 보면 허용 안내가 엉뚱하게 뜬다.
    """
    if isinstance(exc, (write_access.WriteBlocked, write_access.WriteFailed, OSError)):
        write_access.log_failure(action, directory, write_access.original(exc))
    if isinstance(exc, write_access.WriteBlocked):
        return JSONResponse(
            {
                "error": write_access.message(),
                "code": write_access.CODE,
                "executable": write_access.executable(),
            },
            status_code=400,
        )
    return error(write_access.user_message(exc), 400)


def _touch_recent(state: ServerState, path: Path, song: library.Song) -> None:
    # 최근 목록 기록 실패가 저장·열기 성공을 뒤집지 않게 한다
    try:
        recent.touch(state.recent_path, path, song.title, song.artist)
    except (OSError, ValueError) as exc:
        print(f"최근 프로젝트 기록 실패: {type(exc).__name__}", file=sys.stderr, flush=True)


def add_project_files(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library

    @app.post("/projects/save")
    def save_project(body: ProjectSaveRequest) -> object:
        try:
            song = project.save(song_library, body.song_id, body.path)
        except library.SongNotFound as exc:
            return error(str(exc), 404)
        except (ValueError, OSError) as exc:
            return _write_error("save", body.path.parent, exc)
        # 저장은 끝났다. 최근 목록 기록 같은 부가 단계가 실패해도 실패로 세지 않게 로그만 남긴다.
        try:
            _touch_recent(state, body.path, song)
        except Exception as exc:  # 성공한 저장을 뒤집지 않는다
            print(f"저장 뒤 최근 목록 기록 실패: {type(exc).__name__}", file=sys.stderr, flush=True)
        try:
            with song_library.lock:
                return state.song_detail(song)
        except library.SongNotFound as exc:
            return error(str(exc), 404)
        except (ValueError, OSError) as exc:
            # .booth와 링크 저장은 이미 끝났다. 원문은 stderr에만, 사용자에게는 줄인 문구.
            # 쓰기 실패가 아니므로 write-failures.log에는 남기지 않는다.
            print(f"저장 뒤 곡 정보 읽기 실패: {type(exc).__name__}", file=sys.stderr, flush=True)
            return error(SAVED_BUT_UNREADABLE, 400)

    @app.post("/projects/open")
    def open_project(body: ProjectOpenRequest) -> object:
        try:
            result = project.open_file(
                song_library,
                body.path,
                body.relink,
                on_conflict=body.on_conflict,
                guard=state.no_project_overwrite,
                defer_video=body.defer_video,
            )
        except project.WorkspaceDirty as exc:
            return JSONResponse(
                {
                    "error": str(exc),
                    "code": "workspace_dirty",
                    "song_id": exc.song_id,
                    "other_source": exc.other_source,
                },
                status_code=409,
            )
        except JobConflict as exc:
            return error(str(exc), 409)
        except project.SourceMissing as exc:
            return JSONResponse(
                {
                    "error": str(exc),
                    "code": "source_missing",
                    "source": exc.ref.model_dump(mode="json"),
                },
                status_code=409,
            )
        except project.VideoDeferred as exc:
            return JSONResponse(
                {"error": str(exc), "code": "video_deferred", "name": exc.name},
                status_code=409,
            )
        except (ValueError, OSError) as exc:
            return error(str(exc), 400)
        with song_library.lock:
            song = song_library.read(result.song_id)
            _touch_recent(state, body.path, song)
            return {
                "song": state.song_detail(song),
                "recovered": result.recovered,
                "restored": result.restored,
            }


def add_project_lists(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library
    recent_path = state.recent_path

    @app.get("/projects/recent")
    def recent_projects() -> object:
        return recent.entries(recent_path)

    @app.post("/projects/recent/remove")
    def remove_recent(body: RecentRemoveRequest) -> object:
        recent.remove(recent_path, body.path)
        return recent.entries(recent_path)

    @app.get("/projects/legacy")
    def legacy_songs() -> object:
        """프로젝트 파일이 생기기 전에 보관함에 만든 곡.

        제약: project 링크가 있는데 .booth가 없는 작업 공간은 여기에도 최근 목록에도
        나오지 않아 UI로 다시 갈 수 없다.
        - 새로 만들기(링크 path 없음) 후 떠날 때 "저장 안 함"을 고른 작업 공간
        - 열기 use_file(원곡이 다름)로 파일과 연결이 끊긴 기존 작업 공간
          (새 project id, path 없음)
        이 목록은 "옮길 이전 곡"만 보여 주므로 이들을 섞지 않는다.
        남은 작업 공간의 정리(복구 목록·삭제)는 4단계(파일 연결·복구·정리)에서 한다.
        """
        return [
            item
            for item in song_library.list()
            if not item["unreadable"] and item["project"] is None
        ]


def add_project_migration(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library

    @app.post("/projects/migrate")
    def migrate_song(body: MigrateRequest) -> object:
        try:
            with song_library.lock:
                state.no_active_job(body.song_id)
            path = project.export_legacy(song_library, body.song_id, body.directory)
        except JobConflict:
            return error("작업이 끝난 뒤에 옮길 수 있습니다.", 409)
        except library.SongNotFound as exc:
            return error(str(exc), 404)
        except (ValueError, OSError) as exc:
            return _write_error("migrate", body.directory, exc)
        # 옮기기는 끝났다. 최근 목록 기록 같은 부가 단계가 실패해도 실패로 세지 않게 로그만 남긴다.
        try:
            _touch_recent(state, path, song_library.read(body.song_id))
        except Exception as exc:  # 성공한 옮기기를 뒤집지 않는다
            print(f"옮긴 곡 최근 목록 기록 실패: {type(exc).__name__}", file=sys.stderr, flush=True)
        return {"path": str(path)}

    @app.post("/fs/probe")
    def probe_folder(body: ProbeRequest) -> object:
        """사이드카 프로세스로 폴더에 시험 파일을 쓰고 지운다.

        폴더를 고를 때마다 렌더러가 부른다.
        """
        try:
            write_access.probe(body.directory)
        except (ValueError, OSError) as exc:
            return _write_error("probe", body.directory, exc)
        return {"ok": True, "executable": write_access.executable()}
