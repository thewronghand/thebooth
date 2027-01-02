"""내보내기 예상 시간: 기본값, 이 기기에서 잰 비율, 적지 않는 경우."""

from __future__ import annotations

import json
import time
from itertools import product
from pathlib import Path
from typing import Any, get_args

import pytest

from tests.practice_fixture import png
from tests.test_export_tracks import export, uneven
from tests.test_server import HEADERS
from tests.test_song_library import options, renderer, song_client
from thebooth import (
    audio,
    export_estimate,
    export_inputs,
    export_prepare,
    library,
    playback,
    tools,
)
from thebooth.export_estimate import DEFAULT_RATES
from thebooth.progress import JobCancelled, NullProgress
from thebooth.song_export import Drawing


def seconds(lib: library.Library, song: library.Song, settings: library.ExportSettings) -> float:
    return export_estimate.estimate(lib, song.id, settings, "landscape")


def length(lib: library.Library, song: library.Song) -> float:
    samples: int = audio.load_audio(lib.source_audio_path(song)).shape[1]
    return samples / audio.SAMPLE_RATE


def test_every_step_has_a_default_rate() -> None:
    videos = {
        f"video-{size}-{way}{drawn}{moving}"
        for size, way, drawn, moving in product(
            ("1280x720", "1920x1080"),
            ("landscape", "portrait"),
            ("", *(f"-visualizer{count}" for count in range(1, 8))),
            ("", "-moving"),
        )
    }
    sounds = set(get_args(export_estimate.SoundKind.__value__))
    prepares = set(get_args(export_estimate.PrepareKind.__value__))
    others = {"slot-video", "practice", "practice-proxy"}
    assert set(DEFAULT_RATES) == sounds | prepares | videos | others
    assert all(rate > 0 for rate in DEFAULT_RATES.values())


def test_default_estimate_follows_length_keys_and_formats(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    tool = tmp_path / "ffmpeg"
    tool.write_bytes(b"tool")
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: tool)
    lib, song, _stems = uneven(tmp_path)
    size = length(lib, song)
    once, plain, shifted = (DEFAULT_RATES[kind] for kind in ("prepare", "sound", "sound-shifted"))
    assert seconds(lib, song, options(tmp_path)) == pytest.approx(size * (once + plain))
    keys = [{"key": 0}, {"key": 2}, {"gender": "m2f", "key": 0}]
    both = options(tmp_path, formats=["mp3", "mp4"], variants=keys)
    video = DEFAULT_RATES["video-1280x720-landscape"]
    assert seconds(lib, song, both) == pytest.approx(
        size * (once + plain + 2 * shifted + 3 * video)
    )
    practice = options(tmp_path, formats=["boothplay"], variants=keys)
    assert seconds(lib, song, practice) == pytest.approx(
        size * (DEFAULT_RATES["prepare-sound"] + DEFAULT_RATES["practice"])
    )


def test_key_made_by_the_mixer_is_estimated_as_cached(tmp_path: Path) -> None:
    lib, song, _stems = uneven(tmp_path)
    playback.track(lib, song, "mr", "stems", semitones=2)
    size, keys = length(lib, song), [{"key": 2}]
    cached, shifted = (
        size * (DEFAULT_RATES["prepare"] + DEFAULT_RATES[kind])
        for kind in ("sound-cached", "sound-shifted")
    )
    assert seconds(lib, song, options(tmp_path, variants=keys)) == pytest.approx(cached)
    for tracks in (["vocals"], ["mr", "vocals"]):
        settings = options(tmp_path, variants=keys, tracks=tracks)
        assert seconds(lib, song, settings) == pytest.approx(shifted)


def test_success_is_learned_and_unseen_steps_follow_the_pace(tmp_path: Path) -> None:
    lib, song, _stems = uneven(tmp_path)
    export(lib, song, options(tmp_path))
    learned = json.loads(lib.export_rates_path.read_text(encoding="utf-8"))
    assert set(learned) == {"prepare", "sound"} and min(learned.values()) > 0
    assert song.title not in lib.export_rates_path.read_text(encoding="utf-8")
    size = length(lib, song)
    assert seconds(lib, song, options(tmp_path)) == pytest.approx(size * sum(learned.values()))
    pace = learned["sound"] / DEFAULT_RATES["sound"]
    unseen = options(tmp_path, variants=[{"key": 3}])
    assert seconds(lib, song, unseen) == pytest.approx(
        size * (learned["prepare"] + DEFAULT_RATES["sound-shifted"] * pace)
    )


def test_unseen_slot_counts_follow_the_learned_visualizer(tmp_path: Path) -> None:
    path = tmp_path / "rates.json"
    learned = "video-1920x1080-landscape-visualizer3-moving"
    export_estimate.record(path, {learned: DEFAULT_RATES[learned] * 3, "sound": 0.001})
    rates = export_estimate.learned_rates(path)
    for kind in ("video-1920x1080-landscape-visualizer6", "video-1280x720-portrait-visualizer7"):
        assert rates[kind] == pytest.approx(DEFAULT_RATES[kind] * 3)
    assert rates["sound-shifted"] == pytest.approx(
        DEFAULT_RATES["sound-shifted"] * 0.001 / DEFAULT_RATES["sound"]
    )


@pytest.mark.parametrize(
    ("orientation", "views", "count"),
    [
        ("landscape", {"square_view": "off", "wide_view": "off"}, 0),
        ("landscape", {"square_view": "radar", "wide_view": "bars"}, 2),
        ("landscape", {"layout": "tall", "square_view": "radar", "second_view": "graph"}, 3),
        ("portrait", {}, 7),
        ("portrait", {"portrait": {"square_view": "off", "third_view": "off"}}, 5),
    ],
)
def test_video_kind_counts_the_drawn_slots(
    tmp_path: Path, orientation: Any, views: dict[str, Any], count: int
) -> None:
    lib, song, _stems = uneven(tmp_path)
    picture = tmp_path / "bg.png"
    picture.write_bytes(png())
    lib.set_background(song.id, picture)
    drawn = {"wide_view": "bars", "background": "image", **views}
    settings = options(tmp_path, formats=["mp4"], **drawn)
    _song, prepared = export_prepare.sketch(lib, song.id, settings, orientation)
    mark = f"-visualizer{count}" if count else ""
    assert export_estimate.video_kind(settings, prepared) == f"video-1280x720-{orientation}{mark}"


def test_preparing_is_measured_once_whatever_the_number_of_keys(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    clock = iter((0.0, 10.0, 12.0, 15.0, 22.0, 29.0))
    monkeypatch.setattr(time, "perf_counter", lambda: next(clock))
    watch = export_estimate.Stopwatch()
    watch.lap("prepare")
    watch.lap("prepare", runs=0)
    watch.lap("slot-video", runs=3)
    watch.lap("sound")
    watch.lap("sound")
    assert watch.rates(10) == pytest.approx({"prepare": 1.2, "slot-video": 0.1, "sound": 0.7})


def test_slow_reading_does_not_grow_with_the_keys(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song, _stems = uneven(tmp_path)
    real = export_inputs.load_sound

    def slow(*args: Any) -> Any:
        time.sleep(0.5)
        return real(*args)

    monkeypatch.setattr("thebooth.song_export.load_sound", slow)
    export(lib, song, options(tmp_path))
    learned = json.loads(lib.export_rates_path.read_text(encoding="utf-8"))
    size = length(lib, song)
    assert learned["prepare"] * size >= 0.5 > learned["sound"] * size


@pytest.mark.parametrize(
    "content", ["", "{", "[]", '{"sound": "x"}', '{"sound": 0}', '{"sound": NaN}', "\udcff"]
)
def test_broken_record_falls_back_to_defaults_and_is_replaced(tmp_path: Path, content: str) -> None:
    lib, song, _stems = uneven(tmp_path)
    lib.export_rates_path.write_bytes(content.encode("utf-8", "surrogateescape"))
    default = length(lib, song) * (DEFAULT_RATES["prepare"] + DEFAULT_RATES["sound"])
    assert seconds(lib, song, options(tmp_path)) == pytest.approx(default)
    export(lib, song, options(tmp_path))
    assert json.loads(lib.export_rates_path.read_text(encoding="utf-8"))["sound"] > 0


def test_cancelled_and_failed_exports_are_not_learned(tmp_path: Path) -> None:
    class Stopped(NullProgress):
        made = 0

        def saved(self, name: str, path: Path) -> None:
            self.made += 1

        def check_cancelled(self) -> None:
            if self.made:
                raise JobCancelled

    lib, song, _stems = uneven(tmp_path)
    settings = options(tmp_path, variants=[{"key": 0}, {"key": 1}])
    prepared = lib.prepare_export(song.id, settings)
    with pytest.raises(JobCancelled):
        lib.export(song.id, settings, prepared, progress=Stopped())
    assert not lib.export_rates_path.exists()

    def broken(*_args: Any) -> None:
        raise OSError("그리기 실패")

    video = options(tmp_path, formats=["mp4"])
    prepared = lib.prepare_export(song.id, video, video_renderer=renderer)
    with pytest.raises(Exception, match="."):
        lib.export(song.id, video, prepared, Drawing(video_renderer=broken))
    assert not lib.export_rates_path.exists()


def test_unwritable_record_does_not_fail_the_export(tmp_path: Path) -> None:
    lib, song, _stems = uneven(tmp_path)
    lib.export_rates_path.mkdir()
    result = export(lib, song, options(tmp_path))
    assert result.variants[0]["paths"]["mp3"].is_file()


def test_api_answers_without_a_job_or_saved_settings(tmp_path: Path) -> None:
    lib, song, _stems = uneven(tmp_path)
    record = lib.folder(song.id) / "song.json"
    before = record.read_bytes()
    body = {
        **options(tmp_path, tracks=["vocals"]).model_dump(mode="json"),
        "visualizer_style": "smooth",
        "orientation": "landscape",
    }
    with song_client(tmp_path) as client:
        url = f"/songs/{song.id}/export/estimate"
        answer = client.post(url, headers=HEADERS, json=body)
        assert answer.status_code == 200
        assert answer.json() == {
            "seconds": pytest.approx(
                length(lib, song) * (DEFAULT_RATES["prepare"] + DEFAULT_RATES["sound"])
            )
        }
        assert client.get(f"/songs/{song.id}", headers=HEADERS).json()["job"] is None
        unmade = client.post("/songs", headers=HEADERS, json={"title": "빈 곡"})
        empty = client.post(
            f"/songs/{unmade.json()['id']}/export/estimate", headers=HEADERS, json=body
        )
        assert empty.status_code == 400
    assert record.read_bytes() == before
    assert not lib.export_rates_path.exists()
    assert not list(tmp_path.glob("*.mp3"))
