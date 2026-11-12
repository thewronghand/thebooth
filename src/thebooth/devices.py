"""연산 장치 선택. 분리기마다 같은 규칙을 쓴다."""

import torch


def select_device() -> str:
    if torch.cuda.is_available():
        return "cuda"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"
