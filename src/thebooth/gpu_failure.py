"""그래픽카드(CUDA) 오류를 가려내고 기기 정보를 붙인다.

예외 메시지는 분류에만 쓰고 밖으로 내지 않는다.
"""

from __future__ import annotations

import re
import subprocess
import sys
from collections.abc import Callable
from typing import Literal, TypedDict

from thebooth import tool_process

type GpuCause = Literal["unsupported", "memory", "other"]

MESSAGE = "실패: 그래픽카드 오류로 처리하지 못했어요."

# cudaError_t 번호
_OUT_OF_MEMORY = 2
_NO_KERNEL_IMAGE = 209  # 이 torch 빌드가 지원하지 않는 그래픽카드

# 합성곱이 메모리 부족이나 cuDNN 오류를 삼킨 뒤 내는 메시지라 원인은 알 수 없다
_CONVOLUTION_PREFIXES = (
    "FIND was unable to find an engine to execute this computation",
    "GET was unable to find an engine to execute this computation",
)
# torch 2.14.1·2.15.0이 일반 RuntimeError로 내는 CUDA 오류 메시지의 시작
_PREFIXES = (
    "CUDA error: ",
    "CUDA driver error: ",
    "CUDA NVRTC error: ",
    "cuDNN error: ",
    "cuDNN Frontend error: ",
    *_CONVOLUTION_PREFIXES,
    "cusolver error: ",
    "cuFFT error: ",
    "Found no NVIDIA driver on your system",
    "The NVIDIA driver on your system is too old",
    "No CUDA GPUs are available",
    "CUDA driver initialization failed",
    "CUDA unknown error - ",
    "Unexpected error from cudaGetDeviceCount()",
)
_MEMORY_PREFIXES = (
    "CUDA error: CUBLAS_STATUS_ALLOC_FAILED",
    "cusolver error: CUSOLVER_STATUS_ALLOC_FAILED",
    "cuFFT error: CUFFT_ALLOC_FAILED",
)
_DRIVER_TIMEOUT = 3


class GpuFailure(TypedDict):
    kind: Literal["gpu"]
    cause: GpuCause
    code: int | None
    name: str | None
    memory_bytes: int | None
    driver: str | None
    # 처리 엔진을 다시 시작해야 재시도가 통하는지
    restart: bool


def is_gpu_error(exc: BaseException) -> bool:
    return _classify(exc) is not None


def may_be_out_of_memory(exc: BaseException) -> bool:
    """메모리 부족이거나, 합성곱이 메모리 부족을 삼켰을 수 있는 오류인지."""
    found = _classify(exc)
    if found is None:
        return False
    return found[0] == "memory" or str(exc).startswith(_CONVOLUTION_PREFIXES)


def describe(exc: BaseException) -> GpuFailure | None:
    """CUDA 오류면 원인과 기기 정보, 아니면 None. 기기 정보는 알아내지 못한 항목만 비운다."""
    found = _classify(exc)
    if found is None:
        return None
    cause, code = found
    return {
        "kind": "gpu",
        "cause": cause,
        "code": code,
        "name": _attempt(_name),
        "memory_bytes": _attempt(_memory_bytes),
        "driver": _attempt(_driver),
        "restart": cause == "other",
    }


def _classify(exc: BaseException) -> tuple[GpuCause, int | None] | None:
    torch = sys.modules.get("torch")
    if torch is None:
        return None
    if isinstance(exc, torch.cuda.DeferredCudaCallError):
        return "other", None
    if not isinstance(exc, RuntimeError):
        return None
    text = str(exc)
    # 맥의 mps도 AcceleratorError를 낸다(범위를 벗어난 색인 등).
    typed = isinstance(exc, (torch.AcceleratorError, torch.OutOfMemoryError)) and _uses_cuda()
    if not typed and not text.startswith(_PREFIXES):
        return None
    number = getattr(exc, "error_code", None)
    code = number if isinstance(number, int) else None
    if code == _NO_KERNEL_IMAGE:
        return "unsupported", code
    if (
        code == _OUT_OF_MEMORY
        or isinstance(exc, torch.OutOfMemoryError)
        or text.startswith(_MEMORY_PREFIXES)
    ):
        return "memory", code
    return "other", code


def _uses_cuda() -> bool:
    from thebooth.devices import select_device

    return select_device() == "cuda"


def _attempt[T](look: Callable[[], T]) -> T | None:
    # 조회 실패가 원래 오류 안내를 막거나 작업자 스레드를 끝내지 않게 한다.
    try:
        return look()
    except Exception:
        return None


def _name() -> str:
    import torch

    return str(torch.cuda.get_device_properties(0).name)


def _memory_bytes() -> int:
    import torch

    return int(torch.cuda.get_device_properties(0).total_memory)


def _driver() -> str | None:
    result = subprocess.run(
        ["nvidia-smi", "--query-gpu=driver_version", "--format=csv,noheader"],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        env=tool_process.environment(),
        timeout=_DRIVER_TIMEOUT,
        check=True,
        creationflags=tool_process.creation_flags(),
    )
    # GPU마다 한 줄씩 나오지만 드라이버는 공통이다. 실패 안내문이 섞이면 버린다.
    found = re.match(rb"\s*(\d+(?:\.\d+)+)\s*(?:\n|$)", result.stdout)
    return found[1].decode() if found else None
