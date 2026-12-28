"""「가사 판」에서 지금 부르는 가사 하나를 크게, 다음 가사를 아래에 작게 놓기."""

from __future__ import annotations

from typing import Any

import pytest

from tests.test_lyric_flow import (
    FAINT,
    UNITS,
    _ass,
    _drawn_sizes,
    _events,
    _next,
    _numbered,
    _position,
    _shown,
    _sung,
    _unit,
)
from thebooth.screen_layout import SHEET, TALL
from thebooth.subtitles.blocks import Block, one_at_a_time

assert SHEET.split is not None and SHEET.split.next_top is not None
NEXT_TOP = SHEET.split.next_top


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


def test_a_lyric_that_starts_with_the_one_before_never_runs_backwards() -> None:
    blocks = one_at_a_time([_block(3, 6), _block(1, 2), _block(1.5, 8)])
    shows = [block.show for block in blocks]
    assert shows == sorted(shows) and all(block.show <= block.hide for block in blocks)


@pytest.mark.parametrize("theme", ["smooth", "dots", "rpg"])
def test_the_next_lyric_waits_below_while_the_current_one_is_sung(theme: Any) -> None:
    units = _numbered([UNITS[0], UNITS[1], UNITS[5]])
    ass, _ = _ass(units, layout=SHEET, theme=theme, ruby=True)
    sung, waiting = _sung(ass, "JP"), _next(ass, "JP")
    assert [_shown(row[9]) for row in waiting] == [units[1].text, units[2].text]
    assert [row[1:3] for row in waiting] == [row[1:3] for row in sung[:2]]
    assert [_shown(row[9]) for row in _next(ass, "PRON")] == [
        units[1].pronunciation,
        units[2].pronunciation,
    ]
    assert all(FAINT not in row[9] for row in _events(ass, "TRANS") + _events(ass, "RUBY"))
    assert all(_position(row[9])[1] >= NEXT_TOP for row in waiting)
    assert all(_position(row[9])[1] < NEXT_TOP for row in sung)
    assert FAINT not in _ass(units, layout=TALL, ruby=True)[0]


def test_the_countdown_dots_use_the_empty_place_until_the_singing_starts() -> None:
    units = _numbered([_unit("봄날", "봄날", "spring"), _unit("여름"), _unit("가을")])
    ass, _ = _ass(units, layout=SHEET, countdown=3.0)
    (first, second), dots = _next(ass, "JP"), _events(ass, "COUNTDOWN")
    assert len(dots) == 3 and dots[-1][2] == first[1] == "0:00:06.00"
    assert {_position(row[9])[1] for row in dots} == {NEXT_TOP}
    assert second[1] == _sung(ass, "JP")[1][1]


@pytest.mark.parametrize("ruby", [True, False])
def test_three_row_lyrics_are_much_bigger_than_in_the_tall_layout(ruby: bool) -> None:
    values: dict[str, Any] = {"ruby": ruby}
    tall, sheet = (_drawn_sizes(UNITS[:1], layout=screen, **values) for screen in (TALL, SHEET))
    assert all(sheet[key] > tall[key] * 1.4 for key in tall)
