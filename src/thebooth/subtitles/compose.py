"""가사 단위와 정렬 결과를 발음·번역까지 담은 ASS 노래방 자막으로 바꾼다."""

from __future__ import annotations

from dataclasses import replace
from typing import TYPE_CHECKING

from thebooth import lyric_theme
from thebooth.lyrics import LyricUnit
from thebooth.subtitle_look import DEFAULT_LOOK, SubtitleLook
from thebooth.subtitles import typefaces
from thebooth.subtitles.blocks import Block, countdown_intervals, one_at_a_time, place_blocks
from thebooth.subtitles.flow import flow_layouts, flows
from thebooth.subtitles.footer import footer_events
from thebooth.subtitles.frame import frame_events
from thebooth.subtitles.header import Styles, header
from thebooth.subtitles.intro import Countdown, card_events, countdown_events
from thebooth.subtitles.layout import BlockLayout, block_layout, countdown_spot, room
from thebooth.subtitles.lyric_events import LyricBlock, lyric_events
from thebooth.subtitles.typefaces import Faces
from thebooth.subtitles.upcoming import next_spot, upcoming_events
from thebooth.video_options import alpha, coordinate

if TYPE_CHECKING:
    from thebooth.align import Alignment
    from thebooth.visualizer import Scene

# 블록 번호별로 사람이 고친 글자 시각
CharTimes = dict[int, list[tuple[float, float]]]


def generate(
    units: list[LyricUnit],
    alignment: Alignment,
    look: SubtitleLook = DEFAULT_LOOK,
    *,
    overrides: CharTimes | None = None,
    visualizer: Scene | None = None,
) -> str:
    return generate_with_warnings(
        units, alignment, look, overrides=overrides, visualizer=visualizer
    )[0]


def _countdowns(
    units: list[LyricUnit],
    blocks: list[Block],
    layouts: list[BlockLayout],
    look: SubtitleLook,
    ruby: bool,
    limits: tuple[int, int],
    faces: Faces | None,
) -> list[Countdown]:
    """놓을 자리가 있는 카운트다운만 돌려준다."""
    if look.extras.countdown is None:
        return []
    found: list[Countdown] = []
    for index, interval in countdown_intervals(blocks, look.extras.countdown).items():
        has_ruby = ruby and bool(units[index].ruby)
        spot = next_spot(look) or countdown_spot(
            layouts[index], has_ruby, limits, look.resolution, faces
        )
        if spot is not None:
            found.append((interval, spot))
    return found


def _counts(block: Block, countdowns: list[Countdown]) -> bool:
    return any(end == round(block.chars[0][1] * 100) / 100 for (_, end), _ in countdowns)


def _card_end(seconds: float | None, blocks: list[Block], countdowns: list[Countdown]) -> float:
    """제목 카드가 사라지는 시각. 첫 가사나 카운트다운 전에 1초도 못 보이면 0이다."""
    if seconds is None:
        return 0
    end = min(
        [seconds, *(block.show for block in blocks), *(begin for (begin, _), _ in countdowns)]
    )
    return end if end >= 1 else 0


def generate_with_warnings(
    units: list[LyricUnit],
    alignment: Alignment,
    look: SubtitleLook = DEFAULT_LOOK,
    *,
    overrides: CharTimes | None = None,
    visualizer: Scene | None = None,
    faces: Faces | None = None,
) -> tuple[str, int]:
    split = look.layout.split
    if split is not None:
        look = replace(look, box=False)  # 칸은 배경과 떨어져 있어 박스가 필요 없다
    resolution, theme, extras = look.resolution, look.theme, look.extras
    opacity = alpha(look.box_opacity)
    names = typefaces.fonts() if faces is None else (faces.jp, faces.box, faces.kr)
    # 카드 텍스트의 줄바꿈이 ASS 이벤트를 나누지 않도록 한 줄로 만든다.
    title = " ".join(extras.title.split())
    artist = " ".join(extras.artist.split()) if extras.artist else None
    ruby = extras.ruby and any(unit.ruby for unit in units)
    styles = Styles(
        box=opacity if look.box else None,
        ruby=ruby,
        card=title if extras.title_card is not None else "",
        countdown=extras.countdown is not None and bool(units),
        footer=title if split is not None and look.duration is not None else None,
    )
    scene = visualizer if visualizer is not None and visualizer.visible else None
    blocks = place_blocks(units, alignment, overrides)
    if split is not None and split.next_top is not None:
        blocks = one_at_a_time(blocks)
    space = room(scene, resolution)
    layouts = (
        flow_layouts(units, look, scene, ruby, faces)
        if flows(look)
        else [
            block_layout(unit, index, theme, space.side_width) for index, unit in enumerate(units)
        ]
    )
    limits = (
        (coordinate(split.lyrics[1], resolution), coordinate(split.lyrics[3], resolution))
        if split is not None
        else (0, space.floor)
    )
    countdowns = _countdowns(units, blocks, layouts, look, ruby, limits, faces)
    card_end = _card_end(extras.title_card, blocks, countdowns) if title else 0
    events = frame_events(look)
    overflow_count = 0
    if card_end:
        cards, overflow_count = card_events(title, artist, card_end, look, faces)
        events += cards
    events += countdown_events(countdowns, card_end, look)
    for unit, block, layout in zip(units, blocks, layouts, strict=True):
        overflow_count += sum(int(overflow) for _, overflow in layout.fitted)
        events += lyric_events(LyricBlock(unit, block, layout, look, ruby, faces))
    counted = {index for index, block in enumerate(blocks) if _counts(block, countdowns)}
    events += upcoming_events(units, blocks, counted, look, faces)
    events += footer_events(title, look, faces)
    script = header(resolution, names, styles) + "\n".join(events) + "\n"
    return lyric_theme.recolor(script, theme), overflow_count
