"""모델 manifest와 다운로드.

라이브러리 자동 다운로드(torch hub·HF 캐시)에 기대지 않고, manifest에 적힌 URL·크기·sha256으로
직접 받는다. 받는 중엔 `<파일>.part`에 쓰고, 검증이 끝난 뒤에만 최종 이름으로 rename 한다.
그래서 최종 이름의 파일이 있으면 검증을 통과한 파일이다.
"""

import hashlib
import http.client
import json
import os
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass, field
from importlib import resources
from pathlib import Path
from typing import Any

CHUNK_SIZE = 1024 * 1024

# (이 파일에서 받은 바이트, 이 파일 전체 크기) — 이어받기면 시작값이 0이 아니다
ProgressCallback = Callable[[int, int], None]


class DownloadError(Exception):
    pass


class ModelNotInstalledError(Exception):
    pass


@dataclass(frozen=True)
class ModelFile:
    name: str
    url: str
    size: int
    sha256: str


@dataclass(frozen=True)
class ModelSpec:
    id: str
    arch: str  # 모델 구현 선택: "htdemucs" | "mel-band-roformer" | "rmvpe"
    purpose: str
    description: str
    license: str
    files: tuple[ModelFile, ...]
    # 구조 하이퍼파라미터·추론 설정 (RoFormer). 원본 yaml은 `!!python/tuple`이라 안전 로드가 안 돼서
    # 필요한 값만 manifest에 옮겨 적는다
    config: dict[str, Any] = field(default_factory=dict)

    @property
    def total_size(self) -> int:
        return sum(f.size for f in self.files)


def _parse_spec(raw: dict[str, Any]) -> ModelSpec:
    files = tuple(
        ModelFile(name=f["name"], url=f["url"], size=int(f["size"]), sha256=f["sha256"].lower())
        for f in raw["files"]
    )
    return ModelSpec(
        id=raw["id"],
        arch=raw["arch"],
        purpose=raw["purpose"],
        description=raw["description"],
        license=raw["license"],
        files=files,
        config=raw.get("config", {}),
    )


def load_manifest() -> list[ModelSpec]:
    text = resources.files("thebooth").joinpath("manifest.json").read_text(encoding="utf-8")
    return [_parse_spec(m) for m in json.loads(text)["models"]]


def get_spec(model_id: str) -> ModelSpec:
    for spec in load_manifest():
        if spec.id == model_id:
            return spec
    known = ", ".join(s.id for s in load_manifest())
    raise KeyError(f"manifest에 없는 모델: {model_id} (있는 모델: {known})")


def model_path(spec: ModelSpec, root: Path) -> Path:
    return root / spec.id


def is_installed(spec: ModelSpec, root: Path) -> bool:
    """최종 파일은 검증 후에만 생기므로 존재·크기만 본다 (매번 sha256을 다시 계산하지 않는다)."""
    folder = model_path(spec, root)
    return all(
        (folder / f.name).is_file() and (folder / f.name).stat().st_size == f.size
        for f in spec.files
    )


def require_installed(model_id: str, root: Path) -> ModelSpec:
    """설치된 모델 명세를 돌려주고, 없으면 받는 명령을 안내한다."""
    spec = get_spec(model_id)
    if not is_installed(spec, root):
        raise ModelNotInstalledError(
            f"모델 '{spec.id}'이 없습니다. 먼저 `thebooth models pull {spec.id}`를 실행하세요."
        )
    return spec


def _sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fp:
        while chunk := fp.read(CHUNK_SIZE):
            digest.update(chunk)
    return digest.hexdigest()


def download_file(
    file: ModelFile,
    dest: Path,
    on_progress: ProgressCallback | None = None,
    timeout: float = 30.0,
) -> None:
    """`dest`로 받는다. `dest.part`가 있으면 HTTP Range로 이어받는다.

    서버가 Range를 무시하고 200(전체)을 주면 처음부터 다시 쓴다.
    연결이 중간에 끊겨 덜 받았으면 `.part`를 남겨 두고 DownloadError를 낸다 (다시 받으면 이어받음).
    크기가 넘치거나 sha256이 manifest와 다르면 `.part`를 지우고 DownloadError를 낸다.
    """
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")

    offset = part.stat().st_size if part.exists() else 0
    if offset > file.size:
        # 예상보다 큰 조각은 이어받을 수 없다 — 버리고 처음부터
        part.unlink()
        offset = 0

    if offset < file.size:
        request = urllib.request.Request(file.url, headers={"User-Agent": "thebooth"})
        if offset > 0:
            request.add_header("Range", f"bytes={offset}-")
        with urllib.request.urlopen(request, timeout=timeout) as response:
            content_range = response.headers.get("Content-Range", "")
            if offset > 0 and (
                response.status != 206 or not content_range.startswith(f"bytes {offset}-")
            ):
                # Range 미지원이거나 엉뚱한 위치를 준 서버: 전체를 다시 받아 덮어쓴다
                if response.status == 206:
                    response.close()
                    part.unlink()
                    download_file(file, dest, on_progress=on_progress, timeout=timeout)
                    return
                offset = 0
            with part.open("ab" if offset > 0 else "wb") as fp:
                received = offset
                if on_progress:
                    on_progress(received, file.size)
                try:
                    while chunk := response.read(CHUNK_SIZE):
                        fp.write(chunk)
                        received += len(chunk)
                        if on_progress:
                            on_progress(received, file.size)
                except http.client.HTTPException as e:
                    # IncompleteRead 등 — 받은 만큼은 .part에 남아 다음에 이어받는다
                    raise DownloadError(
                        f"{file.name}: 연결 오류 ({e!r}). 다시 실행하면 이어받습니다."
                    ) from e

    actual_size = part.stat().st_size
    if actual_size < file.size:
        raise DownloadError(
            f"{file.name}: 연결이 중간에 끊겼습니다 ({actual_size}/{file.size}바이트). "
            "다시 실행하면 이어받습니다."
        )
    if actual_size > file.size:
        part.unlink()
        raise DownloadError(f"{file.name}: 크기 불일치 (기대 {file.size}, 실제 {actual_size})")
    actual_sha = _sha256_of(part)
    if actual_sha != file.sha256:
        part.unlink()
        raise DownloadError(f"{file.name}: sha256 불일치 (기대 {file.sha256}, 실제 {actual_sha})")
    os.replace(part, dest)  # 같은 폴더 안 rename이라 원자적


def pull(
    spec: ModelSpec,
    root: Path,
    on_file: Callable[[ModelFile], None] | None = None,
    on_progress: ProgressCallback | None = None,
) -> Path:
    """모델의 모든 파일을 받는다. 이미 받은 파일은 건너뛴다. 모델 폴더 경로를 돌려준다."""
    folder = model_path(spec, root)
    for file in spec.files:
        dest = folder / file.name
        if dest.is_file() and dest.stat().st_size == file.size:
            continue
        if on_file:
            on_file(file)
        download_file(file, dest, on_progress=on_progress)
    return folder
