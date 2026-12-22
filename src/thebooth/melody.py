"""f0를 반음 음표로 정리하고 배음 사인파 가이드를 만든다."""

from itertools import pairwise

import numpy as np
import numpy.typing as npt

from thebooth.audio import SAMPLE_RATE, Audio
from thebooth.note import Note as Note
from thebooth.pitch import F0Track

MIN_NOTE_SECONDS = 0.08
MERGE_GAP_SECONDS = 0.05
# 음을 바꾸는 비용(반음 x 10ms 프레임). 1반음 차이는 80ms 넘게 이어져야 다른 음으로 본다.
CHANGE_COST = 8.0
# 프레임 하나가 줄 수 있는 최대 벌점(반음). 옥타브 튐 한두 프레임이 음을 바꾸지 못하게 한다.
MAX_DEVIATION = 2.0
# 조성 밖 음에 더하는 벌점(반음). 두 반음 사이에 걸친 애매한 음만 조성 쪽으로 기운다.
OUT_OF_SCALE_COST = 0.2
MIN_SCALE_FIT = 0.9
MIN_TUNING_FOCUS = 0.4
STEADY_SEMITONES = 0.05
MAJOR_SCALE = (0, 2, 4, 5, 7, 9, 11)
ATTACK_SECONDS = 0.01
RELEASE_SECONDS = 0.05
ACTIVE_THRESHOLD = 1e-4
# 음표 처리 상수나 알고리즘을 바꾸면 올려 옛 음표 캐시를 무효화한다.
MELODY_CACHE_VERSION = 3

Floats = npt.NDArray[np.float64]


def _tuning(phrases: list[Floats]) -> float:
    """곡 전체가 반음 격자에서 벗어난 정도(반음). 한쪽으로 모이지 않으면 0."""
    steady = np.concatenate(
        [phrase[1:][np.abs(np.diff(phrase)) < STEADY_SEMITONES] for phrase in phrases]
    )
    if steady.size == 0:
        return 0.0
    mean = np.exp(2j * np.pi * steady).mean()
    return float(np.angle(mean) / (2 * np.pi)) if abs(mean) >= MIN_TUNING_FOCUS else 0.0


def _scale_cost(notes: list[Note]) -> Floats:
    """음이름별 벌점. 곡의 음 대부분을 담는 장음계(나란한 단음계)가 없으면 모두 0."""
    seconds = np.zeros(12)
    for note in notes:
        seconds[note.midi % 12] += note.end - note.start
    scales = [[(root + step) % 12 for step in MAJOR_SCALE] for root in range(12)]
    best = max(scales, key=lambda scale: float(seconds[scale].sum()))
    cost = np.zeros(12)
    if notes and seconds[best].sum() >= MIN_SCALE_FIT * seconds.sum():
        cost[:] = OUT_OF_SCALE_COST
        cost[best] = 0
    return cost


def _steps(phrase: Floats, scale_cost: Floats) -> npt.NDArray[np.int64]:
    """음높이 벗어남과 음 바꿈 비용의 합이 가장 작은 반음 열을 찾는다(Viterbi)."""
    pitches = np.arange(int(np.floor(phrase.min())), int(np.ceil(phrase.max())) + 1)
    deviation = np.minimum(np.abs(phrase[:, None] - pitches), MAX_DEVIATION)
    frame_cost = deviation + scale_cost[pitches % 12]
    stay = np.arange(len(pitches))
    previous = np.empty(frame_cost.shape, dtype=np.int64)
    total = frame_cost[0]
    for i in range(1, len(phrase)):
        best = int(total.argmin())
        changed = total[best] + CHANGE_COST
        previous[i] = np.where(total <= changed, stay, best)
        total = np.minimum(total, changed) + frame_cost[i]
    path = np.empty(len(phrase), dtype=np.int64)
    path[-1] = total.argmin()
    for i in range(len(phrase) - 1, 0, -1):
        path[i - 1] = previous[i][path[i]]
    return pitches[path]


def _phrase_notes(
    starts: list[int], phrases: list[Floats], scale_cost: Floats, hop_seconds: float
) -> list[Note]:
    notes: list[Note] = []
    for first, phrase in zip(starts, phrases, strict=True):
        steps = _steps(phrase, scale_cost)
        edges = [0, *(np.flatnonzero(np.diff(steps)) + 1).tolist(), len(steps)]
        for i, j in pairwise(edges):
            note = Note((first + i) * hop_seconds, (first + j) * hop_seconds, int(steps[i]))
            if note.end - note.start < MIN_NOTE_SECONDS - 1e-9:
                continue
            if (
                notes
                and note.midi == notes[-1].midi
                and note.start - notes[-1].end <= MERGE_GAP_SECONDS + 1e-9
            ):
                notes[-1] = Note(notes[-1].start, note.end, note.midi)
            else:
                notes.append(note)
    return notes


def to_notes(track: F0Track) -> list[Note]:
    """10ms f0를 악보처럼 정리한다. 떨림·밀어 올림은 이웃 음에 합치고 조율·조성을 참고한다."""
    voiced = track.f0 > 0
    edges = np.flatnonzero(np.diff(np.concatenate(([False], voiced, [False])).astype(np.int8)))
    starts, ends = edges[::2].tolist(), edges[1::2].tolist()
    if not starts:
        return []
    phrases = [
        69 + 12 * np.log2(track.f0[i:j].astype(np.float64) / 440)
        for i, j in zip(starts, ends, strict=True)
    ]
    tuning = _tuning(phrases)
    phrases = [phrase - tuning for phrase in phrases]
    draft = _phrase_notes(starts, phrases, np.zeros(12), track.hop_seconds)
    scale_cost = _scale_cost(draft)
    if not scale_cost.any():
        return draft
    return _phrase_notes(starts, phrases, scale_cost, track.hop_seconds)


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
