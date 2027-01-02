"""내보내기에 걸릴 시간 어림. 곡 길이에 단계마다 잰 비율(초/곡 1초)을 곱한다."""

from __future__ import annotations

import json
import time
from collections import defaultdict
from collections.abc import Iterator, Mapping
from pathlib import Path
from statistics import median
from typing import TYPE_CHECKING, Annotated, Literal

from pydantic import Field, TypeAdapter, ValidationError

from thebooth import atomic_file, audio, cache, export_practice, export_prepare, keys
from thebooth.export_plan import has_keys
from thebooth.export_settings import ExportSettings
from thebooth.prepared_job import PreparedJob
from thebooth.song import Song
from thebooth.video_options import Orientation
from thebooth.video_screen import video_screen

if TYPE_CHECKING:
    from thebooth.library import Library

type SoundKind = Literal["sound", "sound-cached", "sound-shifted"]
# 한 번도 재지 않은 기기에서 쓰는 비율. 애플 실리콘 맥에서 4분 안팎의 곡으로 쟀다.
# 비주얼라이저는 칸 수에 따라 두세 배까지 달라 잰 값들의 가운데로 정했다.
DEFAULT_RATES: Mapping[str, float] = {
    "sound": 0.0055,
    "sound-cached": 0.006,
    "sound-shifted": 0.019,
    "video-1280x720": 0.025,
    "video-1280x720-moving": 0.041,
    "video-1280x720-visualizer": 0.13,
    "video-1280x720-visualizer-moving": 0.13,
    "video-1920x1080": 0.056,
    "video-1920x1080-moving": 0.072,
    "video-1920x1080-visualizer": 0.24,
    "video-1920x1080-visualizer-moving": 0.24,
    "practice": 0.018,
    "practice-proxy": 0.03,
}
_RATES = TypeAdapter(dict[str, Annotated[float, Field(gt=0, allow_inf_nan=False)]])


def sound_kind(semitones: int, *, cached: bool) -> SoundKind:
    if not semitones:
        return "sound"
    return "sound-cached" if cached else "sound-shifted"


def video_kind(options: ExportSettings, prepared: PreparedJob) -> str:
    screen = video_screen(prepared)
    moving = prepared.background == "source" or any(
        media.kind == "video" for media in screen.files.values()
    )
    drawn = screen.visualizer is not None and screen.visualizer.used
    return "-".join(["video", options.resolution] + ["visualizer"] * drawn + ["moving"] * moving)


def practice_kind(lib: Library, song: Song, prepared: PreparedJob) -> str:
    return "practice-proxy" if export_practice.needs_proxy(lib, song, prepared) else "practice"


class Stopwatch:
    """내보내기 한 건에서 단계마다 걸린 시간."""

    def __init__(self) -> None:
        self._spent: defaultdict[str, float] = defaultdict(float)
        self._runs: defaultdict[str, int] = defaultdict(int)
        self._last = time.perf_counter()

    def lap(self, kind: str, *, runs: int = 1) -> None:
        """만들어진 때나 앞선 `lap`부터 지금까지를 `kind`에 더한다."""
        now = time.perf_counter()
        self._spent[kind] += now - self._last
        self._runs[kind] += runs
        self._last = now

    def rates(self, duration: float) -> dict[str, float]:
        """곡 1초마다 걸린 시간(초). 여러 키를 만들었으면 키 하나의 평균이다."""
        return {
            kind: spent / max(self._runs[kind], 1) / duration for kind, spent in self._spent.items()
        }


def _load(path: Path) -> dict[str, float]:
    try:
        return _RATES.validate_python(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, UnicodeError, ValueError, ValidationError):
        return {}


def record(path: Path, measured: Mapping[str, float]) -> None:
    """이 기기에서 잰 비율을 남긴다. 곡을 알 수 있는 것은 적지 않는다."""
    atomic_file.write_text(path, json.dumps({**_load(path), **measured}, indent=2))


def _rates(path: Path) -> dict[str, float]:
    """단계마다의 비율. 재지 않은 단계는 기본값에 이 기기의 빠르기를 곱한다."""
    learned = {kind: rate for kind, rate in _load(path).items() if kind in DEFAULT_RATES}
    pace = median(rate / DEFAULT_RATES[kind] for kind, rate in learned.items()) if learned else 1.0
    return {kind: learned.get(kind, rate * pace) for kind, rate in DEFAULT_RATES.items()}


def _steps(
    lib: Library, song: Song, options: ExportSettings, prepared: PreparedJob
) -> Iterator[str]:
    """이 설정으로 내보낼 때 거치는 단계."""
    from thebooth import playback  # playback이 library를 가져오므로 여기서 가져온다

    for variant in options.variants if has_keys(options) else []:
        semitones = keys.total_semitones(variant.gender, variant.key)
        cached = (
            len(options.tracks) == 1
            and semitones != 0
            and (playback.find_cached(lib, song, options.tracks[0], "stems", semitones) is not None)
        )
        yield sound_kind(semitones, cached=cached)
        if "mp4" in options.formats:
            yield video_kind(options, prepared)
    if "boothplay" in options.formats:
        yield practice_kind(lib, song, prepared)


def estimate(
    lib: Library, song_id: str, options: ExportSettings, orientation: Orientation
) -> float:
    """이 설정으로 내보낼 때 걸릴 시간(초). 내보낼 수 없는 설정이면 ValueError."""
    song, prepared = export_prepare.sketch(lib, song_id, options, orientation)
    headers = cache.stem_headers(lib.folder(song_id) / "stems")
    if headers is None:
        raise ValueError("분리 결과를 읽을 수 없습니다. 먼저 만들기를 하세요.")
    duration = headers[0][0][1] / audio.SAMPLE_RATE
    rates = _rates(lib.export_rates_path)
    return duration * sum(rates[step] for step in _steps(lib, song, options, prepared))
