"""연습하며 부른 녹음의 채점 재료(음높이)와 반주를 합친 파일."""

from __future__ import annotations

import json
import math
import re
import wave
from collections.abc import Callable, Sequence
from dataclasses import asdict, dataclass, replace
from pathlib import Path
from typing import TYPE_CHECKING, Literal, TypedDict

import numpy as np

from thebooth import audio, echo, export_files, library, playback
from thebooth.progress import Progress
from thebooth.stems import MrMethod

if TYPE_CHECKING:
    from thebooth.pitch import PitchExtractor

FOLDER = "recordings"
INPUT = "input.s16"
VOICE = "voice.s16"
BACKING = "backing.s16"
PITCH = "pitch.json"
META = "meta.json"
INPUT_CHANNELS = 3  # 마이크, 앱이 튼 소리 왼쪽·오른쪽
RATE = audio.SAMPLE_RATE
INT16 = 32767
JOIN_SAMPLES = 2
KEY_FADE = round(0.03 * RATE)
VOICE_FADE = round(0.015 * RATE)
EDGE_FADE = round(0.3 * RATE)
LOUD_FRAME = round(0.05 * RATE)
MAX_VOICE_DB = 36.0
MP3_QUALITY = "256"
MAX_READ_FRAMES = 30 * RATE
_ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")

PitchFactory = Callable[[], tuple["PitchExtractor", str]]


class RecordingNotFound(ValueError):
    def __init__(self) -> None:
        super().__init__("녹음을 찾을 수 없습니다.")


@dataclass(frozen=True)
class Take:
    """녹음 파일의 frame부터 frames개가 곡의 position(초)부터, semitones 키로 부른 소리다."""

    frame: int
    frames: int
    position: float
    semitones: int


@dataclass(frozen=True)
class Segment:
    """곡 시간(샘플) start~end를 녹음 파일 frame부터의 소리로 채운다."""

    start: int
    end: int
    frame: int
    semitones: int


@dataclass(frozen=True)
class Analysis:
    start: float
    duration: float
    speaker: bool
    clean: bool
    backing_gain: float
    voice_gain: float


def folder(cache_root: Path, recording_id: str) -> Path:
    found = cache_root / FOLDER / recording_id
    if not _ID.fullmatch(recording_id) or not (found / INPUT).is_file():
        raise RecordingNotFound
    return found


def segments(takes: Sequence[Take]) -> list[Segment]:
    """같은 곳을 여러 번 불렀으면 마지막 것만 남긴, 곡 시간 순서의 구간."""
    kept: list[Segment] = []
    for take in takes:
        start = round(take.position * RATE)
        new = Segment(start, start + take.frames, take.frame, take.semitones)
        rest: list[Segment] = []
        for old in kept:
            if old.start < new.start:
                rest.append(replace(old, end=min(old.end, new.start)))
            if old.end > new.end:
                cut = max(old.start, new.end)
                rest.append(replace(old, start=cut, frame=old.frame + cut - old.start))
        kept = [*rest, new]
    kept.sort(key=lambda item: item.start)
    return [item for item in kept if item.end > item.start]


def _continues(left: Segment, right: Segment) -> bool:
    """키만 바꾸고 이어서 부른 곳인지."""
    return (
        abs(right.start - left.end) <= JOIN_SAMPLES
        and abs(left.frame + left.end - left.start - right.frame) <= JOIN_SAMPLES
    )


def place_voice(voice: np.ndarray, parts: Sequence[Segment], origin: int, size: int) -> np.ndarray:
    """녹음을 곡 시간에 놓는다. 끊긴 자리만 짧게 줄여 딱 소리를 막는다."""
    result = np.zeros(size, np.float32)
    for index, part in enumerate(parts):
        before = index > 0 and _continues(parts[index - 1], part)
        after = index + 1 < len(parts) and _continues(part, parts[index + 1])
        end = parts[index + 1].start if after else part.end
        sound = np.array(voice[part.frame : part.frame + end - part.start], np.float32)
        fade = min(VOICE_FADE, len(sound) // 2)
        ramp = np.linspace(0, 1, fade, endpoint=False, dtype=np.float32)
        if not before and fade:
            sound[:fade] *= ramp
        if not after and fade:
            sound[-fade:] *= ramp[::-1]
        at = part.start - origin
        result[at : at + len(sound)] = sound[: size - at]
    return result


def key_runs(parts: Sequence[Segment]) -> list[tuple[int, int, int]]:
    """부른 범위 전체의 (시작, 끝, 키). 부르지 않은 사이는 앞에서 부르던 키로 잇는다."""
    runs: list[tuple[int, int, int]] = []
    for part in parts:
        if runs and runs[-1][2] == part.semitones:
            runs[-1] = (runs[-1][0], part.end, part.semitones)
        else:
            if runs:
                runs[-1] = (runs[-1][0], part.start, runs[-1][2])
            runs.append((part.start, part.end, part.semitones))
    return runs


def _read_track(path: Path, start: int, end: int) -> np.ndarray:
    """키별 MR WAV의 한 구간을 (2, 샘플)로 읽는다. 곡 밖은 무음이다."""
    result = np.zeros((2, end - start), np.float32)
    with wave.open(str(path), "rb") as stream:
        first, last = max(0, start), min(stream.getnframes(), end)
        if last > first:
            stream.setpos(first)
            raw = np.frombuffer(stream.readframes(last - first), "<i2")
            sound = raw.reshape(-1, stream.getnchannels()).T / np.float32(INT16)
            result[:, first - start : last - start] = sound
    return result


def backing(
    tracks: dict[int, tuple[Path, float]], runs: Sequence[tuple[int, int, int]]
) -> np.ndarray:
    """부른 키를 따라가는 MR. 키가 바뀌는 자리는 겹쳐 넘긴다."""
    origin, size = runs[0][0], runs[-1][1] - runs[0][0]
    result = np.zeros((2, size), np.float32)
    half = KEY_FADE // 2
    rise = np.sin(np.linspace(0, math.pi / 2, 2 * half, dtype=np.float32))
    for index, (start, end, semitones) in enumerate(runs):
        first = start if index == 0 else max(origin, start - half)
        last = end if index == len(runs) - 1 else min(origin + size, end + half)
        path, gain = tracks[semitones]
        sound = _read_track(path, first, last) * np.float32(gain)
        edge = min(len(rise), sound.shape[1])
        if index > 0:
            sound[:, :edge] *= rise[:edge]
        if index < len(runs) - 1:
            sound[:, -edge:] *= rise[::-1][-edge:]
        result[:, first - origin : last - origin] += sound
    return result


def loudness(sound: np.ndarray) -> float:
    """쉬는 곳을 뺀, 소리가 나는 동안의 RMS."""
    count = len(sound) // LOUD_FRAME
    if count == 0:
        return 0.0
    frames = np.asarray(sound[: count * LOUD_FRAME], np.float32).reshape(count, LOUD_FRAME)
    power = (frames**2).mean(axis=1)
    loud = power[power > np.percentile(power, 95) * 1e-2]
    return float(np.sqrt(loud.mean())) if len(loud) else 0.0


def _store(path: Path, sound: np.ndarray) -> float:
    """(채널, 샘플)을 16비트로 쓰고 되돌릴 배율을 돌려준다."""
    gain = max(float(np.abs(sound).max(initial=0.0)), 1e-6)
    with path.open("wb") as stream:
        for start in range(0, sound.shape[1], RATE * 10):
            part = sound[:, start : start + RATE * 10].T / gain
            stream.write((part * INT16).astype("<i2").tobytes())
    return gain


def _voice(mic: np.ndarray, played: np.ndarray, progress: Progress) -> tuple[np.ndarray, echo.Leak]:
    def advance(done: float) -> None:
        progress.check_cancelled()
        progress.advance(round(done * 1000))

    progress.stage("clean", 1000)
    heard = echo.estimate(mic, played, RATE, advance)
    sound = np.asarray(mic, np.float32) / np.float32(INT16)
    leak = echo.leak(sound, heard, RATE)
    if leak.speaker:
        sound -= heard
    return sound, leak


def analyze(
    lib: library.Library,
    song: library.Song,
    target: Path,
    takes: Sequence[Take],
    method: MrMethod,
    pitch_factory: PitchFactory,
    progress: Progress,
) -> Analysis:
    samples = np.memmap(target / INPUT, "<i2", "r")
    whole = len(samples) // INPUT_CHANNELS * INPUT_CHANNELS
    raw = samples[:whole].reshape(-1, INPUT_CHANNELS).T
    (target / META).unlink(missing_ok=True)
    if not takes or any(take.frame + take.frames > raw.shape[1] for take in takes):
        raise ValueError("녹음이 중간에 잘렸습니다.")
    voice, leak = _voice(raw[0], raw[1:], progress)

    progress.stage("pitch")
    extract, _device = pitch_factory()
    f0 = extract(voice[None]).f0
    audible = np.pad(leak.audible, (0, max(0, len(f0) - len(leak.audible))))[: len(f0)]
    found = [round(float(value), 2) for value in np.where(audible, f0, 0)]
    (target / PITCH).write_text(json.dumps({"hop": 0.01, "f0": found}), encoding="utf-8")
    del extract

    parts = segments(takes)
    runs = key_runs(parts)
    progress.stage("mix")
    tracks: dict[int, tuple[Path, float]] = {}
    for _start, _end, semitones in runs:
        progress.check_cancelled()
        if semitones not in tracks:
            tracks[semitones] = playback.track(lib, song, "mr", method, semitones)
    mr = backing(tracks, runs)
    origin, size = runs[0][0], mr.shape[1]
    sung = place_voice(voice, parts, origin, size)
    original, original_gain = playback.track(lib, song, "vocals", method)
    with wave.open(str(original), "rb") as stream:
        length = stream.getnframes()
    wanted = loudness(_read_track(original, 0, length).mean(axis=0)) * original_gain
    mine = loudness(sung)
    level = min(wanted / mine, 10 ** (MAX_VOICE_DB / 20)) if mine > 0 and wanted > 0 else 1.0
    result = Analysis(
        start=origin / RATE,
        duration=size / RATE,
        speaker=leak.speaker,
        clean=leak.clean,
        backing_gain=_store(target / BACKING, mr),
        voice_gain=_store(target / VOICE, sung[None] * np.float32(level)),
    )
    (target / META).write_text(json.dumps(asdict(result)), encoding="utf-8")
    return result


def read_sound(target: Path, kind: Literal["voice", "backing"], frame: int, frames: int) -> bytes:
    if not (target / META).is_file():
        raise RecordingNotFound
    size = 2 * (1 if kind == "voice" else 2)
    with (target / (VOICE if kind == "voice" else BACKING)).open("rb") as stream:
        stream.seek(frame * size)
        return stream.read(frames * size)


class RecordedPitch(TypedDict):
    hop: float
    f0: list[float]


def pitch_of(target: Path) -> RecordedPitch:
    if not (target / META).is_file():
        raise RecordingNotFound
    value: RecordedPitch = json.loads((target / PITCH).read_text(encoding="utf-8"))
    return value


def mixed(target: Path, voice_db: float) -> np.ndarray:
    meta = json.loads((target / META).read_text(encoding="utf-8"))
    backing_sound = np.fromfile(target / BACKING, "<i2").reshape(-1, 2).T.astype(np.float32)
    backing_sound *= np.float32(meta["backing_gain"] / INT16)
    voice = np.fromfile(target / VOICE, "<i2").astype(np.float32)
    backing_sound += voice * np.float32(meta["voice_gain"] / INT16 * 10 ** (voice_db / 20))
    fade = min(EDGE_FADE, backing_sound.shape[1] // 2)
    ramp = np.linspace(0, 1, fade, endpoint=False, dtype=np.float32)
    if meta["start"] > 0:
        backing_sound[:, :fade] *= ramp
    if fade:
        backing_sound[:, -fade:] *= ramp[::-1]
    return backing_sound


def id3(title: str, artist: str | None) -> bytes:
    """제목·가수를 담은 ID3v2.3 머리."""
    frames = b""
    for name, text in ((b"TIT2", title), (b"TPE1", artist)):
        if text:
            body = b"\x01" + text.encode("utf-16")
            frames += name + len(body).to_bytes(4, "big") + b"\x00\x00" + body
    size = len(frames)
    packed = bytes((size >> shift) & 0x7F for shift in (21, 14, 7, 0))
    return b"ID3\x03\x00\x00" + packed + frames


def export(
    lib: library.Library,
    song: library.Song,
    target: Path,
    output_dir: Path,
    voice_db: float,
    progress: Progress,
) -> Path:
    """반주와 목소리를 합친 MP3를 내보내기 폴더에 넣는다."""
    if not (target / META).is_file():
        raise RecordingNotFound
    progress.stage("mix")
    sound = mixed(target, voice_db)
    progress.check_cancelled()
    with export_files.work_errors(), export_files.workspace(lib.cache_root) as name:
        work = Path(name)
        audio.write_mp3(work / "sound.mp3", sound, quality=MP3_QUALITY)
        tagged = work / "tagged.mp3"
        tagged.write_bytes(id3(song.title, song.artist) + (work / "sound.mp3").read_bytes())
        progress.check_cancelled()
        output = export_files.numbered_path(
            output_dir, f"{export_files.safe_title(song.title)} 녹음", ".mp3"
        )
        export_files.publish(tagged, output, progress)
    return output
