"""모델을 쓰는 단계의 메모리 정리."""

from __future__ import annotations

import functools
from collections.abc import Callable


def release_after[**P, R](stage: Callable[P, R]) -> Callable[P, R]:
    """모델을 쓰는 단계가 끝나면(실패해도) 그 모델의 메모리를 돌려준다.

    성공한 작업은 작업 끝에서 따로 비우지 않으므로 모델을 올리는 단계는 반드시 이것으로 감싼다.
    """

    @functools.wraps(stage)
    def wrapper(*args: P.args, **kwargs: P.kwargs) -> R:
        try:
            return stage(*args, **kwargs)
        finally:
            from thebooth.devices import release_memory

            release_memory()

    return wrapper
