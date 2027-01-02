"""예외를 사용자 내용 없이 기록한다."""

from __future__ import annotations

import errno
import json
import os
import sys
import traceback
from pathlib import Path
from typing import Literal

from thebooth import write_access
from thebooth.gpu_failure import GpuFailure
from thebooth.video import RenderError

ERROR_PREFIX = "THEBOOTH_ERROR "


type Level = Literal["error", "warning"]


def locations(exc: BaseException) -> list[tuple[str, int, str]]:
    """예외가 지나온 (파일, 줄, 함수). 바깥 호출부터 적는다."""
    return [
        (frame.f_code.co_filename, line, frame.f_code.co_name)
        for frame, line in traceback.walk_tb(exc.__traceback__)
    ]


def log_unexpected(
    exc: BaseException, level: Level = "error", *, gpu: GpuFailure | None = None
) -> None:
    # 프레임의 소스 줄과 예외 메시지에는 사용자 내용이 들어갈 수 있다.
    print("Traceback (most recent call last):", file=sys.stderr)
    for file, line, call in locations(exc):
        print(f'  File "{file}", line {line}, in {call}', file=sys.stderr)
    print(type(exc).__name__, file=sys.stderr, flush=True)
    report_failure(exc, level, gpu=gpu)


def report_failure(exc: BaseException, level: Level, *, gpu: GpuFailure | None = None) -> None:
    """앱이 띄운 처리 엔진이면 예외 종류와 코드 위치만 한 줄로 알린다. 예외 메시지는 싣지 않는다.

    그래픽카드 오류면 동의받은 항목(모델명·메모리·드라이버·오류 번호)을 더한다.
    """
    if os.environ.get("THEBOOTH_ERROR_LINES") != "1":
        return
    origin = write_access.original(exc)
    code: int | str | None = None
    if isinstance(origin, RenderError):
        code = origin.code
    elif isinstance(origin, OSError) and origin.errno is not None:
        code = errno.errorcode.get(origin.errno, origin.errno)
    report: dict[str, object] = {
        "level": level,
        "kind": type(origin).__name__,
        "code": code,
        "frames": [
            {"file": Path(file).name, "line": line, "call": call}
            for file, line, call in reversed(locations(origin)[-30:])
        ],
    }
    if gpu is not None:
        report["gpu"] = {
            "name": gpu["name"],
            "memory_bytes": gpu["memory_bytes"],
            "driver": gpu["driver"],
            "code": gpu["code"],
        }
    # 동시에 도는 정렬의 진행 막대는 줄을 바꾸지 않고 쓴다. 앱은 줄 첫머리의 접두어로만 알아본다.
    sys.stderr.write(f"\n{ERROR_PREFIX}{json.dumps(report)}\n")
    sys.stderr.flush()
