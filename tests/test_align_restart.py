"""줄이 뭉개진 정렬을 앞 줄부터 다시 돌려 이어 붙이는지 합성 값으로 검증한다."""

from pathlib import Path

import numpy as np
import pytest

from thebooth import align, alignment_report, audio, lyrics, pipeline
from thebooth.progress import JobCancelled, NullProgress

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
    tmp_path: Path, results: list[align.Alignment | Exception]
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
        aligned, report = pipeline.align_lyrics(
            np.full((2, 45 * audio.SAMPLE_RATE), 0.5, np.float32),
            lines,
            "ko",
            tmp_path,
            NullProgress(),
            lambda: (aligner, "fake"),
            units=units,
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
    start = 6.0 - pipeline.RESTART_LEAD
    aligned, report, calls = run(tmp_path, [broken, good(LINES[1:], start)])
    assert [lines for _, lines in calls] == [LINES, LINES[1:]]
    assert calls[0][0] - calls[1][0] == int(start * 16000)
    assert [[w.start for w in row] for row in aligned] == [
        [pytest.approx(w.start) for w in row] for row in good(LINES)
    ]
    assert report.result == "success"
    assert report.restarts == [{"line": 1, "start": start, "before": 3, "after": 0}]
    assert report.log_path is not None
    assert "다시 정렬: 2번째 줄(5.500초)부터, 뭉개진 줄 3개 → 0개" in Path(
        report.log_path
    ).read_text(encoding="utf-8")


def test_restart_repeats_while_it_improves(tmp_path: Path) -> None:
    first = collapse(good(LINES), 2, 7)
    start = 6.0 - pipeline.RESTART_LEAD
    second = collapse(good(LINES[1:], start), 4, 6)
    third = good(LINES[4:], 21.0 - pipeline.RESTART_LEAD)
    aligned, report, calls = run(tmp_path, [first, second, third])
    assert [len(lines) for _, lines in calls] == [8, 7, 4]
    assert report.result == "success" and [r["after"] for r in report.restarts] == [3, 0]
    assert aligned[7][1].end == pytest.approx(38.0)


def test_restart_without_improvement_keeps_first_result(tmp_path: Path) -> None:
    broken = collapse(good(LINES), 2, 7)
    worse = collapse(good(LINES[1:], 5.5), 1, 6)
    _, report, calls = run(tmp_path, [broken, worse])
    assert len(calls) == 2
    assert report.result == "failure" and report.restarts == []
    assert report.failed_blocks == [3, 4, 5, 6, 7, 8]


def test_restart_error_keeps_first_result(tmp_path: Path) -> None:
    broken = collapse(good(LINES), 2, 7)
    _, report, calls = run(tmp_path, [broken, align.AlignmentResultInvalid(0, 7)])
    assert len(calls) == 2 and report.kind == "many"


def test_restart_stops_at_limit(tmp_path: Path) -> None:
    results: list[align.Alignment | Exception] = [collapse(good(LINES), 1, 7)]
    results += [collapse(good(LINES[i:], i * 5 + 0.5), 2, 7 - i) for i in range(3)]
    _, report, calls = run(tmp_path, results)
    assert len(calls) == 1 + pipeline.MAX_RESTARTS
    assert [r["line"] for r in report.restarts] == [0, 1, 2]


def test_good_result_and_collapsed_first_line_do_not_restart(tmp_path: Path) -> None:
    assert len(run(tmp_path, [good(LINES)])[2]) == 1
    assert len(run(tmp_path, [collapse(good(LINES), 0, 7)])[2]) == 1


def test_cancel_during_restart_propagates(tmp_path: Path) -> None:
    with pytest.raises(JobCancelled):
        run(tmp_path, [collapse(good(LINES), 2, 7), JobCancelled()])
