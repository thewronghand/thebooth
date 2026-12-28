"""정렬 결과에서 늘어진 끝을 자르고 떨어진 음절을 붙인다."""

from __future__ import annotations

import math
from dataclasses import replace
from typing import TypedDict

import numpy as np
import numpy.typing as npt

from thebooth.align import Alignment, Word

SAMPLE_RATE = 16000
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
# 틈의 소리 비율은 alignment_report.review_blocks와 같은 기준(보컬 95백분위의 10%)으로 잰다.
MIN_ATTACH_WORDS = 3
HEAD_GAP = 0.4
HEAD_CHARS = 2
HEAD_PROBABILITY = 0.9
TAIL_GAP = 1.0
TAIL_PROBABILITY = 0.5
GAP_VOICED = 0.45
HEAD_LENGTH = (0.1, 0.5)
TAIL_LENGTH = (0.3, 1.0)
# 보컬이 있다고 보는 세기: 보컬 95백분위 대비 비율
QUIET_RATIO = 0.1


class Trim(TypedDict):
    """끝을 당긴 줄과 당기기 전후의 끝 시각."""

    line: int
    before: float
    after: float


def envelope_of(mono: npt.NDArray[np.float32]) -> npt.NDArray[np.float64]:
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
) -> tuple[Alignment, list[Trim]]:
    """보컬이 끊긴 뒤까지 늘어진 단어의 끝을 끊긴 지점으로 당긴다.

    stable-ts는 줄의 마지막 음절을 다음 줄 직전까지 늘이는 일이 잦아 간주 내내 자막이 남는다.
    시작 시각과 단어 순서는 그대로 두고 끝만 줄이므로 다시 적용해도 결과가 같다.
    """
    envelope = envelope_of(mono16)
    trims: list[Trim] = []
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


def voice_level(envelope: npt.NDArray[np.float64]) -> float:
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
) -> tuple[Alignment, list[Trim]]:
    """쉼 건너편에 홀로 떨어진 줄의 첫·마지막 단어를 나머지 단어 옆으로 붙인다.

    stable-ts는 줄 앞뒤 쉼에서 첫 음절을 앞 줄 끝에, 마지막 음절을 다음 줄 앞에 두는 일이 잦다.
    안쪽으로만 옮기므로 이웃 줄과 겹치지 않고, 다시 적용해도 결과가 같다.
    끝을 옮긴 줄은 trim_tails와 같은 모양으로 돌려준다.
    """
    envelope = envelope_of(mono16)
    level = voice_level(envelope)
    if level <= 0:
        return alignment, []
    moved: list[Trim] = []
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


def tidy(alignment: Alignment, mono16: npt.NDArray[np.float32]) -> tuple[Alignment, list[Trim]]:
    """늘어진 끝을 자르고 떨어진 음절을 붙인다. 다시 적용해도 결과가 같다.

    늘어진 단어가 쉼을 덮고 있으면 틈이 보이지 않으므로 자르기가 먼저다.
    """
    trimmed, trims = trim_tails(alignment, mono16)
    attached, moved = attach_edges(trimmed, mono16)
    return attached, trims + moved
