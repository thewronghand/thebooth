"""반주에서 잰 박자·높이별 세기·파형. 원형 박자 계기와 소리를 그리는 비주얼라이저가 쓴다."""

from __future__ import annotations

import base64
from dataclasses import dataclass, field
from typing import NotRequired, TypedDict

import numpy as np

from thebooth.audio import SAMPLE_RATE, Audio
from thebooth.visualizer.common import Slots

BAND_RATE = 30  # 높이별 세기를 초당 몇 번 재는지. 영상 프레임과 같다
BAND_COUNT = 32
LOWEST_HZ, HIGHEST_HZ = 50.0, 12000.0
BAND_RANGE_DB = 42.0  # 그 높이의 큰 소리에서 이만큼 작으면 0
WAVE_RATE = 2000
WAVE_HIGHEST_HZ = 300  # 이보다 높은 소리는 작은 칸에서 톱니로 보인다
BEATS_PER_BAR = 4
_WINDOW = 4096
_CHUNK_FRAMES = 1024
_BEAT_SAMPLE_RATE = 22050
_BEAT_HOP = 512
_BASS_HZ = 150.0
_SILENCE = 1e-4


class SoundBands(TypedDict):
    """`count`개 높이의 세기(0~255)를 `rate` 간격으로 이어 붙인 바이트(base64)."""

    rate: int
    count: int
    data: str


class SoundWave(TypedDict):
    """-1~1을 0~255로 옮긴 파형(base64)."""

    rate: int
    data: str


class SoundBeats(TypedDict):
    at: list[float]
    # 마디가 시작하는 첫 박의 순번(0~3)
    first_bar: int


class VisualizerSound(TypedDict):
    bands: NotRequired[SoundBands]
    wave: NotRequired[SoundWave]
    beats: NotRequired[SoundBeats]


@dataclass(frozen=True)
class SoundParts:
    """고른 비주얼라이저를 그리는 데 필요한 것."""

    bands: bool = False
    wave: bool = False
    beats: bool = False

    @property
    def used(self) -> bool:
        return self.bands or self.wave or self.beats

    def without(self, other: SoundParts) -> SoundParts:
        return SoundParts(
            self.bands and not other.bands,
            self.wave and not other.wave,
            self.beats and not other.beats,
        )


@dataclass(frozen=True)
class MeasuredSound:
    """지금까지 잰 것. 박자를 찾지 못한 곡도 `parts`에는 잰 것으로 남는다."""

    parts: SoundParts = SoundParts()
    sound: VisualizerSound = field(default_factory=lambda: VisualizerSound())

    def joined(self, parts: SoundParts, sound: VisualizerSound) -> MeasuredSound:
        return MeasuredSound(
            SoundParts(
                self.parts.bands or parts.bands,
                self.parts.wave or parts.wave,
                self.parts.beats or parts.beats,
            ),
            {**self.sound, **sound},
        )

    def only(self, parts: SoundParts) -> VisualizerSound:
        chosen: VisualizerSound = {}
        if parts.bands and "bands" in self.sound:
            chosen["bands"] = self.sound["bands"]
        if parts.wave and "wave" in self.sound:
            chosen["wave"] = self.sound["wave"]
        if parts.beats and "beats" in self.sound:
            chosen["beats"] = self.sound["beats"]
        return chosen


def sound_parts(slots: Slots) -> SoundParts:
    return SoundParts(
        bands="spectrum" in slots or "ridge" in slots,
        wave="wave" in slots,
        beats="ring" in slots,
    )


def _mono(audio: Audio) -> np.ndarray[tuple[int], np.dtype[np.float32]]:
    return np.asarray(audio, dtype=np.float32).mean(axis=0)


def _packed(values: np.ndarray[tuple[int, ...], np.dtype[np.float64]]) -> str:
    return base64.b64encode(np.round(np.clip(values, 0.0, 1.0) * 255).astype(np.uint8)).decode()


def _bands(mono: np.ndarray[tuple[int], np.dtype[np.float32]]) -> SoundBands:
    hop = SAMPLE_RATE // BAND_RATE
    count = -(-mono.shape[0] // hop)
    padded = np.pad(mono, (_WINDOW // 2, _WINDOW))
    window = np.hanning(_WINDOW).astype(np.float32)
    edges = np.geomspace(LOWEST_HZ, HIGHEST_HZ, BAND_COUNT + 1) * _WINDOW / SAMPLE_RATE
    lows = np.floor(edges[:-1]).astype(int)
    highs = np.maximum(np.ceil(edges[1:]).astype(int), lows + 1)
    power = np.empty((count, BAND_COUNT))
    frames = np.lib.stride_tricks.sliding_window_view(padded, _WINDOW)[::hop][:count]
    for begin in range(0, count, _CHUNK_FRAMES):
        part = frames[begin : begin + _CHUNK_FRAMES] * window
        spectrum = np.square(np.abs(np.fft.rfft(part, axis=1)))
        for band, (low, high) in enumerate(zip(lows, highs, strict=True)):
            power[begin : begin + _CHUNK_FRAMES, band] = spectrum[:, low:high].max(axis=1)
    db = 10 * np.log10(power + 1e-9)
    # 높은 소리는 원래 작으므로 높이마다 그 곡에서 큰 소리를 기준으로 잰다.
    loud = np.maximum(np.percentile(db, 98, axis=0), db.max() - BAND_RANGE_DB)
    levels = np.clip((db - loud) / BAND_RANGE_DB + 1, 0.0, 1.0)
    if np.abs(mono).max(initial=0.0) < _SILENCE:
        levels[:] = 0.0
    return {"rate": BAND_RATE, "count": BAND_COUNT, "data": _packed(levels)}


def _wave(mono: np.ndarray[tuple[int], np.dtype[np.float32]]) -> SoundWave:
    from scipy.signal import butter, resample_poly, sosfiltfilt

    low = resample_poly(mono, WAVE_RATE // 100, SAMPLE_RATE // 100)
    smooth = butter(2, WAVE_HIGHEST_HZ, fs=WAVE_RATE, output="sos")
    low = sosfiltfilt(smooth, low, padlen=min(len(low) - 1, 15))
    peak = max(float(np.percentile(np.abs(low), 99.5)) if low.size else 0.0, _SILENCE)
    return {"rate": WAVE_RATE, "data": _packed(np.asarray(low / peak, dtype=float) / 2 + 0.5)}


def _downbeat(
    low: np.ndarray[tuple[int], np.dtype[np.float32]],
    mel: np.ndarray[tuple[int, int], np.dtype[np.float32]],
    found: np.ndarray[tuple[int], np.dtype[np.int64]],
) -> int:
    """네 박 가운데 마디의 첫 박. 저음이 새로 울리고 화음이 바뀌는 일이 가장 잦은 박이다."""
    import librosa

    bass = mel[: int(np.searchsorted(librosa.mel_frequencies(n_mels=128), _BASS_HZ))].sum(axis=0)
    rise = np.maximum(np.diff(np.log10(bass + 1e-6), prepend=np.log10(bass[0] + 1e-6)), 0.0)
    hits = np.array([rise[max(0, spot - 2) : spot + 3].max(initial=0.0) for spot in found])
    chroma = librosa.feature.chroma_stft(y=low, sr=_BEAT_SAMPLE_RATE, hop_length=_BEAT_HOP)
    held = librosa.util.sync(chroma, found.tolist(), aggregate=np.median)
    held = held / (np.linalg.norm(held, axis=0) + 1e-6)
    changes = (1 - (held[:, 1:] * held[:, :-1]).sum(axis=0))[: len(found)]
    # 첫 박이 곡의 맨 앞이면 그 앞에 견줄 화음이 없다.
    changes = np.pad(changes, (len(found) - len(changes), 0))
    score = np.zeros(BEATS_PER_BAR)
    for values in (hits, changes):
        score += [
            values[phase::BEATS_PER_BAR].mean() / (values.mean() + 1e-6)
            for phase in range(BEATS_PER_BAR)
        ]
    return int(np.argmax(score))


def _beats(mono: np.ndarray[tuple[int], np.dtype[np.float32]]) -> SoundBeats | None:
    """박의 시각. 박을 찾은 구간 밖(전주 앞, 끝난 뒤)은 같은 간격으로 채운다."""
    if np.abs(mono).max(initial=0.0) < _SILENCE:
        return None
    import librosa

    low = librosa.resample(mono, orig_sr=SAMPLE_RATE, target_sr=_BEAT_SAMPLE_RATE)
    mel = librosa.feature.melspectrogram(y=low, sr=_BEAT_SAMPLE_RATE, hop_length=_BEAT_HOP)
    strength = librosa.onset.onset_strength(S=librosa.power_to_db(mel), sr=_BEAT_SAMPLE_RATE)
    _, found = librosa.beat.beat_track(
        onset_envelope=strength, sr=_BEAT_SAMPLE_RATE, hop_length=_BEAT_HOP
    )
    if len(found) < 2 * BEATS_PER_BAR:
        return None
    frame = _BEAT_HOP / _BEAT_SAMPLE_RATE
    at = np.asarray(found, dtype=float) * frame
    gap = float(np.median(np.diff(at)))
    before = np.arange(int(at[0] / gap), 0, -1)
    after = np.arange(1, int((mono.shape[0] / SAMPLE_RATE - at[-1]) / gap) + 2)
    downbeat = _downbeat(low, mel, np.asarray(found))
    times = np.concatenate([at[0] - before * gap, at, at[-1] + after * gap])
    return {
        "at": [round(float(value), 3) for value in times],
        "first_bar": (downbeat + len(before)) % BEATS_PER_BAR,
    }


def measure_sound(accompaniment: Audio, parts: SoundParts) -> VisualizerSound:
    mono = _mono(accompaniment)
    sound: VisualizerSound = {}
    if mono.shape[0] == 0:
        return sound
    if parts.bands:
        sound["bands"] = _bands(mono)
    if parts.wave:
        sound["wave"] = _wave(mono)
    if parts.beats and (beats := _beats(mono)) is not None:
        sound["beats"] = beats
    return sound
