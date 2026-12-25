"""자막에 쓰는 글꼴 이름과 글자 폭 자료."""

from __future__ import annotations

import sys
from collections.abc import Callable
from dataclasses import dataclass

Metrics = tuple[float, dict[int, int]]  # (libass 높이, 코드포인트별 진행폭)


@dataclass(frozen=True)
class Faces:
    """이 컴퓨터의 시스템 글꼴 대신 쓸 글꼴 이름과 폭(폰용 자막)."""

    jp: str
    box: str
    kr: str
    advances: Callable[[str], Metrics | None]


def fonts() -> tuple[str, str, str]:
    """(JP 굵게, BOX, 한글) 글꼴 이름.

    이름은 글꼴 파일의 family 이름(name ID 1)이다. 미리보기(JASSUB)의 libass는 메모리 글꼴을
    ID 1·4로만 찾으므로 typographic family(ID 16)인 `Hiragino Sans`로는 찾지 못한다.
    맥 ffmpeg(CoreText)는 W7·W4 이름으로도 같은 파일을 고른다(렌더 프레임 동일 실측).
    Windows 이름이 파일의 ID 1과 맞는지는 아직 확인하지 않았다.
    """
    if sys.platform == "darwin":
        return "Hiragino Sans W7", "Hiragino Sans W4", "Apple SD Gothic Neo"
    if sys.platform == "win32":
        return "Yu Gothic", "Yu Gothic", "Malgun Gothic"
    return "Noto Sans CJK JP", "Noto Sans CJK JP", "Noto Sans CJK KR"
