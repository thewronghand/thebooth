"""가사 정렬 결과와 편집기에서 고친 글자 타이밍."""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, Literal

from thebooth import audio, cache, lyrics, song_status, timing, timing_batch
from thebooth.song import Song
from thebooth.timing import TimingRow
from thebooth.timing_batch import TimingProblem, TimingUpdate

if TYPE_CHECKING:
    from thebooth.align import Alignment
    from thebooth.library import Library


class TimingBlock(TimingRow):
    """편집기 줄에 정렬 판정과 옮길 수 있는 범위를 더한 것."""

    issue: Literal["failed", "suspect"] | None
    resolved: bool
    allowed_start: float
    allowed_end: float


def timing_alignment(
    lib: Library, song: Song, *, check_notes: bool = True
) -> tuple[list[lyrics.LyricUnit], Alignment]:
    if lib.status(song, check_notes=check_notes)["alignment"] != "ready":
        raise ValueError("가사 정렬 결과가 없거나 오래됐습니다. 먼저 만들기를 하세요.")
    lines, units = lib._load_lyrics(song)
    key = song_status.result_keys(lib, song)[2]
    assert key is not None
    align_key = song_status.align_cache_key(key)
    aligned = cache.load_alignment_file(
        lib.folder(song.id) / "alignment.json", align_key, len(lines)
    )
    if aligned is None:
        raise ValueError("가사 정렬 결과를 읽을 수 없습니다.")
    return units, aligned


def subtitle_overrides(
    lib: Library,
    song_id: str,
    units: list[lyrics.LyricUnit],
    aligned: Alignment,
    draft: list[TimingUpdate] | None = None,
) -> tuple[dict[int, list[tuple[float, float]]], list[TimingProblem]]:
    path = lib.folder(song_id) / "char_timing.json"
    if draft is None:
        return timing.overrides(timing.blocks(units, aligned, path)), []
    _, rows, problems = timing_batch.prepare_batch(path, units, aligned, draft)
    return timing.overrides(rows), problems


def timing_blocks(
    lib: Library, song_id: str, *, allow_unplaceable: bool = False, check_notes: bool = True
) -> list[TimingBlock]:
    with lib.lock:
        song = lib.read(song_id)
        units, aligned = timing_alignment(lib, song, check_notes=check_notes)
        rows = timing.blocks(
            units,
            aligned,
            lib.folder(song_id) / "char_timing.json",
            allow_unplaceable=allow_unplaceable,
        )
        return _decorate_timing_blocks(lib, song_id, rows)


def _decorate_timing_blocks(lib: Library, song_id: str, rows: list[TimingRow]) -> list[TimingBlock]:
    try:
        raw = json.loads((lib.folder(song_id) / "alignment.json").read_text(encoding="utf-8"))
        report = raw.get("report", {}) if isinstance(raw, dict) else {}
        if not isinstance(report, dict):
            report = {}
    except (OSError, ValueError):
        report = {}
    failed = report.get("failed_blocks", [])
    suspects = report.get("suspects", [])
    suspect_numbers = (
        {item.get("block") for item in suspects if isinstance(item, dict)}
        if isinstance(suspects, list)
        else set()
    )
    headers = cache.stem_headers(lib.folder(song_id) / "stems")
    duration = headers[0][0][1] / audio.SAMPLE_RATE if headers and headers[0][0][1] > 0 else None
    blocks: list[TimingBlock] = []
    for index, row in enumerate(rows):
        number = index + 1
        issue: Literal["failed", "suspect"] | None = (
            "failed"
            if isinstance(failed, list) and number in failed
            else "suspect"
            if number in suspect_numbers
            else None
        )
        # 자막은 위·아래 두 자리를 번갈아 쓰므로 충돌하는 것은 같은 자리 줄(±2)뿐이다.
        # 바로 앞뒤 줄이 겹치면 한 자리만 쓰는 「가사 판」에서 앞 줄이 일찍 사라질 뿐이다.
        # 최종 검증은 place_blocks가 한다.
        allowed_start = (
            rows[index - 2]["chars"][-1]["end"] if index >= 2 and rows[index - 2]["chars"] else 0.0
        )
        allowed_end = (
            rows[index + 2]["chars"][0]["start"]
            if index + 2 < len(rows) and rows[index + 2]["chars"]
            else duration
            if duration is not None
            else max(row["hide"], row["chars"][-1]["end"] if row["chars"] else 0.0)
        )
        blocks.append(
            {
                **row,
                "issue": issue,
                "resolved": issue is not None and row["modified"],
                "allowed_start": allowed_start,
                "allowed_end": allowed_end,
            }
        )
    return blocks


def save_timing_blocks(
    lib: Library, song_id: str, updates: list[TimingUpdate]
) -> tuple[list[TimingBlock], list[TimingProblem]]:
    with lib.lock:
        units, aligned = timing_alignment(lib, lib.read(song_id))
        path = lib.folder(song_id) / "char_timing.json"
        data, rows, problems = timing_batch.prepare_batch(path, units, aligned, updates)
        if any(problem["level"] == "error" for problem in problems):
            return [], problems
        # 응답에 필요한 모든 조회를 파일 교체 전에 끝내 원자성을 유지한다.
        blocks = _decorate_timing_blocks(lib, song_id, rows)
        timing._write(path, data, timing.count_texts([unit.text for unit in units]))
        return blocks, problems
