"""곡의 글자 타이밍 수정과 보컬 파형 미리보기."""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import tempfile
import wave
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np

from thebooth import audio, subtitles
from thebooth.align import Alignment
from thebooth.lyrics import LyricUnit

MIN_CHAR = 0.02


def text_key(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


# 저장된 수정본이 새 자동 표시 범위에서 이만큼 넘게 벗어나면 다른 블록 것으로 보고 버린다
WINDOW_SLACK = 1.0


def _load(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if data.get("version") in (1, 2) and isinstance(data.get("blocks"), dict):
            return data  # type: ignore[no-any-return]
    except (OSError, ValueError, AttributeError):
        pass
    return {}


def _read(path: Path) -> dict[str, list[dict[str, Any]]]:
    return _load(path).get("blocks", {})  # type: ignore[no-any-return]


def _counts(texts: list[str]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for text in texts:
        key = text_key(text)
        counts[key] = counts.get(key, 0) + 1
    return counts


def _write(path: Path, blocks: dict[str, Any], counts: dict[str, int]) -> None:
    from thebooth.library import _write_json

    _write_json(
        path,
        json.dumps(
            {"version": 2, "blocks": blocks, "counts": counts}, ensure_ascii=False, allow_nan=False
        ),
    )


def validate(chars: list[list[float]], count: int, start: float, end: float) -> None:
    if len(chars) != count:
        raise ValueError("글자 타이밍 개수가 맞지 않습니다.")
    previous = start
    for number, pair in enumerate(chars, 1):
        if (
            not isinstance(pair, list)
            or len(pair) != 2
            or any(type(value) not in (int, float) or not math.isfinite(value) for value in pair)
        ):
            raise ValueError(f"{number}번째 글자의 타이밍이 올바르지 않습니다.")
        left, right = pair
        if left < previous - 1e-9 or right - left < MIN_CHAR - 1e-9 or right > end + 1e-9:
            raise ValueError(
                f"{number}번째 글자: 타이밍은 표시 범위 안에서 겹치지 않고 20ms 이상이어야 합니다."
            )
        previous = right


def _normalized(times: list[list[float]], start: float) -> list[list[float]]:
    """자동 정렬값은 단어 시간을 글자 수로 나눠 0·초단기 글자가 생길 수 있어 편집 가능하게 편다."""
    result: list[list[float]] = []
    previous = start
    for left, right in times:
        left = max(left, previous)
        right = max(right, left + MIN_CHAR)
        result.append([left, right])
        previous = right
    return result


def blocks(
    units: list[LyricUnit],
    alignment: Alignment,
    path: Path,
    *,
    allow_unplaceable: bool = False,
) -> list[dict[str, Any]]:
    return _blocks(units, alignment, _read(path), allow_unplaceable=allow_unplaceable)


def _inspection_blocks(
    units: list[LyricUnit],
    alignment: Alignment,
    span_overrides: dict[int, list[tuple[float, float]]],
) -> list[subtitles._Block]:
    try:
        return subtitles._blocks(units, alignment, span_overrides)
    except ValueError as exc:
        if "표시 시간을 배치할 수 없습니다" not in str(exc):
            raise
    # 배치가 불가능해도 편집기는 원래 글자를 보여 수정할 수 있어야 한다.
    # 출력과 저장 검증은 여전히 subtitles._blocks의 예외를 사용한다.
    result: list[subtitles._Block] = []
    for index, unit in enumerate(units):
        override = {0: span_overrides[index]} if index in span_overrides else None
        block = subtitles._blocks([unit], alignment, override)[0]
        if index >= 2:
            previous = result[index - 2]
            start = block.chars[0][1]
            block.show = max(block.show, previous.hide)
            if start - block.show < 0.2:
                previous.hide = min(previous.hide, max(previous.chars[-1][2], start - 0.2))
                block.show = previous.hide
        result.append(block)
    return result


def _blocks(
    units: list[LyricUnit],
    alignment: Alignment,
    stored: dict[str, list[dict[str, Any]]],
    *,
    allow_unplaceable: bool = False,
) -> list[dict[str, Any]]:
    # 수동 구간을 먼저 적용해야 표시 범위와 앞앞 블록 보정도 새 위치를 기준으로 계산된다.
    span_overrides: dict[int, list[tuple[float, float]]] = {}
    span_occurrences: dict[str, int] = {}
    for index, unit in enumerate(units):
        key = text_key(unit.text)
        occurrence = span_occurrences.get(key, 0)
        span_occurrences[key] = occurrence + 1
        entries = stored.get(key, [])
        entry = (
            next(
                (
                    item
                    for item in entries
                    if isinstance(item, dict) and item.get("occurrence") == occurrence
                ),
                None,
            )
            if isinstance(entries, list)
            else None
        )
        span = entry.get("span") if entry else None
        count = sum(not char.isspace() for char in unit.text)
        if (
            entry is not None
            and isinstance(span, list)
            and len(span) == 2
            and count
            and all(type(value) in (int, float) and math.isfinite(value) for value in span)
            and 0 <= span[0] < span[1]
            and span[1] - span[0] >= count * MIN_CHAR - 1e-9
        ):
            saved = entry.get("chars")
            try:
                if not isinstance(saved, list):
                    raise ValueError
                validate(saved, count, span[0] - WINDOW_SLACK, span[1] + WINDOW_SLACK)
                span_overrides[index] = [(pair[0], pair[1]) for pair in saved]
            except (ValueError, TypeError):
                span_overrides[index] = [
                    (
                        span[0] + (span[1] - span[0]) * i / count,
                        span[0] + (span[1] - span[0]) * (i + 1) / count,
                    )
                    for i in range(count)
                ]
    auto = (
        _inspection_blocks(units, alignment, span_overrides)
        if allow_unplaceable
        else subtitles._blocks(units, alignment, span_overrides)
    )
    occurrences: dict[str, int] = {}
    result: list[dict[str, Any]] = []
    for index, (unit, block) in enumerate(zip(units, auto, strict=True)):
        key = text_key(unit.text)
        occurrence = occurrences.get(key, 0)
        occurrences[key] = occurrence + 1
        editable = [(char, start, end) for char, start, end in block.chars if not char.isspace()]
        entries = stored.get(key, [])
        entry = (
            next(
                (
                    item
                    for item in entries
                    if isinstance(item, dict) and item.get("occurrence") == occurrence
                ),
                None,
            )
            if isinstance(entries, list)
            else None
        )
        saved = entry.get("chars") if entry else None
        try:
            if not isinstance(saved, list):
                raise ValueError
            validate(saved, len(editable), 0.0, math.inf)
            # 같은 텍스트 블록이 지워지거나 끼워져 순번이 밀리면 엉뚱한 블록의 수정본이 걸린다
            if saved and (
                saved[0][0] < block.show - WINDOW_SLACK or saved[-1][1] > block.hide + WINDOW_SLACK
            ):
                raise ValueError
        except (ValueError, TypeError):
            saved = None
        original = [[start, end] for _, start, end in editable]
        times = saved if saved is not None else _normalized(original, 0.0)
        if saved is None and times and times[-1][1] > block.hide:
            # 자동 글자를 펼칠 때 다음 자막에 침범하지 않도록 가능한 만큼 앞쪽으로 옮긴다.
            shift = min(times[-1][1] - block.hide, times[0][0])
            times = [[left - shift, right - shift] for left, right in times]
        show = min(block.show, times[0][0]) if times else block.show
        hide = max(block.hide, times[-1][1]) if times else block.hide
        result.append(
            {
                "index": index,
                "key": key,
                "occurrence": occurrence,
                "text": unit.text,
                "show": show,
                "hide": hide,
                "modified": saved is not None or index in span_overrides,
                "span": entry.get("span") if index in span_overrides and entry else None,
                "chars": [
                    {"text": char, "start": pair[0], "end": pair[1]}
                    for (char, _, _), pair in zip(editable, times, strict=True)
                ],
            }
        )

    # 편집되지 않은 이웃은 실제 출력의 자동 시각을 기준으로 검사한다.
    def effective_end(number: int) -> float:
        other = result[number]
        return (
            float(other["chars"][-1]["end"])
            if other["modified"] and other["chars"]
            else auto[number].chars[-1][2]
        )

    for index, row in enumerate(result):
        chars = row["chars"]
        if row["modified"] or not chars:
            continue
        lower = effective_end(index - 2) if index >= 2 else 0.0
        upper = effective_end(index + 2) if index + 2 < len(result) else math.inf
        end = chars[-1]["end"]
        if end > upper:
            shift = min(end - upper, chars[0]["start"], max(end - lower, 0.0))
        elif end < lower:
            shift = -min(lower - end, max(upper - end, 0.0))
        else:
            shift = 0.0
        for char in chars:
            char["start"] -= shift
            char["end"] -= shift
        row["show"] = min(row["show"], chars[0]["start"])
        row["hide"] = max(row["hide"], chars[-1]["end"])
        if chars[-1]["end"] > upper + 1e-9 or chars[-1]["end"] < lower - 1e-9:
            row["save_issue"] = (
                "이 줄을 저장할 공간이 부족합니다. 앞뒤 줄의 위치를 먼저 조정해 주세요."
            )
    for unit, row in zip(units, result, strict=True):
        # 편집용 자동 글자는 최소 길이로 펴지만 출력에는 원래 정렬값이 쓰인다.
        automatic = subtitles._characters(unit, alignment)
        row["auto_start"], row["auto_end"] = automatic[0][1], automatic[-1][2]
        if row["modified"] and row["chars"]:
            # _blocks는 맨 앞 공백의 시작에는 원래 정렬 시각을 남긴다.
            row["output_start"] = (
                automatic[0][1] if automatic[0][0].isspace() else row["chars"][0]["start"]
            )
            row["output_end"] = row["chars"][-1]["end"]
        else:
            row["output_start"], row["output_end"] = row["auto_start"], row["auto_end"]
    return result


def save(
    path: Path,
    block: dict[str, Any],
    chars: list[list[float]] | None,
    texts: list[str],
    *,
    units: list[LyricUnit],
    alignment: Alignment,
    span: list[float] | None = None,
    lower: float = 0.0,
    upper: float = math.inf,
) -> None:
    counts = _counts(texts)
    data = {key: value for key, value in _read(path).items() if key in counts}
    key, occurrence = block["key"], block["occurrence"]
    existing = data.get(key, [])
    entries = (
        [
            item
            for item in existing
            if isinstance(item, dict) and item.get("occurrence") != occurrence
        ]
        if isinstance(existing, list)
        else []
    )
    if span is not None:
        if (
            len(span) != 2
            or any(type(value) not in (int, float) or not math.isfinite(value) for value in span)
            or span[0] < lower - 1e-9
            or span[1] > upper + 1e-9
            or span[1] - span[0] < len(block["chars"]) * MIN_CHAR - 1e-9
        ):
            raise ValueError("줄 위치는 허용 범위 안에서 글자마다 20ms 이상이어야 합니다.")
        entries.append({"occurrence": occurrence, "span": span})
    elif chars is not None:
        validate(chars, len(block["chars"]), block["show"], block["hide"])
        entries.append(
            {
                "occurrence": occurrence,
                "chars": chars,
                **({"span": block["span"]} if block.get("span") is not None else {}),
            }
        )
    if entries:
        data[key] = entries
    else:
        data.pop(key, None)
    # 실제 내보내기와 동일하게 모든 수정 타이밍을 합쳐 배치 가능 여부를 검증한다.
    try:
        prospective = _blocks(units, alignment, data)
        subtitles._blocks(units, alignment, overrides(prospective))
    except ValueError as exc:
        raise ValueError(f"{exc} 앞뒤 줄의 위치를 먼저 조정해 주세요.") from exc
    path.parent.mkdir(parents=True, exist_ok=True)
    _write(path, data, counts)


def prepare_batch(
    path: Path,
    units: list[LyricUnit],
    alignment: Alignment,
    updates: list[dict[str, Any]],
) -> tuple[dict[str, list[dict[str, Any]]], list[dict[str, Any]], list[dict[str, Any]]]:
    """파일을 변경하지 않고 일괄 수정 결과와 내보내기 가능 여부를 계산한다."""
    counts = _counts([unit.text for unit in units])
    data = {
        key: list(value) if isinstance(value, list) else []
        for key, value in _read(path).items()
        if key in counts
    }
    rows = _blocks(units, alignment, data, allow_unplaceable=True)
    before = rows
    problems: list[dict[str, Any]] = []
    seen: set[int] = set()

    def error(index: int, code: str, message: str) -> None:
        problems.append({"index": index, "level": "error", "code": code, "message": message})

    for update in updates:
        index = update["index"]
        if index in seen:
            error(index, "duplicate_index", f"{index + 1}번째 블록이 두 번 포함되었습니다.")
            continue
        seen.add(index)
        if not 0 <= index < len(rows):
            error(index, "invalid_index", f"{index + 1}번째 블록 번호가 올바르지 않습니다.")
            continue
        row = rows[index]
        chars = update.get("chars")
        span = update.get("span")
        count = len(row["chars"])
        try:
            if span is not None and (
                len(span) != 2
                or any(type(v) not in (int, float) or not math.isfinite(v) for v in span)
                or span[0] < 0
                or span[1] - span[0] < count * MIN_CHAR - 1e-9
            ):
                raise ValueError("줄 위치는 0초 이상이고 글자마다 20ms 이상이어야 합니다.")
            if chars is not None:
                validate(
                    chars,
                    count,
                    span[0] if span is not None else 0.0,
                    span[1] if span is not None else math.inf,
                )
                if not chars:
                    raise ValueError("글자 타이밍이 없습니다.")
                # 수정된 글자와 그 범위를 함께 보관해야 멀리 옮긴 결과도 살아남는다.
                if span is None:
                    span = [chars[0][0], chars[-1][1]]
        except (ValueError, TypeError) as exc:
            error(index, "invalid_timing", f"{index + 1}번째 블록: {exc}")
            continue
        key, occurrence = row["key"], row["occurrence"]
        entries = [
            item
            for item in data.get(key, [])
            if isinstance(item, dict) and item.get("occurrence") != occurrence
        ]
        if span is not None or chars is not None:
            entry: dict[str, Any] = {"occurrence": occurrence}
            if span is not None:
                entry["span"] = span
            if chars is not None:
                entry["chars"] = chars
            entries.append(entry)
        if entries:
            data[key] = entries
        else:
            data.pop(key, None)
    if problems:
        return data, rows, problems
    try:
        # 내보내기의 첫 단계도 같은 데이터로 strict 계산해야 한다.
        rows = _blocks(units, alignment, data)
        for old, new in zip(before, rows, strict=True):
            index = old["index"]
            if index in seen:
                continue
            changed = old["modified"] != new["modified"] or (
                old["output_start"],
                old["output_end"],
            ) != (new["output_start"], new["output_end"])
            if changed:
                error(
                    index,
                    "override_dropped"
                    if old["modified"] and not new["modified"]
                    else "override_changed",
                    f"{index + 1}번째 블록의 이전 수정본 적용 여부나 출력 시각이 바뀝니다. "
                    "이 블록도 옮기거나 되돌린 뒤 저장해 주세요.",
                )
        if problems:
            return data, rows, problems
        rendered = subtitles._blocks(units, alignment, overrides(rows))
    except ValueError as exc:
        # subtitles._blocks는 원문 가사 줄 번호를 반환하므로 편집기 인덱스로 변환한다.
        match = re.search(r"가사 (\d+)번째 줄", str(exc))
        line_number = int(match.group(1)) if match else None
        index = next(
            (i for i, unit in enumerate(units) if unit.line_numbers[0] == line_number),
            updates[-1]["index"] if updates else 0,
        )
        error(index, "unplaceable", f"{index + 1}번째 블록의 표시 시간을 배치할 수 없습니다.")
        if index >= 2:
            error(
                index - 2,
                "unplaceable",
                f"{index - 1}번째 블록 때문에 {index + 1}번째 블록을 배치할 수 없습니다.",
            )
        return data, rows, problems
    for index, block in enumerate(rendered):
        if (
            index
            and (index in seen or index - 1 in seen)
            and block.chars[0][1] < rendered[index - 1].chars[0][1] - 1e-9
        ):
            warned = index if index in seen else index - 1
            message = (
                f"{index + 1}번째 블록이 앞 블록보다 먼저 시작합니다."
                if warned == index
                else f"{index}번째 블록이 뒤 블록보다 늦게 시작합니다."
            )
            problems.append(
                {
                    "index": warned,
                    "level": "warning",
                    "code": "out_of_order",
                    "message": message,
                }
            )
        if index >= 2 and (index in seen or index - 2 in seen):
            previous = rendered[index - 2]
            shortened = previous.chars[-1][2] + 0.6 - previous.hide
            if shortened > 1e-9:
                seconds = round(shortened, 3)
                problems.append(
                    {
                        "index": index - 2,
                        "level": "warning",
                        "code": "hide_shortened",
                        "message": f"{index - 1}번째 블록이 {seconds:.3f}초 일찍 사라집니다.",
                        "seconds": seconds,
                    }
                )
            late = block.show - block.chars[0][1]
            if late > 1e-9:
                seconds = round(late, 3)
                problems.append(
                    {
                        "index": index,
                        "level": "warning",
                        "code": "late_show",
                        "message": f"{index + 1}번째 블록이 {seconds:.3f}초 늦게 나타납니다.",
                        "seconds": seconds,
                    }
                )
    return data, rows, problems


def prune(path: Path, texts: list[str]) -> None:
    """가사가 바뀐 뒤 쓸 수 없는 수정본을 버린다.

    텍스트가 같은 블록이 여러 번 나오는 곡에서 그 블록 수가 바뀌면 순번(occurrence)이
    밀려 수정본이 다른 블록에 붙으므로, 개수가 달라진 텍스트의 수정본은 모두 버린다.
    """
    if not path.exists():
        return
    loaded = _load(path)
    data: dict[str, Any] = loaded.get("blocks", {})
    old_counts = loaded.get("counts")
    counts = _counts(texts)
    kept = {
        key: [
            item
            for item in entries
            if isinstance(item, dict)
            and type(item.get("occurrence")) is int
            and 0 <= item["occurrence"] < counts[key]
        ]
        for key, entries in data.items()
        if key in counts
        and isinstance(entries, list)
        and (
            (isinstance(old_counts, dict) and old_counts.get(key) == counts[key])
            or (not isinstance(old_counts, dict) and counts[key] == 1)
        )
    }
    _write(path, {k: v for k, v in kept.items() if v}, counts)


def overrides(rows: list[dict[str, Any]]) -> dict[int, list[tuple[float, float]]]:
    return {
        row["index"]: [(char["start"], char["end"]) for char in row["chars"]]
        for row in rows
        if row["modified"]
    }


def stem_key(path: Path, separation: object) -> str:
    stat = path.stat()
    return hashlib.sha256(
        json.dumps([separation, stat.st_size, stat.st_mtime_ns], sort_keys=True).encode()
    ).hexdigest()


@lru_cache(maxsize=8)
def _whole_peak(path: Path, key: str) -> float:
    # key는 파일 크기·mtime·분리 설정으로 바뀌며 오래된 피크를 재사용하지 않는다.
    samples = np.load(path, mmap_mode="r", allow_pickle=False)
    if samples.ndim != 2 or samples.shape[0] != 2 or samples.shape[1] == 0:
        raise ValueError("보컬 분리 결과를 읽을 수 없습니다.")
    return float(np.max(np.abs(samples)))


def waveform_range(path: Path, key: str, start: float, end: float, points: int) -> dict[str, Any]:
    if not 1 <= points <= 10000:
        raise ValueError("파형 크기는 1~10000이어야 합니다.")
    if not math.isfinite(start) or not math.isfinite(end) or start < 0 or end <= start:
        raise ValueError("파형 구간이 올바르지 않습니다.")
    samples = np.load(path, mmap_mode="r", allow_pickle=False)
    if samples.ndim != 2 or samples.shape[0] != 2 or samples.shape[1] == 0:
        raise ValueError("보컬 분리 결과를 읽을 수 없습니다.")
    duration = samples.shape[1] / audio.SAMPLE_RATE
    end = min(end, duration)
    if start >= end:
        raise ValueError("파형 구간이 곡 길이를 벗어났습니다.")
    first = min(int(start * audio.SAMPLE_RATE), samples.shape[1] - 1)
    last = min(max(first + 1, int(end * audio.SAMPLE_RATE)), samples.shape[1])
    peak = _whole_peak(path, key)
    values = []
    for i in range(points):
        left = first + i * (last - first) // points
        right = min(last, max(left + 1, first + (i + 1) * (last - first) // points))
        chunk = samples[:, left:right]
        values.append(
            [
                float(np.min(chunk)) / peak if peak else 0.0,
                float(np.max(chunk)) / peak if peak else 0.0,
            ]
        )
    return {"duration": duration, "start": start, "end": end, "points": points, "values": values}


def waveform(path: Path, cache_path: Path, key: str, points: int) -> dict[str, Any]:
    if not 1 <= points <= 10000:
        raise ValueError("파형 크기는 1~10000이어야 합니다.")
    try:
        saved = json.loads(cache_path.read_text(encoding="utf-8"))
        if saved.get("key") == key and saved.get("points") == points:
            return saved  # type: ignore[no-any-return]
    except (OSError, ValueError, AttributeError):
        pass
    samples = np.load(path, mmap_mode="r", allow_pickle=False)
    if samples.ndim != 2 or samples.shape[0] != 2 or samples.shape[1] == 0:
        raise ValueError("보컬 분리 결과를 읽을 수 없습니다.")
    count = samples.shape[1]
    peak = _whole_peak(path, key)
    values = []
    for i in range(points):
        start = i * count // points
        end = min(count, max(start + 1, (i + 1) * count // points))
        chunk = samples[:, start:end]
        values.append(
            [
                float(np.min(chunk)) / peak if peak else 0.0,
                float(np.max(chunk)) / peak if peak else 0.0,
            ]
        )
    del samples
    result = {
        "version": 1,
        "key": key,
        "points": points,
        "duration": count / audio.SAMPLE_RATE,
        "values": values,
    }
    from thebooth.library import _write_json

    _write_json(cache_path, json.dumps(result, allow_nan=False))
    return result


def vocal_wav(path: Path, target: Path, key: str) -> Path:
    """로컬 보컬 스템을 범위 탐색 가능한 PCM WAV로 만든다."""
    keyed = target.with_name(f"vocals-{key}.wav")
    if keyed.is_file():
        return keyed
    samples = np.load(path, mmap_mode="r", allow_pickle=False)
    if samples.ndim != 2 or samples.shape[0] != 2 or samples.shape[1] == 0:
        raise ValueError("보컬 분리 결과를 읽을 수 없습니다.")
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(dir=target.parent, suffix=".wav")
    os.close(fd)
    tmp = Path(name)
    try:
        with wave.open(str(tmp), "wb") as stream:
            stream.setnchannels(2)
            stream.setsampwidth(2)
            stream.setframerate(audio.SAMPLE_RATE)
            for start in range(0, samples.shape[1], audio.SAMPLE_RATE * 10):
                part = samples[:, start : start + audio.SAMPLE_RATE * 10].T
                stream.writeframes((np.clip(part, -1, 1) * 32767).astype("<i2").tobytes())
        del samples
        os.replace(tmp, keyed)
        for old in target.parent.glob("vocals-*.wav"):
            if old != keyed:
                old.unlink(missing_ok=True)
        return keyed
    finally:
        tmp.unlink(missing_ok=True)
