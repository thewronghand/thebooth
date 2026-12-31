"""연산 장치 선택과 모델 메모리 해제. 분리기마다 같은 규칙을 쓴다."""

import gc
import os
import sys

import torch


def _cpu_only() -> bool:
    return os.environ.get("THEBOOTH_DEVICE") == "cpu"


if _cpu_only():
    # 라이브러리가 장치와 상관없이 CUDA를 초기화한다(bs_roformer Attend). GPU가 고장 났거나
    # 메모리가 꽉 찼으면 CPU 계산까지 실패하므로, CUDA를 처음 부르기 전에 GPU를 숨긴다.
    os.environ["CUDA_VISIBLE_DEVICES"] = "-1"


def select_device() -> str:
    """앱이나 사용자가 `THEBOOTH_DEVICE=cpu`를 주면 CPU, 아니면 있는 가속기를 쓴다."""
    if _cpu_only():
        return "cpu"
    if torch.cuda.is_available():
        return "cuda"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def release_memory() -> None:
    """다 쓴 모델이 잡고 있던 메모리를 돌려준다. 모델을 가리키는 변수를 놓은 뒤에 부른다.

    모델은 훅·클로저로 순환 참조가 생겨 변수를 놓아도 바로 사라지지 않고, 가속기 캐시는
    비우라고 하기 전까지 프로세스가 쥐고 있다. 앱 사이드카는 프로세스가 계속 살아 있어
    작업마다 수 GB씩 쌓였다(실측: 두 번째 작업에서 18GB).

    해제는 덤이라 실패해도 예외를 밖으로 내지 않는다. finally에서 불리므로 예외가 새면
    단계의 원래 결과·오류를 덮거나 작업자 스레드를 끝내 버린다(예: 오류 난 CUDA 컨텍스트).
    """
    try:
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        elif torch.backends.mps.is_available():
            torch.mps.empty_cache()
    except Exception as exc:
        # 예외 메시지에는 사용자 내용이 섞일 수 있어 종류만 남긴다.
        print(f"메모리 해제 실패: {type(exc).__name__}", file=sys.stderr, flush=True)
