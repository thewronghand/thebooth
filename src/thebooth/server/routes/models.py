"""모델 목록·받기·삭제."""

from __future__ import annotations

import dataclasses
import errno
import sys
from typing import Any

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from thebooth import models
from thebooth.server.responses import error
from thebooth.server.state import ServerState

MODEL_FILE_IN_USE = (
    "다른 프로그램이 모델 파일을 쓰고 있어요. 그 프로그램(백신 검사·탐색기 미리보기 등)을 닫은 뒤 "
    "다시 시도해 주세요."
)
MODEL_DELETE_FAILED = "모델 파일을 지우지 못했어요. 잠시 후 다시 시도해 주세요."


def _model_delete_error(exc: ValueError | OSError) -> JSONResponse:
    """모델 파일 삭제(삭제·재설치) 실패 응답.

    ValueError는 경로 검사 거부라 모델 id만 담긴 문구를 그대로 보인다. OSError 원문(전체 경로,
    WinError 32 등)은 stderr에만 남기고 사용자에게는 줄인 문구를 보인다. Windows 공유 위반(32·33)과
    사용 중(EBUSY)·권한 거부는 다른 프로그램이 파일을 잡고 있는 경우로 본다.
    """
    if not isinstance(exc, OSError):
        return error(str(exc), 400)
    print(f"모델 파일 삭제 실패: {type(exc).__name__}: {exc}", file=sys.stderr, flush=True)
    winerror = getattr(exc, "winerror", None)
    in_use = winerror in (32, 33) or exc.errno == errno.EBUSY or isinstance(exc, PermissionError)
    return error(MODEL_FILE_IN_USE if in_use else MODEL_DELETE_FAILED, 409 if in_use else 400)


def _model_busy(state: ServerState, model_id: str) -> str | None:
    """모델을 지우면 안 되는 이유.

    그 모델을 받는 중이거나, 모델을 쓸 수 있는 작업이 남아 있으면 이유를 돌려준다.

    곡 작업(만들기·내보내기·미리보기 영상·맛보기)은 어떤 모델을 쓸지 작업 안에서 정해지므로
    종류와 상관없이 대기·실행 중인 작업이 하나라도 있으면 막는다(보수적 판정).
    """

    def active(job_id: str | None) -> bool:
        snapshot = state.queue.get(job_id) if job_id is not None else None
        return snapshot is not None and snapshot["status"] in ("queued", "running")

    if active(state.pull_jobs.get(model_id)):
        return "이 모델을 받는 중입니다. 받기가 끝나거나 취소한 뒤 다시 시도해 주세요."
    song_job_ids = [*state.song_jobs.values(), *state.proxy_jobs.values()]
    song_job_ids += [job for jobs in state.taste_jobs.values() for job in jobs.values()]
    if any(active(job_id) for job_id in song_job_ids):
        return (
            "진행 중인 작업이 있어 지금은 모델을 지울 수 없습니다. "
            "작업이 끝난 뒤 다시 시도해 주세요."
        )
    return None


def add_model_list(app: FastAPI, state: ServerState) -> None:
    model_dir = state.model_dir

    @app.get("/models")
    def model_list() -> list[dict[str, Any]]:
        return [
            {
                "id": spec.id,
                "arch": spec.arch,
                "purpose": spec.purpose,
                "description": spec.description,
                "details": dataclasses.asdict(spec.details) if spec.details else None,
                "license": spec.license,
                "license_name": spec.license_name,
                "license_url": spec.license_url,
                "size": spec.total_size,
                "installed": models.is_installed(spec, model_dir),
                "supported": models.supports_platform(spec),
            }
            for spec in models.load_manifest()
        ]


def add_model_files(app: FastAPI, state: ServerState) -> None:
    song_library = state.song_library
    queue = state.queue
    pull_jobs = state.pull_jobs
    model_dir = state.model_dir

    @app.post("/models/{model_id}/pull", status_code=202)
    def pull(model_id: str, force: bool = False) -> Any:
        """모델을 받는다. force면 manifest가 아는 기존 파일을 지우고 다시 받는다(재설치).

        같은 모델을 받는 중(대기·실행)이면 새 작업 없이 그 작업 id를 돌려준다(202).
        force도 마찬가지로 받는 중인 작업에 합류하며 파일을 지우지 않는다.
        받는 중이어도 취소를 요청한 작업이면 곧 끝나므로 합류시키지 않고 409로 거절한다.
        """
        try:
            spec = models.get_spec(model_id)
        except KeyError as exc:
            return error(str(exc.args[0]), 404)
        if not models.supports_platform(spec):
            return error(f"{model_id}: 이 플랫폼을 지원하지 않습니다.", 400)
        # 곡 작업 시작과 같은 잠금 안에서 확인·삭제·등록해 그 사이에 작업이 끼어들지 않게 한다.
        with song_library.lock:
            # 같은 모델을 받는 중이면(만들기 창·환경 설정에서 각각 눌러도) 새 작업 대신
            # 그 작업을 돌려준다. 재설치(force)도 마찬가지 — 받는 중인 파일을 지우지 않는다.
            current = pull_jobs.get(model_id)
            snapshot = queue.get(current) if current is not None else None
            if snapshot is not None and snapshot["status"] in ("queued", "running"):
                if snapshot["cancel_requested"]:
                    return error(
                        "이 모델 받기를 취소하는 중입니다. 취소가 끝난 뒤 다시 시도해 주세요.", 409
                    )
                return {"job_id": current}
            if force:
                busy = _model_busy(state, model_id)
                if busy is not None:
                    return error(busy, 409)
                try:
                    models.delete_model(spec, model_dir)
                except (ValueError, OSError) as exc:
                    return _model_delete_error(exc)
            job_id = queue.submit(
                "pull", lambda progress: models.pull(spec, model_dir, progress=progress)
            )
            pull_jobs[model_id] = job_id
        return {"job_id": job_id}

    @app.delete("/models/{model_id}")
    def delete_model(model_id: str) -> Any:
        """manifest가 아는 그 모델 파일만 지운다.

        패키지에 들어 있는 가중치(FCPE)는 manifest에 없어 404가 된다.
        """
        try:
            spec = models.get_spec(model_id)
        except KeyError as exc:
            return error(str(exc.args[0]), 404)
        with song_library.lock:
            busy = _model_busy(state, model_id)
            if busy is not None:
                return error(busy, 409)
            try:
                deleted = models.delete_model(spec, model_dir)
            except (ValueError, OSError) as exc:
                return _model_delete_error(exc)
        if not deleted:
            return error("설치되지 않은 모델입니다.", 404)
        return {"deleted": len(deleted)}
