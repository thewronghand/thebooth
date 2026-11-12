from pathlib import Path

import pytest

from thebooth import lyrics


def _files(tmp_path: Path, plain: str, extra: str | None = None) -> tuple[Path, Path | None]:
    path = tmp_path / "plain.txt"
    path.write_text(plain, encoding="utf-8")
    if extra is None:
        return path, None
    other = tmp_path / "extra.txt"
    other.write_text(extra, encoding="utf-8")
    return path, other


def test_plain_and_one_to_one(tmp_path: Path) -> None:
    plain, extra = _files(tmp_path, "そら\n\nうみ\n", "そら\n소라\n하늘\n\nうみ\n우미\n바다\n")
    lines, units = lyrics.load(plain, extra)
    assert lines == ["そら", "うみ"]
    assert [u.line_numbers for u in units] == [(1,), (3,)]
    assert [u.line_indices for u in units] == [(0,), (1,)]
    assert [u.pronunciation for u in units] == ["소라", "우미"]
    assert [u.translation for u in units] == ["하늘", "바다"]
    _, no_extra = lyrics.load(plain)
    assert all(u.pronunciation is None and u.translation is None for u in no_extra)


def test_join_lines_and_ruby_weights(tmp_path: Path) -> None:
    plain, extra = _files(tmp_path, "星\nがゃ。\n", "星ほしがゃ。\n호시가\n\n")
    _, units = lyrics.load(plain, extra)
    assert len(units) == 1
    unit = units[0]
    assert unit.text == "星 がゃ。"
    assert unit.line_numbers == (1, 2)
    assert unit.weights == (2, 0, 1, 0, 0)
    assert unit.translation is None


def test_sections_and_footnotes_removed(tmp_path: Path) -> None:
    plain, extra = _files(
        tmp_path, "そら\nうみ", "[Verse 1]\nそら[12]\n소라[3]\n하늘\n\n[Chorus]\nうみ\n우미\n"
    )
    _, units = lyrics.load(plain, extra)
    assert [u.text for u in units] == ["そら", "うみ"]
    assert [u.pronunciation for u in units] == ["소라", "우미"]
    assert units[1].translation is None


@pytest.mark.parametrize(
    ("plain", "extra", "position"),
    [
        ("ひみつ\n", "あめ\n아메\n", "1번째 단위와 가사 1번째 줄"),
        ("そら\n\nうみ\n", "そら\n소라\n", "가사 3번째 줄부터 대응하는 보조 단위가 없음"),
        (
            "そら\n",
            "そら\n소라\n\nうみ\n우미\n",
            "보조 파일 2번째 단위부터 대응하는 가사 줄이 없음",
        ),
    ],
)
def test_mismatch_reports_positions_without_text(
    tmp_path: Path, plain: str, extra: str, position: str
) -> None:
    path, extra_path = _files(tmp_path, plain, extra)
    with pytest.raises(ValueError) as error:
        lyrics.load(path, extra_path)
    assert position in str(error.value)
    for line in plain.splitlines():
        if line:
            assert line not in str(error.value)


def test_bad_extra_unit_and_empty_lyrics(tmp_path: Path) -> None:
    path, extra = _files(tmp_path, "そら", "そら\n")
    with pytest.raises(ValueError, match="1번째 단위"):
        lyrics.load(path, extra)
    path.write_text("\n", encoding="utf-8")
    with pytest.raises(ValueError, match="비어"):
        lyrics.load(path)


@pytest.mark.parametrize(
    ("plain", "annotated", "expected"),
    [
        ("今まで", "今いままで", (2, 1, 1)),
        ("言い", "言いい", (1, 1)),
        ("星が", "星ほしが", (2, 1)),
        ("星・が", "星ほし・が", (2, 0, 1)),
    ],
)
def test_ruby_matching_from_right(
    tmp_path: Path, plain: str, annotated: str, expected: tuple[int, ...]
) -> None:
    path, extra = _files(tmp_path, plain, f"{annotated}\n가나다\n")
    assert lyrics.load(path, extra)[1][0].weights == expected


def test_middle_dot_has_no_ruby_weight() -> None:
    assert lyrics._weights("・が", "・あが") == (0, 1)


def test_utf8_bom_on_both_files(tmp_path: Path) -> None:
    path, extra = _files(tmp_path, "\ufeffそら\n", "\ufeff[Verse]\nそら\n소라\n")
    lines, units = lyrics.load(path, extra)
    assert lines == ["そら"]
    assert units[0].pronunciation == "소라"


@pytest.mark.parametrize("bad_role", ["lyrics", "extra"])
def test_invalid_utf8_names_file_role_and_path(tmp_path: Path, bad_role: str) -> None:
    path, extra = _files(tmp_path, "そら", "そら\n소라\n")
    assert extra is not None
    invalid = path if bad_role == "lyrics" else extra
    invalid.write_bytes(b"\xffsecret")
    with pytest.raises(ValueError) as error:
        lyrics.load(path, extra)
    message = str(error.value)
    assert ("가사 파일" if bad_role == "lyrics" else "보조 파일") in message
    assert str(invalid) in message and "secret" not in message


@pytest.mark.parametrize(
    ("plain", "annotated"),
    [("あう", "あいう"), ("あい", "あいう"), ("青い空", "青い広い空"), ("青い", "青い空")],
)
def test_missing_lyrics_are_reported_without_text(
    tmp_path: Path, plain: str, annotated: str
) -> None:
    path, extra = _files(tmp_path, plain, f"{annotated}\n가나다\n")
    with pytest.raises(ValueError) as error:
        lyrics.load(path, extra)
    message = str(error.value)
    assert "보조 파일 1번째 단위" in message and "가사 1번째 줄 부근" in message
    assert "가사 파일에 없는 글자" in message
    assert plain not in message and annotated not in message


def test_non_ruby_kana_after_punctuation_rejected(tmp_path: Path) -> None:
    path, extra = _files(tmp_path, "・が", "・あが\n가\n")
    with pytest.raises(ValueError, match="가사 파일에 없는 글자"):
        lyrics.load(path, extra)


def test_ruby_tail_does_not_swallow_following_unit(tmp_path: Path) -> None:
    plain = "星\nし\nし\n"
    extra = "星ほし\n호시\n\nしし\n시시\n"
    path, extra_path = _files(tmp_path, plain, extra)
    _, units = lyrics.load(path, extra_path)
    assert [unit.line_numbers for unit in units] == [(1,), (2, 3)]
    assert units[0].weights == (2,)


@pytest.mark.parametrize(
    ("plain", "annotated"),
    [("うみ!～", "うみ！~"), ("ｶﾞ!", "ガ！"), ("ガ！", "ｶﾞ!")],
)
def test_nfkc_matches_without_changing_display(tmp_path: Path, plain: str, annotated: str) -> None:
    path, extra = _files(tmp_path, plain, f"{annotated}\n가\n")
    lines, units = lyrics.load(path, extra)
    assert lines == [plain] and units[0].text == plain
    assert len(units[0].weights) == len(plain)
    if plain.startswith("ｶﾞ"):
        assert units[0].weights[:2] == (1, 0)


@pytest.mark.parametrize(
    ("plain", "annotated", "expected"),
    [
        ("運命の日", "運命うんめいの日ひ", (2, 2, 1, 1)),
        ("未来へ", "未来みらいへ", (2, 1, 1)),
        ("三字文", "三字文さんじぶん", (2, 2, 1)),
        ("花の運命", "花はなの運命うんめい", (2, 1, 2, 2)),
        ("今まで", "今いままで", (2, 1, 1)),
        ("星が", "星ほしが", (2, 1)),
    ],
)
def test_word_ruby_weight_is_shared_across_consecutive_kanji(
    tmp_path: Path, plain: str, annotated: str, expected: tuple[int, ...]
) -> None:
    path, extra = _files(tmp_path, plain, f"{annotated}\n가나다\n")
    assert lyrics.load(path, extra)[1][0].weights == expected


def test_ruby_group_breaks_at_lyric_space(tmp_path: Path) -> None:
    path, extra = _files(tmp_path, "運 命", "運命うんめい\n운메이\n")
    assert lyrics.load(path, extra)[1][0].weights == (1, 0, 4)


@pytest.mark.parametrize(
    ("plain", "annotated", "expected"),
    [
        ("愛してる", "愛してる", (1, 1, 1, 1)),
        ("愛の運命", "愛の運命うんめい", (1, 1, 2, 2)),
        ("愛星", "愛あい星", (2, 1)),
        ("今日", "今日きょう", (1, 1)),
        ("漢字", "漢字あ", (1, 0)),
        ("一ヶ月", "一ヶ月いっかげつ", (2, 2, 1)),
        ("あ゠い", "あ゠い", (1, 0, 1)),
    ],
)
def test_kanji_without_ruby_and_special_kana(
    tmp_path: Path, plain: str, annotated: str, expected: tuple[int, ...]
) -> None:
    path, extra = _files(tmp_path, plain, f"{annotated}\n가나다\n")
    assert lyrics.load(path, extra)[1][0].weights == expected


@pytest.mark.parametrize("annotated", ["あーい", "あ・ーい", "ーあい"])
def test_unmatched_long_vowel_outside_ruby_is_rejected(tmp_path: Path, annotated: str) -> None:
    path, extra = _files(tmp_path, "あい", f"{annotated}\n가나\n")
    with pytest.raises(ValueError, match="가사 파일에 없는 글자"):
        lyrics.load(path, extra)


def test_long_vowel_allowed_in_ruby_or_lyrics(tmp_path: Path) -> None:
    path, extra = _files(tmp_path, "星ー", "星ほーしー\n호시\n")
    assert lyrics.load(path, extra)[1][0].weights == (3, 1)


def test_joined_lines_use_the_same_normalization_for_matching_and_weights(tmp_path: Path) -> None:
    path, extra = _files(tmp_path, "ｶ\nﾞ\n", "ｶ ﾞ\n가나\n")
    lines, units = lyrics.load(path, extra)
    assert lines == ["ｶ", "ﾞ"]
    assert units[0].text == "ｶ ﾞ" and units[0].line_numbers == (1, 2)
    assert len(units[0].weights) == len(units[0].text)


def test_joined_line_spacing_is_considered_before_normalization(tmp_path: Path) -> None:
    path, extra = _files(tmp_path, "ｶ\nﾞ\n", "ｶﾞ\n가나\n")
    with pytest.raises(ValueError, match="보조 파일 1번째 단위와 가사 1번째 줄"):
        lyrics.load(path, extra)


def test_remaining_symbols_are_allowed(tmp_path: Path) -> None:
    path, extra = _files(tmp_path, "あいう", "♪あ☆い♡う→\n아이우\n")
    lines, units = lyrics.load(path, extra)
    assert lines == ["あいう"] and units[0].text == "あいう"


def test_short_notes_and_fullwidth_section_are_removed(tmp_path: Path) -> None:
    path, extra = _files(
        tmp_path,
        "そら\n",
        "［Verse 1］\nそら[a][*A]［1］[0123456789]\n소라[주 1]\n하늘[abcdefghijk]\n",
    )
    _, units = lyrics.load(path, extra)
    assert units[0].pronunciation == "소라"
    assert units[0].translation == "하늘[abcdefghijk]"  # 11자는 남긴다


def test_backtracking_after_ruby_ambiguous_candidate(tmp_path: Path) -> None:
    path, extra = _files(tmp_path, "星\nが\n空\n", "星ほしが\n호시가\n\n空そら\n소라\n")
    _, units = lyrics.load(path, extra)
    assert [unit.line_numbers for unit in units] == [(1, 2), (3,)]


def test_two_thousand_units_without_recursion(tmp_path: Path) -> None:
    count = 2000
    path, extra = _files(tmp_path, "そら\n" * count, "そら\n소라\n\n" * count)
    lines, units = lyrics.load(path, extra)
    assert len(lines) == len(units) == count
    assert units[0].line_numbers == (1,) and units[-1].line_numbers == (count,)


def test_empty_extra_reports_existing_first_lyric_line(tmp_path: Path) -> None:
    path, extra = _files(tmp_path, "\nそら\n", "")
    with pytest.raises(ValueError, match="가사 2번째 줄부터 대응하는 보조 단위가 없음"):
        lyrics.load(path, extra)
