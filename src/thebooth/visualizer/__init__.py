"""영상 아래 비주얼라이저. 네모난 칸과 길쭉한 칸에 스타일을 하나씩 골라 프레임마다 그린다.

그리기(skia)는 `frames`에 있고, 자막(가사)은 이 칸들의 자리만 피한다.
"""

from __future__ import annotations

from thebooth.visualizer.common import SQUARE, WIDE_TOP, Scene

__all__ = ["SQUARE", "WIDE_TOP", "Scene"]
