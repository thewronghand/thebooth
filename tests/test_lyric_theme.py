"""가사 색과 글꼴이 앱 테마를 따른다."""

from __future__ import annotations

import json
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any, get_args

import pytest

from tests import subtitle_theme_fixture
from tests.flat_options import subtitle_look
from tests.test_phone_subtitles import UNITS, aligned, unit
from thebooth import fonts, lyric_theme, phone_fonts, subtitles, video
from thebooth.align import Word
from thebooth.tone import DARK, Shade
from thebooth.visualizer.common import CraftStyle, VisualizerStyle

LIGHT = Shade(((0.0, "light"),))
THEMES: tuple[VisualizerStyle, ...] = ("dots", "rpg")
CRAFTS: tuple[VisualizerStyle, ...] = get_args(CraftStyle)


def made(text: str, theme: VisualizerStyle, **options: Any) -> str:
    return subtitles.generate(
        [unit(text, 1, options.pop("pron", None), options.pop("trans", None))],
        [[Word(text, 6, 9, 1)]],
        subtitle_look(theme=theme, **options),
    )


def lines(ass: str, style: str) -> list[str]:
    return [
        line for line in ass.splitlines() if re.match(rf"Dialogue: \d,[^,]*,[^,]*,{style},", line)
    ]


def luminance(color: str) -> float:
    channels = [int(color[at : at + 2], 16) / 255 for at in (1, 3, 5)]
    red, green, blue = (
        value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4
        for value in channels
    )
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue


def contrast(left: str, right: str) -> float:
    high, low = sorted((luminance(left), luminance(right)), reverse=True)
    return (high + 0.05) / (low + 0.05)


@pytest.mark.parametrize("theme", THEMES + CRAFTS)
def test_every_text_color_reads_on_its_box(theme: VisualizerStyle) -> None:
    text = list(lyric_theme.COLORS[theme][0].values())
    for tone in (text[:5], text[5:10]):
        *words, box = tone
        assert all(contrast(color, box) >= 4.5 for color in words)
        assert len({*words[:3]}) == 3


@pytest.mark.parametrize("theme", THEMES)
@pytest.mark.parametrize("shade", [DARK, LIGHT, Shade(((0.0, "dark"), (8.0, "light")))])
@pytest.mark.parametrize("box", [True, False])
def test_no_default_color_is_left(theme: VisualizerStyle, shade: Shade, box: bool) -> None:
    ass = subtitles.generate(
        UNITS,
        aligned(),
        subtitle_look(
            box=box,
            ruby=True,
            title="종이배",
            artist="Band",
            title_card=3,
            countdown=3,
            shade=shade,
            theme=theme,
        ),
    )
    used = {
        f"#{red}{green}{blue}"
        for blue, green, red in re.findall(
            r"&H(?:[0-9A-F]{2})?([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})(?=[&,])", ass
        )
    }
    text, edge = lyric_theme.COLORS[theme]
    assert used <= {*text.values(), *edge.values()}


def test_lyrics_that_look_like_a_color_stay() -> None:
    recolored = lyric_theme.recolor(
        r"Dialogue: 0,a,b,TRANS,,0,0,0,,{\1c&HFFFFFF&}\1c&HFFFFFF&", "dots"
    )
    assert recolored.endswith(r"{\1c&HE4F6FF&}\1c&HFFFFFF&")


def test_phone_color_table_matches() -> None:
    kept = json.loads(subtitle_theme_fixture.FIXTURE.read_text(encoding="utf-8"))
    assert kept == subtitle_theme_fixture.build()


def test_each_line_picks_one_font() -> None:
    korean = made("종이배 on the 강", "dots", pron="발음", trans="번역")
    assert r"\fnD2Coding\fs48.6}" in lines(korean, "JP")[0]
    assert (
        r"\fnD2Coding" in lines(korean, "PRON")[0] and r"\fnD2Coding" in lines(korean, "TRANS")[0]
    )
    # D2Coding은 가나와 일부 한자가 있지만 빠진 글자가 있어, 일본어 줄에는 일부러 쓰지 않는다.
    for text in ("夜の唄", "カラオケ night", "종이배と 강", "ｶﾗ"):
        assert r"\fn" not in lines(made(text, "dots"), "JP")[0]
    japanese = made("종이배と夜の唄 on！", "rpg", pron="발음")
    assert r"\fnBooth Dot\fs48\b0}" in lines(japanese, "JP")[0]
    assert r"\fnBooth Dot\fs32\b0}" in lines(japanese, "PRON")[0]
    # 도트 글꼴에 없는 글자(𠮟)가 있으면 그 줄만 통째로 지금 글꼴이다.
    missing = made("𠮟られた", "rpg", pron="시카라레타")
    assert r"\fn" not in lines(missing, "JP")[0] and r"\fnBooth Dot" in lines(missing, "PRON")[0]


def test_ruby_follows_the_font_of_its_line() -> None:
    def ruby(text: str) -> str:
        item = unit(text, 1, ruby=((0, 1, "よる"),))
        ass = subtitles.generate(
            [item], [[Word(text, 6, 9, 1)]], subtitle_look(ruby=True, theme="rpg")
        )
        return lines(ass, "RUBY")[0]

    assert r"\fnBooth Dot" in ruby("夜の唄")
    assert r"\fn" not in ruby("夜の𠮟")


def test_dot_font_covers_japanese_and_korean() -> None:
    _, widths = fonts.file_metrics(lyric_theme.FOLDER / "BoothDot.ttf")
    kanji = [
        bytes((row, cell)).decode("euc_jp")
        for row in range(0xB0, 0xF5)
        for cell in range(0xA1, 0xFF)
        if not (row == 0xCF and cell > 0xD3) and not (row == 0xF4 and cell > 0xA6)
    ]
    assert len(kanji) == 6355
    letters = [*kanji, *map(chr, range(0xAC00, 0xD7A4)), *map(chr, range(0x3041, 0x3097))]
    letters += [
        *map(chr, range(0x30A1, 0x30FD)),
        *map(chr, range(0x21, 0x7F)),
        *"「」、。！？〜～♪♡",
    ]
    assert [letter for letter in letters if ord(letter) not in widths] == []


@pytest.mark.parametrize("theme", THEMES)
def test_long_line_is_fitted_with_the_real_width(theme: VisualizerStyle) -> None:
    text = "가나다라마바사아자차카타파하" * 2
    event = lines(made(text, theme, box=True), "JP")[0]
    size = re.search(r"\\fs([\d.]+)", event)
    assert size is not None
    height, widths = fonts.file_metrics(
        lyric_theme.FOLDER / ("BoothDot.ttf" if theme == "rpg" else "D2Coding-Bold.ttf")
    )
    drawn = sum(widths[ord(char)] for char in text) / height * float(size[1]) + len(text) - 1
    assert 1080 < drawn <= 1120.5


def test_edited_ass_keeps_its_colors_and_gets_a_box_for_its_font() -> None:
    ass = made("가나다라마바사아", "rpg")
    boxed = subtitles.configure_edited_ass(ass, "1280x720", True, 60)
    kept = [line for line in boxed.splitlines() if "BOX" not in line]
    assert [line.replace("Dialogue: 1,", "Dialogue: 0,") for line in kept] == ass.splitlines()
    drawing = lines(boxed, "BOX")[0].split(r"\p1}")[1].split("{")[0]
    width = max(int(value) for value in re.findall(r"-?\d+", drawing))
    assert width >= 8 * 48 + 7 + 48


def test_theme_font_files_are_handed_to_ffmpeg(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[tuple[str, list[str]]] = []

    def run(command: list[str], work: str, *_: object) -> None:
        folder = Path(work) / "fonts"
        names = sorted(item.name for item in folder.iterdir()) if folder.exists() else []
        seen.append((command[command.index("-vf") + 1], names))
        Path(command[-1]).write_bytes(b"mp4")

    monkeypatch.setattr(video, "_run_ffmpeg", run)
    monkeypatch.setattr(video, "audio_duration", lambda *_, **__: 1.0)
    ass, sound = tmp_path / "a.ass", tmp_path / "a.wav"
    sound.write_bytes(b"wav")
    themes: tuple[VisualizerStyle, ...] = ("smooth", "dots", "rpg")
    for theme in themes:
        ass.write_text(made("종이배", theme), encoding="utf-8")
        video.render(ass, sound, tmp_path / "a.mp4", tmp_path / "ffmpeg")
    assert seen == [
        ("ass=subtitle.ass", []),
        ("ass=subtitle.ass:fontsdir=fonts", ["D2Coding-Bold.ttf", "D2Coding.ttf"]),
        ("ass=subtitle.ass:fontsdir=fonts", ["BoothDot.ttf"]),
    ]


@pytest.mark.parametrize("theme", CRAFTS)
def test_a_theme_without_its_own_font_only_changes_the_colors(theme: VisualizerStyle) -> None:
    """폰 앱은 이 테마의 자막을 받지 않고 기본 자막의 색을 바꿔 쓴다."""

    def text(style: VisualizerStyle) -> str:
        look = subtitle_look(
            theme=style, ruby=True, box=True, title="종이배", title_card=3, countdown=3
        )
        return subtitles.generate_with_warnings(UNITS, aligned(), look, faces=phone_fonts.faces())[
            0
        ]

    assert text(theme) == lyric_theme.recolor(text("smooth"), theme) != text("smooth")


def test_preview_lists_theme_fonts_and_serves_the_same_files(tmp_path: Path) -> None:
    listed: Any = fonts.list_fonts()["fonts"]
    assert [(item["key"], item["style"]) for item in listed if "style" in item] == [
        ("tui", "dots"),
        ("tui-bold", "dots"),
        ("rpg", "rpg"),
    ]
    for face in lyric_theme.FACES:
        assert fonts.face_file(face.key, tmp_path) == (lyric_theme.FOLDER / face.file, "font/ttf")


def test_phone_faces_fill_the_lines_the_theme_leaves() -> None:
    ass = subtitles.generate_with_warnings(
        UNITS[:1], aligned()[:1], subtitle_look(ruby=True, theme="dots"), faces=phone_fonts.faces()
    )[0]
    assert "Style: JP,Noto Sans CJK JP" in ass and r"\fn" not in lines(ass, "JP")[0]
    assert r"\fnD2Coding" in lines(ass, "PRON")[0]


@pytest.fixture(params=["missing", "garbage", "truncated"])
def broken_fonts(
    request: pytest.FixtureRequest, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> Iterator[None]:
    folder = tmp_path / "broken"
    folder.mkdir()
    for face in lyric_theme.FACES:
        data = (lyric_theme.FOLDER / face.file).read_bytes()
        if request.param != "missing":
            broken = b"not a font" * 100 if request.param == "garbage" else data[:-1000]
            (folder / face.file).write_bytes(broken)
    monkeypatch.setattr(lyric_theme, "FOLDER", folder)
    monkeypatch.setattr(lyric_theme, "_reported", set())
    lyric_theme._read.cache_clear()
    yield
    lyric_theme._read.cache_clear()


@pytest.mark.usefixtures("broken_fonts")
@pytest.mark.parametrize("theme", THEMES)
def test_unreadable_theme_font_keeps_the_system_font_and_theme_colors(
    theme: VisualizerStyle, capsys: pytest.CaptureFixture[str]
) -> None:
    options: dict[str, Any] = {
        "box": True,
        "ruby": True,
        "title": "종이배",
        "artist": "Band",
        "title_card": 3,
        "countdown": 3,
    }
    ass = subtitles.generate(UNITS, aligned(), subtitle_look(theme=theme, **options))
    plain = subtitles.generate(UNITS, aligned(), subtitle_look(**options))
    assert ass == lyric_theme.recolor(plain, theme) != plain
    logged = capsys.readouterr().err.splitlines()
    files = [face.file for face in lyric_theme.FACES if face.style == theme]
    assert sorted(line.split(": ")[1].split(" ")[0] for line in logged) == sorted(files)


@pytest.mark.usefixtures("broken_fonts")
def test_unreadable_theme_font_is_left_out_everywhere(tmp_path: Path) -> None:
    listed: Any = fonts.list_fonts()["fonts"]
    assert [item for item in listed if "style" in item] == []
    for face in lyric_theme.FACES:
        assert fonts.face_file(face.key, tmp_path) is None
        assert lyric_theme.named_metrics(face.family, True) is None
    assert not lyric_theme.copy_used("D2Coding Booth Dot", tmp_path / "fonts")


@pytest.mark.usefixtures("broken_fonts")
def test_edited_ass_with_an_unreadable_theme_font_still_renders(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[str] = []

    def run(command: list[str], *_: object) -> None:
        seen.append(command[command.index("-vf") + 1])
        Path(command[-1]).write_bytes(b"mp4")

    monkeypatch.setattr(video, "_run_ffmpeg", run)
    monkeypatch.setattr(video, "audio_duration", lambda *_, **__: 1.0)
    ass, sound = tmp_path / "a.ass", tmp_path / "a.wav"
    sound.write_bytes(b"wav")
    edited = made("종이배", "smooth").replace(r"\pos(80,90)", r"\pos(80,90)\fnBooth Dot")
    assert r"\fnBooth Dot" in edited
    ass.write_text(subtitles.configure_edited_ass(edited, "1280x720", True, 60), encoding="utf-8")
    video.render(ass, sound, tmp_path / "a.mp4", tmp_path / "ffmpeg")
    assert seen == ["ass=subtitle.ass"]


def test_copy_failure_is_reported_and_leaves_no_partial_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def fail(_source: Path, target: Path) -> None:
        target.write_bytes(b"part")
        raise OSError("disk")

    monkeypatch.setattr(lyric_theme, "_reported", set())
    monkeypatch.setattr("thebooth.lyric_theme.shutil.copyfile", fail)
    assert not lyric_theme.copy_used("Booth Dot", tmp_path / "fonts")
    assert list((tmp_path / "fonts").iterdir()) == []
    assert "BoothDot.ttf (OSError)" in capsys.readouterr().err
