"""내보내기 파일의 이름, 작업 폴더, 내보내기 폴더에 넣기."""

from __future__ import annotations

import errno
import re
import shutil
import sys
import tempfile
import time
import unicodedata
from collections.abc import Collection, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO, NotRequired, TypedDict

from thebooth import keys, write_access
from thebooth.export_settings import Variant
from thebooth.progress import Progress
from thebooth.stems import MR_ONLY, Track

_RESERVED = re.compile(
    r"^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)", re.I
)


def safe_title(title: str) -> str:
    value = unicodedata.normalize("NFC", title)
    value = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f-\x9f]', "_", value).strip().strip(". ")
    value = value[:80].rstrip(". ") or "제목 없음"
    while len(value.encode("utf-8")) > 120:
        value = value[:-1]
    value = value.rstrip(". ") or "제목 없음"
    if _RESERVED.match(value):
        value = "_" + value
    return value


def key_label(variant: Variant) -> str:
    gender = variant.gender
    if gender is None:
        return "원키" if variant.key == 0 else f"키 {variant.key:+d}"
    label = "남→여" if gender == "m2f" else "여→남"
    label += f" {keys.gender_shift(gender):+d}"
    if variant.key:
        label += f" 키 {variant.key:+d}"
    return label


def _track_label(tracks: Collection[Track]) -> str:
    """MR만 담은 파일은 이름에 표시하지 않는다."""
    if "vocals" not in tracks:
        return ""
    return " 보컬+MR" if "mr" in tracks else " 보컬"


def _name_paths(folder: Path, base: str, screen: str, ending: str) -> dict[str, Path]:
    return {
        "mp3": folder / f"{base}{ending}.mp3",
        "mp4": folder / f"{base}{screen}{ending}.mp4",
        "ass": folder / f"{base}{screen}{ending}.ass",
    }


def available_paths(
    folder: Path,
    title: str,
    variant: Variant,
    *,
    tracks: Collection[Track] = MR_ONLY,
    upright: bool = False,
) -> dict[str, Path]:
    """`upright`면 영상과 그 자막의 이름에만 「세로」를 붙인다."""
    base = f"{safe_title(title)} - {key_label(variant)}"
    screen = " - 세로" if upright else ""
    number = 1
    while True:
        suffix = "" if number == 1 else f" ({number})"
        paths = _name_paths(folder, base, screen, suffix + _track_label(tracks))
        if not any(path.exists() or path.is_symlink() for path in paths.values()):
            return paths
        number += 1


def numbered_path(folder: Path, name: str, suffix: str) -> Path:
    """이미 있는 파일을 덮어쓰지 않게 번호를 붙인 경로."""
    number = 1
    while True:
        path = folder / f"{name}{'' if number == 1 else f' ({number})'}{suffix}"
        if not (path.exists() or path.is_symlink()):
            return path
        number += 1


def publish(source: Path, destination: Path, reporter: Progress) -> None:
    # 내보내기 폴더에 쓰는 유일한 지점. 외부 도구(ffmpeg 등)는 앱 캐시의 작업 폴더에만 쓰고
    # 결과는 여기서 이 프로세스(파이썬)가 복사해 넣는다 — 허용할 실행 파일이 파이썬 하나로 준다.
    # xb는 작업 중 다른 프로세스가 같은 이름을 만들더라도 덮어쓰지 않는다.
    # 작업 파일은 guard 밖에서 먼저 연다 — 원본 열기 실패를 내보내기 폴더 쓰기 실패로 오인하지 않게.
    with source.open("rb") as src, write_access.guard(destination.parent, wrap_other=True):
        _publish_into(src, destination, reporter)


def _publish_into(src: BinaryIO, destination: Path, reporter: Progress) -> None:
    created = False
    try:
        with destination.open("xb") as dst:
            created = True
            while data := src.read(1024 * 1024):
                reporter.check_cancelled()
                dst.write(data)
    except FileExistsError as exc:
        if created:
            destination.unlink(missing_ok=True)
        raise ValueError("내보내는 중 같은 이름의 파일이 생겼습니다. 다시 시도해 주세요.") from exc
    except BaseException:
        if created:
            destination.unlink(missing_ok=True)
        raise


EXPORT_WORK_NO_SPACE = (
    "앱 캐시 드라이브 공간이 부족해 내보내지 못했어요. 공간을 비운 뒤 다시 시도해 주세요."
)


class ExportWorkFailed(ValueError):
    """앱 캐시 작업 폴더에서 난 입출력 실패. 사용자 문구에는 캐시 경로·Errno를 넣지 않는다."""

    def __init__(self, exc: OSError) -> None:
        if exc.errno == errno.ENOSPC:
            text = EXPORT_WORK_NO_SPACE
        else:
            detail = f"({exc.strerror})" if exc.strerror else ""
            text = f"내보내기 작업 파일을 만들지 못했어요{detail}."
        super().__init__(text)


@contextmanager
def work_errors() -> Iterator[None]:
    # 원문(캐시 경로 포함)은 stderr(사이드카 로그)에만 남긴다.
    # 내보내기 폴더 쓰기 실패 기록(write-failures.log)과 섞지 않는다.
    try:
        yield
    except OSError as exc:
        detail = " ".join(f"{type(exc).__name__}: {exc}".splitlines())
        print(f"[export] 앱 캐시 작업 실패: {detail}", file=sys.stderr, flush=True)
        raise ExportWorkFailed(exc) from exc


class ExportedVariant(TypedDict):
    # 폰용 연습 파일에는 키가 없다.
    key: NotRequired[int]
    gender: NotRequired[keys.GenderSwitch | None]
    label: str
    paths: dict[str, Path]


@dataclass(frozen=True)
class ExportResult:
    variants: list[ExportedVariant]


def work_root(cache_root: Path) -> Path:
    return cache_root / "exports"


def workspace(cache_root: Path) -> tempfile.TemporaryDirectory[str]:
    """내보내기 한 건(키 하나)의 작업 폴더를 앱 캐시 아래에 만든다.

    ffmpeg·mp3 인코딩 같은 외부 도구 출력과 중간 파일을 여기에 두는 이유:
    내보내기 폴더는 보통 문서 폴더라 Windows 랜섬웨어 방지(제어된 폴더 액세스)가
    허용한 실행 파일만 쓸 수 있다. 앱 캐시는 보호 폴더 밖이라 ffmpeg.exe를 허용 목록에
    넣지 않아도 되고, 내보내기 폴더에는 publish(이 파이썬 프로세스)만 쓴다.
    대신 중간 파일은 앱 캐시가 있는 드라이브의 공간을 쓴다.

    정리 실패(Windows에서 백신·색인이 방금 쓴 파일을 붙잡는 WinError 32 등)는 무시한다.
    이미 결과를 넣은 내보내기를 실패로 바꾸거나 취소를 덮지 않게 하고, 남은 폴더는
    다음 내보내기의 cleanup(한 시간 지난 것)가 지운다.
    """
    root = work_root(cache_root)
    root.mkdir(parents=True, exist_ok=True)
    return tempfile.TemporaryDirectory(
        dir=root, prefix=".thebooth-export-", ignore_cleanup_errors=True
    )


def cleanup(folder: Path) -> None:
    # 남은 작업 폴더(강제 종료 등)를 정리한다. 내보내기 폴더 쪽은 이전 버전이 남긴 것이다.
    try:
        for path in folder.glob(".thebooth-export-*"):
            try:
                if (
                    not path.is_symlink()
                    and path.is_dir()
                    and path.stat().st_mtime < time.time() - 3600
                ):
                    shutil.rmtree(path, ignore_errors=True)
            except OSError:
                continue
    except OSError:
        pass
