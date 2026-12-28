"""가사 칸의 테두리. 비주얼라이저 칸의 테두리와 굵기·색이 같다."""

from __future__ import annotations

from thebooth.subtitle_look import SubtitleLook
from thebooth.subtitles.colors import frame_color
from thebooth.video_options import coordinate, scale, timestamp


def frame_events(look: SubtitleLook) -> list[str]:
    split, seconds, resolution = look.layout.split, look.duration, look.resolution
    if split is None or split.frame is None or seconds is None:
        return []
    left, top, right, bottom = (coordinate(value, resolution) for value in split.frame)
    thickness = 1 if look.theme == "smooth" else 2  # 도트 테마의 비주얼라이저는 한 점이 2px다
    # `\p2`는 반 픽셀 단위다. 기본 테마는 1080p에서 테두리가 1.5픽셀이다.
    width, height = (right - left) * 2, (bottom - top) * 2
    line = round(thickness * scale(resolution) * 2)
    sides = (
        (0, 0, width, line),
        (0, height - line, width, height),
        (0, line, line, height - line),
        (width - line, line, width, height - line),
    )
    drawing = " ".join(f"m {x1} {y1} l {x2} {y1} {x2} {y2} {x1} {y2}" for x1, y1, x2, y2 in sides)
    return [
        f"Dialogue: 0,{timestamp(0)},{timestamp(seconds + 1)},FOOT,,0,0,0,,"
        f"{{\\an7\\pos({left},{top}){frame_color(look.shade.first)}\\p2}}{drawing}{{\\p0}}"
    ]
