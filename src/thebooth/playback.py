"""믹서용 로컬 WAV 캐시와 키 미리듣기."""

from __future__ import annotations

import contextlib
import hashlib
import json
import math
import os
import tempfile
import threading
import time
import wave
from collections import OrderedDict
from pathlib import Path
from typing import Literal

import numpy as np

from thebooth import audio, cache, keys, library, melody, pipeline
from thebooth.stems import MrMethod, Stems, make_mr

KEY_CACHE_COUNT = 6
KEY_MARGIN_SECONDS = 1.0
TrackKind = Literal["mr", "vocals", "guide"]


class PeakCache:
    """곡과 결과 키별 피크 감소량만 제한된 개수로 보관한다."""

    def __init__(self, capacity: int = 64) -> None:
        self._values: OrderedDict[str, float] = OrderedDict()
        self._lock = threading.Lock()
        self.capacity = capacity

    def get(self, key: str) -> float | None:
        with self._lock:
            value = self._values.get(key)
            if value is not None:
                self._values.move_to_end(key)
            return value

    def put(self, key: str, value: float) -> None:
        with self._lock:
            self._values[key] = value
            self._values.move_to_end(key)
            while len(self._values) > self.capacity:
                self._values.popitem(last=False)


def _fingerprint(song: library.Song, folder: Path, method: MrMethod | None, guide: bool) -> str:
    paths = [folder / "stems" / "vocals.npy", folder / "stems" / "accompaniment.npy"]
    if guide:
        paths.append(folder / "notes.json")
    if library.require_source(song).video and method == "subtract":
        paths.append(folder / "source-audio.wav")
    stats = [(p.name, p.stat().st_size, p.stat().st_mtime_ns) for p in paths]
    value = [
        song.results.separation,
        song.results.notes if guide else None,
        library.require_source(song).sha256,
        library.require_source(song).audio_sha256,
        method,
        stats,
    ]
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def _data(
    lib: library.Library, song: library.Song, guide: bool, *, copy_stems: bool = False
) -> tuple[Stems, list[melody.Note] | None]:
    state = lib.status(song, check_audio=False, check_notes=guide)
    if state["separation"] != "ready":
        raise ValueError("보컬 분리 결과가 없습니다. 먼저 만들기를 하세요.")
    folder = lib.folder(song.id)
    stems = cache.load_stems(folder / "stems", mmap=not copy_stems)
    if stems is None:
        raise ValueError("보컬 분리 결과를 읽을 수 없습니다.")
    notes = None
    if guide:
        if state["notes"] != "ready" or song.results.notes is None:
            raise ValueError("가이드에 필요한 음표 결과가 없습니다. 먼저 만들기를 하세요.")
        key = song.results.notes
        notes = cache.load_melody_file(
            folder / "notes.json", f"{key['extractor_key']}-v{key['version']}"
        )
        if not notes:
            raise ValueError("가이드에 사용할 음표가 없습니다.")
    return stems, notes


def _wav(root: Path, samples: audio.Audio) -> tuple[Path, float]:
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


def _publish_wav(temp: Path, path: Path, gain: float) -> None:
    # 호출자가 곡 존재·지문을 확인한 상태에서 라이브러리 잠금을 잡고 있다.
    path.parent.mkdir(exist_ok=True)
    os.replace(temp, path)
    library._write_json(path.with_suffix(".json"), json.dumps({"gain": gain}))


def _cached(path: Path) -> tuple[Path, float] | None:
    try:
        gain = float(json.loads(path.with_suffix(".json").read_text(encoding="utf-8"))["gain"])
        if path.is_file() and math.isfinite(gain) and gain >= 1:
            return path, gain
    except (OSError, ValueError, TypeError, KeyError):
        pass
    return None


def _remove_old(path: Path) -> None:
    # Windows에서 다른 응답이 열어 둔 파일은 다음 정리 때 다시 시도한다.
    try:
        path.unlink(missing_ok=True)
    except PermissionError:
        return
    path.with_suffix(".json").unlink(missing_ok=True)


def _check_recovered_source(lib: library.Library, song: library.Song) -> None:
    """캐시 적중 시에는 추출 파일의 stat만 확인한다. 복구와 해시는 잠금 밖에서 한다."""
    if not library.require_source(song).video:
        return
    path = lib.folder(song.id) / "source-audio.wav"
    try:
        stat = path.stat()
        if (stat.st_size, stat.st_mtime_ns) == (
            library.require_source(song).audio_size,
            library.require_source(song).audio_mtime_ns,
        ):
            return
    except FileNotFoundError:
        pass
    old_sha = library.require_source(song).audio_sha256
    lib.ensure_source_audio(song)
    if library.require_source(song).audio_sha256 != old_sha:
        raise ValueError(
            "원본 영상에서 추출 음원을 다시 만들었는데 이전과 달라졌습니다. "
            "만들기를 다시 해 주세요."
        )


def _checked(lib: library.Library, song: library.Song, guide: bool) -> library.Song:
    song = lib.read(song.id)
    state = lib.status(song, check_audio=False, check_notes=False)
    if state["separation"] != "ready":
        raise ValueError("보컬 분리 결과가 없습니다. 먼저 만들기를 하세요.")
    if guide and state["notes"] != "ready":
        raise ValueError("가이드에 필요한 음표 결과가 없습니다. 먼저 만들기를 하세요.")
    return song


def _verify(
    lib: library.Library, song: library.Song, method: MrMethod | None, guide: bool, fingerprint: str
) -> None:
    try:
        current = _checked(lib, song, guide)
        if _fingerprint(current, lib.folder(song.id), method, guide) == fingerprint:
            return
    except (library.SongNotFound, library.UnreadableSong):
        raise
    except (OSError, ValueError):
        pass
    raise ValueError("결과가 변경되었습니다. 다시 시도해 주세요.")


# 편집기에서 곡 전체를 바꾼 키(0 제외)를 종류별로 몇 개까지 남길지. 내보내기도 이 결과를 다시 쓴다.
KEY_TRACK_COUNT = 4
MAX_SEMITONES = 12


def _track_name(kind: TrackKind, semitones: int, fingerprint: str) -> str:
    # 키 0은 이전 이름을 그대로 써서 기존 캐시를 살린다
    if semitones == 0:
        return f"mixer-{kind}-{fingerprint}.wav"
    return f"mixer-{kind}-k{semitones:+d}-{fingerprint}.wav"


def _track_key(path: Path, kind: TrackKind) -> tuple[int, str] | None:
    """캐시 파일 이름에서 (키, 지문)을 읽는다. 형식이 다르면 None."""
    stem = path.stem.removeprefix(f"mixer-{kind}-")
    if stem == path.stem:
        return None
    semitones = 0
    if stem.startswith("k"):
        value, _, stem = stem[1:].partition("-")
        try:
            semitones = int(value)
        except ValueError:
            return None
    return (semitones, stem) if len(stem) == 64 else None


def check_semitones(semitones: int) -> None:
    if not -MAX_SEMITONES <= semitones <= MAX_SEMITONES:
        raise ValueError("최종 키는 -12~+12반음이어야 합니다.")


def _prune_tracks(folder: Path, kind: TrackKind, fingerprint: str, keep: Path) -> None:
    """지문이 바뀐 결과는 모두, 키를 바꾼 결과는 최근 KEY_TRACK_COUNT개만 남긴다."""
    shifted: list[Path] = []
    for old in folder.glob(f"mixer-{kind}-*.wav"):
        parsed = _track_key(old, kind)
        if old == keep:
            continue
        if parsed is None or parsed[1] != fingerprint:
            _remove_old(old)
        elif parsed[0] != 0:
            shifted.append(old)
    if keep.name != _track_name(kind, 0, fingerprint):
        shifted.append(keep)

    def recent(path: Path) -> int:
        try:
            return path.stat().st_mtime_ns
        except OSError:
            return 0

    shifted.sort(key=recent, reverse=True)
    for old in shifted[KEY_TRACK_COUNT:]:
        if old != keep:
            _remove_old(old)


def track(
    lib: library.Library,
    song: library.Song,
    kind: TrackKind,
    method: MrMethod,
    semitones: int = 0,
) -> tuple[Path, float]:
    check_semitones(semitones)
    if kind == "mr" and method == "subtract":
        _check_recovered_source(lib, song)
    need_guide = kind == "guide"
    key_method = None if kind == "vocals" else method
    with lib.lock:
        song = _checked(lib, song, need_guide)
        folder = lib.folder(song.id)
        fingerprint = _fingerprint(song, folder, key_method, need_guide)
        path = folder / ".playback" / _track_name(kind, semitones, fingerprint)
        found = _cached(path)
        if found:
            if semitones:
                # 최근에 쓴 키를 오래 남긴다
                with contextlib.suppress(OSError):
                    os.utime(path, None)
            return found
        stems, notes = _data(lib, song, need_guide, copy_stems=True)
    if kind == "vocals":
        samples = audio.shift_key(stems.vocals, semitones) if semitones else stems.vocals
    elif kind == "guide":
        assert notes is not None
        samples = melody.guide_track(notes, stems.vocals, semitones, 0.0)[:1]
    elif method == "stems":
        samples = (
            audio.shift_key(stems.accompaniment, semitones) if semitones else stems.accompaniment
        )
    else:
        old_sha = library.require_source(song).audio_sha256
        mix = lib.load_source_audio(song)
        if library.require_source(song).audio_sha256 != old_sha:
            raise ValueError(
                "원본 영상에서 추출 음원을 다시 만들었는데 이전과 달라졌습니다. "
                "만들기를 다시 해 주세요."
            )
        if mix.shape != stems.vocals.shape:
            raise ValueError("원곡과 분리 결과의 길이가 다릅니다.")
        samples = make_mr(mix, stems, method)
        if semitones:
            samples = audio.shift_key(samples, semitones)
    temp, gain = _wav(lib.root, samples)
    try:
        with lib.lock:
            _verify(lib, song, key_method, need_guide, fingerprint)
            _publish_wav(temp, path, gain)
            _prune_tracks(path.parent, kind, fingerprint, path)
    finally:
        temp.unlink(missing_ok=True)
    return path, gain


def cached_keys(lib: library.Library, song: library.Song, method: MrMethod) -> list[int]:
    """MR·보컬이 모두 지금 결과로 만들어져 있는 키(최종 반음) 목록. 바로 바꿔 들을 수 있다."""
    with lib.lock:
        try:
            song = _checked(lib, song, False)
        except ValueError:
            return []
        folder = lib.folder(song.id)
        mr_print = _fingerprint(song, folder, method, False)
        vocal_print = _fingerprint(song, folder, None, False)
        found: dict[TrackKind, set[int]] = {"mr": set(), "vocals": set()}
        kinds: tuple[tuple[TrackKind, str], ...] = (("mr", mr_print), ("vocals", vocal_print))
        for kind, fingerprint in kinds:
            for path in (folder / ".playback").glob(f"mixer-{kind}-*.wav"):
                parsed = _track_key(path, kind)
                if parsed and parsed[1] == fingerprint and _cached(path):
                    found[kind].add(parsed[0])
    return sorted(found["mr"] & found["vocals"])


def load_cached(
    lib: library.Library,
    song: library.Song,
    kind: Literal["mr", "vocals"],
    method: MrMethod,
    semitones: int,
) -> audio.Audio | None:
    """편집기에서 만들어 둔 키 변경 결과를 읽는다.

    없거나 결과가 바뀌었으면 None을 돌려주고, 내보내기가 새로 만든다.
    """
    with lib.lock:
        try:
            current = _checked(lib, song, False)
        except ValueError:
            return None
        folder = lib.folder(current.id)
        fingerprint = _fingerprint(current, folder, None if kind == "vocals" else method, False)
        found = _cached(folder / ".playback" / _track_name(kind, semitones, fingerprint))
        if found is None:
            return None
        path, gain = found
        try:
            with wave.open(str(path), "rb") as stream:
                if stream.getsampwidth() != 2 or stream.getframerate() != audio.SAMPLE_RATE:
                    return None
                channels = stream.getnchannels()
                frames = stream.readframes(stream.getnframes())
        except (OSError, EOFError, wave.Error):
            return None
    data = np.frombuffer(frames, dtype="<i2").astype(np.float32)
    samples = data.reshape(-1, channels).T / np.float32(32767) * np.float32(gain)
    return np.ascontiguousarray(samples, dtype=np.float32)


def reduction(
    lib: library.Library,
    song: library.Song,
    method: MrMethod,
    guide: bool,
    db: float,
    memo: PeakCache | None = None,
    semitones: int = 0,
) -> float:
    if method == "subtract":
        _check_recovered_source(lib, song)
    with lib.lock:
        song = _checked(lib, song, guide)
        folder = lib.folder(song.id)
        fingerprint = _fingerprint(song, folder, method, guide)
        signature = json.dumps(
            [song.id, fingerprint, method, guide, db if guide else None, semitones]
        )
        hit = memo.get(signature) if memo is not None else None
        if hit is not None:
            return hit
        stems, notes = _data(lib, song, guide, copy_stems=True)
    # 키를 바꿨으면 편집기가 만들어 둔 같은 키의 MR을 다시 쓴다. 가이드 음량만 바꿀 때마다
    # 곡 전체 키 변환을 다시 돌지 않게 한다(없으면 직접 만든다).
    shifted = load_cached(lib, song, "mr", method, semitones) if semitones else None
    if shifted is not None and shifted.shape == stems.vocals.shape:
        result = shifted
    else:
        if method == "stems":
            mix = stems.accompaniment
        else:
            old_sha = library.require_source(song).audio_sha256
            mix = lib.load_source_audio(song)
            if library.require_source(song).audio_sha256 != old_sha:
                raise ValueError(
                    "원본 영상에서 추출 음원을 다시 만들었는데 이전과 달라졌습니다. "
                    "만들기를 다시 해 주세요."
                )
            if mix.shape != stems.vocals.shape:
                raise ValueError("원곡과 분리 결과의 길이가 다릅니다.")
        result = pipeline.mix_audio(mix, stems, semitones, method)
        del mix
    del shifted
    if notes is not None:
        result = pipeline.add_guide(result, notes, stems.vocals, semitones, db)
    del stems, notes
    gain = audio.peak_gain(result)
    value = 20 * math.log10(gain) if gain < 1 else 0.0
    with lib.lock:
        _verify(lib, song, method, guide, fingerprint)
        if memo is not None:
            memo.put(signature, value)
    return value


def key_preview(
    lib: library.Library,
    song: library.Song,
    steps: int,
    gender: keys.GenderSwitch | None,
    start: float,
    duration: float,
    method: MrMethod,
    guide: bool,
    db: float,
    peak_guide: bool | None = None,
    memo: PeakCache | None = None,
) -> tuple[Path, float, float]:
    semitones = keys.total_semitones(gender, steps)
    peak_guide = guide if peak_guide is None else peak_guide
    if method == "subtract":
        _check_recovered_source(lib, song)
    with lib.lock:
        song = _checked(lib, song, guide or peak_guide)
        folder = lib.folder(song.id)
        fingerprint = _fingerprint(song, folder, method, guide)
        peak_fingerprint = _fingerprint(song, folder, method, peak_guide)
        headers = cache.stem_headers(folder / "stems")
        if headers is None:
            raise ValueError("보컬 분리 결과를 읽을 수 없습니다.")
        size = headers[0][0][1]
        if not math.isfinite(start) or start < 0 or start >= size / audio.SAMPLE_RATE:
            raise ValueError("시작 위치는 곡 길이 안이어야 합니다.")
        if not math.isfinite(duration) or not 0 < duration <= 20:
            raise ValueError("미리듣기는 20초 이내여야 합니다.")
        first = int(start * audio.SAMPLE_RATE)
        last = min(size, first + int(duration * audio.SAMPLE_RATE))
        if last <= first:
            raise ValueError("미리듣기 구간이 너무 짧습니다.")
        signature = [fingerprint, semitones, first, last, method, guide, db if guide else None]
        key = hashlib.sha256(json.dumps(signature, sort_keys=True).encode()).hexdigest()
        path = folder / ".playback" / f"key-{key}.wav"
        found = _cached(path)
    value = reduction(lib, song, method, peak_guide, db, memo, semitones)
    if found is None:
        # 곡 전체 피크의 사본을 놓은 뒤 구간용 스템을 읽는다.
        with lib.lock:
            _verify(lib, song, method, guide, fingerprint)
            _verify(lib, song, method, peak_guide, peak_fingerprint)
            song = lib.read(song.id)
            stems, notes = _data(lib, song, guide, copy_stems=True)
        margin = int(KEY_MARGIN_SECONDS * audio.SAMPLE_RATE)
        left, right = max(0, first - margin), min(size, last + margin)
        if method == "stems":
            mix = stems.accompaniment
        else:
            old_sha = library.require_source(song).audio_sha256
            mix = lib.load_source_audio(song)
            if library.require_source(song).audio_sha256 != old_sha:
                raise ValueError(
                    "원본 영상에서 추출 음원을 다시 만들었는데 이전과 달라졌습니다. "
                    "만들기를 다시 해 주세요."
                )
            if mix.shape != stems.vocals.shape:
                raise ValueError("원곡과 분리 결과의 길이가 다릅니다.")
        excerpt = Stems(stems.vocals[:, left:right], stems.accompaniment[:, left:right])
        shifted = pipeline.mix_audio(mix[:, left:right], excerpt, semitones, method)
        result = shifted[:, first - left : last - left]
        if notes is not None:
            full_guide = melody.guide_track(notes, stems.vocals, semitones, db)
            result = result + full_guide[:, first:last]
            del full_guide
        del mix, stems, notes, excerpt, shifted
        temp, gain = _wav(lib.root, result)
    else:
        temp = None
        gain = found[1]
    try:
        with lib.lock:
            _verify(lib, song, method, guide, fingerprint)
            _verify(lib, song, method, peak_guide, peak_fingerprint)
            if temp is not None:
                _publish_wav(temp, path, gain)
            os.utime(path, None)
            paths = sorted(
                path.parent.glob("key-*.wav"), key=lambda p: p.stat().st_mtime_ns, reverse=True
            )
            for old in paths[KEY_CACHE_COUNT:]:
                _remove_old(old)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)
    return path, gain, value
