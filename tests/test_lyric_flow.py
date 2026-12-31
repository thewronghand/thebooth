"""가사 크기와 줄 나누기, 칸 안의 가사와 아랫줄."""

from __future__ import annotations

import hashlib
import itertools
import re
from typing import Any

import pytest

from tests.flat_options import subtitle_look
from thebooth import phone_fonts, subtitles
from thebooth.align import Word
from thebooth.lyrics import LyricUnit
from thebooth.note import Note
from thebooth.screen_layout import COLLAGE, GAUGE, SCENE, SHEET, STRIP, TALL, ScreenLayout
from thebooth.subtitles import breaks
from thebooth.subtitles.edited import configure_edited_ass
from thebooth.subtitles.events import dialogue_fields
from thebooth.subtitles.flow import SMALLEST, flow_layouts
from thebooth.subtitles.layout import BlockLayout
from thebooth.tone import LIGHT, Shade
from thebooth.video_options import Resolution, scale, timestamp
from thebooth.visualizer.common import Scene

assert TALL.split is not None
AREA = TALL.split.lyrics
FACES = phone_fonts.faces()


def _unit(
    text: str,
    pronunciation: str | None = None,
    translation: str | None = None,
    ruby: breaks.Groups = (),
) -> LyricUnit:
    weights = tuple(0 if char.isspace() else 1 for char in text)
    return LyricUnit(text, (1,), (0,), pronunciation, translation, weights, (text,), ruby)


def _numbered(units: list[LyricUnit]) -> list[LyricUnit]:
    return [
        LyricUnit(
            u.text, (i + 1,), (i,), u.pronunciation, u.translation, u.weights, (u.text,), u.ruby
        )
        for i, u in enumerate(units)
    ]


def _aligned(units: list[LyricUnit], gap: float = 4.0) -> list[list[Word]]:
    lines = []
    for index, unit in enumerate(units):
        start, step = 6 + index * gap, 3.0 / len(unit.text)
        lines.append(
            [
                Word(char, start + at * step, start + (at + 1) * step, 1.0)
                for at, char in enumerate(unit.text)
                if not char.isspace()
            ]
        )
    return lines


UNITS = _numbered(
    [
        _unit(
            "夜明けの窓辺に", "요아케노 마도베니", "새벽 창가에", ((0, 2, "よあ"), (4, 6, "まどべ"))
        ),
        _unit(
            "Blue 電車 が走る", "블루 덴샤가 하시루", "Blue 전차가 달린다", ((5, 7, "でんしゃ"),)
        ),
        _unit("종이배를 띄워 둔 오후", None, "A paper boat, 3pm"),
        _unit(
            "とても長い長い影が坂道の向こうまで伸びていく午後の終わりにもう一度だけ",
            "토테모 나가이 나가이 카게가 사카미치노 무코오마데 노비테이쿠",
            "긴 그림자",
        ),
        _unit("One more very long english line that never seems to end tonight"),
        _unit("끝", "끝", "end"),
    ]
)


def _ass(units: list[LyricUnit] = UNITS, gap: float = 4.0, **values: Any) -> tuple[str, int]:
    scene, overrides = values.pop("scene", None), values.pop("overrides", None)
    return subtitles.generate_with_warnings(
        units,
        _aligned(units, gap),
        subtitle_look(**values),
        overrides=overrides,
        visualizer=scene,
        faces=FACES,
    )


# main(e65b027)이 같은 가사로 만든 자막의 해시. 전체 배경에 100%이고 가사 외곽선을 끄면
# 한 바이트도 달라지지 않는다.
KEPT = "83e57a51f11d4abe78c43e77b76d088ac2782d1133dcd87889e8d78a0d63f018"


def kept_digest() -> str:
    notes = [Note(6 + i * 0.5, 6.4 + i * 0.5, 60 + i % 7) for i in range(40)]
    scenes = (None, Scene(notes, "radar", "bars"), Scene(notes, None, "heat"))
    moving = Shade(((0.0, "dark"), (8.0, "light"), (20.0, "dark")))
    edited = {1: [(10.1 + k * 0.2, 10.25 + k * 0.2) for k in range(9)]}
    extras: dict[str, Any] = {"ruby": True, "title": "종이배 놀이", "artist": "Sample Band"}
    extras |= {"title_card": 4.0, "countdown": 3.0}
    digest = hashlib.sha256()
    for theme, resolution, box, scene, more, overrides in itertools.product(
        ("smooth", "dots", "rpg"),
        ("1280x720", "1920x1080"),
        (False, True),
        scenes,
        (dict[str, Any](), extras),
        (None, edited),
    ):
        text, overflow = _ass(
            gap=9.0,
            theme=theme,
            resolution=resolution,
            box=box,
            box_opacity=70,
            outlines_off=("lyrics",),
            shade=moving,
            scene=scene,
            overrides=overrides,
            **more,
        )
        digest.update(f"{overflow}\n{text}".encode())
    return digest.hexdigest()


def test_the_whole_screen_at_full_size_is_unchanged() -> None:
    assert kept_digest() == KEPT


def _width(text: str) -> float:
    return float(len(text))


@pytest.mark.parametrize(
    ("text", "first", "second"),
    [
        ("바람이 먼저 노래를 시작해", "바람이 먼저", "노래를 시작해"),
        ("a bb ccccccc", "a bb", "ccccccc"),
        ("あいうえおか", "あいう", "えおか"),
        # 줄 첫머리에 올 수 없는 글자
        ("ああっああ", "ああっ", "ああ"),
        ("ああー！ああ", "ああー！", "ああ"),
        ("ああ「ああ", "ああ", "「ああ"),
        # 영어 낱말은 달리 나눌 곳이 있으면 자르지 않는다
        ("あabcdef", "あ", "abcdef"),
        ("abcdef", "abc", "def"),
        ("가e\u0301나", "가", "e\u0301나"),
        # 띄어쓰기가 한쪽 끝에만 있는 줄
        ("ね ああああああああ", "ね あああ", "あああああ"),
        ("아 가나다라마바사아", "아", "가나다라마바사아"),
        ("I abcdefghijk", "I", "abcdefghijk"),
        ("오늘밤 Party에서만나요우리", "오늘밤", "Party에서만나요우리"),
    ],
)
def test_a_long_line_breaks_where_it_reads_best(text: str, first: str, second: str) -> None:
    found = breaks.halves(text, _width)
    assert found is not None
    (start, one), (after, two) = found
    assert (one, two) == (first, second)
    assert text[start : start + len(one)] == one and text[after : after + len(two)] == two


def test_a_ruby_group_is_never_split() -> None:
    assert breaks.halves("夜明窓辺", _width, ((0, 4, "よ"),)) is None
    found = breaks.halves("夜明窓辺", _width, ((1, 3, "よ"),))
    assert found is not None and found[0][1] == "夜"
    assert breaks.halves("끝", _width) is None and breaks.halves("  끝  ", _width) is None


def _layouts(units: list[LyricUnit], **values: Any) -> list[BlockLayout]:
    ruby = any(unit.ruby for unit in units)
    return flow_layouts(units, subtitle_look(**values), values.pop("scene", None), ruby, FACES)


def _jp(layout: BlockLayout) -> list[str]:
    return [line.text for line in layout.lines if line.style == "JP"]


def test_every_size_in_a_block_changes_by_the_same_ratio() -> None:
    unit = _unit("봄날의 끝", "봄날", "spring", ((0, 1, "ぼ"),))
    normal, large, small = (_layouts([unit], lyric_scale=size)[0] for size in (101, 150, 60))
    for layout, ratio in ((normal, 1.01), (large, 1.5), (small, 0.6)):
        assert layout.ratio == pytest.approx(ratio, abs=0.001)
        assert [line.size / ratio for line in layout.lines] == pytest.approx([54, 38, 30], rel=0.01)
        assert [line.offset / ratio for line in layout.lines] == pytest.approx(
            [0, 72, 122], rel=0.01
        )
    ass = _ass([unit], lyric_scale=150, ruby=True)[0]
    assert r"\fs81\fsp1.5\bord6\shad3" in ass and r"\bord2.7\shad1.35" in ass


def test_a_line_splits_only_when_that_keeps_the_letters_larger() -> None:
    line = "One more very long english line that never seems to end tonight"
    (layout,) = _layouts([_unit(line)], layout=TALL)
    assert _jp(layout) == ["One more very long english line", "that never seems to end tonight"]
    (short,) = _layouts([_unit("짧은 줄")], layout=TALL)
    assert _jp(short) == ["짧은 줄"] and short.lines[0].size == pytest.approx(84, abs=0.1)
    # 살짝 넘치는 줄은 높이까지 줄어드는 두 줄보다 한 줄이 크다.
    (slight,) = _layouts(
        [_unit("바람이 불어오는 언덕 위에", "바람", "wind", ((0, 1, "か"),))], layout=TALL
    )
    assert len(_jp(slight)) == 1


def _drawn_sizes(units: list[LyricUnit], **values: Any) -> dict[tuple[str, int], float]:
    """영상에 그려지는 (스타일, 블록)마다의 가장 작은 글자 크기."""
    ass, _ = _ass(units, gap=9.0, **values)
    found: dict[tuple[str, int], float] = {}
    for style in ("JP", "PRON", "TRANS"):
        plain = re.search(rf"^Style: {style},[^,]*,([\d.]+)", ass, re.MULTILINE)
        assert plain is not None
        shows: list[str] = []
        for row in _events(ass, style):
            if row[1] not in shows:
                shows.append(row[1])
            size = re.search(r"\\fs([\d.]+)", row[9])
            key = (style, shows.index(row[1]))
            found[key] = min(found.get(key, 999.0), float((size or plain)[1]))
    return found


LONG_KO = "바람이 불어오는 언덕 위에서 우리는 오래도록 노래했지"
SIZED = [
    unit
    for text, *more in (
        ("夜明けの窓に", "요아케노 마도니", "새벽 창가에", ((0, 2, "よあ"),)),
        (LONG_KO, LONG_KO, f"{LONG_KO} {LONG_KO} {LONG_KO}"),
        ("とても長い長い影が坂道の向こうまで伸びていく午後の終わりに",),
        ("One more very long english line that never seems to end tonight", None, LONG_KO),
    )
    for unit in [_unit(text, *more)] * 2
]


@pytest.mark.parametrize(
    "layout", [{}, {"layout": TALL}, {"layout": SHEET}, {"layout": COLLAGE}, {"layout": STRIP}]
)
@pytest.mark.parametrize("visual", [True, False])
@pytest.mark.parametrize("ruby", [True, False])
def test_the_size_on_screen_follows_the_slider(
    layout: dict[str, Any], visual: bool, ruby: bool
) -> None:
    values = layout | {"ruby": ruby, "box": True}
    if visual:
        values["scene"] = Scene([Note(0, 9, 60)], "radar", "bars")
    units = _numbered(SIZED)
    normal = _drawn_sizes(units, **values)
    assert len([key for key in normal if key[0] == "JP"]) == len(units)
    for scaled in (60, 80, 95):
        for key, size in _drawn_sizes(units, lyric_scale=scaled, **values).items():
            # 칸 안에서는 원문이 읽을 수 있는 크기에서 멈추면 발음과 번역도 함께 멈춘다.
            smallest = 24 / normal["JP", key[1]] if key[0] == "JP" or "layout" in values else 0
            wanted = normal[key] * max(scaled / 100, min(1, smallest))
            assert size == pytest.approx(wanted, abs=0.6), (scaled, key)
    for scaled in (105, 140, 180):
        for key, size in _drawn_sizes(units, lyric_scale=scaled, **values).items():
            if key[0] == "JP":
                assert size >= normal[key] - 0.1, (scaled, key)


def test_raising_the_size_never_shrinks_the_sung_line() -> None:
    unit = _unit("봄날", "봄날", f"{LONG_KO} " * 6)
    values: dict[str, Any] = {"box": True}
    normal, raised = (_drawn_sizes([unit], lyric_scale=s, **values) for s in (100, 140))
    assert raised["JP", 0] >= normal["JP", 0]


def test_an_unreadably_long_line_stops_shrinking_and_is_counted() -> None:
    long = _unit("あ" * 200)
    (layout,) = _layouts([long], layout=TALL)
    assert layout.lines[0].size == pytest.approx(24) and any(over for _, over in layout.fitted)
    assert layout.ratio == SMALLEST
    assert _ass([long], layout=TALL)[1] > 0 and _ass([_unit("짧은 줄")], layout=TALL)[1] == 0


@pytest.mark.parametrize("theme", ["smooth", "dots", "rpg"])
@pytest.mark.parametrize("ruby", [True, False])
@pytest.mark.parametrize("size", [60, 100, 180])
@pytest.mark.parametrize("screen", [TALL, SHEET, COLLAGE, STRIP, GAUGE, SCENE])
def test_split_blocks_stay_in_their_place_and_never_overlap(
    theme: Any, ruby: bool, size: int, screen: ScreenLayout
) -> None:
    look = subtitle_look(layout=screen, lyric_scale=size, theme=theme)
    assert screen.split is not None
    area = screen.split.lyrics
    middle = (area[1] + area[3]) / 2
    halves = ((area[1], middle), (middle, area[3]))
    if screen.split.next_top is not None:
        halves = ((area[1], screen.split.next_top),) * 2
    for index, layout in enumerate(flow_layouts(UNITS, look, None, ruby, FACES)):
        top = layout.ruby_y if ruby else layout.y
        bottom = layout.y + max(line.offset + line.size for line in layout.lines)
        low, high = halves[index % 2]
        middle = (area[0] + area[2]) / 2
        centered = screen in (GAUGE, SCENE)
        assert (layout.anchor, layout.x) == ((8, middle) if centered else (7, area[0]))
        assert low <= top + 0.01 and bottom <= high + 0.01, index
        assert not any(over for _, over in layout.fitted)
        assert all(line.overhang == 0 for line in layout.lines)


@pytest.mark.parametrize("box", [True, False])
@pytest.mark.parametrize("size", [60, 90, 130, 180])
@pytest.mark.parametrize("visual", [True, False])
def test_scaled_blocks_on_the_whole_screen_keep_apart(box: bool, size: int, visual: bool) -> None:
    scene = Scene([Note(0, 9, 60)], "radar", "bars") if visual else None
    look = subtitle_look(box=box, lyric_scale=size)
    layouts = flow_layouts(UNITS, look, scene, True, FACES)
    bounds = [layout.bounds("1280x720", FACES) for layout in layouts]
    tops = [
        min(edge[1], layout.ruby_y - 18 * box) if unit.ruby else edge[1] if box else layout.y
        for layout, edge, unit in zip(layouts, bounds, UNITS, strict=True)
    ]
    bottoms = [
        edge[3] if box else layout.y + layout.lines[-1].offset + layout.lines[-1].size
        for layout, edge in zip(layouts, bounds, strict=True)
    ]
    assert max(bottoms[::2]) <= min(tops[1::2]) and min(tops) >= 0
    assert max(bottoms) <= (598 if visual else 720)


@pytest.mark.parametrize("ruby", [True, False])
@pytest.mark.parametrize("size", [60, 100, 140, 180])
def test_the_sheet_draws_every_sung_line_bigger_than_the_tall_layout(ruby: bool, size: int) -> None:
    units = _numbered(SIZED + UNITS)
    tall, sheet = (
        _drawn_sizes(units, layout=screen, ruby=ruby, lyric_scale=size) for screen in (TALL, SHEET)
    )
    sung = [key for key in tall if key[0] == "JP"]
    assert all(sheet[key] > tall[key] or sheet[key] == 24 for key in sung)


@pytest.mark.parametrize(
    ("resolution", "place", "drawing"),
    [
        ("1280x720", (28, 28), "m 0 0 l 1784 0 1784 2 0 2 m 0 798 l 1784 798 1784 800 0 800"),
        ("1920x1080", (42, 42), "m 0 0 l 2676 0 2676 3 0 3 m 0 1197 l 2676 1197 2676 1200 0 1200"),
    ],
)
def test_every_split_layout_frames_the_lyrics(
    resolution: Resolution, place: tuple[int, int], drawing: str
) -> None:
    values: dict[str, Any] = {"resolution": resolution, "duration": 62.5, "shade": LIGHT}
    ass, _ = _ass(layout=SHEET, **values)
    (row,) = (row for row in _events(ass, "FOOT") if r"\p2" in row[9])
    assert _position(row[9]) == place and _shown(row[9]).startswith(drawing)
    assert r"\1c&HA69187&\1a&H40&" in row[9] and (row[1], row[2]) == ("0:00:00.00", timestamp(63.5))
    assert r"\p2" in _ass(layout=TALL, **values)[0] and r"\p2" not in _ass(**values)[0]


@pytest.mark.parametrize("theme", ["smooth", "dots", "rpg"])
@pytest.mark.parametrize(("dots", "line"), [(True, 4), (False, 2)])
def test_dots_frame_the_lyrics_two_pixels_thick(theme: Any, dots: bool, line: int) -> None:
    ass, _ = _ass(layout=SHEET, duration=62.5, theme=theme, dots=dots)
    (row,) = (row for row in _events(ass, "FOOT") if r"\p2" in row[9])
    assert _shown(row[9]).startswith(f"m 0 0 l 1784 0 1784 {line} 0 {line} m 0 {800 - line}")


def _events(ass: str, style: str) -> list[list[str]]:
    found = (dialogue_fields(line) for line in ass.splitlines())
    return [fields for fields in found if fields is not None and fields[3] == style]


def _position(content: str) -> tuple[float, float]:
    found = re.search(r"\\pos\((-?\d+),(-?\d+)\)", content)
    assert found is not None
    return float(found[1]), float(found[2])


def _shown(content: str) -> str:
    return re.sub(r"\{[^}]*\}", "", content)


@pytest.mark.parametrize("resolution", ["1280x720", "1920x1080"])
def test_split_rows_keep_every_syllable_time_and_their_own_ruby(resolution: Resolution) -> None:
    text = "夜明けの窓辺に立って長い影を数えていた朝の光"
    unit = _unit(
        text,
        ruby=(
            (0, 2, "よあ"),
            (4, 6, "まどべ"),
            (10, 12, "なが"),
            (12, 13, "かげ"),
            (19, 20, "あさ"),
        ),
    )
    times = [(6 + at * 0.31, 6.2 + at * 0.31) for at in range(len(text))]
    ass, _ = _ass([unit], layout=TALL, ruby=True, resolution=resolution, overrides={0: times})
    rows = _events(ass, "JP")
    assert len(rows) == 2 and "".join(_shown(row[9]) for row in rows) == text
    show = 5.0
    starts: list[int] = []
    for row in rows:
        clock = 0
        for tag, length, letters in re.findall(r"\{\\(kf?)(\d+)\}([^{]*)", row[9]):
            if tag == "kf":
                starts += [clock] * len(letters)
            clock += int(length)
    assert starts == [round(start * 100) - round(show * 100) for start, _ in times]
    # 루비는 자기 글자가 있는 줄 바로 위에, 칸 안에 놓인다.
    first = len(_shown(rows[0][9]))
    factor = scale(resolution)
    rubies = _events(ass, "RUBY")
    assert len(rubies) == 5
    for ruby, (start, _, reading) in zip(rubies, unit.ruby, strict=True):
        x, y = _position(ruby[9])
        base = _position(rows[0 if start < first else 1][9])[1]
        assert _shown(ruby[9]) == reading and 0 < (base - y) / factor < 45
        assert AREA[0] <= x / factor <= AREA[2]


def test_tall_draws_flat_letters_in_the_canvas_tone_without_a_box() -> None:
    ass, _ = _ass(
        layout=TALL,
        box=True,
        shade=LIGHT,
        ruby=True,
        title_card=4.0,
        title="언덕의 여름",
        artist="샘플 밴드",
        countdown=3.0,
        gap=9.0,
    )
    assert "BOX" not in ass
    for style in ("JP", "PRON", "TRANS", "RUBY", "CARD", "CARDSUB", "COUNTDOWN"):
        rows = _events(ass, style)
        assert rows and all(re.search(r"\\bord0\\shad0", row[9]) for row in rows), style
        ink = r"\\2c&H33251F&" if style in ("JP", "RUBY", "CARD", "COUNTDOWN") else r"\\2c&H"
        assert all(re.search(ink, row[9]) for row in rows), style
    for style in ("CARD", "CARDSUB", "COUNTDOWN"):
        for row in _events(ass, style):
            x, y = _position(row[9])
            assert x == AREA[0] and AREA[1] <= y <= AREA[3]
            if style == "COUNTDOWN":
                assert (y + 60 if r"\an7" in row[9] else y) <= AREA[3]
                assert (y if r"\an7" in row[9] else y - 60) >= AREA[1]
            else:
                assert r"\an4" in row[9]


def test_the_title_card_keeps_its_size_when_only_the_lyrics_are_scaled() -> None:
    values: dict[str, Any] = {"title_card": 4.0, "title": "제목", "countdown": 3.0, "gap": 9.0}
    plain, scaled = _ass(**values)[0], _ass(lyric_scale=140, **values)[0]
    assert _events(plain, "CARD") == _events(scaled, "CARD")
    assert [row[9].split("}")[1] for row in _events(scaled, "COUNTDOWN")] == [
        row[9].split("}")[1] for row in _events(plain, "COUNTDOWN")
    ]


@pytest.mark.parametrize("units", [UNITS, []])
def test_the_bottom_row_shows_progress_time_and_title(units: list[LyricUnit]) -> None:
    ass, _ = _ass(units, layout=TALL, duration=62.5, title="언덕의 여름")
    rows = _events(ass, "FOOT")
    clocks = [row for row in rows if re.fullmatch(r"\d+:\d\d", _shown(row[9]))]
    assert [_shown(row[9]) for row in clocks][:3] == ["0:00", "0:01", "0:02"]
    assert _shown(clocks[-1][9]) == "1:02" and len(clocks) == 63
    assert all(one[2] == two[1] for one, two in itertools.pairwise(clocks))
    assert clocks[-1][2] == timestamp(63.5)  # 마지막 프레임까지 남는다
    texts = [_shown(row[9]) for row in rows]
    assert "/ 1:02" in texts and "언덕의 여름" in texts
    assert sum(r"\t(0,62500,\clip(" in row[9] for row in rows) == 1
    assert "FOOT" not in _ass(units, layout=TALL, title="x")[0]  # 길이를 모르면 그리지 않는다
    assert "FOOT" not in _ass(units, duration=62.5, title="x")[0]


def test_a_long_title_ends_with_an_ellipsis_inside_the_row() -> None:
    long = "아주 긴 제목 " * 20
    ass, _ = _ass([], layout=TALL, duration=10.0, title=long)
    shown = _shown(_events(ass, "FOOT")[-1][9])
    assert shown.endswith("…") and " ".join(long.split()).startswith(shown[:-1])
    x, _ = _position(_events(ass, "FOOT")[-1][9])
    advance = FACES.advances("kr")
    assert advance is not None
    width = sum(advance[1][ord(char)] for char in shown) / advance[0] * 24
    assert x + width <= 1252 and x + width > 1180


def test_boxes_made_for_edited_subtitles_cover_split_rows_once() -> None:
    text = "夜明けの窓辺に立って長い影を数えていた朝の光がまぶしくて目を閉じていた"
    unit = _unit(
        text,
        "요아케노 마도베니 탓테 나가이 카게오 카조에테이타",
        "아침",
        ((0, 2, "よあ"), (30, 31, "め")),
    )
    wanted, _ = _ass([unit], lyric_scale=150, ruby=True, box=True)
    assert len(_events(wanted, "JP")) == 2
    plain, _ = _ass([unit], lyric_scale=150, ruby=True)
    skipped: list[int] = []
    boxed = configure_edited_ass(plain, "1280x720", True, 60, on_skipped=skipped.append)
    assert len(_events(boxed, "BOX")) == 1 and not skipped
