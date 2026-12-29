"""곡에서 잰 박자·높이별 세기·파형·음. 원형 박자 계기와 소리를 그리는 비주얼라이저가 쓴다."""

from __future__ import annotations

import base64
from collections.abc import Iterable, Mapping
from functools import cached_property
from typing import Literal, NotRequired, TypedDict, cast

import numpy as np

from thebooth.audio import SAMPLE_RATE, Audio
from thebooth.visualizer.common import Slots, SoundSource, SquareStyle
from thebooth.visualizer.tones import SoundTone, find_tones

BAND_RATE = 30  # 높이별 세기를 초당 몇 번 재는지. 영상 프레임과 같다
BAND_COUNT = 32
LEVEL_COUNT = 48  # 그림이 쓰는 높이의 수
LOWEST_HZ, HIGHEST_HZ = 50.0, 12000.0
BAND_RANGE_DB = 42.0  # 그 높이의 큰 소리에서 이만큼 작으면 0
WAVE_RATE = 2000
STEREO_RATE = 2500
WAVE_HIGHEST_HZ = 300  # 이보다 높은 소리는 작은 칸에서 톱니로 보인다
BEATS_PER_BAR = 4
_WINDOW = 4096
_CHUNK_FRAMES = 1024
_BEAT_SAMPLE_RATE = 22050
_BEAT_HOP = 512
_BASS_HZ = 150.0
_SILENCE = 1e-4
# 때림을 찾는 높이의 범위(저음·중음·고음). `LEVEL_COUNT` 가운데 몇째인지다
_HIT_RANGES = ((0, 8), (18, 32), (38, 48))
_HIT_FLOOR = 0.22  # 그 높이에서 가장 큰 때림의 이 비율보다 작으면 버린다
_HIT_GAP = 3  # 이 프레임 안에 또 나온 때림은 같은 때림이다


class SoundBands(TypedDict):
    """`count`개 높이의 세기(0~255)를 `rate` 간격으로 이어 붙인 바이트(base64)."""

    rate: int
    count: int
    data: str


class SoundWave(TypedDict):
    """-1~1을 0~255로 옮긴 파형(base64)."""

    rate: int
    data: str


class SoundStereo(TypedDict):
    """왼쪽·오른쪽 소리의 파형. 담는 방법은 `SoundWave`와 같다."""

    rate: int
    left: str
    right: str


# 때린 때, 높이(0 저음, 1 중음, 2 고음), 세기(0~1)
type SoundHit = tuple[float, int, float]


class SoundBeats(TypedDict):
    at: list[float]
    # 마디가 시작하는 첫 박의 순번(0~3)
    first_bar: int


class SourceSound(TypedDict):
    """한 소리에서 잰 것."""

    bands: NotRequired[SoundBands]
    wave: NotRequired[SoundWave]
    levels: NotRequired[SoundBands]
    # 높이마다 어느 쪽에서 들리는지. 0이 왼쪽, 255가 오른쪽이다
    pan: NotRequired[SoundBands]
    stereo: NotRequired[SoundStereo]
    hits: NotRequired[list[SoundHit]]
    # 반주에서만 잰다. 보컬의 음은 멜로디 음표다
    tones: NotRequired[list[SoundTone]]


class VisualizerSound(TypedDict):
    """칸이 따라갈 소리마다 잰 것. 박자는 무엇을 따라가든 반주에서 잰다."""

    beats: NotRequired[SoundBeats]
    vocals: NotRequired[SourceSound]
    mr: NotRequired[SourceSound]
    both: NotRequired[SourceSound]


SoundPart = Literal["bands", "wave", "levels", "pan", "stereo", "hits", "tones", "beats"]
type SoundNeed = tuple[SoundSource, SoundPart]
type Measured = (
    SoundBands | SoundWave | SoundStereo | SoundBeats | list[SoundHit] | list[SoundTone] | None
)

BEATS: SoundNeed = ("mr", "beats")
TONES: SoundNeed = ("mr", "tones")

# 스타일마다 재야 하는 것. 박자와 음은 칸이 따라갈 소리가 아니라 `BEATS`·`TONES`에서 잰다
STYLE_PARTS: dict[SquareStyle, tuple[SoundPart, ...]] = {
    "ring": ("beats",),
    "spectrum": ("bands",),
    "ridge": ("bands",),
    "wave": ("wave",),
    "curtain": ("levels", "tones"),
    "kurage": ("levels", "tones", "beats"),
    "drift": ("levels", "tones"),
    "string": ("tones", "beats"),
    "ridge_print": ("levels",),
    "spectrum_ink": ("levels",),
    "vector": ("stereo",),
    "glide": ("tones",),
    "polygraph": ("levels", "pan", "hits", "tones", "beats"),
    "radiant": ("levels", "pan", "hits"),
    "tracker": ("levels", "pan", "hits"),
    "plexus": ("levels", "hits"),
    "trace": ("levels", "hits"),
    "score": ("hits", "tones", "beats"),
    "flow": ("levels",),
    "starwords": ("levels", "hits"),
    "berries": ("levels", "hits", "beats"),
    "roots": ("hits", "tones"),
    "form": ("levels", "hits"),
    "constellation": ("levels", "tones", "beats"),
    "scatter": ("levels",),
    "tumbler": ("levels", "hits"),
    "halftone": ("levels",),
    "census": ("tones", "beats"),
    "isobar": ("levels",),
    "tally": ("hits", "tones", "beats"),
    "field_note": ("levels", "pan", "tones"),
    "thread": ("levels", "hits", "tones"),
    "unravel": ("tones",),
    "listening_score": ("levels", "hits", "tones", "beats"),
    "arcs": ("levels", "tones", "beats"),
    "ledger": ("levels", "tones", "beats"),
    "monotype": ("tones",),
    "keys": ("levels", "tones", "beats"),
}


def sound_needs(slots: Slots) -> frozenset[SoundNeed]:
    """고른 비주얼라이저를 그리려면 어느 소리에서 무엇을 재야 하는지."""
    needs: set[SoundNeed] = set()
    for style, source in zip(slots.squares, slots.sources, strict=True):
        for part in STYLE_PARTS.get(style, ()) if style is not None else ():
            if part == "beats":
                needs.add(BEATS)
            elif part != "tones":
                needs.add((source, part))
            elif source != "vocals":
                needs.add(TONES)
    return frozenset(needs)


def needs_vocals(needs: Iterable[SoundNeed]) -> bool:
    return any(source != "mr" for source, _ in needs)


type _Samples = np.ndarray[tuple[int], np.dtype[np.float32]]
type _Grid = np.ndarray[tuple[int, int], np.dtype[np.float64]]


class _Heard:
    """한 소리. 여러 가지를 재도 스펙트럼은 한 번만 구한다."""

    def __init__(self, sound: Audio) -> None:
        self.sound = np.asarray(sound, dtype=np.float32)

    @cached_property
    def mono(self) -> _Samples:
        return self.sound.mean(axis=0)

    @cached_property
    def sides(self) -> tuple[_Grid, _Grid]:
        """왼쪽·오른쪽의 높이별 세기."""
        left, right = self.sound[0], self.sound[-1]
        return _power(left, LEVEL_COUNT), _power(right, LEVEL_COUNT)

    @property
    def silent(self) -> bool:
        return bool(np.abs(self.mono).max(initial=0.0) < _SILENCE)


def _packed(values: np.ndarray[tuple[int, ...], np.dtype[np.float64]]) -> str:
    return base64.b64encode(np.round(np.clip(values, 0.0, 1.0) * 255).astype(np.uint8)).decode()


def _power(samples: _Samples, bands: int) -> _Grid:
    hop = SAMPLE_RATE // BAND_RATE
    count = -(-samples.shape[0] // hop)
    padded = np.pad(samples, (_WINDOW // 2, _WINDOW))
    window = np.hanning(_WINDOW).astype(np.float32)
    edges = np.geomspace(LOWEST_HZ, HIGHEST_HZ, bands + 1) * _WINDOW / SAMPLE_RATE
    lows = np.floor(edges[:-1]).astype(int)
    highs = np.maximum(np.ceil(edges[1:]).astype(int), lows + 1)
    power = np.empty((count, bands))
    frames = np.lib.stride_tricks.sliding_window_view(padded, _WINDOW)[::hop][:count]
    for begin in range(0, count, _CHUNK_FRAMES):
        part = frames[begin : begin + _CHUNK_FRAMES] * window
        spectrum = np.square(np.abs(np.fft.rfft(part, axis=1)))
        for band, (low, high) in enumerate(zip(lows, highs, strict=True)):
            power[begin : begin + _CHUNK_FRAMES, band] = spectrum[:, low:high].max(axis=1)
    return power


def _levels(power: _Grid, *, silent: bool) -> SoundBands:
    db = 10 * np.log10(power + 1e-9)
    # 높은 소리는 원래 작으므로 높이마다 그 곡에서 큰 소리를 기준으로 잰다.
    loud = np.maximum(np.percentile(db, 98, axis=0), db.max() - BAND_RANGE_DB)
    levels = np.clip((db - loud) / BAND_RANGE_DB + 1, 0.0, 1.0)
    if silent:
        levels[:] = 0.0
    return {"rate": BAND_RATE, "count": power.shape[1], "data": _packed(levels)}


def _pan(left: _Grid, right: _Grid) -> SoundBands:
    low, high = np.sqrt(left + 1e-9), np.sqrt(right + 1e-9)
    return {"rate": BAND_RATE, "count": left.shape[1], "data": _packed(high / (low + high))}


def _stereo(sound: np.ndarray[tuple[int, ...], np.dtype[np.float32]]) -> SoundStereo:
    from scipy.signal import resample_poly

    low = np.asarray(resample_poly(sound, STEREO_RATE // 100, SAMPLE_RATE // 100, axis=1), float)
    placed = low / max(float(np.abs(low).max(initial=0.0)), _SILENCE) / 2 + 0.5
    return {"rate": STEREO_RATE, "left": _packed(placed[0]), "right": _packed(placed[-1])}


def _hits(power: _Grid) -> list[SoundHit]:
    """저음·중음·고음이 새로 울린 때."""
    found: list[SoundHit] = []
    for kind, (low, high) in enumerate(_HIT_RANGES):
        energy = power[:, low:high].mean(axis=1)
        loud = np.log10(energy + 1e-3 * energy.mean() + 1e-9)
        rise = np.convolve(np.maximum(np.diff(loud, prepend=loud[0]), 0.0), [0.5, 1, 0.5], "same")
        most = float(rise.max(initial=0.0))
        limit = max(most * _HIT_FLOOR, 1e-3)
        last = -_HIT_GAP - 1
        for frame in range(1, len(rise) - 1):
            before, now, after = rise[frame - 1 : frame + 2]
            if now > limit and now >= before and now > after and frame - last > _HIT_GAP:
                found.append((round(frame / BAND_RATE, 3), kind, round(float(now) / most, 2)))
                last = frame
    return sorted(found)


def _wave(mono: _Samples) -> SoundWave:
    from scipy.signal import butter, resample_poly, sosfiltfilt

    low = resample_poly(mono, WAVE_RATE // 100, SAMPLE_RATE // 100)
    smooth = butter(2, WAVE_HIGHEST_HZ, fs=WAVE_RATE, output="sos")
    low = sosfiltfilt(smooth, low, padlen=min(len(low) - 1, 15))
    peak = max(float(np.percentile(np.abs(low), 99.5)) if low.size else 0.0, _SILENCE)
    return {"rate": WAVE_RATE, "data": _packed(np.asarray(low / peak, dtype=float) / 2 + 0.5)}


def _downbeat(
    low: _Samples,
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


def _beats(mono: _Samples) -> SoundBeats | None:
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


def _measure(heard: _Heard, part: SoundPart) -> Measured:
    match part:
        case "bands":
            return _levels(_power(heard.mono, BAND_COUNT), silent=heard.silent)
        case "wave":
            return _wave(heard.mono)
        case "levels":
            left, right = heard.sides
            return _levels((left + right) / 2, silent=heard.silent)
        case "pan":
            return _pan(*heard.sides)
        case "stereo":
            return _stereo(heard.sound)
        case "hits":
            left, right = heard.sides
            return [] if heard.silent else _hits((left + right) / 2)
        case "tones":
            return [] if heard.silent else find_tones(heard.mono)
        case "beats":
            return _beats(heard.mono)


def measure_sound(
    vocals: Audio | None, accompaniment: Audio, needs: Iterable[SoundNeed]
) -> dict[SoundNeed, Measured]:
    """`vocals`는 반주만 따라가면 없어도 된다. 박자를 찾지 못한 곡의 박자는 None이다."""
    if accompaniment.shape[-1] == 0:
        return dict.fromkeys(needs)
    heard: dict[SoundSource, _Heard] = {"mr": _Heard(accompaniment)}
    if vocals is not None and needs_vocals(needs):
        heard["vocals"] = _Heard(vocals)
        heard["both"] = _Heard(heard["mr"].sound + heard["vocals"].sound)
    return {(source, part): _measure(heard[source], part) for source, part in needs}


def sound_payload(
    measured: Mapping[SoundNeed, Measured], needs: Iterable[SoundNeed]
) -> VisualizerSound | None:
    """`needs`만 골라 담는다. 담을 것이 없으면 None."""
    payload: dict[str, object] = {}
    sources: dict[str, dict[str, Measured]] = {}
    for source, part in sorted(needs):
        value = measured.get((source, part))
        if value is None:
            continue
        if part == "beats":
            payload["beats"] = value
        else:
            sources.setdefault(source, {})[part] = value
    return cast(VisualizerSound, {**payload, **sources}) if payload or sources else None


def transpose_tones(sound: VisualizerSound | None, semitones: int) -> VisualizerSound | None:
    """부르는 키의 음이름이 나오도록 반주에서 찾은 음을 옮긴다."""
    if sound is None or "tones" not in sound.get("mr", {}):
        return sound
    mr = sound["mr"]
    tones = [(start, end, midi + semitones) for start, end, midi in mr["tones"]]
    return {**sound, "mr": {**mr, "tones": tones}}
