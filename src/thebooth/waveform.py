"""분리 음원의 파형 미리보기와 재생용 보컬 WAV."""

from __future__ import annotations

import hashlib
import json
import math
import os
import tempfile
import wave
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np

from thebooth import atomic_file, audio


def stem_key(path: Path, separation: object) -> str:
    stat = path.stat()
    return hashlib.sha256(
        json.dumps([separation, stat.st_size, stat.st_mtime_ns], sort_keys=True).encode()
    ).hexdigest()


def _open_stem(path: Path) -> audio.Audio:
    samples: audio.Audio = np.load(path, mmap_mode="r", allow_pickle=False)
    if samples.ndim != 2 or samples.shape[0] != 2 or samples.shape[1] == 0:
        raise ValueError("보컬 분리 결과를 읽을 수 없습니다.")
    return samples


@lru_cache(maxsize=8)
def _whole_peak(path: Path, key: str) -> float:
    # key는 파일 크기·mtime·분리 설정으로 바뀌며 오래된 피크를 재사용하지 않는다.
    samples = _open_stem(path)
    return float(np.max(np.abs(samples)))


def waveform_range(path: Path, key: str, start: float, end: float, points: int) -> dict[str, Any]:
    if not 1 <= points <= 10000:
        raise ValueError("파형 크기는 1~10000이어야 합니다.")
    if not math.isfinite(start) or not math.isfinite(end) or start < 0 or end <= start:
        raise ValueError("파형 구간이 올바르지 않습니다.")
    samples = _open_stem(path)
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


def cached_waveform(cache_path: Path, key: str, points: int) -> dict[str, Any] | None:
    if not 1 <= points <= 10000:
        raise ValueError("파형 크기는 1~10000이어야 합니다.")
    try:
        saved = json.loads(cache_path.read_text(encoding="utf-8"))
        if saved.get("key") == key and saved.get("points") == points:
            return saved  # type: ignore[no-any-return]
    except (OSError, ValueError, AttributeError):
        pass
    return None


def waveform(path: Path, cache_path: Path, key: str, points: int) -> dict[str, Any]:
    saved = cached_waveform(cache_path, key, points)
    if saved is not None:
        return saved
    samples = _open_stem(path)
    result = build_waveform(samples, key, points, _whole_peak(path, key))
    del samples
    save_waveform(cache_path, result)
    return result


def build_waveform(
    samples: audio.Audio, key: str, points: int, peak: float | None = None
) -> dict[str, Any]:
    if peak is None:
        peak = float(np.max(np.abs(samples)))
    count = samples.shape[1]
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
    return {
        "version": 1,
        "key": key,
        "points": points,
        "duration": count / audio.SAMPLE_RATE,
        "values": values,
    }


def save_waveform(cache_path: Path, result: dict[str, Any]) -> None:
    atomic_file.write_text(cache_path, json.dumps(result, allow_nan=False))


def vocal_wav(path: Path, target: Path, key: str) -> Path:
    """로컬 보컬 스템을 범위 탐색 가능한 PCM WAV로 만든다."""
    keyed = target.with_name(f"vocals-{key}.wav")
    if keyed.is_file():
        return keyed
    samples = _open_stem(path)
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
