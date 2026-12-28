"""모델 manifest와 다운로드.

라이브러리 자동 다운로드(torch hub·HF 캐시)에 기대지 않고, manifest에 적힌 URL·크기·sha256으로
직접 받는다. 받는 중엔 `<파일>.part`에 쓰고, 검증이 끝난 뒤에만 최종 이름으로 rename 한다.
그래서 최종 이름의 파일이 있으면 검증을 통과한 파일이다.
"""

import contextlib
import hashlib
import http.client
import json
import os
import platform
import sys
import tempfile
import urllib.request
import zipfile
from collections.abc import Callable
from dataclasses import dataclass
from importlib import resources
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import NotRequired, TypedDict

from thebooth.progress import NullProgress, Progress
from thebooth.validation import option_value

CHUNK_SIZE = 1024 * 1024

# (이 파일에서 받은 바이트, 이 파일 전체 크기) — 이어받기면 시작값이 0이 아니다
ProgressCallback = Callable[[int, int], None]


class DownloadError(Exception):
    pass


class ModelNotInstalledError(Exception):
    pass


@dataclass(frozen=True)
class ExtractedFile:
    name: str
    sha256: str


@dataclass(frozen=True)
class ModelFile:
    name: str
    url: str
    size: int
    sha256: str
    extract: ExtractedFile | None = None


@dataclass(frozen=True)
class ModelDetails:
    """고를 때 보는 사용자 말 설명. 앱·CLI가 같은 값을 쓴다."""

    keeps: str  # 무엇을 남기고 무엇을 빼는지(또는 무엇을 하는지)
    fits: str  # 어울리는 곡
    speed: str | None = None  # 상대 속도(빠름·보통·느림…). 재 보지 않았으면 비운다


class RoformerConfig(TypedDict):
    """RoFormer의 구조 하이퍼파라미터와 추론 설정."""

    # MelBandRoformer에 그대로 넘기는 값
    model: dict[str, int | bool]
    stems: list[str]
    chunk_size: int
    num_overlap: int


class _RawExtract(TypedDict):
    name: str
    sha256: str


class _RawFile(TypedDict):
    name: str
    url: str
    size: int
    sha256: str
    extract: NotRequired[_RawExtract]


class _RawDetails(TypedDict):
    keeps: str
    fits: str
    speed: NotRequired[str]


class _RawSpec(TypedDict):
    """manifest.json의 모델 하나."""

    id: str
    arch: str
    purpose: str
    description: str
    license: str
    files: list[_RawFile]
    config: NotRequired[RoformerConfig]
    platform: NotRequired[str]
    details: NotRequired[_RawDetails]
    license_name: NotRequired[str]
    license_url: NotRequired[str]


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
    config: RoformerConfig | None = None
    platform: str | None = None
    details: ModelDetails | None = None
    # 화면에 짧게 보일 라이선스 이름(MIT 등)과 라이선스 페이지. 표기가 없는 모델은 비운다
    license_name: str | None = None
    license_url: str | None = None

    @property
    def total_size(self) -> int:
        return sum(f.size for f in self.files)


def _parse_spec(raw: _RawSpec) -> ModelSpec:
    files = tuple(
        ModelFile(
            name=f["name"],
            url=f["url"],
            size=int(f["size"]),
            sha256=f["sha256"].lower(),
            extract=(
                ExtractedFile(f["extract"]["name"], f["extract"]["sha256"].lower())
                if f.get("extract")
                else None
            ),
        )
        for f in raw["files"]
    )
    return ModelSpec(
        id=raw["id"],
        arch=raw["arch"],
        purpose=raw["purpose"],
        description=raw["description"],
        license=raw["license"],
        files=files,
        config=raw.get("config"),
        platform=raw.get("platform"),
        details=(
            ModelDetails(
                keeps=raw["details"]["keeps"],
                fits=raw["details"]["fits"],
                speed=raw["details"].get("speed"),
            )
            if raw.get("details")
            else None
        ),
        license_name=raw.get("license_name"),
        license_url=raw.get("license_url"),
    )


def load_manifest() -> list[ModelSpec]:
    text = resources.files("thebooth").joinpath("manifest.json").read_text(encoding="utf-8")
    return [_parse_spec(m) for m in json.loads(text)["models"]]


def get_spec(model_id: str) -> ModelSpec:
    for spec in load_manifest():
        if spec.id == model_id:
            return spec
    known = ", ".join(s.id for s in load_manifest())
    raise KeyError(f"manifest에 없는 모델: {option_value(model_id)} (있는 모델: {known})")


def model_path(spec: ModelSpec, root: Path) -> Path:
    return root / spec.id


def current_platform() -> str:
    machine = platform.machine().lower()
    machine = {"aarch64": "arm64", "amd64": "x86_64"}.get(machine, machine)
    return f"{sys.platform}-{machine}"


def supports_platform(spec: ModelSpec) -> bool:
    return spec.platform is None or spec.platform == current_platform()


def is_installed(spec: ModelSpec, root: Path) -> bool:
    """최종 파일은 검증 후에만 생기므로 존재·크기만 본다 (매번 sha256을 다시 계산하지 않는다)."""
    folder = model_path(spec, root)
    return all(
        (folder / f.name).is_file()
        and (folder / f.name).stat().st_size == f.size
        and (f.extract is None or (folder / f.extract.name).is_file())
        for f in spec.files
    )


def _plain_name(name: str) -> bool:
    """폴더 구분자·상위 이동이 없는 파일 이름 하나인지."""
    return (
        name not in ("", ".", "..")
        and Path(name).name == name
        and PurePosixPath(name).name == name
        and PureWindowsPath(name).name == name
    )


def model_file_names(spec: ModelSpec) -> list[str]:
    """manifest가 아는 이 모델의 파일 이름: 받은 파일·받는 중 조각(.part)·압축에서 꺼낸 파일."""
    names: list[str] = []
    for file in spec.files:
        names += [file.name, file.name + ".part"]
        if file.extract is not None:
            names.append(file.extract.name)
    return names


def delete_model(spec: ModelSpec, root: Path) -> list[Path]:
    """manifest가 아는 이 모델의 파일만 지우고 지운 경로를 돌려준다(없으면 빈 목록).

    모델 폴더는 모델 저장 루트 바로 아래 실제 폴더여야 한다. 링크로 루트 밖을 가리키거나
    이름이 경로처럼 생긴 항목은 하나도 지우지 않고 ValueError를 낸다. 파일 자리에 있는 링크는
    링크 자체만 지운다(가리키는 대상은 건드리지 않는다). 비워진 모델 폴더는 함께 지운다.
    """
    names = model_file_names(spec)
    if not _plain_name(spec.id) or not all(_plain_name(name) for name in names):
        raise ValueError(f"'{spec.id}': 모델 파일 이름이 안전하지 않습니다.")
    folder = model_path(spec, root)
    if not os.path.lexists(folder):
        return []
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError(f"'{spec.id}': 모델 폴더가 올바르지 않습니다.")
    if folder.resolve().parent != root.resolve():
        raise ValueError(f"'{spec.id}': 모델 폴더가 모델 저장 위치 밖에 있습니다.")
    targets = [folder / name for name in names if os.path.lexists(folder / name)]
    if any(target.is_dir() and not target.is_symlink() for target in targets):
        raise ValueError(f"'{spec.id}': 모델 파일 자리에 폴더가 있습니다.")
    deleted: list[Path] = []
    for target in targets:
        target.unlink()
        deleted.append(target)
    # 모르는 파일이 남아 있으면 폴더는 그대로 둔다
    with contextlib.suppress(OSError):
        folder.rmdir()
    return deleted


def require_installed(model_id: str, root: Path) -> ModelSpec:
    """설치된 모델 명세를 돌려주고, 없으면 받는 명령을 안내한다."""
    spec = get_spec(model_id)
    if not is_installed(spec, root):
        raise ModelNotInstalledError(
            f"모델 '{spec.id}'이 없습니다. 먼저 `thebooth models pull {spec.id}`를 실행하세요."
        )
    return spec


def _sha256_of(path: Path, progress: Progress | None = None) -> str:
    reporter = progress if progress is not None else NullProgress()
    digest = hashlib.sha256()
    with path.open("rb") as fp:
        while chunk := fp.read(CHUNK_SIZE):
            reporter.check_cancelled()
            digest.update(chunk)
    return digest.hexdigest()


def download_file(
    file: ModelFile,
    dest: Path,
    on_progress: ProgressCallback | None = None,
    timeout: float = 30.0,
    *,
    progress: Progress | None = None,
) -> None:
    """`dest`로 받는다. `dest.part`가 있으면 HTTP Range로 이어받는다.

    서버가 Range를 무시하고 200(전체)을 주면 처음부터 다시 쓴다.
    연결이 중간에 끊겨 덜 받았으면 `.part`를 남겨 두고 DownloadError를 낸다 (다시 받으면 이어받음).
    크기가 넘치거나 sha256이 manifest와 다르면 `.part`를 지우고 DownloadError를 낸다.
    """
    reporter = progress if progress is not None else NullProgress()
    reporter.check_cancelled()
    reporter.stage("download", file.size)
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
                    download_file(
                        file, dest, on_progress=on_progress, timeout=timeout, progress=reporter
                    )
                    return
                offset = 0
            with part.open("ab" if offset > 0 else "wb") as fp:
                received = offset
                reporter.advance(received)
                reporter.check_cancelled()
                if on_progress:
                    on_progress(received, file.size)
                try:
                    while chunk := response.read(CHUNK_SIZE):
                        fp.write(chunk)
                        received += len(chunk)
                        reporter.advance(received)
                        reporter.check_cancelled()
                        if on_progress:
                            on_progress(received, file.size)
                except http.client.HTTPException as e:
                    # IncompleteRead 등 — 받은 만큼은 .part에 남아 다음에 이어받는다
                    raise DownloadError(
                        f"{file.name}: 연결 오류 ({e!r}). 다시 실행하면 이어받습니다."
                    ) from e

    reporter.check_cancelled()
    actual_size = part.stat().st_size
    if actual_size < file.size:
        raise DownloadError(
            f"{file.name}: 연결이 중간에 끊겼습니다 ({actual_size}/{file.size}바이트). "
            "다시 실행하면 이어받습니다."
        )
    if actual_size > file.size:
        part.unlink()
        raise DownloadError(f"{file.name}: 크기 불일치 (기대 {file.size}, 실제 {actual_size})")
    actual_sha = _sha256_of(part, reporter)
    if actual_sha != file.sha256:
        part.unlink()
        raise DownloadError(f"{file.name}: sha256 불일치 (기대 {file.sha256}, 실제 {actual_sha})")
    reporter.check_cancelled()
    os.replace(part, dest)  # 같은 폴더 안 rename이라 원자적


def pull(
    spec: ModelSpec,
    root: Path,
    on_file: Callable[[ModelFile], None] | None = None,
    on_progress: ProgressCallback | None = None,
    *,
    progress: Progress | None = None,
) -> Path:
    """모델의 모든 파일을 받는다. 이미 받은 파일은 건너뛴다. 모델 폴더 경로를 돌려준다."""
    reporter = progress if progress is not None else NullProgress()
    reporter.check_cancelled()
    if not supports_platform(spec):
        raise DownloadError(f"'{spec.id}'은 이 플랫폼을 지원하지 않습니다 ({spec.platform}).")
    folder = model_path(spec, root)
    for file in spec.files:
        reporter.check_cancelled()
        dest = folder / file.name
        if not dest.is_file() or dest.stat().st_size != file.size:
            if on_file:
                on_file(file)
            reporter.message(f"받는 중: {file.name} ({file.size / 1_000_000:.1f}MB)")
            download_file(file, dest, on_progress=on_progress, progress=reporter)
        if file.extract is not None and not (folder / file.extract.name).is_file():
            _extract_file(file, dest, progress=reporter)
        reporter.check_cancelled()
    return folder


def _extract_file(file: ModelFile, archive: Path, *, progress: Progress | None = None) -> None:
    """검증된 zip에서 지정한 파일만 임시 파일로 꺼내고 다시 검증한다."""
    reporter = progress if progress is not None else NullProgress()
    reporter.check_cancelled()
    target = file.extract
    if target is None:
        return
    if _sha256_of(archive, reporter) != file.sha256:
        raise DownloadError(f"{file.name}: zip sha256 불일치. 파일을 지우고 다시 받으세요.")
    if (
        target.name in ("", ".", "..")
        or Path(target.name).name != target.name
        or PureWindowsPath(target.name).name != target.name
    ):
        raise DownloadError("압축 해제 대상 이름이 안전하지 않습니다.")
    tmp: Path | None = None
    try:
        with zipfile.ZipFile(archive) as zf:
            entries = zf.infolist()
            for entry in entries:
                posix, windows = PurePosixPath(entry.filename), PureWindowsPath(entry.filename)
                if (
                    posix.is_absolute()
                    or windows.is_absolute()
                    or windows.drive
                    or ".." in posix.parts
                    or ".." in windows.parts
                ):
                    raise DownloadError("zip에 안전하지 않은 경로가 있습니다.")
            matches = [
                e
                for e in entries
                if not e.is_dir() and PurePosixPath(e.filename).name == target.name
            ]
            if len(matches) != 1:
                raise DownloadError(f"zip에서 {target.name} 파일을 하나 찾지 못했습니다.")
            with tempfile.NamedTemporaryFile(dir=archive.parent, suffix=".tmp", delete=False) as fp:
                tmp = Path(fp.name)
                with zf.open(matches[0]) as source:
                    while chunk := source.read(CHUNK_SIZE):
                        reporter.check_cancelled()
                        fp.write(chunk)
        if _sha256_of(tmp, reporter) != target.sha256:
            raise DownloadError(f"{target.name}: 압축 해제 파일 sha256 불일치")
        reporter.check_cancelled()
        tmp.chmod(0o755)
        os.replace(tmp, archive.parent / target.name)
    except (zipfile.BadZipFile, RuntimeError) as e:
        raise DownloadError(f"{file.name}: zip 압축 해제 실패") from e
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)
