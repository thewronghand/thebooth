"""자막 추가 기능은 직접 만든 글꼴과 짧은 예문으로 검증한다."""

import json
import math
import re
from dataclasses import replace
from pathlib import Path

import pytest
from fontTools.fontBuilder import FontBuilder  # type: ignore[import-untyped]
from fontTools.pens.ttGlyphPen import TTGlyphPen  # type: ignore[import-untyped]
from typer.testing import CliRunner

from tests.flat_options import flat, subtitle_look
from tests.test_editor_batch import _aligner_factory
from tests.test_guide_pipeline import FakePitch
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import song_client
from tests.test_timing_editor import _long_song
from thebooth import cli, fonts, lyrics, pipeline, subtitles
from thebooth.align import Word
from thebooth.make_check import PreparedMake
from thebooth.make_options import MakeOptions
from thebooth.note import Note
from thebooth.subtitles import typefaces
from thebooth.subtitles.blocks import Block, countdown_intervals
from thebooth.subtitles.widths import fit_font, ruby_positions
from thebooth.video_options import Resolution
from thebooth.visualizer.common import Scene


def _events(ass: str, style: str) -> list[str]:
    return [
        line for line in ass.splitlines() if line.startswith("Dialogue:") and f",{style}," in line
    ]


def _seconds(value: str) -> float:
    h, m, s = value.split(":")
    return int(h) * 3600 + int(m) * 60 + float(s)


def _span(event: str) -> tuple[float, float]:
    fields = event.split(",")
    return _seconds(fields[1]), _seconds(fields[2])


def _position(event: str) -> tuple[int, int, int]:
    match = re.search(r"\\an(\d)\\pos\((\d+),(\d+)\)", event)
    assert match is not None
    return int(match[1]), int(match[2]), int(match[3])


def _box_vertical_bounds(event: str) -> tuple[int, int]:
    _, _, top = _position(event)
    drawing = event.split(r"\p1}", 1)[1].split("{", 1)[0]
    numbers = [int(value) for value in re.findall(r"-?\d+", drawing)]
    return top, top + max(numbers[1::2])


def _unit(text: str, index: int, ruby: tuple[tuple[int, int, str], ...]) -> lyrics.LyricUnit:
    return lyrics.LyricUnit(
        text, (index + 1,), (index,), None, None, (1,) * len(text), (text,), ruby
    )


def test_ruby_readings_preserve_weights_and_original_offsets(tmp_path: Path) -> None:
    cases = [
        ("運命の日", "運命うんめいの日ひ", (2, 2, 1, 1), ((0, 2, "うんめい"), (3, 4, "ひ"))),
        ("今日と木", "今日きょうと木", (1, 1, 1, 1), ((0, 2, "きょう"),)),
        ("愛星", "愛あい星", (2, 1), ((0, 1, "あい"),)),
        ("가나다", "가나다", (0, 0, 0), ()),
    ]
    for text, annotated, weights, ruby in cases:
        assert lyrics._weights(text, annotated) == weights
        assert lyrics._weights_and_ruby(text, annotated) == (weights, ruby)
        path, extra = tmp_path / "lyrics.txt", tmp_path / "extra.txt"
        path.write_text(text, encoding="utf-8")
        extra.write_text(annotated + "\n가나다\n", encoding="utf-8")
        assert lyrics.load(path, extra)[1][0].ruby == ruby
        assert lyrics.load(path)[1][0].ruby == ()


def _synthetic_font(path: Path, *, mode: str = "win") -> None:
    widths = {".notdef": 500, "A": 500, "star": 1000, "sky": 800, "B": 300}
    builder = FontBuilder(1000, isTTF=True)
    builder.setupGlyphOrder(list(widths))
    builder.setupGlyf({name: TTGlyphPen(None).glyph() for name in widths})
    builder.setupHorizontalMetrics({name: (width, 0) for name, width in widths.items()})
    builder.setupHorizontalHeader(ascent=800, descent=-300)
    builder.setupCharacterMap({ord("A"): "A", ord("星"): "star", ord("空"): "sky", ord("B"): "B"})
    builder.setupNameTable({"familyName": "Synthetic JP", "styleName": "Bold"})
    builder.setupOS2(
        usWeightClass=700,
        fsSelection=32 | (128 if mode == "typo" else 0),
        sTypoAscender=900,
        sTypoDescender=-300,
        usWinAscent=1100 if mode == "win" else 0,
        usWinDescent=300 if mode == "win" else 0,
    )
    builder.setupPost()
    builder.setupMaxp()
    builder.font["head"].macStyle = 1
    if mode == "missing":
        del builder.font["OS/2"]
    builder.save(str(path))


def test_ruby_real_advances_fallback_fitting_and_box(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = tmp_path / "jp.ttf"
    _synthetic_font(path)
    face = fonts.FontFace("jp", "Synthetic JP", 700, (path,))
    monkeypatch.setattr(fonts, "candidates", lambda: [face])
    units = [_unit("A星空B", 0, ((1, 3, "ほしぞら"),)), _unit("A星空B", 1, ((1, 3, "ほしぞら"),))]
    aligned = [[Word("A星空B", 10, 14, 1)], [Word("A星空B", 20, 24, 1)]]
    plain = subtitles.generate(units, aligned, subtitle_look(box=True))
    assert subtitles.generate(units, aligned, subtitle_look(box=True, ruby=False)) == plain
    assert "Style: RUBY" not in plain
    ass = subtitles.generate(units, aligned, subtitle_look(box=True, ruby=True))
    advances = fonts.jp_advances()
    assert advances is not None and advances[0] == 1400
    ruby = _events(ass, "RUBY")
    assert len(ruby) == 2
    assert r"\an8\pos(136,55)\fs24.3" in ruby[0]
    assert r"\an8\pos(1152,365)\fs24.3" in ruby[1]
    widths = [54 * advance / 1400 for advance in (500, 1000, 800, 300)]
    group_center = widths[0] + 1 + (sum(widths[1:3]) + 2) / 2
    groups = ((1, 3, "ほしぞら"),)
    assert ruby_positions("A星空B", groups, 54, 80, 7)[0] == pytest.approx(80 + group_center)
    assert ruby_positions("A星空B", groups, 54, 1200, 9)[0] == pytest.approx(
        1200 - sum(widths) - 4 + group_center
    )
    assert sum(map(int, re.findall(r"\\kf(\d+)", ruby[0]))) == 200
    assert re.findall(r"\\kf(\d+)", ruby[0]) == ["50"] * 4
    top_plain = int(re.search(r"\\pos\(\d+,(\d+)\)", _events(plain, "BOX")[0])[1])  # type: ignore[index]
    top_ruby = int(re.search(r"\\pos\(\d+,(\d+)\)", _events(ass, "BOX")[0])[1])  # type: ignore[index]
    assert 0 <= top_ruby < top_plain
    no_box = subtitles.generate(units, aligned, subtitle_look(ruby=True))
    configured = subtitles.configure_edited_ass(no_box, "1280x720", True, 60)
    assert _events(configured, "RUBY") and len(_events(configured, "BOX")) == 2
    assert int(re.search(r"\\pos\(\d+,(\d+)\)", _events(configured, "BOX")[0])[1]) <= 55  # type: ignore[index]
    long_unit = replace(_unit("星" * 30, 0, ((15, 16, "ほし"),)), weights=(1,) * 30)
    long_ass = subtitles.generate(
        [long_unit], [[Word(long_unit.text, 10, 40, 1)]], subtitle_look(ruby=True)
    )
    fitted = fit_font(long_unit.text, 54, 1)[0]
    assert fitted is not None and f"\\fs{fitted * 0.45:g}" in _events(long_ass, "RUBY")[0]
    expected_x = int(80 + 15 * (fitted * 1000 / 1400 + 1) + fitted * 1000 / 2800 + 1)
    assert f"\\pos({expected_x}," in _events(long_ass, "RUBY")[0]
    long_1080 = subtitles.generate(
        [long_unit],
        [[Word(long_unit.text, 10, 40, 1)]],
        subtitle_look(resolution="1920x1080", ruby=True),
    )
    center = 80 + 15 * (fitted * 1000 / 1400 + 1) + (fitted * 1000 / 1400 + 1) / 2
    expected_1080 = int(center * 1.5 + 0.5)
    assert f"\\pos({expected_1080}," in _events(long_1080, "RUBY")[0]
    assert f"\\fs{fitted * 0.45 * 1.5:g}" in _events(long_1080, "RUBY")[0]
    assert int(re.search(r"\\pos\(\d+,(\d+)\)", _events(long_ass, "RUBY")[0])[1]) >= 0  # type: ignore[index]
    missing_char = ruby_positions("A?星", ((2, 3, "ほし"),), 54, 80, 7)[0]
    assert missing_char == pytest.approx(
        80 + 54 * 500 / 1400 + 1 + 54 * 0.55 + 1 + 54 * 500 / 1400 + 0.5
    )
    monkeypatch.setattr(fonts, "candidates", lambda: [])
    fallback = subtitles.generate(units, aligned, subtitle_look(ruby=True))
    assert r"\pos(166,55)" in _events(fallback, "RUBY")[0]


@pytest.mark.parametrize(("mode", "height"), [("missing", 1100), ("zero", 1100), ("typo", 1200)])
def test_ruby_uses_hhea_or_typo_without_win_metrics(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, mode: str, height: int
) -> None:
    path = tmp_path / f"{mode}.ttf"
    _synthetic_font(path, mode=mode)
    face = fonts.FontFace("jp", "Synthetic JP", 700, (path,))
    monkeypatch.setattr(fonts, "candidates", lambda: [face])
    advances = fonts.jp_advances()
    assert advances is not None and advances[0] == height
    center = ruby_positions("A星", ((1, 2, "ほし"),), 54, 80, 7)[0]
    assert center == pytest.approx(80 + 54 * 500 / height + 1 + 54 * 500 / height + 0.5)
    if mode == "missing":
        assert fonts.face_file("jp", tmp_path / "cache") is not None


def test_font_failure_is_retried_and_success_is_cached(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = tmp_path / "later.ttf"
    face = fonts.FontFace("jp", "Synthetic JP", 700, (path,))
    monkeypatch.setattr(fonts, "candidates", lambda: [face])
    assert fonts.jp_advances() is None
    _synthetic_font(path)
    advances = fonts.jp_advances()
    assert advances is not None and advances[0] == 1400
    path.unlink()
    assert fonts.jp_advances() == advances


@pytest.mark.parametrize(
    "resolution,factor,width", [("1280x720", 1, 1280), ("1920x1080", 1.5, 1920)]
)
def test_ruby_centers_are_clamped_at_actual_resolution(
    monkeypatch: pytest.MonkeyPatch, resolution: Resolution, factor: float, width: int
) -> None:
    monkeypatch.setattr(fonts, "candidates", lambda: [])
    reading = "あ" * 20
    units = [_unit("星", i, ((0, 1, reading),)) for i in range(2)]
    aligned = [[Word("星", 8, 9, 1)], [Word("星", 16, 17, 1)]]
    ass = subtitles.generate(
        units, aligned, subtitle_look(resolution=resolution, ruby=True, box=True)
    )
    rubies = _events(ass, "RUBY")
    half = math.ceil((24.3 * factor * len(reading) + len(reading) * factor) / 2 + 4 * factor)
    assert [_position(event)[1] for event in rubies] == [half, width - half]
    assert all(
        _position(event)[1] - half >= 0 and _position(event)[1] + half <= width for event in rubies
    )
    enormous = _unit("星", 0, ((0, 1, "あ" * 200),))
    clipped = subtitles.generate(
        [enormous], aligned[:1], subtitle_look(resolution=resolution, ruby=True)
    )
    event = _events(clipped, "RUBY")[0]
    assert _position(event)[1] == width // 2
    assert r"\clip(0,0," in event


@pytest.mark.parametrize(
    ("resolution", "factor", "height"), [("1280x720", 1, 720), ("1920x1080", 1.5, 1080)]
)
def test_cards_and_countdowns_do_not_overlap_blocks(
    resolution: Resolution, factor: float, height: int
) -> None:
    units = [_unit("星", i, ((0, 1, "ほし"),)) for i in range(4)]
    aligned = [[Word("星", start, start + 1, 1)] for start in (8, 16, 19, 30)]
    ass = subtitles.generate(
        units,
        aligned,
        subtitle_look(
            ruby=True,
            title="한국어 제목",
            artist="가수",
            title_card=5,
            countdown=5,
            box=True,
            outlines_off=("lyrics",),
            resolution=resolution,
        ),
    )
    assert ",CARD," in ass and ",CARDSUB," in ass
    assert "Style: CARD," + typefaces.fonts()[2] in ass
    assert r"\fad(200,200)" in _events(ass, "CARD")[0]
    assert _span(_events(ass, "CARD")[0]) == (0, 5)
    countdowns = _events(ass, "COUNTDOWN")
    assert len(countdowns) == 9  # 세 번째 블록은 앞 공백이 2초다.
    assert [event.split("}")[-1] for event in countdowns[:3]] == ["●●●", "●●", "●"]
    boxes = _events(ass, "BOX")
    for index, target in enumerate((0, 1, 3)):
        subset = countdowns[index * 3 : index * 3 + 3]
        block_start = aligned[target][0].start
        assert [_span(event) for event in subset] == [
            (block_start - 3, block_start - 2),
            (block_start - 2, block_start - 1),
            (block_start - 1, block_start),
        ]
        _, box_bottom = _box_vertical_bounds(boxes[target])
        assert all(_position(event)[2] > box_bottom for event in subset)
        assert all(_position(event)[2] + 60 * factor <= height for event in subset)
        assert all(_position(event)[0] == (7 if target % 2 == 0 else 9) for event in subset)
        assert _span(subset[-1])[0] == _span(_events(ass, "JP")[target])[0]
        for event in subset:
            start, end = _span(event)
            for other, block in enumerate(_events(ass, "JP")):
                other_start, other_end = _span(block)
                if other != target:
                    assert end <= other_start or start >= other_end
            assert start >= _span(_events(ass, "CARD")[0])[1]
    early = [_unit("星", 0, ())]
    assert subtitles.generate(
        early, [[Word("星", 4, 5, 1)]], subtitle_look(ruby=True)
    ) == subtitles.generate(early, [[Word("星", 4, 5, 1)]])
    no_artist = subtitles.generate(
        early, [[Word("星", 4, 5, 1)]], subtitle_look(title="제목", title_card=10)
    )
    assert _span(_events(no_artist, "CARD")[0]) == (0, 3)
    assert not _events(no_artist, "CARDSUB")
    omitted = subtitles.generate(
        early, [[Word("星", 1.5, 2, 1)]], subtitle_look(title="제목", title_card=5)
    )
    assert not _events(omitted, "CARD")
    card_only = subtitles.generate([], [], subtitle_look(title="제목", title_card=5))
    assert _span(_events(card_only, "CARD")[0]) == (0, 5)
    jamo = subtitles.generate([], [], subtitle_look(title="ㄱㄴ", title_card=5))
    assert "Style: CARD," + typefaces.fonts()[2] in jamo


def test_countdown_card_priority_and_overlapping_other_block() -> None:
    units = [_unit("星", i, ()) for i in range(3)]
    alignment = [[Word("星", 8, 9, 1)], [Word("星", 11, 13.5, 1)], [Word("星", 17, 18, 1)]]
    ass = subtitles.generate(
        units, alignment, subtitle_look(title="제목", title_card=5, countdown=3)
    )
    card = _events(ass, "CARD")[0]
    assert _span(card) == (0, 5)
    countdowns = _events(ass, "COUNTDOWN")
    assert [_span(event) for event in countdowns] == [(5, 6), (6, 7), (7, 8), (15, 16), (16, 17)]
    assert [event.split("}")[-1] for event in countdowns] == ["●●●", "●●", "●", "●●", "●"]
    assert all(_span(event)[0] >= _span(card)[1] for event in countdowns)
    prior = _span(_events(ass, "JP")[1])
    assert all(start >= prior[1] or end <= prior[0] for start, end in map(_span, countdowns[3:]))


def test_countdown_above_a_block_leaves_room_only_for_its_own_ruby() -> None:
    plain = replace(_unit("空", 1, ()), pronunciation="소라", translation="하늘")
    annotated = replace(_unit("森", 3, ((0, 1, "もり"),)), pronunciation="모리", translation="숲")
    units = [_unit("星", 0, ()), plain, _unit("海", 2, ()), annotated]
    alignment = [
        [Word(unit.text, start, start + 1, 1)]
        for unit, start in zip(units, (8, 20, 32, 44), strict=True)
    ]
    scene = Scene([Note(8, 9, 60)], None, "bars", ())
    spots = {}
    for ruby in (False, True):
        look = subtitle_look(ruby=ruby, countdown=3)
        ass = subtitles.generate(units, alignment, look, visualizer=scene)
        countdowns = {_span(event)[0]: _position(event) for event in _events(ass, "COUNTDOWN")}
        spots[ruby] = countdowns[17], countdowns[41]
    assert spots[False] == ((3, 1200, 374), (3, 1200, 374))
    assert spots[True] == ((3, 1200, 374), (3, 1200, 339))


def test_countdown_skips_when_another_block_occupies_the_last_second() -> None:
    blocks = [
        Block([("星", 2, 16.5)], 1, 17.1),
        Block([("星", 11, 13.5)], 10, 14.1),
        Block([("星", 17, 18)], 16, 18.6),
    ]
    assert 2 not in countdown_intervals(blocks, 3)


@pytest.mark.parametrize(("first", "card_end"), [(3.5, None), (4.0, 1.0), (4.2, 1.2)])
def test_countdown_wins_over_short_card(first: float, card_end: float | None) -> None:
    unit = _unit("星", 0, ((0, 1, "ほし"),))
    ass = subtitles.generate(
        [unit],
        [[Word("星", first, first + 1, 1)]],
        subtitle_look(ruby=True, box=True, title="제목", title_card=5, countdown=3),
    )
    cards, countdowns = _events(ass, "CARD"), _events(ass, "COUNTDOWN")
    assert len(countdowns) == 3
    assert [_span(event) for event in countdowns] == [
        (round(first - 3, 2), round(first - 2, 2)),
        (round(first - 2, 2), round(first - 1, 2)),
        (round(first - 1, 2), first),
    ]
    if card_end is None:
        assert not cards
    else:
        assert _span(cards[0]) == (0, card_end)
        assert _span(countdowns[0])[0] >= card_end
    assert _span(countdowns[-1])[0] == _span(_events(ass, "JP")[0])[0]
    assert _position(countdowns[-1])[2] > _box_vertical_bounds(_events(ass, "BOX")[0])[1]


@pytest.mark.parametrize(("resolution", "factor"), [("1280x720", 1), ("1920x1080", 1.5)])
def test_long_card_lines_fit_and_count_overflow(resolution: Resolution, factor: float) -> None:
    title, artist = "가" * 50, "나" * 80
    ass, overflow = subtitles.generate_with_warnings(
        [], [], subtitle_look(resolution=resolution, title=title, artist=artist, title_card=5)
    )
    assert overflow == 2
    for style, text, default in (("CARD", title, 64), ("CARDSUB", artist, 36)):
        event = _events(ass, style)[0]
        match = re.search(r"\\fs([\d.]+)", event)
        assert match is not None
        size = float(match[1])
        assert size < default * factor * 0.6
        assert size * len(text) <= 1080 * factor + 0.01
        assert r"\clip(0,0," in event


def test_new_old_song_artist_and_settings(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        created = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()
        assert created["export_defaults"]["ruby"] is True
        assert created["export_defaults"]["title_card"] == {"seconds": 5}
        assert created["export_defaults"]["countdown"] == {"min_gap": 5}
        assert created["has_ruby"] is False and created["artist"] is None
        url = f"/songs/{created['id']}"
        path = tmp_path / "songs" / created["id"] / "song.json"
        old = json.loads(path.read_text(encoding="utf-8"))
        old.pop("artist")
        for key in ("ruby", "title_card", "countdown"):
            old["export_defaults"].pop(key)
        path.write_text(json.dumps(old), encoding="utf-8")
        before = path.read_bytes()
        detail = client.get(url, headers=HEADERS).json()
        assert detail["artist"] is None and detail["export_defaults"]["ruby"] is None
        assert path.read_bytes() == before
        assert (
            client.patch(url, headers=HEADERS, json={"artist": " 가수 "}).json()["artist"] == "가수"
        )
        assert client.patch(url, headers=HEADERS, json={"artist": ""}).json()["artist"] is None
        assert client.patch(url, headers=HEADERS, json={"artist": "가" * 201}).status_code in (
            400,
            422,
        )
        for settings in ({"title_card": {"seconds": 1}}, {"countdown": {"min_gap": 61}}):
            assert client.patch(
                url, headers=HEADERS, json={"export_defaults": settings}
            ).status_code in (400, 422)


def test_preview_export_match_with_all_extras_and_without_lyrics(tmp_path: Path) -> None:
    with song_client(
        tmp_path,
        separator_factory=FakeSeparator().factory,
        pitch_factory=FakePitch().factory,
        aligner_factory=_aligner_factory,
        video_renderer=lambda ass, sound, output: output.write_bytes(b"video"),
    ) as client:
        created = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_long_song(tmp_path))}
        ).json()
        base = f"/songs/{created['id']}"
        text = "星ほしが\n호시가\n\n空そらへ\n소라에\n\n花はなと\n하나토\n\n月つきへ\n츠키에"
        saved = client.put(
            f"{base}/lyrics/editor",
            headers=HEADERS,
            json={
                "text": text,
                "language": "ja",
                "ruby": True,
                "format": "three_line",
                "blocks": [{"ruby": [2]}] * 4,
            },
        )
        assert saved.status_code == 200 and saved.json()["has_ruby"] is True
        assert client.patch(base, headers=HEADERS, json={"artist": "가수"}).status_code == 200
        wait_for(client, client.post(f"{base}/make", headers=HEADERS).json()["job_id"], "done")
        extra = {"ruby": True, "title_card": {"seconds": 5}, "countdown": {"min_gap": 5}}
        preview = client.post(
            f"{base}/preview/subtitles",
            headers=HEADERS,
            json={"resolution": "1280x720", "box": True, "box_opacity": 70, "draft": [], **extra},
        )
        assert preview.status_code == 200 and _events(preview.json()["ass"], "RUBY")
        payload = {
            "formats": ["mp4"],
            "variants": [{"key": 0}],
            "output_dir": str(tmp_path),
            "background": "solid",
            "resolution": "1280x720",
            "box": True,
            "box_opacity": 70,
            **extra,
        }
        job = client.post(f"{base}/export", headers=HEADERS, json=payload)
        result = wait_for(client, job.json()["job_id"], "done")
        assert (
            preview.json()["ass"].encode()
            == Path(result["result"]["variants"][0]["paths"]["ass"]).read_bytes()
        )
        job = client.post(f"{base}/export", headers=HEADERS, json={**payload, "lyrics": False})
        result = wait_for(client, job.json()["job_id"], "done")
        card = Path(result["result"]["variants"][0]["paths"]["ass"]).read_text(encoding="utf-8")
        assert _events(card, "CARD") and not _events(card, "JP") and not _events(card, "COUNTDOWN")


def test_card_only_preview_matches_export_without_lyrics(tmp_path: Path) -> None:
    with song_client(
        tmp_path,
        separator_factory=FakeSeparator().factory,
        pitch_factory=FakePitch().factory,
        video_renderer=lambda ass, sound, output: output.write_bytes(b"video"),
    ) as client:
        song = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()
        base = f"/songs/{song['id']}"
        wait_for(client, client.post(f"{base}/make", headers=HEADERS).json()["job_id"], "done")
        request = {
            "resolution": "1280x720",
            "box": False,
            "box_opacity": 60,
            "draft": [],
            "ruby": True,
            "title_card": {"seconds": 5},
            "countdown": {"min_gap": 5},
        }
        preview = client.post(f"{base}/preview/subtitles", headers=HEADERS, json=request)
        assert preview.status_code == 200 and _events(preview.json()["ass"], "CARD")
        job = client.post(
            f"{base}/export",
            headers=HEADERS,
            json={
                **{key: value for key, value in request.items() if key != "draft"},
                "formats": ["mp4"],
                "variants": [{"key": 0}],
                "output_dir": str(tmp_path),
                "lyrics": False,
            },
        )
        result = wait_for(client, job.json()["job_id"], "done")
        exported = Path(result["result"]["variants"][0]["paths"]["ass"]).read_bytes()
        assert exported == preview.json()["ass"].encode()


def test_preview_without_card_keeps_existing_missing_alignment_message(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        song = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()
        base = f"/songs/{song['id']}"
        request = {"resolution": "1280x720", "box": False, "box_opacity": 60, "draft": []}
        no_lyrics = client.post(f"{base}/preview/subtitles", headers=HEADERS, json=request)
        assert no_lyrics.status_code == 400
        assert no_lyrics.json()["error"] == "미리보기할 가사가 없습니다."
        saved = client.put(
            f"{base}/lyrics/editor",
            headers=HEADERS,
            json={
                "text": "가\n나",
                "language": "ko",
                "ruby": False,
                "format": "lines",
                "blocks": [{"ruby": []}] * 2,
            },
        )
        assert saved.status_code == 200
        preview = client.post(f"{base}/preview/subtitles", headers=HEADERS, json=request)
        assert preview.status_code == 400
        assert (
            preview.json()["error"] == "가사 정렬 결과가 없거나 오래됐습니다. 먼저 만들기를 하세요."
        )
        card = client.post(
            f"{base}/preview/subtitles",
            headers=HEADERS,
            json={**request, "title_card": {"seconds": 5}},
        )
        assert card.status_code == 200 and _events(card.json()["ass"], "CARD")


def test_cli_extras_are_opt_in(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    source = _song(tmp_path)
    calls: list[dict[str, object]] = []
    monkeypatch.setattr(
        pipeline, "validate_make", lambda *_a, **_k: PreparedMake("ja", [], [], None)
    )

    def make(
        _input: Path, output: Path, _key: int, options: MakeOptions, **kwargs: object
    ) -> pipeline.MakeResult:
        calls.append(flat(options, **kwargs))
        return pipeline.MakeResult(output, None, False, "fake")

    monkeypatch.setattr(pipeline, "make", make)
    args = [
        "make",
        str(source),
        "-o",
        str(tmp_path / "out.mp3"),
        "--video",
        str(tmp_path / "out.mp4"),
    ]
    baseline = CliRunner().invoke(cli.app, args)
    assert baseline.exit_code == 0 and baseline.stderr == ""
    assert not any(
        key in calls[-1] for key in ("ruby", "title_card", "countdown", "title", "artist")
    )
    result = CliRunner().invoke(
        cli.app, [*args, "--artist", "가수", "--ruby", "--title-card", "4", "--countdown", "6"]
    )
    assert result.exit_code == 0
    assert result.stderr == ""
    assert {
        key: calls[-1][key] for key in ("ruby", "title_card", "countdown", "title", "artist")
    } == {"ruby": True, "title_card": 4, "countdown": 6, "title": source.stem, "artist": "가수"}
    disabled = CliRunner().invoke(
        cli.app, [*args, "--no-ruby", "--title-card", "3", "--title", "제목"]
    )
    assert disabled.exit_code == 0
    assert disabled.stderr == ""
    assert calls[-1]["ruby"] is False and calls[-1]["title"] == "제목"
    for options in (
        ["--artist", "가수"],
        ["--title", "제목"],
        ["--artist", "가수", "--title", "제목"],
    ):
        warning = CliRunner().invoke(cli.app, [*args, *options])
        assert warning.exit_code == 0
        assert warning.stderr == "참고: --title-card가 없어 --artist·--title은 적용되지 않습니다.\n"
    assert CliRunner().invoke(cli.app, [*args, "--title-card", "1"]).exit_code == 2
