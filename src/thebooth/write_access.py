"""폴더 쓰기 실패 분류·기록.

Windows 랜섬웨어 방지(제어된 폴더 액세스)는 허용 안 된 프로그램이
문서 같은 보호 폴더에 쓰는 것을 막는다.
이때 파이썬은 PermissionError(WinError 5)뿐 아니라 임시 파일 생성에서 FileNotFoundError(Errno 2)로도
실패한다(상위 폴더는 있다). 둘 다 같은 안내(write_blocked)로 묶고, 예외 원문·임시 파일 이름은
사용자 문구에 넣지 않고 기록 파일에만 남긴다.
"""

from __future__ import annotations

import os
import sys
import tempfile
import time
from collections.abc import Iterator
from contextlib import contextmanager, suppress
from datetime import datetime
from pathlib import Path

from thebooth import paths

CODE = "write_blocked"
MESSAGE_WINDOWS = (
    "Windows 랜섬웨어 방지가 이 폴더에 쓰는 것을 막았을 수 있어요. "
    "다른 위치를 고르거나 Windows 보안에서 thebooth를 허용해 주세요."
)
MESSAGE_OTHER = "이 폴더에 쓸 권한이 없어요. 다른 위치를 고르거나 폴더의 쓰기 권한을 확인해 주세요."
LOG_NAME = "write-failures.log"
MAX_LOG_BYTES = 1024 * 1024


class WriteBlocked(ValueError):
    """폴더 쓰기가 권한(또는 Windows 랜섬웨어 방지)으로 막혔다. 문구는 사용자에게 그대로 보인다."""

    code = CODE

    def __init__(self, platform: str | None = None) -> None:
        super().__init__(message(platform))


def current_platform() -> str:
    """플랫폼 분기 지점(테스트가 바꿔 끼운다)."""
    return sys.platform


def message(platform: str | None = None) -> str:
    return MESSAGE_WINDOWS if (platform or current_platform()) == "win32" else MESSAGE_OTHER


def executable() -> str:
    """허용 목록에 넣을 파이썬 실행 파일.

    venv 실행 파일은 기본 파이썬을 다시 띄우므로 그쪽을 알린다. uv는 기본 파이썬을
    버전 폴더로 가는 링크로 두는데 Windows는 실제 경로로 판정하므로 링크를 푼다.
    """
    base = getattr(sys, "_base_executable", None)
    return os.path.realpath(base if isinstance(base, str) and base else sys.executable)


def is_write_blocked(exc: BaseException, directory: Path, *, platform: str | None = None) -> bool:
    """directory(쓰려던 파일의 폴더)에 쓰다 난 예외가 권한 차단인지."""
    if isinstance(exc, PermissionError):
        return True
    if isinstance(exc, FileNotFoundError) and (platform or current_platform()) == "win32":
        # 상위 폴더가 있는데 파일을 못 만든다: 제어된 폴더 액세스가 임시 파일 생성을 막은 경우
        with suppress(OSError):
            return directory.is_dir()
    return False


def user_message(exc: BaseException) -> str:
    """차단이 아닌 실패의 사용자 문구. OSError는 경로·임시 파일 이름 없이 줄인다.

    차단 판정은 하지 않는다(쓰기 지점 guard만 한다). 여기서 상위 폴더 기준으로 판정하면
    원곡 없음 같은 읽기 실패에도 랜섬웨어 방지 문구가 나간다.
    """
    if isinstance(exc, OSError):
        reason = exc.strerror or type(exc).__name__
        return f"파일을 읽거나 쓰지 못했어요({reason})."
    return " ".join(str(exc).splitlines())


class WriteFailed(ValueError):
    """쓰기 지점의 차단 아닌 OSError. 문구는 줄인 것만 보이고 원문은 __cause__에 둔다."""

    def __init__(self, exc: OSError) -> None:
        reason = exc.strerror or type(exc).__name__
        super().__init__(f"파일을 쓰지 못했어요({reason}).")


def log_failure(action: str, path: Path | str, exc: BaseException) -> None:
    """쓰기 실패를 기록 파일(Logs/write-failures.log)에 한 줄 남긴다. 기록 실패는 무시한다."""
    with suppress(OSError):
        folder = paths.log_dir()
        folder.mkdir(parents=True, exist_ok=True)
        target = folder / LOG_NAME
        with suppress(OSError):
            if target.stat().st_size > MAX_LOG_BYTES:
                os.replace(target, folder / (LOG_NAME + ".1"))
        stamp = datetime.now().astimezone().isoformat(timespec="seconds")
        detail = " ".join(f"{type(exc).__name__}: {exc}".splitlines())
        with target.open("a", encoding="utf-8") as stream:
            stream.write(f"{stamp} [sidecar] {action} {path} :: {detail}\n")


def original(exc: BaseException) -> BaseException:
    """기록할 원래 예외. WriteBlocked·WriteFailed면 바꾸기 전 OSError."""
    if isinstance(exc, (WriteBlocked, WriteFailed)) and exc.__cause__ is not None:
        return exc.__cause__
    return exc


@contextmanager
def guard(
    directory: Path, *, platform: str | None = None, wrap_other: bool = False
) -> Iterator[None]:
    """실제 쓰기 지점을 감싼다. 권한 차단이면 WriteBlocked(원래 예외는 __cause__)로 바꾼다.

    상위 폴더가 있는 FileNotFoundError를 차단으로 보는 판단은 여기(쓰기 지점)에서만 한다.
    wrap_other면 차단이 아닌 OSError도 WriteFailed(줄인 문구)로 바꾼다(작업 오류처럼
    예외 문구가 그대로 사용자에게 가는 곳). 기록은 호출부가 original()로 한 번 남긴다.
    """
    try:
        yield
    except OSError as exc:
        if is_write_blocked(exc, directory, platform=platform):
            raise WriteBlocked(platform) from exc
        if wrap_other:
            raise WriteFailed(exc) from exc
        raise


PROBE_CLEANUP_ATTEMPTS = 3
PROBE_CLEANUP_DELAY = 0.05


def probe(directory: Path, *, platform: str | None = None) -> None:
    """폴더에 시험 파일을 만들고 지운다. 폴더가 없으면 ValueError, 막히면 WriteBlocked.

    지우기만 끝내 실패하면 기록만 남기고 통과한다.
    """
    if not directory.is_absolute():
        raise ValueError("폴더 절대 경로가 필요합니다.")
    if not directory.is_dir():
        raise ValueError("폴더가 없어요. 다른 위치를 골라 주세요.")
    with guard(directory, platform=platform):
        fd, name = tempfile.mkstemp(prefix=".thebooth-probe-", suffix=".tmp", dir=directory)
    os.close(fd)
    # 쓰기는 됐으니 폴더는 쓸 수 있다. 지우기는 guard 밖에서 몇 번 시도하고, 끝내 실패하면 기록만
    # 남기고 통과시킨다(메인 프로세스의 쓰기 확인과 같은 판정).
    for attempt in range(1, PROBE_CLEANUP_ATTEMPTS + 1):
        try:
            os.unlink(name)
            return
        except OSError as exc:
            if attempt == PROBE_CLEANUP_ATTEMPTS:
                log_failure("probe", directory, exc)
                return
        time.sleep(PROBE_CLEANUP_DELAY)
