"""「그림 기둥」의 좁은 가사 칸: 아주 긴 가사를 세 줄까지 나누고, 다른 배치는 그대로 둔다."""

from __future__ import annotations

import hashlib
import itertools
import re
from dataclasses import replace

import pytest

from tests.flat_options import subtitle_look
from tests.test_lyric_flow import (
    FACES,
    UNITS,
    _ass,
    _events,
    _numbered,
    _position,
    _shown,
    _unit,
    _width,
)
from thebooth.lyrics import LyricUnit
from thebooth.screen_layout import (
    CINEMA,
    COLLAGE,
    DUO,
    FULL,
    GAUGE,
    PANEL,
    PILLAR,
    PILLAR_PLAIN,
    POSTER,
    SCENE,
    SHEET,
    STRIP,
    TALL,
    TWIN,
    ScreenLayout,
)
from thebooth.subtitles import breaks
from thebooth.subtitles.flow import flow_layouts, next_layouts
from thebooth.subtitles.karaoke import pronunciation_times
from thebooth.subtitles.layout import BlockLayout
from thebooth.subtitles.widths import box_width_factor
from thebooth.visualizer.common import VisualizerStyle

JA = (
    "夜明けの海岸線をふたりで歩いて遠くの灯台まで続く足跡を"
    "数えながら波の音だけを聞いていたあの夏の日を忘れない"
)
KO = (
    "새벽 바닷가를 둘이서 걸으며 멀리 보이는 등대까지 "
    "이어진 발자국을 세던 그 여름날을 잊지 못할 거야 언제까지나"
)
SOUND = (
    "요아케노 카이간센오 후타리데 아루이테 토오쿠노 토오다이마데 츠즈쿠 아시아토오 "
    "카조에나가라 나미노 오토다케오 키이테이타 아노 나츠노 히오 와스레나이"
)
RUBY = (
    *((0, 2, "よあ"), (4, 7, "かいがんせん"), (12, 13, "ある"), (18, 20, "とうだい")),
    *((24, 26, "あしあと"), (32, 33, "なみ"), (38, 39, "き"), (45, 46, "なつ"), (49, 50, "わす")),
)
LONG = _unit(JA, SOUND, KO, RUBY)

# e8c0322(세 줄 나누기 전)가 같은 가사로 만든 자막의 해시. 「그림 기둥」이 아니면 한 바이트도
# 달라지지 않는다.
OTHERS = "1874166b5e238aedc5b5bc17404123c2052201c81afe2f079c85bf1be8f362ec"


def others_digest() -> str:
    units = _numbered([*UNITS, LONG, _unit(KO)])
    digest = hashlib.sha256()
    screens = (TALL, SHEET, COLLAGE, STRIP, GAUGE, SCENE, PANEL, CINEMA, POSTER, DUO, TWIN)
    sizes = itertools.chain(
        itertools.product(screens, (60, 100, 180)), ((FULL, 60), (FULL, 90), (FULL, 150))
    )
    for (screen, size), theme, ruby in itertools.product(
        sizes, ("smooth", "dots", "rpg"), (True, False)
    ):
        text, overflow = _ass(units, layout=screen, lyric_scale=size, theme=theme, ruby=ruby)
        digest.update(f"{overflow}\n{text}".encode())
    return digest.hexdigest()


def test_no_other_layout_changes() -> None:
    assert others_digest() == OTHERS


@pytest.mark.parametrize(
    ("text", "rows"),
    [
        ("あいうえおかきくけ", ["あいう", "えおか", "きくけ"]),
        ("바람이 먼저 노래를 부르기 시작해", ["바람이", "먼저 노래를", "부르기 시작해"]),
        # 줄 첫머리에 올 수 없는 글자
        ("ああっあああっあ", ["ああっ", "ああ", "あっあ"]),
        # 띄어쓰기가 하나뿐이면 글자 사이에서 나눈다
        ("ね あああああああ", ["ね あ", "あああ", "あああ"]),
    ],
)
def test_a_line_breaks_into_three_where_it_reads_best(text: str, rows: list[str]) -> None:
    found = breaks.thirds(text, _width)
    assert found is not None and [row for _, row in found] == rows
    assert all(text[start : start + len(row)] == row for start, row in found)


def test_a_line_without_two_places_to_break_is_not_split_into_three() -> None:
    assert breaks.thirds("夜明窓辺", _width, ((1, 3, "よ"),)) is not None
    assert breaks.thirds("夜明窓辺", _width, ((0, 3, "よ"),)) is None
    assert breaks.thirds("둘 뿐", _width) is None and breaks.thirds("끝", _width) is None


def _both(
    unit: LyricUnit, layout: ScreenLayout, theme: VisualizerStyle, current: float | None = None
) -> tuple[BlockLayout, BlockLayout]:
    """부르는 가사와, 같은 글이 다음 가사로 보일 때."""
    look = subtitle_look(layout=layout, theme=theme)
    sung = flow_layouts([unit], look, None, bool(unit.ruby), FACES)[0]
    return sung, next_layouts([(unit, current or sung.ratio)], look, FACES)[0]


@pytest.mark.parametrize("layout", [PILLAR, PILLAR_PLAIN])
@pytest.mark.parametrize(
    ("theme", "ja", "ko"), [("smooth", 53, 61), ("dots", 53, 61), ("rpg", 48, 56)]
)
def test_a_very_long_lyric_stays_inside_the_narrow_cell(
    theme: VisualizerStyle, ja: int, ko: int, layout: ScreenLayout
) -> None:
    assert layout.split is not None and layout.split.next_top is not None
    left, top, right, bottom = layout.split.lyrics
    floor = layout.split.next_top
    ruby = tuple(group for group in RUBY if group[1] <= ja)
    share = SOUND[: round(len(SOUND) * ja / len(JA))].rstrip()
    for unit in (_unit(JA[:ja], share, KO[:ko], ruby), _unit(KO[:ko].rstrip(), KO[:ko], KO[:ko])):
        sung, brief = _both(unit, layout, theme)
        for block, (highest, lowest) in ((sung, (top, floor)), (brief, (floor, bottom))):
            assert block.jp_size >= 24
            last = block.lines[-1]
            assert highest <= block.y and block.y + last.offset + last.size <= lowest
            for line, metrics in zip(block.lines, block.own, strict=True):
                width = box_width_factor(line.text, line.style, FACES, metrics) * line.size
                assert width + (len(line.text) - 1) * line.spacing <= right - left
        assert sung.ruby_y >= top or not unit.ruby
        assert not any(over for _, over in sung.fitted)


@pytest.mark.parametrize("theme", ["smooth", "dots", "rpg"])
@pytest.mark.parametrize("size", [8, 16, 24, 35, 48])
def test_three_rows_are_used_only_when_they_are_larger_than_two(
    size: int, theme: VisualizerStyle
) -> None:
    assert PILLAR.split is not None
    two = replace(PILLAR, split=replace(PILLAR.split, most_rows=2))
    unit = _unit(JA[:size], SOUND[: size * 3 // 2].strip(), KO[:size].strip())
    pairs = zip(_both(unit, PILLAR, theme, 0.8), _both(unit, two, theme, 0.8), strict=True)
    for wide, narrow in pairs:
        styles = [line.style for line in wide.lines]
        if max(map(styles.count, styles)) == 3:
            assert wide.ratio > narrow.ratio or any(over for _, over in narrow.fitted)
        else:
            assert wide.lines == narrow.lines


def _starts(rows: list[list[str]]) -> list[int]:
    """줄을 이어 읽었을 때 글자마다 색이 차기 시작하는 때(블록이 뜬 뒤 1/100초)."""
    starts: list[int] = []
    for row in rows:
        clock = 0
        for tag, length, letters in re.findall(r"\{\\(kf?)(\d+)\}([^{]*)", row[9]):
            if tag == "kf":
                starts += [clock] * len(letters)
            clock += int(length)
    return starts


def test_three_rows_keep_every_syllable_time_and_their_own_ruby() -> None:
    assert PILLAR.split is not None
    left, top, right, _ = PILLAR.split.lyrics
    times = [(6 + at * 0.31, 6.2 + at * 0.31) for at in range(len(JA))]
    ass, _ = _ass([LONG], layout=PILLAR, ruby=True, overrides={0: times})
    rows, sounds = _events(ass, "JP"), _events(ass, "PRON")
    assert (len(rows), len(sounds)) == (3, 3)
    assert "".join(_shown(row[9]) for row in rows) == JA
    size = flow_layouts([LONG], subtitle_look(layout=PILLAR), None, True, FACES)[0].jp_size
    tops = [_position(row[9])[1] for row in rows]
    assert _starts(rows) == [round(start * 100) - 500 for start, _ in times]
    # 발음은 띄어쓰기에서 나누므로 줄 끝의 빈칸만 빠진다.
    chars = [(char, *time) for char, time in zip(JA, times, strict=True)]
    spoken = [item for item in pronunciation_times(LONG, chars) if not item[0].isspace()]
    shown = [
        (char, start)
        for row in sounds
        for char, start in zip(_shown(row[9]), _starts([row]), strict=True)
        if not char.isspace()
    ]
    assert [char for char, _ in shown] == [char for char, *_ in spoken]
    assert [at for _, at in shown] == pytest.approx(
        [start * 100 - 500 for _, start, _ in spoken], abs=1
    )
    # 루비는 자기 글자가 있는 줄 바로 위, 그 글자 가까이에 놓인다.
    rubies = _events(ass, "RUBY")
    assert len(rubies) == len(RUBY)
    ends = list(itertools.accumulate(len(_shown(row[9])) for row in rows))
    seen = set()
    for ruby, (start, end, reading) in zip(rubies, RUBY, strict=True):
        number = next(index for index, last in enumerate(ends) if start < last)
        seen.add(number)
        first = ends[number] - len(_shown(rows[number][9]))
        letter = (_position(ruby[9])[0] - left) * (ends[number] - first) / (right - left)
        x, y = _position(ruby[9])
        assert _shown(ruby[9]) == reading and left <= x <= right and top <= y
        assert 0 < tops[number] - y < 24
        assert number == 0 or y >= tops[number - 1] + size
        assert letter == pytest.approx((start + end) / 2 - first, abs=2.5)
    assert seen == {0, 1, 2}


def test_only_the_row_with_ruby_leaves_room_for_it() -> None:
    unit = _unit(JA, SOUND, KO, ((49, 50, "わす"),))
    sung, _ = _both(unit, PILLAR, "smooth")
    first, second, third = [line.offset for line in sung.lines if line.style == "JP"]
    assert (second - first) / sung.ratio == pytest.approx(62)
    assert (third - second) / sung.ratio == pytest.approx(92)
