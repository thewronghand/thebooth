"""내보내기에 걸릴 시간 어림. 곡 길이에 단계마다 잰 비율(초/곡 1초)을 곱한다."""

from __future__ import annotations

import json
import time
from collections import defaultdict
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path
from statistics import median
from typing import TYPE_CHECKING, Annotated, Literal

from pydantic import Field, TypeAdapter, ValidationError

from thebooth import atomic_file, audio, cache, export_practice, export_prepare, keys
from thebooth.export_plan import has_keys
from thebooth.export_settings import ExportSettings
from thebooth.prepared_job import PreparedJob
from thebooth.song import Song
from thebooth.video_options import Orientation, Resolution
from thebooth.video_screen import video_screen
from thebooth.visualizer.sound import sound_needs

if TYPE_CHECKING:
    from thebooth.library import Library

type SoundKind = Literal["sound", "sound-cached", "sound-shifted"]
type PrepareKind = Literal["prepare", "prepare-sound"]
# 네모 칸 둘, 길쭉한 칸, 작은 칸 넷
MAX_DRAWN = 7


@dataclass(frozen=True)
class _VideoCost:
    """영상 한 종류의 비율. 비주얼라이저를 그리는 칸이 늘 때마다 더 든다."""

    plain: float
    moving: float
    first_slot: float
    next_slot: float

    def rate(self, drawn: int, *, moving: bool) -> float:
        slots = self.first_slot + self.next_slot * (drawn - 1) if drawn else 0.0
        return self.plain + self.moving * moving + slots


def _video_kind(resolution: Resolution, orientation: Orientation, drawn: int, moving: bool) -> str:
    parts = ["video", resolution, orientation]
    return "-".join(parts + [f"visualizer{drawn}"] * (drawn > 0) + ["moving"] * moving)


# 한 번도 재지 않은 기기에서 쓰는 비율. 애플 실리콘 맥에서 4분 안팎의 곡으로 쟀다.
_VIDEO_COSTS: Mapping[tuple[Resolution, Orientation], _VideoCost] = {
    ("1280x720", "landscape"): _VideoCost(0.036, 0.03, 0.018, 0.014),
    ("1280x720", "portrait"): _VideoCost(0.058, 0.02, 0.017, 0.017),
    ("1920x1080", "landscape"): _VideoCost(0.08, 0.035, 0.03, 0.027),
    ("1920x1080", "portrait"): _VideoCost(0.13, 0.03, 0.035, 0.036),
}
DEFAULT_RATES: Mapping[str, float] = {
    "prepare": 0.0005,
    "prepare-sound": 0.003,
    "slot-video": 0.008,
    "sound": 0.0055,
    "sound-cached": 0.006,
    "sound-shifted": 0.019,
    "practice": 0.015,
    "practice-proxy": 0.029,
    **{
        _video_kind(resolution, orientation, drawn, moving): cost.rate(drawn, moving=moving)
        for (resolution, orientation), cost in _VIDEO_COSTS.items()
        for drawn in range(MAX_DRAWN + 1)
        for moving in (False, True)
    },
}
_RATES = TypeAdapter(dict[str, Annotated[float, Field(gt=0, allow_inf_nan=False)]])


def sound_kind(semitones: int, *, cached: bool) -> SoundKind:
    if not semitones:
        return "sound"
    return "sound-cached" if cached else "sound-shifted"


def prepare_kind(prepared: PreparedJob) -> PrepareKind:
    """키와 상관없이 한 번 하는 준비. 소리를 재야 하는 비주얼라이저가 있으면 더 걸린다."""
    upright = prepared.portrait.visualizer if prepared.portrait is not None else None
    measured = any(slots and sound_needs(slots) for slots in (prepared.visualizer, upright))
    return "prepare-sound" if measured else "prepare"


def slot_videos(options: ExportSettings, prepared: PreparedJob) -> int:
    """MP4를 그리기 전에 칸 크기로 바꿔 둘 영상의 수."""
    files = video_screen(prepared).files.values() if "mp4" in options.formats else ()
    return sum(media.kind == "video" for media in files)


def video_kind(options: ExportSettings, prepared: PreparedJob) -> str:
    slots = video_screen(prepared).visualizer
    drawn = 0 if slots is None else sum(style is not None for style in (*slots.squares, slots.wide))
    moving = prepared.background == "source" or slot_videos(options, prepared) > 0
    orientation: Orientation = "portrait" if prepared.upright_video else "landscape"
    return _video_kind(options.resolution, orientation, drawn, moving)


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
        """곡 1초마다 걸린 시간(초). 여러 번 한 단계는 한 번의 평균이다."""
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


def _family(kind: str) -> str:
    """기기마다의 빠르기가 비슷한 종류의 묶음."""
    step = kind.split("-")[0]
    return "visualizer" if step == "video" and "visualizer" in kind else step


def learned_rates(path: Path) -> dict[str, float]:
    """단계마다의 비율. 재지 않은 단계는 기본값에 이 기기의 빠르기를 곱한다.

    빠르기는 같은 묶음에서 잰 것을 쓰고, 없으면 잰 것 전부를 쓴다.
    """
    learned = {kind: rate for kind, rate in _load(path).items() if kind in DEFAULT_RATES}
    paces: defaultdict[str, list[float]] = defaultdict(list)
    for kind, rate in learned.items():
        paces[_family(kind)].append(rate / DEFAULT_RATES[kind])
    every = [pace for group in paces.values() for pace in group] or [1.0]
    return {
        kind: learned.get(kind, rate * median(paces.get(_family(kind), every)))
        for kind, rate in DEFAULT_RATES.items()
    }


def _steps(
    lib: Library, song: Song, options: ExportSettings, prepared: PreparedJob
) -> Iterator[str]:
    """이 설정으로 내보낼 때 거치는 단계."""
    from thebooth import playback  # playback이 library를 가져오므로 여기서 가져온다

    yield prepare_kind(prepared)
    yield from ["slot-video"] * slot_videos(options, prepared)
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
    rates = learned_rates(lib.export_rates_path)
    return duration * sum(rates[step] for step in _steps(lib, song, options, prepared))
