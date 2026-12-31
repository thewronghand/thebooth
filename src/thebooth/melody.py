"""f0를 반음 음표로 정리하고 배음 사인파 가이드를 만든다."""

from bisect import bisect_left
from collections.abc import Sequence
from dataclasses import dataclass
from itertools import pairwise
from typing import Literal

import numpy as np
import numpy.typing as npt

from thebooth.audio import SAMPLE_RATE, Audio
from thebooth.note import Note as Note
from thebooth.pitch import F0Track

MIN_NOTE_SECONDS = 0.08
MERGE_GAP_SECONDS = 0.05
# 음절이 시작하는 자리에서 음을 나눌 때 남는 가장 짧은 길이(10ms 프레임)
MIN_SYLLABLE_FRAMES = 6
# 음절이 시작하는 프레임과 음이 바뀌는 프레임이 이만큼 어긋나도 같은 자리로 본다.
ONSET_SLACK = 2
MIN_ONSET_HELD_FRAMES = 5
# 고른 음 가까이(반음)에 정해진 만큼 머물지 않으면 미끄러지며 지나간 자리다.
# 조성 벌점이 0.6반음 떨어진 음까지 고를 수 있어 그보다 넓게 잡는다.
HELD_SEMITONES = 0.65
# 「강하게」도 이보다 긴 음절이나 가사 없이 부른 자리는 음 하나로 펴지 않는다.
MAX_SINGLE_FRAMES = 150
# 조성 밖 음에 더하는 벌점(반음). 두 반음 사이에 걸친 애매한 음을 조성 쪽으로 기울인다.
OUT_OF_SCALE_COST = 0.2
MIN_SCALE_FIT = 0.9
MIN_TUNING_FOCUS = 0.4
STEADY_SEMITONES = 0.05
# 떨림 한 주기(약 180ms)를 평균 내 떨림의 중심을 본다.
TUNING_WINDOW_FRAMES = 19
MAJOR_SCALE = (0, 2, 4, 5, 7, 9, 11)
ATTACK_SECONDS = 0.01
RELEASE_SECONDS = 0.05
# 같은 높이가 이어지면 다음 음이 새로 울리게 앞 음을 이만큼 앞에서부터 줄인다.
REPEAT_FADE_SECONDS = 0.02
ACTIVE_THRESHOLD = 1e-4
# 음표 처리 상수나 알고리즘을 바꾸면 올려 옛 음표 캐시를 무효화한다.
MELODY_CACHE_VERSION = 4

Floats = npt.NDArray[np.float64]
Strength = Literal["none", "light", "normal", "strong"]


@dataclass(frozen=True)
class _Flatten:
    """평탄화 세기.

    `change`는 음을 바꾸는 비용(반음 x 10ms 프레임)이다. 1반음 옆으로 갔다 돌아오는 소리는 두 번
    내므로 「보통」에서는 120ms 넘게 이어져야 다른 음으로 본다(조성 밖 음은 약 150ms).
    `onset_change`는 음절이 시작하는 자리의 비용, `held`는 음으로 보려면 머물러야 하는 프레임이다.
    """

    change: float
    onset_change: float
    held: int
    min_seconds: float
    single: bool = False


STRENGTHS: dict[Strength, _Flatten] = {
    "none": _Flatten(change=1.0, onset_change=0.5, held=4, min_seconds=0.05),
    "light": _Flatten(change=3.0, onset_change=1.0, held=6, min_seconds=0.06),
    "normal": _Flatten(change=6.0, onset_change=2.0, held=8, min_seconds=MIN_NOTE_SECONDS),
    "strong": _Flatten(
        change=16.0, onset_change=2.0, held=8, min_seconds=MIN_NOTE_SECONDS, single=True
    ),
}


@dataclass(frozen=True)
class _Phrase:
    """끊기지 않고 부른 구절. `onsets`는 이 구절 안에서 음절이 시작하는 프레임이다."""

    first: int
    pitch: Floats
    onsets: list[int]


def _tuning(phrases: list[Floats]) -> float:
    """곡 전체가 반음 격자에서 벗어난 정도(반음). 한쪽으로 모이지 않으면 0."""
    window = np.full(TUNING_WINDOW_FRAMES, 1 / TUNING_WINDOW_FRAMES)
    centers = [
        np.convolve(phrase, window, "valid")
        for phrase in phrases
        if len(phrase) >= TUNING_WINDOW_FRAMES
    ]
    if not centers:
        return 0.0
    steady = np.concatenate(
        [center[1:][np.abs(np.diff(center)) < STEADY_SEMITONES] for center in centers]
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


def _steps(phrase: _Phrase, scale_cost: Floats, how: _Flatten) -> npt.NDArray[np.int64]:
    """음높이 벗어남과 음 바꿈 비용의 합이 가장 작은 반음 열을 찾는다(Viterbi)."""
    pitch = phrase.pitch
    pitches = np.arange(int(np.floor(pitch.min())), int(np.ceil(pitch.max())) + 1)
    frame_cost = np.abs(pitch[:, None] - pitches) + scale_cost[pitches % 12]
    change = np.full(len(pitch), how.change)
    for onset in phrase.onsets:
        change[max(0, onset - ONSET_SLACK) : onset + ONSET_SLACK + 1] = how.onset_change
    stay = np.arange(len(pitches))
    previous = np.empty(frame_cost.shape, dtype=np.int64)
    total = frame_cost[0]
    for i in range(1, len(pitch)):
        best = int(total.argmin())
        changed = total[best] + change[i]
        previous[i] = np.where(total <= changed, stay, best)
        total = np.minimum(total, changed) + frame_cost[i]
    path = np.empty(len(pitch), dtype=np.int64)
    path[-1] = total.argmin()
    for i in range(len(pitch) - 1, 0, -1):
        path[i - 1] = previous[i][path[i]]
    if how.single and phrase.onsets:
        for i, j in pairwise([0, *phrase.onsets, len(pitch)]):
            if 0 < j - i <= MAX_SINGLE_FRAMES:
                path[i:j] = frame_cost[i:j].sum(axis=0).argmin()
    return pitches[path]


def _segments(
    phrase: _Phrase, steps: npt.NDArray[np.int64], how: _Flatten
) -> list[tuple[int, int, int]]:
    """(시작, 끝, midi) 구간. 미끄러지며 지나간 자리는 다음 음에, 없으면 앞 음에 붙인다."""
    edges = [0, *(np.flatnonzero(np.diff(steps)) + 1).tolist(), len(steps)]
    segments: list[tuple[int, int, int]] = []
    start = 0
    for i, j in pairwise(edges):
        needed = min(how.held, MIN_ONSET_HELD_FRAMES) if _near(phrase.onsets, i) else how.held
        if np.count_nonzero(np.abs(phrase.pitch[i:j] - steps[i]) <= HELD_SEMITONES) >= needed:
            segments.append((start, j, int(steps[i])))
            start = j
    if segments:
        segments[-1] = (segments[-1][0], len(steps), segments[-1][2])
    return segments


def _near(onsets: Sequence[int], frame: int, slack: int = ONSET_SLACK) -> bool:
    at = bisect_left(onsets, frame - slack)
    return at < len(onsets) and onsets[at] <= frame + slack


def _cut(start: int, end: int, onsets: Sequence[int]) -> list[tuple[int, int]]:
    """한 음을 그 안에서 시작하는 음절마다 나눈다. 너무 짧은 조각은 만들지 않는다."""
    edges = [start]
    for onset in onsets:
        if onset - edges[-1] >= MIN_SYLLABLE_FRAMES and end - onset >= MIN_SYLLABLE_FRAMES:
            edges.append(onset)
    return list(pairwise([*edges, end]))


def _phrase_notes(
    phrases: list[_Phrase], scale_cost: Floats, how: _Flatten, hop_seconds: float
) -> list[Note]:
    notes: list[Note] = []
    for phrase in phrases:
        for i, j, midi in _segments(phrase, _steps(phrase, scale_cost, how), how):
            if (j - i) * hop_seconds < how.min_seconds - 1e-9 and not _near(phrase.onsets, i):
                continue
            for a, b in _cut(i, j, phrase.onsets):
                if b - a < MIN_SYLLABLE_FRAMES and how.min_seconds > (b - a) * hop_seconds:
                    continue
                note = Note(
                    (phrase.first + a) * hop_seconds, (phrase.first + b) * hop_seconds, midi
                )
                gap = note.start - notes[-1].end if notes else np.inf
                if (
                    notes
                    and note.midi == notes[-1].midi
                    and gap <= MERGE_GAP_SECONDS + 1e-9
                    and not _near(phrase.onsets, a, round(gap / hop_seconds) + ONSET_SLACK)
                ):
                    notes[-1] = Note(notes[-1].start, note.end, note.midi)
                else:
                    notes.append(note)
    return notes


def to_notes(
    track: F0Track, syllables: Sequence[int] = (), strength: Strength = "normal"
) -> list[Note]:
    """10ms f0를 악보처럼 정리한다. 떨림·밀어 올림은 이웃 음에 합치고 조율·조성을 참고한다.

    `syllables`(음절이 시작하는 프레임, 이른 순서)에서는 음이 같아도 음표를 나눈다.
    """
    voiced = track.f0 > 0
    edges = np.flatnonzero(np.diff(np.concatenate(([False], voiced, [False])).astype(np.int8)))
    if not edges.size:
        return []
    spans = list(zip(edges[::2].tolist(), edges[1::2].tolist(), strict=True))
    pitches = [69 + 12 * np.log2(track.f0[i:j].astype(np.float64) / 440) for i, j in spans]
    tuning = _tuning(pitches)
    starts = sorted(syllables)
    phrases = [
        _Phrase(i, pitch - tuning, _onsets_in(starts, before, i, j))
        for before, (i, j), pitch in zip([0, *(j for _, j in spans)], spans, pitches, strict=False)
    ]
    how, plain = STRENGTHS[strength], np.zeros(12)
    scale_cost = _scale_cost(_phrase_notes(phrases, plain, STRENGTHS["normal"], track.hop_seconds))
    return _phrase_notes(phrases, scale_cost, how, track.hop_seconds)


def _onsets_in(starts: Sequence[int], before: int, first: int, end: int) -> list[int]:
    """구절 안에서 음절이 시작하는 프레임. `before`는 앞 구절이 끝난 프레임이다.

    무성 자음은 소리가 끊긴 자리에서 시작하므로, 앞 구절이 끝날 때부터 시작한 음절은 이 구절의
    첫 프레임에서 시작한 것으로 본다.
    """
    lowest = before - MIN_SYLLABLE_FRAMES if before else -1
    found = {max(at, first) - first for at in starts if lowest < at < end}
    return sorted(found)


def synth(notes: list[Note], length: int, semitones: int, sample_rate: int) -> Audio:
    """기본음과 두 배음으로 합성한다. 키는 오디오가 아니라 음표를 옮긴다."""
    out = np.zeros(length, dtype=np.float32)
    for index, note in enumerate(notes):
        frequency = 440 * 2 ** ((note.midi + semitones - 69) / 12)
        start = int(note.start * sample_rate)
        after = notes[index + 1] if index + 1 < len(notes) else None
        repeated = (
            after is not None
            and after.midi == note.midi
            and after.start - note.end <= RELEASE_SECONDS
        )
        release_end = after.start if after is not None and repeated else note.end + RELEASE_SECONDS
        end = min(length, int(release_end * sample_rate))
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
        if repeated:
            fade = min(int(REPEAT_FADE_SECONDS * sample_rate), (end - start) // 2)
            envelope[end - start - fade :] *= np.linspace(1, 0, fade)
        elif held < end - start:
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
