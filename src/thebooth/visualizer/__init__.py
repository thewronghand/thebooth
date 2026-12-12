"""영상 아래 비주얼라이저(ASS 그리기). 네모난 칸과 길쭉한 칸에 스타일을 하나씩 고른다."""

from __future__ import annotations

from typing import TYPE_CHECKING

from thebooth.visualizer import bars, graph, heat, radar, rhythm, trail
from thebooth.visualizer.common import SQUARE, WIDE_TOP, Scene, mono_font

if TYPE_CHECKING:
    from thebooth.tone import Shade
    from thebooth.video_options import Resolution

__all__ = ["SQUARE", "WIDE_TOP", "Scene", "events", "styles"]


def styles() -> str:
    """도형(VIZ*)과 글자(VIZTEXT) 스타일. 색은 이벤트에서 정한다."""
    shape = "Arial,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7"
    text = shape.replace("Arial", mono_font())
    return "".join(
        f"Style: {name},{body},0,0,0,1\n"
        for name, body in (
            ("VIZPANEL", shape),
            ("VIZ", shape),
            ("VIZNOW", shape),
            ("VIZTEXT", text),
        )
    )


def events(scene: Scene, resolution: Resolution, shade: Shade, opacity: int) -> list[str]:
    """칸별 이벤트. 가사보다 먼저 넣으면 같은 레이어에서 가사 아래에 그려진다."""
    if not scene.visible:
        return []
    lines: list[str] = []
    square = {"graph": graph.events, "trail": trail.events, "radar": radar.events}
    wide = {"bars": bars.events, "heat": heat.events, "rhythm": rhythm.events}
    if scene.square is not None:
        lines += square[scene.square](scene, resolution, shade, opacity)
    if scene.wide is not None:
        lines += wide[scene.wide](scene, resolution, shade, opacity)
    return lines
