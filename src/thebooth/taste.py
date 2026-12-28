"""구간 맛보기: 원곡의 20초 구간만 골라 모델로 분리하고 곡 폴더 `taste/`에 따로 보관한다.

본 만들기의 전역 분리 캐시·곡 `stems/`·`.playback/` 믹서 트랙과 섞지 않는다.
"""

from __future__ import annotations

import hashlib
import io
import json
import math
import os
import re
import shutil
import tempfile
import time
import wave
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal, TypedDict

import numpy as np
from pedalboard.io import AudioFile
from pydantic import TypeAdapter

from thebooth import audio, cache, library, models, pipeline, playback_files, song_status
from thebooth.make_options import SeparatorFactory
from thebooth.progress import Progress
from thebooth.stems import MrMethod, Stems, make_mr

SECONDS = 20
MIN_SECONDS = 5.0
KEEP = 6
VERSION = 1
TEMP_PREFIX = ".taste-"
TasteKind = Literal["mr", "vocals", "mix"]
KINDS: tuple[TasteKind, ...] = ("mr", "vocals", "mix")
# 폴더 이름: <모델>-<시작(1/100초)>-<길이(초)>-<결과 키 앞 10자>
TASTE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}-[0-9]{1,9}-[0-9]{1,3}-[0-9a-f]{10}$", re.ASCII)
SAMPLES_PER_CS = audio.SAMPLE_RATE // 100


class TasteModelError(ValueError):
    """맛볼 수 없는 모델. `status`는 HTTP 응답 코드."""

    def __init__(self, message: str, status: int) -> None:
        super().__init__(message)
        self.status = status


@dataclass(frozen=True)
class Plan:
    song_id: str
    taste_id: str
    model_id: str
    model_key: str
    input_sha: str
    mr_method: MrMethod
    start_cs: int
    source_stat: tuple[int, int]


def mr_method(song: library.Song) -> MrMethod:
    """본 만들기·믹서와 같은 MR 방식(내보내기 설정, 없으면 stems)."""
    defaults = song.export_defaults
    return defaults.mr_method if isinstance(defaults, library.ExportSettings) else "stems"


def check_model(model_id: str, models_root: Path, *, installed: bool) -> models.ModelSpec:
    try:
        spec = models.get_spec(model_id)
    except KeyError as exc:
        raise TasteModelError("알 수 없는 모델입니다.", 400) from exc
    if spec.purpose != "vocal-separation":
        raise TasteModelError(f"보컬 분리 모델이 아닙니다: {model_id}", 400)
    if not models.supports_platform(spec) or spec.arch not in ("htdemucs", "mel-band-roformer"):
        raise TasteModelError(f"{model_id}: 이 컴퓨터에서 쓸 수 없는 모델입니다.", 400)
    if installed and not models.is_installed(spec, models_root):
        raise TasteModelError(f"{model_id} 모델을 먼저 받아 주세요.", 409)
    return spec


def _input_sha(song: library.Song) -> str:
    return song_status.separation_input_sha(song)


def _source_stat(lib: library.Library, song: library.Song) -> tuple[int, int]:
    stat = (lib.folder(song.id) / library.require_source(song).filename).stat()
    return stat.st_size, stat.st_mtime_ns


def _frames(path: Path) -> int:
    with AudioFile(str(path)).resampled_to(audio.SAMPLE_RATE) as stream:
        return int(stream.frames)


def _span(start_cs: int, frames: int) -> tuple[int, int]:
    first = start_cs * SAMPLES_PER_CS
    if first >= frames:
        raise ValueError("맛보기 시작 위치는 곡 길이 안이어야 합니다.")
    last = min(frames, first + SECONDS * audio.SAMPLE_RATE)
    if last - first < MIN_SECONDS * audio.SAMPLE_RATE:
        raise ValueError(
            f"맛보기 구간이 너무 짧습니다. 곡 끝에서 {MIN_SECONDS:g}초 이상 앞에서 시작해 주세요."
        )
    return first, last


def _start_cs(start: float) -> int:
    if not math.isfinite(start) or start < 0:
        raise ValueError("맛보기 시작 위치가 올바르지 않습니다.")
    return round(start * 100)


def plan(
    lib: library.Library, song: library.Song, model_id: str, start: float, *, installed: bool
) -> Plan:
    """작업 전 검사와 결과 키. 원곡 파일을 열어 길이를 재므로 잠금 밖에서 부른다.

    호출자는 잠금 안에서 곡을 다시 읽어 `unchanged`로 같은 곡 상태인지 확인한다.
    """
    check_model(model_id, lib.models_root, installed=installed)
    start_cs = _start_cs(start)
    try:
        frames: int | None = _frames(lib.source_audio_path(song))
    except (OSError, RuntimeError, ValueError):
        # 영상 곡의 추출 음원이 없으면 작업이 복구한 뒤 같은 검사를 한다.
        frames = None
    if frames is not None:
        _span(start_cs, frames)
    model_key = pipeline._cache_key(model_id, video_source=library.require_source(song).video)
    method = mr_method(song)
    input_sha = _input_sha(song)
    material = json.dumps([VERSION, input_sha, model_key, method, start_cs, SECONDS])
    digest = hashlib.sha256(material.encode()).hexdigest()[:10]
    return Plan(
        song.id,
        f"{model_id}-{start_cs}-{SECONDS}-{digest}",
        model_id,
        model_key,
        input_sha,
        method,
        start_cs,
        _source_stat(lib, song),
    )


def unchanged(lib: library.Library, song: library.Song, item: Plan) -> bool:
    """잠금 밖에서 만든 계획이 지금 곡 상태와 같은지. 잠금 안에서 부른다."""
    try:
        return (
            _input_sha(song) == item.input_sha
            and _source_stat(lib, song) == item.source_stat
            and pipeline._cache_key(item.model_id, video_source=library.require_source(song).video)
            == item.model_key
            and mr_method(song) == item.mr_method
        )
    except (OSError, KeyError):
        return False


class Gains(TypedDict):
    mr: float
    vocals: float
    mix: float


class _Meta(TypedDict):
    """맛보기 폴더의 meta.json."""

    version: int
    taste_id: str
    model_id: str
    model_key: str
    input_sha: str
    mr_method: MrMethod
    source_stat: list[int]
    start: float
    duration: float
    created_at: str
    gains: Gains


class TasteResult(TypedDict):
    taste_id: str
    model_id: str
    start: float
    duration: float
    mr_method: MrMethod
    created_at: str
    gains: Gains
    valid: bool


class TasteJobResult(TasteResult):
    song_id: str


_META = TypeAdapter(_Meta)


def _read_meta(folder: Path) -> _Meta | None:
    try:
        meta = _META.validate_json((folder / "meta.json").read_bytes())
    except (OSError, ValueError):
        return None
    if meta["version"] != VERSION or not all(
        math.isfinite(meta["gains"][kind]) and meta["gains"][kind] >= 1 for kind in KINDS
    ):
        return None
    return meta


def _valid(lib: library.Library, song: library.Song, meta: _Meta, folder: Path) -> bool:
    try:
        model_key = pipeline._cache_key(
            meta["model_id"], video_source=library.require_source(song).video
        )
        stat = list(_source_stat(lib, song))
    except (KeyError, OSError, ValueError):
        return False
    return (
        meta["input_sha"] == _input_sha(song)
        and meta["model_key"] == model_key
        and meta["mr_method"] == mr_method(song)
        and meta["source_stat"] == stat
        and all((folder / f"{kind}.wav").is_file() for kind in KINDS)
    )


def ready(lib: library.Library, song: library.Song, item: Plan) -> bool:
    """같은 키의 유효한 결과가 있으면 최근 사용으로 표시하고 True. 잠금 안에서 부른다."""
    folder = lib.folder(song.id) / "taste" / item.taste_id
    meta = _read_meta(folder)
    if meta is None or not _valid(lib, song, meta, folder):
        return False
    os.utime(folder, None)
    return True


def _check_unchanged(lib: library.Library, item: Plan) -> library.Song:
    song = lib.read(item.song_id)
    if (
        _input_sha(song) != item.input_sha
        or _source_stat(lib, song) != item.source_stat
        or pipeline._cache_key(item.model_id, video_source=library.require_source(song).video)
        != item.model_key
        or mr_method(song) != item.mr_method
    ):
        raise ValueError("맛보기 중 원곡이나 설정이 바뀌었습니다. 다시 맛보기를 해 주세요.")
    return song


def _prune(root: Path) -> None:
    entries: list[tuple[int, Path]] = []
    for path in root.iterdir():
        try:
            if path.is_dir() and not path.is_symlink():
                entries.append((path.stat().st_mtime_ns, path))
        except OSError:
            continue
    entries.sort(reverse=True)
    for _, old in entries[KEEP:]:
        # Windows에서 재생 중인 파일이 있으면 다음 정리 때 다시 시도한다.
        shutil.rmtree(old, ignore_errors=True)


def run(
    lib: library.Library,
    item: Plan,
    reporter: Progress,
    factory: SeparatorFactory | None = None,
) -> TasteJobResult:
    reporter.check_cancelled()
    reporter.stage("load")
    reporter.message("원곡 구간을 읽는 중…")
    with lib.lock:
        song = _check_unchanged(lib, item)
    if factory is None:
        models.require_installed(item.model_id, lib.models_root)
    mix = lib.load_source_audio(song)
    source = lib.folder(song.id) / library.require_source(song).filename
    if (
        not library.require_source(song).video
        and cache.file_sha256(source) != library.require_source(song).sha256
    ):
        raise ValueError("보관된 원곡이 변경되었습니다.")
    if _input_sha(song) != item.input_sha:
        raise ValueError("맛보기 중 원곡이 바뀌었습니다. 다시 맛보기를 해 주세요.")
    first, last = _span(item.start_cs, mix.shape[1])
    excerpt = np.ascontiguousarray(mix[:, first:last])
    del mix
    reporter.check_cancelled()
    reporter.stage("separate")
    reporter.message(f"맛보기 분리 중 ({item.model_id})…")
    stems, _ = pipeline.separate_audio(excerpt, item.model_id, lib.models_root, reporter, factory)
    if not (stems.vocals.shape == stems.accompaniment.shape == excerpt.shape):
        raise ValueError("분리 결과의 오디오 길이가 원곡 구간과 다릅니다.")
    stems = Stems(
        vocals=np.asarray(stems.vocals, dtype=np.float32),
        accompaniment=np.asarray(stems.accompaniment, dtype=np.float32),
    )
    reporter.check_cancelled()
    reporter.stage("write")
    reporter.message("맛보기 결과를 저장하는 중…")
    tracks: dict[TasteKind, audio.Audio] = {
        "mr": make_mr(excerpt, stems, item.mr_method),
        "vocals": stems.vocals,
        "mix": excerpt,
    }
    # 곡 폴더 밖에서 만들고 잠금 안에서 곡이 그대로인지 확인한 뒤에만 옮긴다.
    staging = Path(tempfile.mkdtemp(dir=lib.root, prefix=TEMP_PREFIX))
    try:
        gains: Gains = {"mr": 1.0, "vocals": 1.0, "mix": 1.0}
        for kind, samples in tracks.items():
            temp, gain = playback_files.write_wav(staging, samples)
            os.replace(temp, staging / f"{kind}.wav")
            gains[kind] = gain
        meta: _Meta = {
            "version": VERSION,
            "taste_id": item.taste_id,
            "model_id": item.model_id,
            "model_key": item.model_key,
            "input_sha": item.input_sha,
            "mr_method": item.mr_method,
            "source_stat": list(item.source_stat),
            "start": item.start_cs / 100,
            "duration": (last - first) / audio.SAMPLE_RATE,
            "created_at": datetime.now(UTC).isoformat(),
            "gains": gains,
        }
        (staging / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
        reporter.check_cancelled()
        with lib.lock:
            _check_unchanged(lib, item)
            root = lib.folder(item.song_id) / "taste"
            root.mkdir(exist_ok=True)
            target = root / item.taste_id
            if target.exists():
                shutil.rmtree(target)
            os.replace(staging, target)
            os.utime(target, None)
            _prune(root)
    finally:
        shutil.rmtree(staging, ignore_errors=True)
    return {"song_id": item.song_id, **summary(meta, valid=True)}


def summary(meta: _Meta, *, valid: bool) -> TasteResult:
    return {
        "taste_id": meta["taste_id"],
        "model_id": meta["model_id"],
        "start": meta["start"],
        "duration": meta["duration"],
        "mr_method": meta["mr_method"],
        "created_at": meta["created_at"],
        "gains": meta["gains"],
        "valid": valid,
    }


def results(lib: library.Library, song: library.Song) -> list[TasteResult]:
    """최근 것부터. 잠금 안에서 부른다."""
    root = lib.folder(song.id) / "taste"
    if not root.is_dir():
        return []
    rows: list[tuple[int, TasteResult]] = []
    for folder in root.iterdir():
        if not TASTE_ID_RE.fullmatch(folder.name) or folder.is_symlink() or not folder.is_dir():
            continue
        meta = _read_meta(folder)
        if meta is None or meta["taste_id"] != folder.name:
            continue
        try:
            order = folder.stat().st_mtime_ns
        except OSError:
            continue
        rows.append((order, summary(meta, valid=_valid(lib, song, meta, folder))))
    rows.sort(key=lambda row: row[0], reverse=True)
    return [row for _, row in rows]


def track(lib: library.Library, song_id: str, taste_id: str, kind: TasteKind) -> tuple[Path, float]:
    """잠금 안에서 부른다. 지금 원곡·모델·방식에 맞지 않는 옛 결과는 내주지 않는다."""
    song = lib.read(song_id)
    if not TASTE_ID_RE.fullmatch(taste_id):
        raise ValueError("맛보기 결과를 찾을 수 없습니다.")
    folder = lib.folder(song_id) / "taste" / taste_id
    meta = _read_meta(folder) if not folder.is_symlink() else None
    path = folder / f"{kind}.wav"
    if (
        meta is None
        or meta["taste_id"] != taste_id
        or not path.is_file()
        or not _valid(lib, song, meta, folder)
    ):
        raise ValueError("맛보기 결과를 찾을 수 없습니다.")
    return path, meta["gains"][kind]


def wav_bytes(samples: audio.Audio) -> tuple[bytes, float]:
    """`playback_files.write_wav`와 같은 형식(16비트, 피크로 나눈 배율)을 메모리에 쓴다."""
    gain = max(1.0, float(np.abs(samples).max(initial=0.0)))
    if not math.isfinite(gain):
        raise ValueError("재생할 음원의 값이 올바르지 않습니다.")
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as stream:
        stream.setnchannels(samples.shape[0])
        stream.setsampwidth(2)
        stream.setframerate(audio.SAMPLE_RATE)
        stream.writeframes((np.clip(samples.T / gain, -1, 1) * 32767).astype("<i2").tobytes())
    return buffer.getvalue(), gain


def read_excerpt(path: Path, first: int, frames: int) -> audio.Audio:
    """`audio.load_audio`와 같은 디코더·리샘플·채널 규칙으로 구간만 읽는다."""
    with AudioFile(str(path)).resampled_to(audio.SAMPLE_RATE) as stream:
        stream.seek(first)
        data = stream.read(frames)
    samples = np.asarray(data, dtype=np.float32)
    if samples.shape[0] == 1:
        samples = np.repeat(samples, audio.CHANNELS, axis=0)
    elif samples.shape[0] > audio.CHANNELS:
        samples = samples[: audio.CHANNELS]
    return np.ascontiguousarray(samples)


def source_excerpt(lib: library.Library, song: library.Song, start: float) -> tuple[bytes, float]:
    """맛보기 전에 들어 보는 같은 구간의 원곡. 파일로 남기지 않는다."""
    path = lib.ensure_source_audio(song)
    first, last = _span(_start_cs(start), _frames(path))
    return wav_bytes(read_excerpt(path, first, last - first))


def sweep_temp(root: Path, now: float | None = None) -> int:
    """강제 종료로 보관함 최상위에 남은 맛보기 임시 폴더를 지운다.

    `playback_files.sweep_temp`와 같은 규칙(오래된 것만).
    """
    limit = (time.time() if now is None else now) - playback_files.TEMP_SWEEP_AGE_SECONDS
    removed = 0
    try:
        candidates = list(root.glob(f"{TEMP_PREFIX}*"))
    except OSError:
        return 0
    for path in candidates:
        try:
            if path.is_dir() and not path.is_symlink() and path.stat().st_mtime < limit:
                shutil.rmtree(path)
                removed += 1
        except OSError:
            continue
    return removed
