"""편집기 재생용 WAV 캐시 파일의 이름·쓰기·정리."""

from __future__ import annotations

import json
import math
import os
import re
import tempfile
import time
import wave
from pathlib import Path
from typing import Literal

import numpy as np

from thebooth import atomic_file, audio

# `mix`는 보컬과 MR을 더한 소리다. 키를 바꾼 미리듣기의 피크를 잴 때만 쓴다.
TrackKind = Literal["mr", "vocals", "guide", "original", "mix"]
# 편집기에서 곡 전체를 바꾼 키(0 제외)를 종류별로 몇 개까지 남길지. 내보내기도 이 결과를 다시 쓴다.
KEY_TRACK_COUNT = 4
# 더한 소리는 내보내기 창이 첫 번째 키로만 만든다.
KEY_MIX_COUNT = 1
# 키 부호(+/-)가 이름 구분자 "-"와 겹치므로 부호를 붙여 읽는다
_SHIFTED_STEM = re.compile(r"k([+-]\d+)-(.+)")


def track_name(kind: TrackKind, semitones: int, fingerprint: str) -> str:
    # 키 0은 이전 이름을 그대로 써서 기존 캐시를 살린다
    if semitones == 0:
        return f"mixer-{kind}-{fingerprint}.wav"
    return f"mixer-{kind}-k{semitones:+d}-{fingerprint}.wav"


def track_key(path: Path, kind: TrackKind) -> tuple[int, str] | None:
    """캐시 파일 이름에서 (키, 지문)을 읽는다. 형식이 다르면 None."""
    stem = path.stem.removeprefix(f"mixer-{kind}-")
    if stem == path.stem:
        return None
    semitones = 0
    shifted = _SHIFTED_STEM.fullmatch(stem)
    if shifted:
        semitones, stem = int(shifted[1]), shifted[2]
    elif stem.startswith("k"):
        return None
    return (semitones, stem) if len(stem) == 64 else None


def write_wav(root: Path, samples: audio.Audio) -> tuple[Path, float]:
    """곡 밖 임시 WAV에 피크를 보존한다. 게시와 메타데이터 저장은 잠금 안에서 한다."""
    gain = max(1.0, float(np.abs(samples).max(initial=0.0)))
    if not math.isfinite(gain):
        raise ValueError("재생할 음원의 값이 올바르지 않습니다.")
    fd, name = tempfile.mkstemp(dir=root, prefix=".playback-", suffix=".wav")
    os.close(fd)
    temp = Path(name)
    try:
        with wave.open(str(temp), "wb") as stream:
            stream.setnchannels(samples.shape[0])
            stream.setsampwidth(2)
            stream.setframerate(audio.SAMPLE_RATE)
            for start in range(0, samples.shape[1], audio.SAMPLE_RATE * 10):
                part = samples[:, start : start + audio.SAMPLE_RATE * 10].T
                stream.writeframes((np.clip(part / gain, -1, 1) * 32767).astype("<i2").tobytes())
    except BaseException:
        temp.unlink(missing_ok=True)
        raise
    return temp, gain


TEMP_SWEEP_AGE_SECONDS = 600.0


def sweep_temp(root: Path, now: float | None = None) -> int:
    """강제 종료로 남은 임시 재생 WAV를 사이드카 시작 때 지운다.

    같은 보관함을 쓰는 다른 사이드카(개발 실행과 설치본 동시 실행)가 쓰는 중일 수 있어
    오래된 것만 지운다. 지운 개수를 돌려준다.
    """
    limit = (time.time() if now is None else now) - TEMP_SWEEP_AGE_SECONDS
    removed = 0
    try:
        candidates = list(root.glob(".playback-*.wav"))
    except OSError:
        return 0
    for path in candidates:
        try:
            if path.is_file() and path.stat().st_mtime < limit:
                path.unlink()
                removed += 1
        except OSError:
            continue
    return removed


def publish_wav(temp: Path, path: Path, gain: float) -> None:
    # 호출자가 곡 존재·지문을 확인한 상태에서 라이브러리 잠금을 잡고 있다.
    path.parent.mkdir(exist_ok=True)
    os.replace(temp, path)
    atomic_file.write_text(path.with_suffix(".json"), json.dumps({"gain": gain}))


def cached_wav(path: Path) -> tuple[Path, float] | None:
    try:
        gain = float(json.loads(path.with_suffix(".json").read_text(encoding="utf-8"))["gain"])
        if path.is_file() and math.isfinite(gain) and gain >= 1:
            return path, gain
    except (OSError, ValueError, TypeError, KeyError):
        pass
    return None


def remove_wav(path: Path) -> None:
    # Windows에서 다른 응답이 열어 둔 파일은 다음 정리 때 다시 시도한다.
    try:
        path.unlink(missing_ok=True)
    except PermissionError:
        return
    path.with_suffix(".json").unlink(missing_ok=True)


def prune_tracks(folder: Path, kind: TrackKind, fingerprint: str, keep: Path) -> None:
    """지문이 바뀐 결과는 모두, 키를 바꾼 결과는 최근 몇 개만 남긴다."""
    shifted: list[Path] = []
    for old in folder.glob(f"mixer-{kind}-*.wav"):
        parsed = track_key(old, kind)
        if old == keep:
            continue
        if parsed is None or parsed[1] != fingerprint:
            remove_wav(old)
        elif parsed[0] != 0:
            shifted.append(old)
    if keep.name != track_name(kind, 0, fingerprint):
        shifted.append(keep)

    def recent(path: Path) -> int:
        try:
            return path.stat().st_mtime_ns
        except OSError:
            return 0

    shifted.sort(key=recent, reverse=True)
    for old in shifted[KEY_MIX_COUNT if kind == "mix" else KEY_TRACK_COUNT :]:
        if old != keep:
            remove_wav(old)
