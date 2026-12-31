import pytest

from thebooth.syllables import syllable_starts


def _sung(text: str) -> str:
    """음절이 시작하는 글자 앞에 점을 찍는다."""
    letters = [char for char in text if not char.isspace()]
    starts = syllable_starts([(text, [float(at) for at in range(len(letters))])])
    return "".join(f".{char}" if at in starts else char for at, char in enumerate(letters))


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("달빛 아래", ".달.빛.아.래"),
        ("わかった、ロック", ".わ.かっ.た、.ロッ.ク"),
        ("しゃべるんだ", ".しゃ.べ.るん.だ"),
        ("月明かり", ".月.明.か.り"),
        ("I love you", ".I.love.you"),
        ("baby, don't", ".ba.by,.don't"),
        ("little table", ".litt.le.tab.le"),
        ("사랑 tonight!", ".사.랑.to.night!"),
        ("café", ".ca.fé"),
        ("「夜」 2", "「.夜」.2"),
        ("hmm", ".hmm"),
    ],
)
def test_marks_where_syllables_start(text: str, expected: str) -> None:
    assert _sung(text) == expected


def test_starts_are_ordered_and_lines_with_wrong_counts_are_skipped() -> None:
    assert syllable_starts([("나무", [3.0, 3.5]), ("가", [1.0]), ("다라", [2.0])]) == [
        1.0,
        3.0,
        3.5,
    ]
