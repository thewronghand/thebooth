import os
import re
import sys
from pathlib import Path

import pytest

from tests.flat_options import subtitle_look
from thebooth import lyrics, subtitles
from thebooth.align import Word
from thebooth.subtitles import typefaces
from thebooth.subtitles.karaoke import characters, is_pronunciation_syllable, pronunciation_times


def _unit(tmp_path: Path, plain: str, extra: str) -> lyrics.LyricUnit:
    path, extra_path = tmp_path / "lyrics.txt", tmp_path / "extra.txt"
    path.write_text(plain, encoding="utf-8")
    extra_path.write_text(extra, encoding="utf-8")
    return lyrics.load(path, extra_path)[1][0]


def _events(ass: str, style: str) -> list[str]:
    return [
        line for line in ass.splitlines() if line.startswith("Dialogue:") and f",{style}," in line
    ]


def test_time_total_and_top_bottom_positions(tmp_path: Path) -> None:
    path = tmp_path / "lyrics.txt"
    path.write_text("あ い\nうえ\n", encoding="utf-8")
    _, units = lyrics.load(path)
    result = subtitles.generate(units, [[Word("あい", 2.0, 3.0, 1)], [Word("うえ", 5, 6, 1)]])
    events = _events(result, "JP")
    assert len(events) == 2
    assert r"\an7\pos(80,90)" in events[0]
    assert r"\an9\pos(1200,400)" in events[1]
    assert "0:00:01.00,0:00:03.60" in events[0]
    durations = [int(n) for n in re.findall(r"\\k(?:f)?(\d+)", events[0])]
    assert abs(sum(durations) - 200) <= 2
    assert r"{\kf0} " in events[0]


def test_pronunciation_tracks_ruby_weights(tmp_path: Path) -> None:
    unit = _unit(tmp_path, "星が", "星ほしが\n호시가\n별이\n")
    result = subtitles.generate([unit], [[Word("星", 2, 3, 1), Word("が", 3, 4, 1)]])
    pron = _events(result, "PRON")[0]
    assert r"{\k100}{\kf50}호{\kf50}시{\kf100}가" in pron
    assert r"\pos(80,162)" in pron
    assert r"\pos(80,212)" in _events(result, "TRANS")[0]


def test_pronunciation_fills_during_kanji_without_ruby(tmp_path: Path) -> None:
    unit = _unit(tmp_path, "愛してる", "愛してる\n가나다라\n")
    words = [Word(char, 2 + i, 3 + i, 1) for i, char in enumerate(unit.text)]
    pron = _events(subtitles.generate([unit], [words]), "PRON")[0]
    assert r"{\k100}{\kf100}가{\kf100}나{\kf100}다{\kf100}라" in pron


def test_zero_weight_evenly_distributes_pronunciation(tmp_path: Path) -> None:
    unit = _unit(tmp_path, "AB", "AB\n가나다라\n")
    assert unit.weights == (0, 0)
    result = subtitles.generate([unit], [[Word("A", 2, 2.2, 1), Word("B", 2.2, 4, 1)]])
    pron = _events(result, "PRON")[0]
    assert r"{\kf50}가{\kf50}나{\kf50}다{\kf50}라" in pron


def test_escapes_ass_control_characters(tmp_path: Path) -> None:
    unit = _unit(tmp_path, "あ{い}\\", "あ{い}\\\n가{나}\\\n번{역}\\\n")
    result = subtitles.generate([unit], [[Word("あ{い}\\", 1, 2, 1)]])
    assert "｛" in result and "｝" in result
    assert r"\{" not in result and r"\}" not in result
    assert "＼" in result
    assert "번｛역｝＼" in result
    assert r"\pos(80,212)" in result


@pytest.mark.parametrize(
    ("platform", "expected"),
    [
        ("darwin", ("Hiragino Sans W7", "Hiragino Sans W4", "Apple SD Gothic Neo")),
        ("win32", ("Yu Gothic", "Yu Gothic", "Malgun Gothic")),
        ("linux", ("Noto Sans CJK JP", "Noto Sans CJK JP", "Noto Sans CJK KR")),
    ],
)
def test_os_fonts(
    monkeypatch: pytest.MonkeyPatch, platform: str, expected: tuple[str, str, str]
) -> None:
    monkeypatch.setattr(sys, "platform", platform)
    assert typefaces.fonts() == expected


def test_mac_styles_use_family_names_for_bold_box_and_korean(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # 미리보기 libass가 메모리 글꼴을 name ID 1로 찾으므로 JP는 W7, BOX는 W4 family 이름이어야 한다.
    monkeypatch.setattr(sys, "platform", "darwin")
    path = tmp_path / "lyrics.txt"
    path.write_text("あい\n", encoding="utf-8")
    _, units = lyrics.load(path)
    result = subtitles.generate(units, [[Word("あい", 2.0, 3.0, 1)]], subtitle_look(box=True))
    styles = {
        line.split(",", 1)[0].removeprefix("Style: "): line.split(",")[1]
        for line in result.splitlines()
        if line.startswith("Style: ")
    }
    assert styles == {
        "JP": "Hiragino Sans W7",
        "PRON": "Apple SD Gothic Neo",
        "TRANS": "Apple SD Gothic Neo",
        "BOX": "Hiragino Sans W4",
    }


@pytest.mark.parametrize("aligned", ["あ", "あいえ", "あう"])
def test_alignment_text_mismatch_rejects_without_lyrics(tmp_path: Path, aligned: str) -> None:
    path = tmp_path / "lyrics.txt"
    path.write_text("\nあい\n", encoding="utf-8")
    units = lyrics.load(path)[1]
    with pytest.raises(ValueError) as error:
        subtitles.generate(units, [[Word(aligned, 1, 2, 1)]])
    assert "2번째 줄" in str(error.value)
    assert "あい" not in str(error.value) and aligned not in str(error.value)


def test_merged_unit_checks_each_line(tmp_path: Path) -> None:
    path = tmp_path / "lyrics.txt"
    extra = tmp_path / "extra.txt"
    path.write_text("あ\nい\n", encoding="utf-8")
    extra.write_text("あい\n아이\n", encoding="utf-8")
    units = lyrics.load(path, extra)[1]
    # 전체로 이어붙이면 같아도 줄별로 분리된 텍스트가 다르면 실패한다.
    with pytest.raises(ValueError, match="1번째 줄"):
        subtitles.generate(units, [[Word("あい", 1, 2, 1)], []])


def _time(value: str) -> float:
    hours, minutes, seconds = value.split(":")
    return int(hours) * 3600 + int(minutes) * 60 + float(seconds)


def test_same_side_blocks_do_not_overlap_or_cut_sung_text(tmp_path: Path) -> None:
    path = tmp_path / "lyrics.txt"
    path.write_text("あ\nい\nう\n", encoding="utf-8")
    units = lyrics.load(path)[1]
    alignment = [[Word("あ", 1, 2, 1)], [Word("い", 2, 2.5, 1)], [Word("う", 3, 4, 1)]]
    events = _events(subtitles.generate(units, alignment), "JP")
    intervals = [tuple(_time(t) for t in event.split(",")[1:3]) for event in events]
    assert intervals[0] == pytest.approx((0, 2.6))
    assert intervals[2] == pytest.approx((2.6, 4.6))
    assert intervals[0][1] <= intervals[2][0]
    assert all(interval[1] >= last for interval, last in zip(intervals, (2, 2.5, 4), strict=True))


def test_same_side_short_preview_shortens_previous_without_cutting(tmp_path: Path) -> None:
    path = tmp_path / "lyrics.txt"
    path.write_text("あ\nい\nう\n", encoding="utf-8")
    units = lyrics.load(path)[1]
    alignment = [[Word("あ", 1, 2, 1)], [Word("い", 2, 2.2, 1)], [Word("う", 2.65, 3, 1)]]
    events = _events(subtitles.generate(units, alignment), "JP")
    first_end = _time(events[0].split(",")[2])
    third_start = _time(events[2].split(",")[1])
    assert first_end == third_start == pytest.approx(2.45)
    assert first_end >= 2 and 2.65 - third_start == pytest.approx(0.2)
    alignment[2] = [Word("う", 2.1, 3, 1)]
    events = _events(subtitles.generate(units, alignment), "JP")
    assert _time(events[0].split(",")[2]) == _time(events[2].split(",")[1]) == 2


def test_font_sizes_and_overflow_are_per_line(tmp_path: Path) -> None:
    unit = _unit(tmp_path, "あ" * 30, "あ" * 30 + "\n" + "가" * 40 + "\n" + "나" * 60 + "\n")
    content, overflow = subtitles.generate_with_warnings([unit], [[Word(unit.text, 1, 4, 1)]])
    assert overflow == 0
    for style, base, minimum in (("JP", 54, 32.4), ("PRON", 38, 22.8), ("TRANS", 30, 18)):
        found = re.search(r"\\fs(\d+(?:\.\d+)?)", _events(content, style)[0])
        assert found is not None and minimum <= float(found[1]) < base
    short = _unit(tmp_path, "あ", "あ\n가\n나\n")
    text, count = subtitles.generate_with_warnings([short], [[Word("あ", 1, 2, 1)]])
    assert count == 0 and all(
        r"\fs" not in event
        for event in _events(text, "JP") + _events(text, "PRON") + _events(text, "TRANS")
    )
    very_long = _unit(tmp_path, "あ" * 100, "あ" * 100 + "\n" + "가" * 100 + "\n" + "나" * 100)
    text, count = subtitles.generate_with_warnings([very_long], [[Word(very_long.text, 1, 4, 1)]])
    assert count == 3
    for style, size in (("JP", "32.4"), ("PRON", "22.8"), ("TRANS", "18")):
        assert f"\\fs{size}" in _events(text, style)[0]


def test_backup_is_restored_if_final_replace_fails(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    path = tmp_path / "lyrics.txt"
    path.write_text("あ", encoding="utf-8")
    units = lyrics.load(path)[1]
    ass = tmp_path / "movie.ass"
    ass.write_text("edited", encoding="utf-8")
    replace = os.replace

    def fail_final(src: str | os.PathLike[str], dst: str | os.PathLike[str]) -> None:
        if Path(str(src)).name.startswith(".thebooth-"):
            raise OSError("replacement failed")
        replace(src, dst)

    monkeypatch.setattr(os, "replace", fail_final)
    with pytest.raises(OSError, match="replacement failed"):
        subtitles.write(ass, units, [[Word("あ", 1, 2, 1)]])
    assert ass.read_text(encoding="utf-8") == "edited"
    assert not list(tmp_path.glob("*.ass.bak"))
    assert not list(tmp_path.glob(".thebooth-*.ass"))


def test_pronunciation_symbols_do_not_consume_syllable_time(tmp_path: Path) -> None:
    symbols = "！？…～・「」『』（）♪☆♡→+"
    unit = _unit(tmp_path, "星が", "星ほしが\n" + f"호{symbols}시{symbols}가" + "\n")
    chars = characters(unit, [[Word("星", 2, 3, 1), Word("が", 3, 4, 1)]])
    timed = pronunciation_times(unit, chars)
    syllables = [(start, end) for char, start, end in timed if char in "호시가"]
    for actual, expected in zip(syllables, [(2, 2.5), (2.5, 3), (3, 4)], strict=True):
        assert actual == pytest.approx(expected)
    assert all(start == end for char, start, end in timed if char in symbols)
    assert all(not is_pronunciation_syllable(char) for char in symbols)
