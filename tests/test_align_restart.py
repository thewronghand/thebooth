"""줄이 뭉개진 정렬을 앞 줄부터 다시 돌려 이어 붙이는지 합성 값으로 검증한다."""

from dataclasses import replace
from pathlib import Path

import numpy as np
import pytest

from thebooth import align, alignment_report, audio, lyric_alignment, lyrics
from thebooth.lyric_alignment import LyricLines
from thebooth.progress import JobCancelled, NullProgress, Progress

LINES = [f"가{i} 나{i}" for i in range(8)]
Call = tuple[int, list[str]]


def good(lines: list[str], offset: float = 0.0) -> align.Alignment:
    """줄마다 5초 간격, 단어마다 1초. offset은 잘라 낸 앞부분의 길이다."""
    rows = []
    for line in lines:
        at = LINES.index(line) * 5.0 + 1.0 - offset
        a, b = line.split()
        rows.append([align.Word(a, at, at + 1, 0.9), align.Word(b, at + 1, at + 2, 0.9)])
    return rows


def collapse(rows: align.Alignment, first: int, last: int) -> align.Alignment:
    at = rows[first][0].start
    return [
        [align.Word(w.text, at, at, 0.1) for w in row] if first <= i <= last else row
        for i, row in enumerate(rows)
    ]


def run(
    tmp_path: Path,
    results: list[align.Alignment | Exception],
    reporter: Progress | None = None,
    sound: np.ndarray | None = None,
) -> tuple[align.Alignment, alignment_report.AlignmentReport, list[Call]]:
    calls: list[Call] = []

    def aligner(mono: align.Mono16, lines: list[str], _language: str) -> align.Alignment:
        calls.append((len(mono), lines))
        result = results[len(calls) - 1]
        if isinstance(result, Exception):
            raise result
        return result

    path = tmp_path / "lyrics.txt"
    path.write_text("\n".join(LINES), encoding="utf-8")
    lines, units = lyrics.load(path)
    try:
        aligned, report = lyric_alignment.align_lyrics(
            np.full((2, 45 * audio.SAMPLE_RATE), 0.5, np.float32) if sound is None else sound,
            LyricLines(lines, units, "ko"),
            tmp_path,
            reporter or NullProgress(),
            lambda: (aligner, "fake"),
            source="20260101-abcdef",
        )
    except alignment_report.AlignmentFailed as exc:
        return [], exc.report, calls
    return aligned, report, calls


def test_restart_replaces_everything_after_last_good_line(tmp_path: Path) -> None:
    # 3번째 줄부터 뭉개졌고, 그 뒤 줄은 길이가 있어도 한 칸씩 앞당겨진 틀린 값이다.
    broken = collapse(good(LINES), 2, 4)
    broken[5:] = [
        [align.Word(w.text, w.start - 5, w.end - 5, 0.9) for w in row] for row in broken[5:]
    ]
    start = 6.0 - lyric_alignment.RESTART_LEAD
    aligned, report, calls = run(tmp_path, [broken, good(LINES[1:], start)])
    assert [lines for _, lines in calls] == [LINES, LINES[1:]]
    assert calls[0][0] - calls[1][0] == int(start * 16000)
    assert [[w.start for w in row] for row in aligned] == [
        [pytest.approx(w.start) for w in row] for row in good(LINES)
    ]
    assert report.result == "success"
    assert report.restarts == [
        {"line": 1, "start": start, "before": 3, "after": 0, "accepted": True}
    ]
    assert report.log_path is not None
    assert "다시 정렬: 2번째 줄(5.500초)부터, 뭉개진 줄 3개 → 0개, 반영" in Path(
        report.log_path
    ).read_text(encoding="utf-8")


def test_restart_repeats_while_it_improves(tmp_path: Path) -> None:
    first = collapse(good(LINES), 2, 7)
    start = 6.0 - lyric_alignment.RESTART_LEAD
    second = collapse(good(LINES[1:], start), 4, 6)
    third = good(LINES[4:], 21.0 - lyric_alignment.RESTART_LEAD)
    aligned, report, calls = run(tmp_path, [first, second, third])
    assert [len(lines) for _, lines in calls] == [8, 7, 4]
    assert report.result == "success" and [r["after"] for r in report.restarts] == [3, 0]
    assert aligned[7][1].end == pytest.approx(38.0)


def test_restart_without_improvement_keeps_first_result(tmp_path: Path) -> None:
    broken = collapse(good(LINES), 2, 7)
    worse = collapse(good(LINES[1:], 5.5), 1, 6)
    aligned, report, calls = run(tmp_path, [broken, worse])
    assert len(calls) == 2
    assert report.result == "partial" and report.kind == "many"
    assert [(r["after"], r["accepted"]) for r in report.restarts] == [(6, False)]
    assert report.failed_blocks == [3, 4, 5, 6, 7, 8]
    starts = [row[0].start for row in aligned]
    assert starts[2] >= aligned[1][-1].end and starts == sorted(starts)
    assert all(word.end > word.start for row in aligned[2:] for word in row)


def test_all_failed_lines_still_fail_without_anchor(tmp_path: Path) -> None:
    broken = collapse(good(LINES), 0, 7)
    aligned, report, calls = run(tmp_path, [broken])
    assert (
        len(calls) == 1 and aligned == [] and report.result == "failure" and report.kind == "many"
    )


def test_short_words_keep_alignment_and_mark_lines_to_fix(tmp_path: Path) -> None:
    rows = good(LINES)
    for index in (0, 2, 4):
        rows[index] = [align.Word(w.text, w.start, w.start + 0.01, 0.9) for w in rows[index]]
    aligned, report, _ = run(tmp_path, [rows])
    assert report.result == "partial" and report.kind == "short"
    assert report.failed_blocks == [1, 3, 5] and aligned[2][0].start == pytest.approx(11.0)
    assert report.log_path is not None
    assert "결과: 부분 성공" in Path(report.log_path).read_text(encoding="utf-8")


def test_restart_error_keeps_first_result(tmp_path: Path) -> None:
    broken = collapse(good(LINES), 2, 7)
    _, report, calls = run(tmp_path, [broken, align.AlignmentResultInvalid(0, 7)])
    assert len(calls) == 2 and report.kind == "many"
    assert report.restarts[0]["after"] is None and "accepted" not in report.restarts[0]
    assert report.log_path is not None
    assert "정렬하지 못함" in Path(report.log_path).read_text(encoding="utf-8")


def test_restart_stops_at_limit(tmp_path: Path) -> None:
    results: list[align.Alignment | Exception] = [collapse(good(LINES), 1, 7)]
    results += [collapse(good(LINES[i:], i * 5 + 0.5), 2, 7 - i) for i in range(3)]
    _, report, calls = run(tmp_path, results)
    assert len(calls) == 1 + lyric_alignment.MAX_RESTARTS
    assert [r["line"] for r in report.restarts] == [0, 1, 2]


def test_good_result_and_collapsed_first_line_do_not_restart(tmp_path: Path) -> None:
    assert len(run(tmp_path, [good(LINES)])[2]) == 1
    assert len(run(tmp_path, [collapse(good(LINES), 0, 7)])[2]) == 1


def test_cancel_during_restart_propagates(tmp_path: Path) -> None:
    with pytest.raises(JobCancelled):
        run(tmp_path, [collapse(good(LINES), 2, 7), JobCancelled()])


def test_cancel_is_checked_before_restart(tmp_path: Path) -> None:
    class Cancelled(NullProgress):
        def message(self, text: str) -> None:
            raise AssertionError(text)

        def check_cancelled(self) -> None:
            raise JobCancelled()

    with pytest.raises(JobCancelled):
        run(tmp_path, [collapse(good(LINES), 2, 7)], Cancelled())


def half(row: list[align.Word]) -> list[align.Word]:
    return [row[0], replace(row[1], start=row[0].end, end=row[0].end)]


def test_restart_that_lowers_the_verdict_is_rejected(tmp_path: Path) -> None:
    # 완전히 뭉개진 3줄은 부분 성공이지만, 절반만 뭉개진 2줄은 짧은 단어가 많아 전체 실패다.
    broken = collapse(good(LINES), 5, 7)
    rest = good(LINES[4:], 21.0 - lyric_alignment.RESTART_LEAD)
    rest[1:3] = [half(rest[1]), half(rest[2])]
    _, report, _ = run(tmp_path, [broken, rest])
    assert report.result == "partial" and report.failed_blocks == [6, 7, 8]
    assert [(r["after"], r["accepted"]) for r in report.restarts] == [(2, False)]


def test_restart_skips_half_collapsed_first_line_and_stops_on_success(tmp_path: Path) -> None:
    broken = collapse(good(LINES), 6, 7)
    broken[0] = half(broken[0])
    rest = good(LINES[5:], 26.0 - lyric_alignment.RESTART_LEAD)
    _, report, calls = run(tmp_path, [broken, rest])
    assert [len(lines) for _, lines in calls] == [8, 3]
    assert report.result == "success"


def test_restart_does_not_overlap_the_previous_line(tmp_path: Path) -> None:
    broken = collapse(good(LINES), 2, 7)
    broken[0][1] = replace(broken[0][1], end=5.9)
    _, report, _ = run(tmp_path, [broken, good(LINES[1:], 5.9)])
    assert report.restarts[0]["start"] == 5.9


def test_restart_with_wrong_line_count_keeps_first_result(tmp_path: Path) -> None:
    broken = collapse(good(LINES), 5, 7)
    _, report, _ = run(tmp_path, [broken, good(LINES[4:7], 20.5)])
    assert report.failed_blocks == [6, 7, 8] and report.restarts[0]["after"] is None


def test_restart_keeps_stretched_mark_of_earlier_lines(tmp_path: Path) -> None:
    sound = np.full((2, 45 * audio.SAMPLE_RATE), 0.5, np.float32)
    sound[:, 3 * audio.SAMPLE_RATE : 7 * audio.SAMPLE_RATE] = 0
    broken = collapse(good(LINES), 5, 7)
    broken[0][1] = replace(broken[0][1], end=6.9)
    broken[1] = [replace(w, start=w.start + 1.5, end=w.end + 1.5) for w in broken[1]]
    _, report, _ = run(
        tmp_path, [broken, good(LINES[4:], 21.0 - lyric_alignment.RESTART_LEAD)], sound=sound
    )
    assert report.result == "success" and report.restarts[0]["accepted"]
    assert [s["block"] for s in report.suspects if s.get("reason") == "stretched"] == [1]


def test_restart_stops_once_the_verdict_is_success(tmp_path: Path) -> None:
    rest = good(LINES[1:], 6.0 - lyric_alignment.RESTART_LEAD)
    rest[5] = half(rest[5])
    _, report, calls = run(tmp_path, [collapse(good(LINES), 2, 7), rest])
    assert len(calls) == 2 and report.result == "success"
    assert report.restarts[0]["after"] == 1


def test_restart_with_more_failed_lines_is_rejected(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # 실패한 줄 1개와 절반 뭉개진 줄 2개가 실패한 줄 2개로 바뀌면 손으로 맞출 줄이 늘어난다.
    monkeypatch.setitem(globals(), "LINES", [f"가{i} 나{i}" for i in range(12)])
    broken = collapse(good(LINES), 11, 11)
    broken[2], broken[4] = half(broken[2]), half(broken[4])
    worse = collapse(good(LINES[1:], 5.5), 9, 10)
    last = good(LINES[3:], 15.5)
    sound = np.full((2, 65 * audio.SAMPLE_RATE), 0.5, np.float32)
    _, report, _ = run(tmp_path, [broken, worse, last], sound=sound)
    assert [(r["before"], r["after"], r["accepted"]) for r in report.restarts] == [
        (3, 2, False),
        (3, 1, True),
    ]


def test_rejected_restart_tries_a_later_start(tmp_path: Path) -> None:
    broken = collapse(good(LINES), 6, 7)
    broken[2] = half(broken[2])
    same = [[replace(w, start=w.start - 5.5, end=w.end - 5.5) for w in row] for row in broken[1:]]
    _, report, calls = run(tmp_path, [broken, same, good(LINES[5:], 25.5)])
    assert [len(lines) for _, lines in calls] == [8, 7, 3]
    assert report.result == "success"
    assert [(r["line"], r["accepted"]) for r in report.restarts] == [(1, False), (5, True)]


def test_restart_does_not_repeat_the_same_line(tmp_path: Path) -> None:
    broken = collapse(good(LINES), 2, 7)
    still = collapse(good(LINES[1:], 5.5), 1, 5)
    _, report, calls = run(tmp_path, [broken, still])
    assert len(calls) == 2 and [r["accepted"] for r in report.restarts] == [True]
