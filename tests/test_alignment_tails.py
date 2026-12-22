"""합성 신호로 늘어진 음절 끝 자르기와 확인 권장 표시를 검증한다."""

from pathlib import Path

import numpy as np
import numpy.typing as npt

from thebooth import align, alignment_report, lyrics

RATE = 16000


def units(tmp_path: Path, lines: list[str]) -> list[lyrics.LyricUnit]:
    file = tmp_path / "made-up.txt"
    file.write_text("\n".join(lines), encoding="utf-8")
    return lyrics.load(file)[1]


def word(text: str, start: float, end: float) -> align.Word:
    return align.Word(text, start, end, 0.8)


def signal(*parts: tuple[float, float]) -> npt.NDArray[np.float32]:
    """(초, 세기) 조각을 이어 붙인 신호."""
    return np.concatenate([np.full(int(seconds * RATE), level) for seconds, level in parts]).astype(
        np.float32
    )


def test_last_syllable_through_interlude_is_cut_where_vocal_stops() -> None:
    # 0~3초 노래, 3~13초 간주(보컬 스템에 남은 약한 소리), 13~15초 노래
    mono = signal((3, 1.0), (10, 0.05), (2, 1.0))
    rows = [[word("가", 0.5, 1.5), word("나", 2.0, 12.8)], [word("다", 13.2, 14.5)]]
    trimmed, trims = alignment_report.trim_tails(rows, mono)
    assert trimmed[0][0] == rows[0][0]
    assert abs(trimmed[0][1].end - 3.1) < 0.06
    assert trimmed[0][1].start == 2.0
    assert trimmed[1] == rows[1]
    assert trims == [{"line": 0, "before": 12.8, "after": trimmed[0][1].end}]
    # 다시 적용해도 그대로다.
    again, more = alignment_report.trim_tails(trimmed, mono)
    assert again == trimmed and more == []


def test_long_sustained_note_and_short_dips_are_kept() -> None:
    held = signal((1, 0.0), (6, 0.8), (1, 0.0))
    rows = [[word("가", 1.0, 7.0)]]
    assert alignment_report.trim_tails(rows, held) == (rows, [])
    # 0.2초 숨 쉬는 틈은 끊긴 것으로 보지 않는다.
    breath = signal((2, 1.0), (0.2, 0.0), (2, 1.0))
    rows = [[word("가", 0.0, 4.2)]]
    assert alignment_report.trim_tails(rows, breath) == (rows, [])


def test_cut_and_quiet_blocks_are_flagged_for_review(tmp_path: Path) -> None:
    mono = signal((3, 1.0), (10, 0.05), (2, 1.0), (6, 0.05), (2, 1.0))
    rows = [
        [word("가", 0.5, 1.5), word("나", 2.0, 12.8)],
        [word("다", 13.2, 14.5)],
        [word("라", 15.5, 20.5)],
        [word("마", 21.2, 22.5)],
    ]
    names = ["가나", "다", "라", "마"]
    made = units(tmp_path, names)
    trimmed, trims = alignment_report.trim_tails(rows, mono)
    report = alignment_report.analyze(trimmed, made, mono)
    alignment_report.review_blocks(report, trimmed, made, mono, trims)
    assert report.suspects == [
        {"block": 1, "reason": "stretched", "trimmed": round(12.8 - trimmed[0][1].end, 3)},
        {"block": 3, "reason": "quiet", "voiced": 0.0},
    ]
    assert [b["status"] for b in report.blocks] == ["suspect", "success", "suspect", "success"]


def test_review_keeps_existing_flags_and_skips_silent_audio(tmp_path: Path) -> None:
    names = ["가", "나"]
    made = units(tmp_path, names)
    rows = [[word("가", 0.5, 1.5)], [word("나", 2.0, 3.0)]]
    silent = np.zeros(4 * RATE, np.float32)
    report = alignment_report.analyze(rows, made, silent)
    alignment_report.review_blocks(report, rows, made, silent, [])
    assert report.suspects == []
    report.suspects.append({"block": 2, "reason": "unstable"})
    loud_first = signal((1.6, 1.0), (2.4, 0.0))
    alignment_report.review_blocks(report, rows, made, loud_first, [])
    assert report.suspects == [{"block": 2, "reason": "unstable"}]


def test_edge_syllables_across_a_rest_are_attached_to_the_line() -> None:
    # 0~1 앞 줄, 1~3 쉼, 3~6 이 줄, 6~16 간주, 16~17 다음 줄
    mono = signal((1, 1.0), (2, 0.0), (3, 1.0), (10, 0.0), (1, 1.0))
    row = [
        word("가", 0.8, 1.1),
        word("나", 3.3, 4.0),
        word("다", 4.0, 5.5),
        align.Word("라", 16.0, 16.0, 0.0),
    ]
    tidied, moved = alignment_report.tidy([row], mono)
    head, second, third, tail = tidied[0]
    assert (head.start, head.end) == (3.0, 3.3)
    assert (second, third) == (row[1], row[2])
    assert (tail.start, tail.end) == (5.5, 5.8)
    assert moved == [{"line": 0, "before": 16.0, "after": 5.8}]
    assert alignment_report.tidy(tidied, mono) == (tidied, [])


def test_stretched_words_over_the_rest_are_cut_before_attaching() -> None:
    mono = signal((1, 1.0), (2, 0.0), (3, 1.0), (10, 0.0), (1, 1.0))
    first, second = word("가", 3.0, 3.3), word("나", 3.3, 4.0)
    for end, start in ((15.9, 15.9), (12.0, 16.0)):
        row = [first, second, word("다", 4.0, end), align.Word("라", start, 16.2, 0.1)]
        tidied, _ = alignment_report.tidy([row], mono)
        assert 6.0 <= tidied[0][3].start < 6.2 and tidied[0][3].end < 6.6
        assert alignment_report.tidy(tidied, mono) == (tidied, [])
    row = [word("가", 0.5, 3.3), second, word("다", 4.0, 5.0)]
    tidied, _ = alignment_report.tidy([row], mono)
    assert abs(tidied[0][0].start - 2.8) < 0.01 and tidied[0][0].end == 3.3
    assert alignment_report.tidy(tidied, mono) == (tidied, [])


def test_sung_or_confident_edges_are_not_moved() -> None:
    rest = signal((1, 1.0), (2, 0.0), (1, 1.0), (2, 0.0), (1, 1.0))
    sure = [word("가", 3.0, 3.4), word("나", 3.4, 4.0), word("다", 6.0, 6.8)]
    assert alignment_report.attach_edges([sure], rest) == ([sure], [])
    sure_head = [align.Word("나는", 0.2, 1.0, 0.99), word("오", 3.0, 3.5), word("늘", 3.5, 4.0)]
    assert alignment_report.attach_edges([sure_head], rest) == ([sure_head], [])
    # 틈에서도 노래가 이어지면 떨어진 음절이 아니다.
    sung = signal((7, 1.0))
    row = [word("가", 0.5, 1.0), word("나", 3.0, 4.0), align.Word("다", 6.0, 6.5, 0.0)]
    assert alignment_report.attach_edges([row], sung) == ([row], [])
    long_head = [word("가나다", 0.5, 1.0), word("라", 3.0, 3.5), word("마", 3.5, 4.0)]
    assert alignment_report.attach_edges([long_head], rest) == ([long_head], [])
    short = [word("가", 0.5, 1.0), align.Word("나", 3.0, 3.0, 0.0)]
    assert alignment_report.attach_edges([short], rest) == ([short], [])
