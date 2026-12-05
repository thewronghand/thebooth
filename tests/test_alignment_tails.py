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
