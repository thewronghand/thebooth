"""f0를 반음 음표로 정리하고 배음 사인파 가이드를 만든다."""

from dataclasses import dataclass

import numpy as np
from scipy.signal import medfilt

from thebooth.audio import SAMPLE_RATE, Audio
from thebooth.pitch import F0Track

MEDIAN_FRAMES = 9
MIN_NOTE_SECONDS = 0.08
MERGE_GAP_SECONDS = 0.05
ATTACK_SECONDS = 0.01
RELEASE_SECONDS = 0.05
ACTIVE_THRESHOLD = 1e-4
# 음표 처리 상수나 알고리즘을 바꾸면 올려 옛 음표 캐시를 무효화한다.
MELODY_CACHE_VERSION = 2


@dataclass(frozen=True)
class Note:
    start: float
    end: float
    midi: int


def to_notes(track: F0Track) -> list[Note]:
    """10ms f0를 중앙값 필터·반음 반올림·짧은 틈 잇기로 정리한다."""
    f0 = track.f0
    if f0.size == 0:
        return []
    voiced = f0 > 0
    midi = np.zeros_like(f0)
    midi[voiced] = 69 + 12 * np.log2(f0[voiced] / 440)
    smooth = medfilt(midi, MEDIAN_FRAMES)
    smooth[~voiced] = 0
    quantized = np.where(voiced, np.round(smooth), 0).astype(int)

    notes: list[Note] = []
    i = 0
    while i < len(quantized):
        if quantized[i] == 0:
            i += 1
            continue
        j = i + 1
        while j < len(quantized) and quantized[j] == quantized[i]:
            j += 1
        note = Note(i * track.hop_seconds, j * track.hop_seconds, int(quantized[i]))
        if note.end - note.start < MIN_NOTE_SECONDS - 1e-9:
            i = j
            continue
        if (
            notes
            and note.midi == notes[-1].midi
            and note.start - notes[-1].end <= MERGE_GAP_SECONDS + 1e-9
        ):
            notes[-1] = Note(notes[-1].start, note.end, note.midi)
        else:
            notes.append(note)
        i = j
    return notes


def synth(notes: list[Note], length: int, semitones: int, sample_rate: int) -> Audio:
    """기본음과 두 배음으로 합성한다. 키는 오디오가 아니라 음표를 옮긴다."""
    out = np.zeros(length, dtype=np.float32)
    for note in notes:
        frequency = 440 * 2 ** ((note.midi + semitones - 69) / 12)
        start = int(note.start * sample_rate)
        end = min(length, int((note.end + RELEASE_SECONDS) * sample_rate))
        if start >= end:
            continue
        t = np.arange(end - start) / sample_rate
        wave = (
            np.sin(2 * np.pi * frequency * t)
            + 0.3 * np.sin(4 * np.pi * frequency * t)
            + 0.12 * np.sin(6 * np.pi * frequency * t)
        )
        envelope = np.ones(end - start)
        attack = int(ATTACK_SECONDS * sample_rate)
        envelope[:attack] = np.linspace(0, 1, attack)[: end - start]
        held = int((note.end - note.start) * sample_rate)
        if held < end - start:
            envelope[held:] *= np.linspace(1, 0, end - start - held)
        out[start:end] += (wave * envelope).astype(np.float32)
    return out


def guide_track(
    notes: list[Note], reference_vocals: Audio, semitones: int, level_db: float
) -> Audio:
    """가이드가 울리는 구간에서 원래 보컬 대비 dB로 음량을 맞춘다."""
    length = reference_vocals.shape[1]
    guide = synth(notes, length, semitones, SAMPLE_RATE)
    active = np.abs(guide) > ACTIVE_THRESHOLD
    if not active.any():
        return np.zeros((2, length), dtype=np.float32)
    vocals = reference_vocals.mean(axis=0)[active]
    vocal_rms = float(np.sqrt(np.mean(vocals.astype(np.float64) ** 2)))
    if vocal_rms == 0:
        return np.zeros((2, length), dtype=np.float32)
    guide_rms = float(np.sqrt(np.mean(guide[active].astype(np.float64) ** 2)))
    guide *= vocal_rms * 10 ** (level_db / 20) / guide_rms
    return np.stack((guide, guide))
