"""지금 부르는 가사 아래에 작게 보이는 다음 가사."""

from __future__ import annotations

import itertools

from thebooth.lyrics import LyricUnit
from thebooth.subtitle_look import SubtitleLook
from thebooth.subtitles.blocks import Block, singing_order
from thebooth.subtitles.colors import text_color
from thebooth.subtitles.events import Lettering, Spot, event
from thebooth.subtitles.flow import next_layouts, split_anchor
from thebooth.subtitles.karaoke import escape
from thebooth.subtitles.layout import BlockLayout
from thebooth.subtitles.typefaces import Faces
from thebooth.video_options import coordinate, scale, timestamp

# 폰의 점수 화면은 `JP` 줄을 부르는 가사로 읽는다. 미리 보이는 줄은 다른 스타일로 낸다.
_STYLES = {"JP": "NEXT", "PRON": "NEXTPRON"}
_FAINT = r"\1a&H50&"


def next_spot(look: SubtitleLook) -> Spot | None:
    """다음 가사 자리의 앵커와 위. 다음 가사가 없는 동안에는 카운트다운이 쓴다."""
    split, resolution = look.layout.split, look.resolution
    if split is None or split.next_top is None:
        return None
    anchor, x = split_anchor(split)
    return Spot(anchor, coordinate(x, resolution), coordinate(split.next_top, resolution))


def _events(layout: BlockLayout, times: str, look: SubtitleLook) -> list[str]:
    split, resolution = look.layout.split, look.resolution
    assert split is not None
    area = ",".join(str(coordinate(value, resolution)) for value in split.lyrics)
    tint = f"{{\\clip({area}){text_color('TRANS', look.shade.first)}{_FAINT}}}"
    events: list[str] = []
    for line, (size, _), font in zip(layout.lines, layout.fitted, layout.fonts, strict=True):
        drop = 0.0 if font is None else line.size * (1 - font.scale) / 2
        x, y = layout.x, layout.y + line.offset + drop
        spot = Spot(layout.anchor, coordinate(x, resolution), coordinate(y, resolution))
        lettering = Lettering(line.size, size, font, layout.tags(line.style, scale(resolution)))
        content = tint + escape(line.text)
        events.append(
            event(times, _STYLES[line.style], spot, content, lettering, scale(resolution))
        )
    return events


def upcoming_events(
    units: list[LyricUnit],
    blocks: list[Block],
    layouts: list[BlockLayout],
    counted: set[int],
    look: SubtitleLook,
    faces: Faces | None,
) -> list[str]:
    """`counted`는 카운트다운이 있는 블록이다. 점이 다음 가사 자리에 나오므로 부를 때부터 보인다."""
    pairs = list(itertools.pairwise(singing_order(blocks)))
    nexts = next_layouts([(units[after], layouts[now].ratio) for now, after in pairs], look, faces)
    events: list[str] = []
    for (index, _), layout in zip(pairs, nexts, strict=False):
        current = blocks[index]
        show = max(current.show, current.chars[0][1]) if index in counted else current.show
        if show < current.hide:
            times = f"{timestamp(show)},{timestamp(current.hide)}"
            events += _events(layout, times, look)
    return events
