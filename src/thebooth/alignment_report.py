"""가사 내용을 보관하지 않는 정렬 결과 분석과 안내."""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field, replace
from typing import Any

import numpy as np
import numpy.typing as npt

from thebooth import align
from thebooth.align import Alignment, Word
from thebooth.lyrics import LyricUnit

# _trim_trailing_silence와 같은 0.5초 RMS 창과 최대 RMS의 1%를 사용한다.
SAMPLE_RATE = 16000
MIN_SILENCE = 5.0
SILENCE_MARGIN = 0.5
MIN_SILENCE_OVERLAP = 1.0
SHORT_WORD = 0.02
TAIL_EPSILON = 0.05

# 늘어진 음절 끝 자르기: 0.05초 RMS 창으로 단어 첫 0.4초의 세기를 기준 삼아,
# 그 15%(약 -16dB) 아래가 0.3초 이어지는 곳을 노래가 끝난 지점으로 본다.
ENVELOPE_HOP = 800
LONG_WORD = 1.0
HEAD = 0.4
MIN_KEEP = 0.3
TAIL_RATIO = 0.15
TAIL_HOLD = 0.3
TAIL_KEEP = 0.1
MIN_TRIM = 0.3
# 떨어진 음절 붙이기: 줄의 첫·마지막 단어가 노래하지 않는 틈을 사이에 두고 이웃과 떨어진 경우.
# 틈의 소리 비율은 review_blocks와 같은 기준(보컬 95백분위의 10%)으로 잰다.
MIN_ATTACH_WORDS = 3
HEAD_GAP = 0.4
HEAD_CHARS = 2
HEAD_PROBABILITY = 0.9
TAIL_GAP = 1.0
TAIL_PROBABILITY = 0.5
GAP_VOICED = 0.45
HEAD_LENGTH = (0.1, 0.5)
TAIL_LENGTH = (0.3, 1.0)
# 확인 권장: 자동으로 3초 넘게 잘린 블록, 보컬이 거의 없는 자리에 놓인 블록.
STRETCH_FLAG = 3.0
QUIET_RATIO = 0.1
QUIET_SHARE = 0.25
QUIET_MIN_SPAN = 0.5


@dataclass
class AlignmentReport:
    block_count: int
    line_count: int
    # 사용자에게 보이는 1부터의 번호. 앱의 short 판정에선 failed_lines에 없는 블록도 들어간다.
    failed_blocks: list[int] = field(default_factory=list)
    failed_lines: list[int] = field(default_factory=list)  # 정렬 입력 인덱스, 0부터
    groups: list[dict[str, Any]] = field(default_factory=list)
    suspects: list[dict[str, Any]] = field(default_factory=list)
    short_words: int = 0
    word_count: int = 0
    short_blocks: list[int] = field(default_factory=list)
    short_line_numbers: list[int] = field(default_factory=list)
    cramped_blocks: list[int] = field(default_factory=list)
    blocks: list[dict[str, Any]] = field(default_factory=list)
    warning_counts: dict[str, int] = field(default_factory=dict)
    result: str = "success"
    kind: str = "success"
    message: str = "가사 정렬이 완료되었습니다."
    suggestions: list[str] = field(default_factory=list)
    restarts: list[dict[str, Any]] = field(default_factory=list)
    log_path: str | None = None

    def detail(self) -> dict[str, Any]:
        result = asdict(self)
        result["reason"] = result["kind"]
        result["kind"] = "alignment"
        return result


class AlignmentFailed(ValueError):
    def __init__(self, report: AlignmentReport) -> None:
        self.report = report
        super().__init__("\n".join([report.message, *report.suggestions]))


def format_time(seconds: float) -> str:
    value = max(0, int(seconds))
    hours, rest = divmod(value, 3600)
    minutes, secs = divmod(rest, 60)
    return (f"{hours}시간 " if hours else "") + f"{minutes}분 {secs:02d}초"


def _silences(mono: npt.NDArray[np.float32]) -> list[tuple[float, float]]:
    count = len(mono) // align._SILENCE_WINDOW
    if count == 0:
        return []
    windows = mono[: count * align._SILENCE_WINDOW].reshape(count, align._SILENCE_WINDOW)
    rms = np.sqrt(np.mean(np.square(windows, dtype=np.float64), axis=1))
    loud = rms > rms.max(initial=0.0) * align._SILENCE_RATIO
    indices = np.flatnonzero(loud)
    if len(indices) < 2:
        return []
    result: list[tuple[float, float]] = []
    start: int | None = None
    for index in range(int(indices[0]), int(indices[-1]) + 1):
        if not loud[index] and start is None:
            start = index
        elif loud[index] and start is not None:
            left = start * align._SILENCE_WINDOW / SAMPLE_RATE
            right = index * align._SILENCE_WINDOW / SAMPLE_RATE
            if right - left >= MIN_SILENCE:
                result.append((left, right))
            start = None
    return result


def _envelope(mono: npt.NDArray[np.float32]) -> npt.NDArray[np.float64]:
    count = len(mono) // ENVELOPE_HOP
    if count == 0:
        return np.zeros(0, dtype=np.float64)
    windows = mono[: count * ENVELOPE_HOP].reshape(count, ENVELOPE_HOP)
    return np.sqrt(np.mean(np.square(windows, dtype=np.float64), axis=1))


def _tail_end(envelope: npt.NDArray[np.float64], word: Word) -> float | None:
    """단어 뒤쪽에서 보컬이 끊긴 시각. 끊긴 곳이 없으면 None."""
    hop = ENVELOPE_HOP / SAMPLE_RATE
    first = int(word.start / hop)
    last = min(math.ceil(word.end / hop), len(envelope))
    head = envelope[first : min(first + math.ceil(HEAD / hop), last)]
    if len(head) == 0:
        return None
    limit = float(head.max()) * TAIL_RATIO
    if limit <= 0:
        return None
    hold = math.ceil(TAIL_HOLD / hop)
    quiet = envelope[:last] < limit
    for index in range(first + math.ceil(MIN_KEEP / hop), last - hold + 1):
        if quiet[index : index + hold].all():
            return index * hop + TAIL_KEEP
    return None


def trim_tails(
    alignment: Alignment, mono16: npt.NDArray[np.float32]
) -> tuple[Alignment, list[dict[str, Any]]]:
    """보컬이 끊긴 뒤까지 늘어진 단어의 끝을 끊긴 지점으로 당긴다.

    stable-ts는 줄의 마지막 음절을 다음 줄 직전까지 늘이는 일이 잦아 간주 내내 자막이 남는다.
    시작 시각과 단어 순서는 그대로 두고 끝만 줄이므로 다시 적용해도 결과가 같다.
    """
    envelope = _envelope(mono16)
    trims: list[dict[str, Any]] = []
    result: Alignment = []
    for line_index, words in enumerate(alignment):
        row: list[Word] = []
        for word in words:
            end = _tail_end(envelope, word) if word.end - word.start > LONG_WORD else None
            if end is not None and word.end - end >= MIN_TRIM:
                trims.append({"line": line_index, "before": word.end, "after": end})
                word = replace(word, end=end)
            row.append(word)
        result.append(row)
    return result, trims


def _voice_level(envelope: npt.NDArray[np.float64]) -> float:
    voiced = envelope[envelope > 0]
    return float(np.percentile(voiced, 95)) * QUIET_RATIO if len(voiced) else 0.0


def _voiced_share(
    envelope: npt.NDArray[np.float64], level: float, start: float, end: float
) -> float:
    hop = ENVELOPE_HOP / SAMPLE_RATE
    window = envelope[int(start / hop) : math.ceil(end / hop)]
    return float(np.mean(window > level)) if len(window) else 0.0


def attach_edges(
    alignment: Alignment, mono16: npt.NDArray[np.float32]
) -> tuple[Alignment, list[dict[str, Any]]]:
    """쉼 건너편에 홀로 떨어진 줄의 첫·마지막 단어를 나머지 단어 옆으로 붙인다.

    stable-ts는 줄 앞뒤 쉼에서 첫 음절을 앞 줄 끝에, 마지막 음절을 다음 줄 앞에 두는 일이 잦다.
    안쪽으로만 옮기므로 이웃 줄과 겹치지 않고, 다시 적용해도 결과가 같다.
    끝을 옮긴 줄은 trim_tails와 같은 모양으로 돌려준다.
    """
    envelope = _envelope(mono16)
    level = _voice_level(envelope)
    if level <= 0:
        return alignment, []
    moved: list[dict[str, Any]] = []
    result: Alignment = []
    for line_index, words in enumerate(alignment):
        row = list(words)
        if len(row) >= MIN_ATTACH_WORDS:
            head, second = row[0], row[1]
            if (
                second.start - head.end >= HEAD_GAP
                and len(head.text.strip()) <= HEAD_CHARS
                and head.probability < HEAD_PROBABILITY
                and _voiced_share(envelope, level, head.end, second.start) < GAP_VOICED
            ):
                length = min(max(head.end - head.start, HEAD_LENGTH[0]), HEAD_LENGTH[1])
                row[0] = replace(head, start=max(second.start - length, head.end), end=second.start)
            before, tail = row[-2], row[-1]
            if (
                tail.start - before.end >= TAIL_GAP
                and tail.probability < TAIL_PROBABILITY
                and _voiced_share(envelope, level, before.end, tail.start) < GAP_VOICED
            ):
                length = min(max(tail.end - tail.start, TAIL_LENGTH[0]), TAIL_LENGTH[1])
                row[-1] = replace(tail, start=before.end, end=before.end + length)
                moved.append({"line": line_index, "before": tail.end, "after": row[-1].end})
        result.append(row)
    return result, moved


def tidy(
    alignment: Alignment, mono16: npt.NDArray[np.float32]
) -> tuple[Alignment, list[dict[str, Any]]]:
    """늘어진 끝을 자르고 떨어진 음절을 붙인다. 다시 적용해도 결과가 같다.

    늘어진 단어가 쉼을 덮고 있으면 틈이 보이지 않으므로 자르기가 먼저다.
    """
    trimmed, trims = trim_tails(alignment, mono16)
    attached, moved = attach_edges(trimmed, mono16)
    return attached, trims + moved


def review_blocks(
    report: AlignmentReport,
    alignment: Alignment,
    units: list[LyricUnit],
    mono16: npt.NDArray[np.float32],
    trims: list[dict[str, Any]],
) -> None:
    """자동으로 크게 잘렸거나 보컬이 거의 없는 자리에 놓인 블록을 확인 권장으로 표시한다."""
    flagged = set(report.failed_blocks) | {int(item["block"]) for item in report.suspects}
    cut: dict[int, float] = {}
    for item in trims:
        cut[int(item["line"])] = cut.get(int(item["line"]), 0.0) + item["before"] - item["after"]
    envelope = _envelope(mono16)
    hop = ENVELOPE_HOP / SAMPLE_RATE
    level = _voice_level(envelope)
    added: list[dict[str, Any]] = []
    for index, unit in enumerate(units):
        number = index + 1
        if number in flagged:
            continue
        removed = sum(cut.get(line, 0.0) for line in unit.line_indices)
        if removed >= STRETCH_FLAG:
            added.append({"block": number, "reason": "stretched", "trimmed": round(removed, 3)})
            continue
        words = [w for line in unit.line_indices for w in alignment[line] if w.end > w.start]
        if not words or level <= 0:
            continue
        first = int(min(w.start for w in words) / hop)
        last = min(math.ceil(max(w.end for w in words) / hop), len(envelope))
        if (last - first) * hop < QUIET_MIN_SPAN:
            continue
        share = float(np.mean(envelope[first:last] > level))
        if share < QUIET_SHARE:
            added.append({"block": number, "reason": "quiet", "voiced": round(share, 3)})
    for item in added:
        report.suspects.append(item)
        report.blocks[int(item["block"]) - 1]["status"] = "suspect"
    report.suspects.sort(key=lambda item: int(item["block"]))


def _range(numbers: list[int]) -> str:
    if len(numbers) == 1:
        return f"{numbers[0]}번째 줄"
    return f"{numbers[0]}~{numbers[-1]}번째 줄"


def _ranges(numbers: list[int]) -> str:
    rows: list[list[int]] = []
    for number in sorted(set(numbers)):
        if rows and number == rows[-1][-1] + 1:
            rows[-1].append(number)
        else:
            rows.append([number])
    return ", ".join(_range(row) for row in rows)


def _file_lines(numbers: list[int]) -> str:
    ranges: list[list[int]] = []
    for number in sorted(set(numbers)):
        if ranges and number == ranges[-1][-1] + 1:
            ranges[-1].append(number)
        else:
            ranges.append([number])
    if not ranges:
        return ""
    extra = f" 외 {len(ranges) - 3}곳" if len(ranges) > 3 else ""
    return f"(가사 파일 {', '.join(_range(row) for row in ranges[:3])}{extra})"


def _describe(report: AlignmentReport, *, cli: bool) -> None:
    if report.kind == "short":
        rows = _ranges(report.short_blocks[:10])
        if len(report.short_blocks) > 10:
            rows += f" 외 {len(report.short_blocks) - 10}줄"
        file_lines = _file_lines(report.short_line_numbers) if cli else ""
        head = "짧게 뭉개진 줄이 많습니다" if report.result == "partial" else "가사 정렬 실패"
        report.message = (
            f"{head}: 20ms 미만 단어 {report.short_words}/{report.word_count}개. "
            f"짧게 잡힌 줄: {rows}{file_lines}. 가사 파일이 노래와 맞는지 확인하세요."
        )
    elif report.kind == "many":
        numbers = [number for group in report.groups for number in group["line_numbers"]]
        file_lines = _file_lines(numbers) if cli else ""
        report.message = (
            f"가사가 노래와 맞지 않는 것 같습니다. 전체 {report.block_count}줄 중 "
            f"{len(report.failed_blocks)}줄{file_lines}을 맞추지 못했습니다."
        )
    elif report.kind == "partial":
        pieces = []
        for group in report.groups[:3]:
            when = format_time(group["after"])
            place = f"{when} 이후로" if group["tail"] else f"{when} 근처에서"
            count = f"{len(group['blocks'])}줄"
            if cli:
                count += f", 가사 파일 {_ranges(group['line_numbers'])}"
            piece = f"{_range(group['blocks'])}({count})을 곡의 {place}"
            pieces.append(piece)
        more = f" 외 {len(report.groups) - 3}곳" if len(report.groups) > 3 else ""
        intro = (
            "가사 정렬이 끝까지 되지 않았습니다."
            if any(g["tail"] for g in report.groups)
            else "가사 정렬이 일부 되지 않았습니다."
        )
        report.message = (
            f"{intro} 전체 {report.block_count}줄 중 "
            + ", ".join(pieces)
            + more
            + " 맞추지 못했습니다."
        )
    if report.kind in {"partial", "many", "short", "invalid"}:
        report.suggestions = [
            "부르지 않는 줄(반복 표시·설명·크레딧)을 지워 보세요.",
            "해당 줄부터 가사 순서와 빠진 내용이 없는지 확인하세요.",
            "보컬이 작거나 묻힌 구간이면 만들기 설정에서 분리 모델을 바꿔 다시 만들어 보세요.",
        ]
        if report.result == "partial" and not cli:
            report.suggestions.append("타이밍 단계에서 해당 줄의 위치를 직접 정하세요.")
    if report.cramped_blocks:
        report.message += (
            f" 임시 타이밍 공간이 부족한 줄: {', '.join(map(str, report.cramped_blocks))}번째 줄."
        )


def collapsed_lines(alignment: Alignment) -> list[int]:
    """단어의 절반 이상이 길이 0으로 뭉개진 줄의 인덱스."""
    return [
        index
        for index, words in enumerate(alignment)
        if sum(word.end <= word.start for word in words) * 2 >= len(words)
    ]


def analyze(
    alignment: Alignment,
    units: list[LyricUnit],
    mono16: npt.NDArray[np.float32],
    *,
    cli: bool = False,
) -> AlignmentReport:
    report = AlignmentReport(len(units), len(alignment))
    # stable-ts는 끝까지 못 맞춘 단어를 정렬 오디오 끝 시각에 길이 0으로 남긴다.
    # 곡 중간의 길이 0 단어는 경고 없이 생기고 기존에도 펴서 써 왔으므로 실패로 치지 않는다.
    last = len(mono16) / SAMPLE_RATE

    def zero(word: Word) -> bool:
        return word.end - word.start <= 0

    def tail_zero(word: Word) -> bool:
        return zero(word) and abs(word.start - last) <= TAIL_EPSILON

    report.failed_lines = [
        index
        for index, words in enumerate(alignment)
        if not words
        or all(zero(w) for w in words)
        or sum(tail_zero(w) for w in words) * 2 >= len(words)
    ]
    unstable_lines = {
        index
        for index, words in enumerate(alignment)
        if index not in report.failed_lines and sum(zero(w) for w in words) * 2 >= len(words)
    }
    failed = set(report.failed_lines)
    report.failed_blocks = [
        i + 1 for i, unit in enumerate(units) if any(n in failed for n in unit.line_indices)
    ]
    mostly_short: list[int] = []
    for index, unit in enumerate(units):
        words = [word for line in unit.line_indices for word in alignment[line]]
        report.blocks.append(
            {
                "number": index + 1,
                "start": min((w.start for w in words), default=0.0),
                "end": max((w.end for w in words), default=0.0),
                "status": "failed" if index + 1 in report.failed_blocks else "success",
            }
        )
        short = [
            w
            for line in unit.line_indices
            if line not in failed
            for w in alignment[line]
            if w.end - w.start < SHORT_WORD - 1e-9
        ]
        counted = sum(len(alignment[line]) for line in unit.line_indices if line not in failed)
        report.short_words += len(short)
        report.word_count += counted
        if short and len(short) * 2 >= counted:
            mostly_short.append(index + 1)
        if short:
            report.short_blocks.append(index + 1)
            report.short_line_numbers.extend(
                number
                for line, number in zip(unit.line_indices, unit.line_numbers, strict=True)
                if line not in failed
                and any(w.end - w.start < SHORT_WORD - 1e-9 for w in alignment[line])
            )
    for number in report.failed_blocks:
        if report.groups and report.groups[-1]["blocks"][-1] == number - 1:
            report.groups[-1]["blocks"].append(number)
        else:
            report.groups.append({"blocks": [number]})
    for group in report.groups:
        selected = [units[n - 1] for n in group["blocks"]]
        failed_here = [line for unit in selected for line in unit.line_indices if line in failed]
        first = min(failed_here)
        previous = [
            word.end
            for i, line in enumerate(alignment[:first])
            if i not in failed
            for word in line
            if word.end > word.start
        ]
        group.update(
            after=previous[-1] if previous else 0.0,
            tail=group["blocks"][-1] == len(units),
            line_indices=failed_here,
            line_numbers=[
                number
                for unit in selected
                for line, number in zip(unit.line_indices, unit.line_numbers, strict=True)
                if line in failed
            ],
        )
    for left, right in _silences(mono16):
        candidates: set[int] = set()
        for block in report.blocks:
            if (
                min(block["end"], right - SILENCE_MARGIN)
                - max(block["start"], left + SILENCE_MARGIN)
                > MIN_SILENCE_OVERLAP
            ):
                candidates.add(block["number"])
        before = [
            b
            for b in report.blocks
            if b["number"] not in report.failed_blocks and b["start"] < left
        ]
        after = [
            b
            for b in report.blocks
            if b["number"] not in report.failed_blocks and b["start"] >= right
        ]
        if before:
            candidates.add(max(before, key=lambda b: b["start"])["number"])
        if after:
            candidates.add(min(after, key=lambda b: b["start"])["number"])
        for number in sorted(candidates - set(report.failed_blocks)):
            if number in {item["block"] for item in report.suspects}:
                continue
            report.suspects.append(
                {"block": number, "reason": "silence", "silence_start": left, "silence_end": right}
            )
            report.blocks[number - 1]["status"] = "suspect"
    flagged = set(report.failed_blocks) | {item["block"] for item in report.suspects}
    for index, unit in enumerate(units):
        if index + 1 not in flagged and any(line in unstable_lines for line in unit.line_indices):
            report.suspects.append({"block": index + 1, "reason": "unstable"})
            report.blocks[index]["status"] = "suspect"
    report.suspects.sort(key=lambda item: int(item["block"]))
    anchored = len(report.failed_lines) < len(alignment)
    if report.failed_blocks and len(report.failed_blocks) * 2 > len(units):
        report.result, report.kind = ("failure" if cli or not anchored else "partial"), "many"
    elif report.word_count and report.short_words * 10 > report.word_count:
        report.result, report.kind = ("failure" if cli else "partial"), "short"
        if not cli:
            _flag_short(report, mostly_short)
    elif report.failed_blocks:
        report.result, report.kind = ("failure" if cli else "partial"), "partial"
    _describe(report, cli=cli)
    return report


def _flag_short(report: AlignmentReport, mostly_short: list[int]) -> None:
    """앱에서는 단어 절반 이상이 짧게 뭉개진 블록을 자리는 둔 채 손으로 맞출 줄로 남긴다."""
    for number in mostly_short:
        report.blocks[number - 1]["status"] = "failed"
    report.failed_blocks = sorted({*report.failed_blocks, *mostly_short})
    report.suspects = [
        item for item in report.suspects if item["block"] not in report.failed_blocks
    ]


def place_failed(
    alignment: Alignment, units: list[LyricUnit], report: AlignmentReport, duration: float
) -> Alignment:
    """실패 입력 줄만 성공한 이웃 사이에 글자 수 비율로 배치한다."""
    failed = set(report.failed_lines)
    result = [list(line) for line in alignment]
    # 실패 줄의 일부 단어만 남거나 단어 목록이 비었어도 원문 전체를 임시 배치한다.
    for unit in units:
        for line, text in zip(unit.line_indices, unit.line_texts, strict=True):
            if line in failed:
                result[line] = [Word(text, 0.0, 0.0, 0.0)]
    index = 0
    while index < len(result):
        if index not in failed:
            index += 1
            continue
        start = index
        while index < len(result) and index in failed:
            index += 1
        end = index
        left = next(
            (w.end for line in reversed(result[:start]) for w in reversed(line) if w.end > w.start),
            0.0,
        )
        right = next((w.start for line in result[end:] for w in line if w.end > w.start), duration)
        right = max(left, right)
        chars = sum(
            sum(not c.isspace() for c in w.text) for line in result[start:end] for w in line
        )
        cursor = 0
        for line_index in range(start, end):
            placed: list[Word] = []
            for word in result[line_index]:
                count = sum(not c.isspace() for c in word.text)
                a = left + (right - left) * cursor / max(chars, 1)
                cursor += count
                b = left + (right - left) * cursor / max(chars, 1)
                placed.append(Word(word.text, a, b, word.probability))
            result[line_index] = placed
        if chars and (right - left) / chars < SHORT_WORD - 1e-9:
            for number, unit in enumerate(units, 1):
                if any(start <= line < end for line in unit.line_indices):
                    report.cramped_blocks.append(number)
    _describe(report, cli=False)
    return result
