"""폰을 세운 화면(720×1560)을 9:16 영상에 담는 자리.

위아래에서 빈 여백만 같은 만큼 덜어 내고, 남은 화면을 영상 높이에 맞춰 줄인다. 좌우에 남는 곳은
화면의 바탕색으로 채운다. 값은 여기에만 두고 미리보기와 MP4가 함께 읽는다.
"""

from __future__ import annotations

from typing import TypedDict

from thebooth.screen_layout import PORTRAIT, Box
from thebooth.video_options import Resolution, scale


class VideoFrame(TypedDict):
    """`kept`는 화면에서 남기는 자리, `placed`는 그것을 놓는 영상 안의 자리다. 720p 기준."""

    size: tuple[int, int]
    kept: Box
    placed: Box


UPRIGHT_FRAME: VideoFrame = {
    "size": (720, 1280),
    "kept": (0.0, 66.0, 720.0, 1500.0),
    "placed": (38.0, 0.0, 682.0, 1280.0),
}


def screen_size(resolution: Resolution) -> tuple[int, int]:
    """이 배율로 그린 세로 화면의 크기."""
    factor = scale(resolution)
    return round(PORTRAIT[0] * factor), round(PORTRAIT[1] * factor)


def _area(box: Box, factor: float) -> str:
    left, top, right, bottom = (round(value * factor) for value in box)
    return f"{right - left}:{bottom - top}:{left}:{top}"


def fitting(resolution: Resolution, canvas: str) -> str:
    """세로 화면을 `resolution`의 9:16 영상으로 만드는 필터."""
    factor = scale(resolution)
    width, height = (round(side * factor) for side in UPRIGHT_FRAME["size"])
    place = _area(UPRIGHT_FRAME["placed"], factor)
    left, top = place.split(":")[2:]
    # yuv420은 짝수 자리에서만 자르고 채우므로 색 정보를 늘려 두고 맞춘다.
    return (
        f"format=yuv444p,crop={_area(UPRIGHT_FRAME['kept'], factor)},"
        f"scale={':'.join(place.split(':')[:2])}:flags=lanczos,"
        f"pad={width}:{height}:{left}:{top}:color={canvas},setsar=1,format=yuv420p"
    )
