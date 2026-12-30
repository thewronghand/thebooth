"""가사가 놓일 수 있는 자리. 편집기 미리보기에서 가사를 눌러 고르는 데 쓴다."""

from __future__ import annotations

from dataclasses import replace

from thebooth.lyrics import LyricUnit
from thebooth.screen_layout import Box
from thebooth.subtitle_look import SubtitleLook
from thebooth.subtitles.flow import flow_rows
from thebooth.subtitles.layout import WIDTH, block_layout
from thebooth.subtitles.widths import MAX_WIDTH
from thebooth.visualizer.common import Scene

# `box.box_bounds`가 글자 둘레에 두는 여백. 아래는 줄마다 더하는 6px까지 넣는다.
_ABOVE, _BELOW, _BESIDE = 18.0, 22.0 + 6.0, 24.0
_OVERHANG = 6.0  # 원문의 외곽선과 그림자. 가사를 키우면 함께 커진다
_TALLEST = LyricUnit("가", (1,), (0,), "가", "가", (1,), ("가",))


def lyrics_area(look: SubtitleLook, scene: Scene | None, ruby: bool) -> Box:
    """720p 기준. 칸을 나눈 레이아웃이면 가사 칸, 전체 배경이면 자막 박스가 놓일 수 있는 자리."""
    split = look.layout.split
    if split is not None:
        return split.frame or split.lyrics
    side = (WIDTH - MAX_WIDTH) / 2 - _BESIDE - _OVERHANG * max(look.lyric_scale / 100, 1.0)
    upper, lower = (block_layout(_TALLEST, index, look.theme, MAX_WIDTH) for index in (0, 1))
    top = (upper.ruby_y if ruby else upper.y) - _ABOVE
    last = lower.lines[-1]
    bottom = lower.y + last.offset + last.size * 1.3 + _BELOW
    if look.lyric_scale > 100:
        highest, lowest = flow_rows(replace(look, box=True), scene)
        top, bottom = min(top, highest - _ABOVE), max(bottom, lowest + _BELOW)
    return side, top, WIDTH - side, bottom
