"""마이크에 섞여 들어온, 앱이 튼 소리를 뺀다."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

import numpy as np
from scipy import fft, signal

WINDOW_SECONDS = 0.046
BLOCK_SECONDS = 8.0
TAIL_SECONDS = 0.25
LEAD_SECONDS = 0.012
MAX_DELAY_SECONDS = 0.6
REGULARIZATION = 1e-3
PASSES = 2
BINS_AT_ONCE = 32
SILENCE = 1e-5
SPEAKER_DROP_DB = 6.0
VOICE_SPREAD_DB = 17.0
AUDIBLE_DB = 13.0


def _part(sound: np.ndarray, begin: int, end: int) -> np.ndarray:
    """한 구간만 읽는다. 긴 녹음은 파일에 둔 채 덩어리씩 푼다."""
    part = np.asarray(sound[..., max(0, begin) : max(0, end)])
    scale = 1 / 32767 if part.dtype.kind == "i" else 1
    return part.astype(np.float32) * np.float32(scale)


def _delay(mic: np.ndarray, reference: np.ndarray, rate: int) -> int:
    """reference가 mic에 몇 샘플 늦게 들리는지 찾는다."""
    size = fft.next_fast_len(len(mic) + len(reference), real=True)
    cross = fft.rfft(mic, size) * np.conj(fft.rfft(reference, size))
    cross /= np.abs(cross) + 1e-3 * np.abs(cross).max() + 1e-20
    found = np.abs(fft.irfft(cross, size)[: round(MAX_DELAY_SECONDS * rate)])
    return int(np.argmax(found))


def _echo(mic: np.ndarray, reference: np.ndarray, rate: int) -> np.ndarray:
    """한 덩어리에서 방·스피커를 거친 reference(채널, 샘플)를 최소제곱으로 찾는다."""
    window = 2 ** round(np.log2(WINDOW_SECONDS * rate))
    hop = window // 4
    options = {"fs": rate, "nperseg": window, "noverlap": window - hop, "window": "hann"}
    heard = signal.stft(mic, **options)[2].astype(np.complex64)
    played = signal.stft(reference, **options)[2].astype(np.complex64)
    bins, frames = heard.shape
    channels = len(played)
    taps = round(TAIL_SECONDS * rate / hop) + 1
    found = np.zeros_like(heard)
    identity = np.eye(taps * channels, dtype=np.complex64)
    for first in range(0, bins, BINS_AT_ONCE):
        target = heard[first : first + BINS_AT_ONCE]
        past = np.zeros((len(target), frames, taps * channels), np.complex64)
        for channel, source in enumerate(played[:, first : first + BINS_AT_ONCE]):
            for tap in range(taps):
                past[:, tap:, channel * taps + tap] = source[:, : frames - tap]
        weight = np.ones(target.shape, np.float32)
        estimate = np.zeros_like(target)
        for _ in range(PASSES):
            weighted = (past * weight[..., None]).conj().transpose(0, 2, 1)
            normal = weighted @ past
            level = np.trace(normal, axis1=1, axis2=2).real / len(identity)
            normal += (REGULARIZATION * level + 1e-9)[:, None, None] * identity
            estimate = (past @ np.linalg.solve(normal, weighted @ target[..., None]))[..., 0]
            power = np.abs(target - estimate) ** 2
            weight = 1 / (power + 1e-2 * power.mean(axis=1, keepdims=True) + 1e-14)
            weight = (weight / weight.mean(axis=1, keepdims=True)).astype(np.float32)
        found[first : first + BINS_AT_ONCE] = estimate
    sound = signal.istft(found, **options)[1][: len(mic)].astype(np.float32)
    return np.pad(sound, (0, len(mic) - len(sound)))


def estimate(
    mic: np.ndarray,
    reference: np.ndarray,
    rate: int,
    on_progress: Callable[[float], None] = lambda _: None,
) -> np.ndarray:
    """mic(1차원) 안에서 reference(채널, 샘플)가 차지하는 소리. 빼는 것은 부르는 쪽이 한다."""
    size = len(mic)
    result, total = np.zeros(size, np.float32), np.zeros(size, np.float32)
    block, warm = round(BLOCK_SECONDS * rate), round((TAIL_SECONDS + WINDOW_SECONDS) * rate)
    starts = range(0, max(1, size - block // 2), block // 2)
    for index, start in enumerate(starts):
        begin, end = max(0, start - warm), min(size, start + block)
        part, played = _part(mic, begin, end), _part(reference, begin, end)
        if len(part) > warm and np.abs(played).max() > SILENCE and np.abs(part).max() > SILENCE:
            shift = max(0, _delay(part, played.mean(axis=0), rate) - round(LEAD_SECONDS * rate))
            early = _part(reference, begin - shift, end - shift)
            early = np.pad(early, ((0, 0), (len(part) - early.shape[1], 0)))
            echo = _echo(part, early, rate)[start - begin :]
        else:
            echo = np.zeros(end - start, np.float32)
        fade = np.maximum(np.hanning(end - start + 2)[1:-1], 1e-3).astype(np.float32)
        result[start:end] += echo * fade
        total[start:end] += fade
        on_progress((index + 1) / len(starts))
    return result / np.maximum(total, 1e-6)


@dataclass(frozen=True)
class Leak:
    """뺀 뒤에도 남은 소리의 판정.

    speaker: 앱이 튼 소리가 마이크에 들어왔는지(이어폰이면 False).
    clean: 남은 소리와 목소리를 구분할 수 있는지.
    audible: 10ms마다, 남은 소리가 아니라 목소리로 볼 만큼 큰지.
    """

    speaker: bool
    clean: bool
    audible: np.ndarray


def _level(sound: np.ndarray, hop: int) -> np.ndarray:
    """10ms 간격, 50ms 창의 크기(dB)."""
    count = len(sound) // hop + 1
    power = np.zeros(count)
    for first in range(0, count, 1000):
        part = np.asarray(sound[first * hop : (first + 1000) * hop], np.float64) ** 2
        part = np.pad(part, (0, -len(part) % hop)).reshape(-1, hop).mean(axis=1)
        power[first : first + len(part)] = part
    return 10 * np.log10(np.convolve(power, np.ones(5) / 5, "same") + 1e-14)


def leak(mic: np.ndarray, echo: np.ndarray, rate: int) -> Leak:
    """남은 소리는 튼 소리보다 늘 비슷한 만큼 작고, 목소리는 들쭉날쭉하다는 차이로 가른다."""
    hop = rate // 100
    heard, played, left = _level(mic, hop), _level(echo, hop), _level(mic - echo, hop)
    active = played > max(np.percentile(played, 95) - 20, 20 * np.log10(SILENCE))
    if not active.any() or np.percentile((left - heard)[active], 5) > -SPEAKER_DROP_DB:
        return Leak(False, True, np.ones(len(heard), bool))
    over = left - played
    low, high = np.percentile(over[active], (10, 90))
    return Leak(True, bool(high - low >= VOICE_SPREAD_DB), over > -AUDIBLE_DB)
