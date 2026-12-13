"""영상 아래 비주얼라이저. 네모난 칸과 길쭉한 칸에 스타일을 하나씩 고른다.

그리기는 앱 화면이 하고(내보내기는 `live`로 프레임을 받는다), 자막(가사)은 이 칸들의 자리만 피한다.
"""

from __future__ import annotations

from thebooth.visualizer.common import SQUARE, WIDE_TOP, Scene

__all__ = ["SQUARE", "WIDE_TOP", "Scene"]
