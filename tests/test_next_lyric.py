"""「가사 판」·「콜라주」·「띠」에서 지금 부르는 가사 하나를 크게, 다음 가사를 아래에 작게 놓기."""

from __future__ import annotations

import itertools
import re
from random import Random
from typing import Any

import pytest

from tests.test_lyric_flow import (
    UNITS,
    _ass,
    _drawn_sizes,
    _events,
    _numbered,
    _position,
    _shown,
    _unit,
)
from thebooth.screen_layout import COLLAGE, GAUGE, SCENE, SHEET, STRIP, TALL, ScreenLayout
from thebooth.subtitles.blocks import Block, one_at_a_time
from thebooth.subtitles.widths import ruby_positions

one_place = pytest.mark.parametrize("screen", [SHEET, COLLAGE, STRIP, GAUGE, SCENE])
_SIZE = re.compile(r"\\fs([\d.]+)")


def _next_top(screen: ScreenLayout) -> float:
    assert screen.split is not None and screen.split.next_top is not None
    return screen.split.next_top


def _block(start: float, end: float) -> Block:
    return Block([("가", start, end)], start - 1, end + 0.6)


@pytest.mark.parametrize(
    ("second", "switch"),
    [
        (6.8, 6.3),  # 틈이 있으면 부르기 0.5초 전에 바뀐다
        (6.2, 6.0),  # 틈이 짧으면 앞 가사를 다 부른 뒤에 바뀐다
        (6.0, 6.0),
        (5.5, 5.5),  # 겹쳐 부르면 뒤 가사를 시작할 때 바뀐다
    ],
)
def test_the_big_place_changes_hands_without_overlap(second: float, switch: float) -> None:
    first, after = one_at_a_time([_block(3, 6), _block(second, 9)])
    assert first.show == 2 and first.hide == after.show == pytest.approx(switch)
    assert after.hide == pytest.approx(9.6)


def test_lyrics_far_apart_keep_their_own_times() -> None:
    first, after = one_at_a_time([_block(3, 6), _block(20, 22)])
    assert (first.show, first.hide) == (2, 6.6) and (after.show, after.hide) == (19, 22.6)


def test_lyrics_edited_out_of_order_are_all_shown_at_their_own_times() -> None:
    late, early, last = one_at_a_time([_block(11, 13), _block(6, 8), _block(20, 22)])
    assert [(block.show, block.hide) for block in (late, early, last)] == [
        (10, 13.6),
        (5, 8.6),
        (19, 22.6),
    ]


def test_mixed_up_times_never_overlap_or_run_backwards() -> None:
    random = Random(3)
    for _ in range(300):
        starts = [random.uniform(1, 30) for _ in range(6)]
        blocks = one_at_a_time([_block(start, start + random.uniform(0.3, 6)) for start in starts])
        inside = sorted(blocks, key=lambda block: block.chars[0][1])
        assert all(block.show < block.hide for block in blocks)
        assert all(a.hide <= b.show for a, b in itertools.pairwise(inside))
        assert all(block.show <= block.chars[0][1] for block in blocks)


def test_the_next_lyric_follows_the_order_of_singing() -> None:
    units = _numbered([_unit("가"), _unit("나"), _unit("다")])
    edited = {0: [(11.0, 13.0)], 1: [(6.0, 8.0)], 2: [(20.0, 22.0)]}
    ass, _ = _ass(units, layout=SHEET, overrides=edited)
    shown = [(row[1], _shown(row[9])) for row in _events(ass, "NEXT")]
    assert shown == [("0:00:05.00", "가"), ("0:00:10.00", "다")]


@one_place
def test_the_next_lyric_is_always_smaller(screen: ScreenLayout) -> None:
    long = _unit("長い影が伸びる" * 9, "나가이 카게가 " * 9, "긴 그림자가 " * 9, ((0, 1, "なが"),))
    for size in (60, 100, 180):
        ass, _ = _ass(_numbered([long, _unit("봄")]), layout=screen, ruby=True, lyric_scale=size)
        now, after = (
            min(float(found) for row in _events(ass, style) for found in _SIZE.findall(row[9]))
            for style in ("JP", "NEXT")
        )
        assert after < now or after == now == 24  # 더 줄이면 읽을 수 없는 크기


@one_place
@pytest.mark.parametrize("theme", ["smooth", "dots", "rpg"])
def test_the_next_lyric_waits_below_while_the_current_one_is_sung(
    theme: Any, screen: ScreenLayout
) -> None:
    units = _numbered([UNITS[0], UNITS[1], UNITS[5]])
    ass, _ = _ass(units, layout=screen, theme=theme, ruby=True)
    sung, waiting = _events(ass, "JP"), _events(ass, "NEXT")
    assert [_shown(row[9]) for row in waiting] == [units[1].text, units[2].text]
    assert [row[1:3] for row in waiting] == [row[1:3] for row in sung[:2]]
    spoken = [] if screen in (GAUGE, SCENE) else [units[1].pronunciation, units[2].pronunciation]
    assert [_shown(row[9]) for row in _events(ass, "NEXTPRON")] == spoken
    assert all(_position(row[9])[1] >= _next_top(screen) for row in waiting)
    assert all(_position(row[9])[1] < _next_top(screen) for row in sung)
    assert "NEXT" not in _ass(units, layout=TALL, ruby=True)[0]


@one_place
def test_the_countdown_dots_use_the_empty_place_until_the_singing_starts(
    screen: ScreenLayout,
) -> None:
    units = _numbered([_unit("봄날", "봄날", "spring"), _unit("여름"), _unit("가을")])
    ass, _ = _ass(units, layout=screen, countdown=3.0)
    (first, second), dots = _events(ass, "NEXT"), _events(ass, "COUNTDOWN")
    assert len(dots) == 3 and dots[-1][2] == first[1] == "0:00:06.00"
    assert {_position(row[9])[1] for row in dots} == {_next_top(screen)}
    assert second[1] == _events(ass, "JP")[1][1]


@pytest.mark.parametrize("ruby", [True, False])
def test_three_row_lyrics_are_much_bigger_than_in_the_tall_layout(ruby: bool) -> None:
    values: dict[str, Any] = {"ruby": ruby}
    tall, sheet = (_drawn_sizes(UNITS[:1], layout=screen, **values) for screen in (TALL, SHEET))
    assert all(sheet[key] > tall[key] * 1.4 for key in tall)


@pytest.mark.parametrize("ruby", [True, False])
@pytest.mark.parametrize(("screen", "middle"), [(GAUGE, 640), (SCENE, 438)])
def test_a_caption_centers_every_lyric_row_in_its_place(
    screen: ScreenLayout, middle: int, ruby: bool
) -> None:
    units = _numbered([UNITS[0], UNITS[1], UNITS[5]])
    ass, _ = _ass(units, layout=screen, ruby=ruby, countdown=3.0)
    for style in ("JP", "PRON", "TRANS", "NEXT"):
        rows = _events(ass, style)
        assert rows and all(r"\an8" in row[9] for row in rows), style
        assert {_position(row[9])[0] for row in rows} == {middle}, style


def test_centered_ruby_sits_halfway_between_left_and_right_aligned_ruby() -> None:
    groups = ((0, 1, "なが"), (2, 3, "かげ"))
    left, middle, right = (ruby_positions("長い影", groups, 60, 640, side) for side in (7, 8, 9))
    assert middle == pytest.approx([(a + b) / 2 for a, b in zip(left, right, strict=True)])
    assert left[0] > middle[0] > right[0]


@pytest.mark.parametrize("screen", [GAUGE, SCENE])
def test_a_caption_keeps_a_short_lyric_in_the_middle_of_its_place(screen: ScreenLayout) -> None:
    split = screen.split
    assert split is not None and split.next_top is not None
    ass, _ = _ass(_numbered([_unit("봄날"), _unit("여름")]), layout=screen)
    row = _events(ass, "JP")[0][9]
    above = _position(row)[1] - split.lyrics[1]
    below = split.next_top - _position(row)[1] - float(_SIZE.findall(row)[0])
    assert abs(above - below) <= 12 and above > 24
