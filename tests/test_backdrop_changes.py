"""영상이 바뀌는 순간에도 자동 색이 배경에 묻히지 않는지."""

from __future__ import annotations

import itertools
from pathlib import Path

import numpy as np
import pytest

from tests.test_backdrop_files import THEME_INKS
from tests.test_slot_media import ffmpeg
from tests.test_tracker_backdrop import WHOLE, rgb, scenes
from tests.test_video_source import run
from thebooth.backdrop_color import RATE, Floats, contrast, follow, luminance, measure
from thebooth.tone import Tone
from thebooth.tracker_color import BackdropPaint, SlotBackdrop
from thebooth.visualizer.payload import PANEL_COLORS

__all__ = ["ffmpeg"]

COLORS = ("#c04020", "#3060c0", "#e8e8f0", "#102040", "#e0c040", "#206030", "#d080c0")
EXTREMES = ("#ffffff", "#000000", "#ffff00", "#0000ff")
PAIRS = list(itertools.permutations(COLORS + EXTREMES, 2))
TONES: tuple[Tone, ...] = ("dark", "light")
FPS = 60


def shown(paint: BackdropPaint, rate: float, seconds: Floats) -> tuple[Floats, list[Floats]]:
    """앱(`trackerTint.ts`의 `backdropAt`)이 그 시각에 칠하는 누름과 색."""
    veils = np.array(paint["veil"])
    place = np.minimum(seconds * rate, len(veils))
    index, amount = np.floor(place).astype(int), place % 1
    first, following = index % len(veils), (index + 1) % len(veils)

    def mixed(colors: list[str]) -> Floats:
        values = np.array([rgb(color) for color in colors]) * 255
        part = amount[:, None]
        rounded = np.floor(values[first] + (values[following] - values[first]) * part + 0.5)
        return np.asarray(rounded / 255)

    veil = veils[first] + (veils[following] - veils[first]) * amount
    return veil, [mixed(paint["ink"]), mixed(paint["strike"])] if "ink" in paint else []


def lowest(found: SlotBackdrop, seconds: Floats, pictures: Floats, tone: Tone) -> float:
    """가장 낮은 대비. `pictures`는 시각마다 보이는 배경의 평균이다."""
    veil, colors = shown(found[tone], found["rate"], seconds)
    found_low = []
    for style, grounds in PANEL_COLORS.items():
        behind = luminance(pictures * (1 - veil[:, None]) + rgb(grounds[tone]) * veil[:, None])
        # 색이 없는 배경에서는 테마 색으로 그린다.
        for color in colors or [rgb(THEME_INKS[style][tone])]:
            found_low.append(float(contrast(luminance(color), behind).min()))
    return min(found_low)


@pytest.mark.parametrize("tone", TONES)
def test_a_sudden_change_never_hides_the_tracker(tone: Tone) -> None:
    seconds = np.arange(6 * FPS) / FPS
    for (one, other), cut in itertools.product(PAIRS, (3.01, 3.1, 3.49)):
        early = int(np.ceil(cut * RATE))
        found = follow(scenes(*[one] * early, *[other] * (12 - early)))
        pictures = np.where(seconds[:, None] < cut, rgb(one), rgb(other))
        assert lowest(found, seconds, pictures, tone) >= 4.5, (one, other, cut)


def test_a_change_only_moves_the_colors_around_it() -> None:
    for one, other in PAIRS:
        alone, found = follow(scenes(one)), follow(scenes(*[one] * 7, *[other] * 7))
        for tone in TONES:
            assert found[tone]["veil"][3] == alone[tone]["veil"][0]
            if "ink" in alone[tone]:
                assert found[tone]["ink"][3] == alone[tone]["ink"][0]
                assert found[tone]["strike"][3] == alone[tone]["strike"][0]


@pytest.mark.parametrize("tone", TONES)
@pytest.mark.parametrize("count", [2, 3, 4, 5])
def test_a_short_clip_never_hides_the_tracker(tone: Tone, count: int) -> None:
    rate = 1.7
    for one, other in itertools.permutations(COLORS, 2):
        order = [one if index % 2 == 0 else other for index in range(count)]
        seconds = np.arange(0, count / rate, 1 / FPS)
        index = np.floor(seconds * rate).astype(int)
        for later in (index, (index + 1) % count):
            pictures = np.array([rgb(order[place]) for place in later])
            assert lowest(follow(scenes(*order), rate), seconds, pictures, tone) >= 4.5, order


@pytest.mark.parametrize("tone", TONES)
def test_a_slow_change_never_hides_the_tracker(tone: Tone) -> None:
    seconds = np.arange(6 * FPS) / FPS
    for one, other in PAIRS:
        part = (np.abs(seconds - 3) / 3)[:, None]
        pictures = rgb(one) * part + rgb(other) * (1 - part)
        frames = pictures[:: FPS // RATE, None].repeat(64, axis=1)
        assert lowest(follow(frames), seconds, pictures, tone) >= 4.5, (one, other)


@pytest.mark.parametrize("tone", TONES)
def test_many_different_scenes_never_hide_the_tracker(tone: Tone) -> None:
    pictures = np.random.default_rng(3).random((300, 3))
    found = follow(pictures[:, None].repeat(64, axis=1))
    seconds = np.arange(150 * FPS) / FPS
    index = np.floor(seconds * RATE).astype(int)
    for later in (index, (index + 1) % 300):
        assert lowest(found, seconds, pictures[later], tone) >= 4.5


def test_a_real_video_with_a_sudden_change(tmp_path: Path, ffmpeg: Path) -> None:
    seconds = np.arange(6 * 30) / 30
    for one, other in (("#3060c0", "#e8e8f0"), ("#e8e8f0", "#102040")):
        path = tmp_path / f"{one[1:]}.mp4"
        parts = [
            f"color=0x{color[1:]}:s=64x64:r=30:d={length}"
            for color, length in ((one, 3.1), (other, 2.9))
        ]
        graph = f"{parts[0]}[a];{parts[1]}[b];[a][b]concat"
        run(ffmpeg, "-filter_complex", graph, "-pix_fmt", "yuv444p", "-crf", "1", str(path))
        found = measure(path, ffmpeg, "video", WHOLE)
        pictures = np.where(seconds[:, None] < 3.1 - 1e-6, rgb(one), rgb(other))
        for tone in TONES:
            assert lowest(found, seconds, pictures, tone) >= 4.5, (one, tone)


def test_a_scene_as_short_as_one_step_is_never_missed(tmp_path: Path, ffmpeg: Path) -> None:
    dark, bright, last = 0.57, 0.53, 1.13
    parts = [
        f"color=0x{color}:s=64x64:r=100:d={length}"
        for color, length in (("102040", dark), ("e8e8f0", bright), ("102040", last))
    ]
    path = tmp_path / "short.mp4"
    graph = f"{parts[0]}[a];{parts[1]}[b];{parts[2]}[c];[a][b][c]concat=n=3"
    run(ffmpeg, "-filter_complex", graph, "-pix_fmt", "yuv444p", "-crf", "1", str(path))
    found = measure(path, ffmpeg, "video", WHOLE)
    seconds = np.arange(0, dark + bright + last, 1 / 100)
    inside = (seconds >= dark - 1e-6) & (seconds < dark + bright - 1e-6)
    pictures = np.where(inside[:, None], rgb("#e8e8f0"), rgb("#102040"))
    for tone in TONES:
        assert lowest(found, seconds, pictures, tone) >= 4.5, tone
