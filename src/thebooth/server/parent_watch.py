"""부모(앱) 프로세스가 끝났는지 표준 입력으로 감시한다."""

from __future__ import annotations

import os
import sys
import threading
from collections.abc import Callable
from contextlib import suppress

_STD_INPUT_HANDLE = -10


def watch_parent(on_eof: Callable[[], None]) -> None:
    """부모(앱)가 표준 입력을 닫으면 `on_eof`를 부른다. 감시는 표준 입력을 떼어 낸 사본으로 한다.

    표준 입력 자리는 빈 장치로 바꿔, 이 뒤에 띄우는 자식 프로세스가 감시 중인 파이프를 물려받지
    않게 한다. Windows에서는 동기 파이프에 읽기가 걸려 있으면 같은 파이프에 대한 다른 동작이 그
    읽기가 끝날 때까지 막혀서, 파이프를 물려받은 spawn 자식이 시작하다 멈춘다.
    """
    descriptor = _detach_stdin()
    if descriptor is None:
        print("부모 감시 비활성", file=sys.stderr, flush=True)
        return
    threading.Thread(
        target=_watch_parent, args=(descriptor, on_eof), name="thebooth-stdin", daemon=True
    ).start()


def _detach_stdin() -> int | None:
    """표준 입력을 상속되지 않는 사본으로 옮기고, 표준 입력 자리에는 빈 장치를 둔다."""
    try:
        descriptor = sys.stdin.fileno()
        watched = os.dup(descriptor)
    except Exception:
        return None
    try:
        empty = os.open(os.devnull, os.O_RDONLY)
        try:
            os.dup2(empty, descriptor)
        finally:
            os.close(empty)
    except OSError:
        os.close(watched)
        return None
    if sys.platform == "win32" and descriptor == 0:
        # 외부 제약: CreateProcess는 fd가 아니라 Win32 표준 입력 핸들을 본다.
        try:
            _set_std_input(0)
        except Exception as exc:
            # 감시는 그대로 하고, 자식이 감시 중인 파이프를 물려받을 수 있다는 것만 남긴다.
            print(f"표준 입력 핸들을 바꾸지 못함: {exc!r}", file=sys.stderr, flush=True)
    return watched


def _set_std_input(descriptor: int) -> None:
    """Win32 표준 입력 핸들을 `descriptor`의 핸들로 바꾼다. 실패하면 OSError."""
    if sys.platform != "win32":
        raise OSError("Windows에서만 쓸 수 있습니다.")
    import ctypes
    import msvcrt
    from ctypes import wintypes

    set_std_handle = ctypes.WinDLL("kernel32", use_last_error=True).SetStdHandle
    # 외부 제약: argtypes가 없으면 ctypes가 64비트 HANDLE을 C int로 넘긴다.
    set_std_handle.argtypes = [wintypes.DWORD, wintypes.HANDLE]
    set_std_handle.restype = wintypes.BOOL
    if not set_std_handle(_STD_INPUT_HANDLE & 0xFFFFFFFF, msvcrt.get_osfhandle(descriptor)):
        raise ctypes.WinError(ctypes.get_last_error())


def _watch_parent(descriptor: int, on_eof: Callable[[], None]) -> None:
    try:
        while os.read(descriptor, 4096):
            pass
    except (OSError, TypeError, ValueError):
        print("부모 감시 비활성", file=sys.stderr, flush=True)
        return
    finally:
        with suppress(OSError):
            os.close(descriptor)
    on_eof()
