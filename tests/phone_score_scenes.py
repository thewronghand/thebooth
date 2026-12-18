"""폰 채점이 PC와 같은 결과를 내는지 보는 고정 장면.

소리는 레포에 넣지 않는다. 앱 시험(`app/tests/phoneScene.ts`)이 같은 식으로 같은 소리를 만들고,
여기서는 PC가 그 소리에서 읽은 음높이와 판정만 남긴다. 장면이나 PC 쪽 계산을 바꾸면
`uv run python -m tests.phone_score_scenes`로 다시 만든다.
"""

from __future__ import annotations

import json
import math
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np

from thebooth import echo
from thebooth.pitch import extractor_for

FIXTURES = Path(__file__).resolve().parents[1] / "app" / "tests" / "fixtures"
RATE = 44100
SECONDS = 24
SIZE = SECONDS * RATE
MELODY = [60, 62, 64, 67, 65, 64, 62, 60, 64, 67, 69, 67, 65, 64, 62, 60]
NOTES = [(round(1 + 1.4 * i, 2), round(2.2 + 1.4 * i, 2), midi) for i, midi in enumerate(MELODY)]
CHORDS = [[48, 55, 64], [45, 52, 60], [41, 48, 57], [43, 50, 59]]
SUNG = [0.5, 1, 0.7, 0.45, 0.3, 0.2, 0.12, 0.08]
ORIGINAL = [1, 0.4, 0.6, 0.2, 0.25, 0.1]
UNEVEN = [0, 1, 0, -0.7, 0, 0.5, 2, 0]
SCENES: dict[str, dict[str, Any]] = {
    "headphones": {"shift": 0, "speaker": 0, "vocals": 0},
    "speaker": {"shift": 0, "speaker": 0.5, "vocals": 0},
    "uneven": {"shift": 0, "speaker": 0.5, "vocals": 0, "uneven": True},
    "first half": {"shift": 0, "speaker": 0.5, "vocals": 0, "until": 12},
    "two semitones up": {"shift": 2, "speaker": 0.5, "vocals": 0},
    "not singing": {"shift": None, "speaker": 0.5, "vocals": 0},
    "vocals on": {"shift": 0, "speaker": 0.5, "vocals": 24},
    "vocals half": {"shift": 0, "speaker": 0.5, "vocals": 12},
}


def random_source(seed: int) -> Callable[[], float]:
    state = seed

    def following() -> float:
        nonlocal state
        state = (state * 1664525 + 1013904223) % 2**32
        return state / 2**32

    return following


def hz_of(midi: float) -> float:
    return float(440 * 2 ** ((midi - 69) / 12))


def add_tone(
    out: np.ndarray, start: float, end: float, midi: float, level: float, harmonics: list[float]
) -> None:
    """떨림이 있고 앞뒤를 20ms씩 줄인 음."""
    first = round(start * RATE)
    t = np.arange(round((end - start) * RATE)) / RATE
    turns = hz_of(midi) * (t + 0.0018 * (1 - np.cos(2 * math.pi * 5.5 * t)) / (2 * math.pi * 0.9))
    shape = np.minimum(1, np.minimum(t, end - start - t) / 0.02)
    for order, gain in enumerate(harmonics, 1):
        out[first : first + len(t)] += level * gain * shape * np.sin(2 * math.pi * order * turns)


def noise(seed: int) -> np.ndarray:
    following = random_source(seed)
    return np.array([following() * 2 - 1 for _ in range(SIZE)])


def scene(
    shift: float | None,
    speaker: float,
    vocals: float,
    uneven: bool = False,
    until: float = SECONDS,
) -> np.ndarray:
    """(마이크, 튼 소리 왼쪽, 튼 소리 오른쪽)."""
    played = np.zeros((2, SIZE))
    for bar in range(SECONDS // 2):
        for voice, midi in enumerate(CHORDS[bar % 4]):
            for side in range(2):
                level = 0.05 if (voice + side) % 2 else 0.03
                add_tone(played[side], bar * 2, bar * 2 + 2, midi, level, [1, 0.5, 0.3, 0.2])
    beat = np.exp(-(np.arange(SIZE) % (RATE // 2)) / (0.03 * RATE)) * 0.15
    played += np.stack([noise(1), noise(2)]) * beat
    for start, end, midi in NOTES:
        if start < vocals:
            for channel in played:
                add_tone(channel, start, end, midi, 0.06, ORIGINAL)
    mic = noise(3) * 0.0005
    if speaker:
        following = random_source(4)
        for channel in played:
            for tap in range(40):
                delay = round(RATE * (0.08 + (0.1 * following() if tap else 0)))
                gain = speaker * (1 if tap == 0 else 0.3 * (following() - 0.5))
                mic[delay:] += gain * channel[: SIZE - delay]
    if shift is not None:
        for index, (start, end, midi) in enumerate(NOTES):
            late = 0.3 if uneven and index % 3 == 2 else 0
            off = UNEVEN[index % len(UNEVEN)] if uneven else 0
            if start < until:
                add_tone(mic, start + late, end, midi + shift + off, 0.08, SUNG)
    return np.stack([mic, *played])


def read(name: str) -> dict[str, Any]:
    raw = (np.clip(scene(**SCENES[name]), -1, 1) * 32767).round().astype("<i2")
    extract, _device = extractor_for("fcpe", Path("/nonexistent"))
    heard = echo.estimate(raw[0], raw[1:], RATE)
    sound = raw[0].astype(np.float32) / 32767
    leak = echo.leak(sound, heard, RATE)
    if leak.speaker:
        sound = sound - heard
    f0 = extract(sound[None].astype(np.float32)).f0
    count = min(len(f0), len(leak.audible))
    found = [round(float(v), 2) for v in np.where(leak.audible[:count], f0[:count], 0)]
    return {**SCENES[name], "pc": {"speaker": leak.speaker, "clean": leak.clean, "f0": found}}


if __name__ == "__main__":
    scenes = {name: read(name) for name in SCENES}
    found = json.dumps({"notes": NOTES, "scenes": scenes})
    (FIXTURES / "phoneScorePython.json").write_text(found + "\n", encoding="utf-8")
