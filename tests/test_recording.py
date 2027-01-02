"""연습 녹음의 음높이와 반주를 합친 파일."""

from __future__ import annotations

import json
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from pedalboard.io import AudioFile

from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import make_library, make_song, song_client
from thebooth import echo, library, playback, playback_files, recording
from thebooth.pitch import F0Track
from thebooth.progress import JobCancelled, NullProgress
from thebooth.recording import RATE, Segment, Take

RNG = np.random.default_rng(3)


def noise(seconds: float, level: float = 0.2) -> np.ndarray:
    return (RNG.standard_normal(round(seconds * RATE)) * level).astype(np.float32)


def room(sound: np.ndarray, delay: float = 0.08) -> np.ndarray:
    """좌우 스피커가 다른 길로 마이크에 닿은 소리."""
    taps = round(0.12 * RATE)
    result = np.zeros(sound.shape[1], np.float32)
    for channel in sound:
        path = RNG.standard_normal(taps) * np.exp(-np.arange(taps) / (0.03 * RATE)) * 0.05
        path[0] = 1
        wet = np.convolve(channel, path)[: len(channel)]
        result += np.concatenate([np.zeros(round(delay * RATE)), wet])[: len(channel)]
    return result


def power(sound: np.ndarray) -> float:
    return float(20 * np.log10(float(np.sqrt(np.mean(sound.astype(np.float64) ** 2))) + 1e-12))


def test_the_played_sound_is_removed_and_the_voice_stays() -> None:
    played = np.stack([noise(20), noise(20)])
    heard = room(played)
    voice = np.zeros_like(heard)
    time_axis = np.arange(6 * RATE) / RATE
    voice[8 * RATE : 14 * RATE] = 0.3 * np.sin(2 * np.pi * 220 * time_axis)
    mic = heard + voice
    left = mic - echo.estimate(mic, played, RATE)
    assert power(left[RATE : 7 * RATE]) < power(heard[RATE : 7 * RATE]) - 15
    assert power((left - voice)[8 * RATE : 14 * RATE]) < power(voice[8 * RATE : 14 * RATE]) - 10


def scene(voice_level: float, played_level: float) -> echo.Leak:
    played = np.stack([noise(20), noise(20)])
    t = np.arange(20 * RATE) / RATE
    voice = voice_level * np.sin(2 * np.pi * 220 * t) * (t % 4 < 2)
    mic = (room(played) * played_level + voice + noise(20, 0.001)).astype(np.float32)
    return echo.leak(mic, echo.estimate(mic, played, RATE), RATE)


def test_headphones_speakers_and_silence_are_told_apart() -> None:
    headphones = scene(0.3, 0)
    assert not headphones.speaker and headphones.clean and headphones.audible.all()
    sung = scene(0.3, 1)
    assert sung.speaker and sung.clean
    assert sung.audible[900:950].mean() > 0.9 and sung.audible[1050:1150].mean() < 0.1
    silent = scene(0, 1)
    assert silent.speaker and not silent.clean and silent.audible.mean() < 0.1


def test_singing_again_keeps_only_the_last_take() -> None:
    second = RATE
    takes = [Take(0, 10 * second, 5.0, 0), Take(10 * second, 2 * second, 8.0, 2)]
    assert recording.segments(takes) == [
        Segment(5 * second, 8 * second, 0, 0),
        Segment(8 * second, 10 * second, 10 * second, 2),
        Segment(10 * second, 15 * second, 5 * second, 0),
    ]


def test_a_key_change_does_not_cut_the_voice_but_a_jump_fades() -> None:
    voice = np.ones(6 * RATE, np.float32)
    kept = recording.segments(
        [Take(0, RATE, 0.0, 0), Take(RATE, RATE, 1.0, 3), Take(2 * RATE, RATE, 4.0, 3)]
    )
    placed = recording.place_voice(voice, kept, 0, 5 * RATE)
    assert placed[RATE - 2000 : RATE + 2000].min() == 1
    assert placed[0] == 0 and placed[2 * RATE - 1] < 0.01 and placed[4 * RATE] == 0
    assert not placed[2 * RATE : 4 * RATE].any()
    assert recording.key_runs(kept) == [(0, RATE, 0), (RATE, 5 * RATE, 3)]


class Extractor:
    def __init__(self, hz: float = 220.0) -> None:
        self.hz = hz
        self.heard: np.ndarray | None = None

    def __call__(self, sound: np.ndarray) -> F0Track:
        self.heard = sound
        size = sound.shape[1] // 441 + 1
        return F0Track(np.full(size, self.hz, np.float32))


def stored(cache: Path, channels: np.ndarray) -> Path:
    target = cache / recording.FOLDER / str(uuid.uuid4())
    target.mkdir(parents=True)
    (target / recording.INPUT).write_bytes((channels.T * 32767).astype("<i2").tobytes())
    return target


def made(tmp_path: Path) -> tuple[library.Library, library.Song]:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡/이름")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    return lib, lib.read(song.id)


def quiet(seconds: float) -> np.ndarray:
    tone = 0.1 * np.sin(2 * np.pi * 220 * np.arange(round(seconds * RATE)) / RATE)
    return np.stack([tone, np.zeros_like(tone), np.zeros_like(tone)]).astype(np.float32)


def test_headphone_singing_is_mixed_with_the_backing_and_exported(tmp_path: Path) -> None:
    lib, song = made(tmp_path)
    target = stored(lib.cache_root, quiet(1.0))
    result = recording.analyze(
        lib, song, target, [Take(0, RATE, 0.5, 0)], "stems", lambda: (Extractor(), "cpu"),
        NullProgress(),
    )  # fmt: skip
    assert result.start == 0.5 and result.duration == pytest.approx(1.0)
    assert not result.speaker and result.clean
    assert recording.pitch_of(target)["f0"][50] == 220
    assert len(recording.read_sound(target, "backing", RATE // 2, 100)) == 400
    assert len(recording.read_sound(target, "voice", RATE // 2, 100)) == 200

    out = tmp_path / "out"
    out.mkdir()
    first = recording.export(lib, song, target, out, 0, NullProgress())
    second = recording.export(lib, song, target, out, -24, NullProgress())
    assert [first.name, second.name] == ["곡_이름 녹음.mp3", "곡_이름 녹음 (2).mp3"]
    data = first.read_bytes()
    assert data.startswith(b"ID3\x03") and "곡/이름".encode("utf-16-le") in data
    with AudioFile(str(first)) as stream:
        assert stream.samplerate == 44100 and stream.num_channels == 2
        assert stream.duration == pytest.approx(1.0, abs=0.06)
        assert np.abs(stream.read(stream.frames)).max() < 1
    assert not list(out.glob(".*"))

    class Cancelled(NullProgress):
        def check_cancelled(self) -> None:
            if list(lib.cache_root.rglob("sound.mp3")):
                raise JobCancelled

    with pytest.raises(JobCancelled):
        recording.export(lib, song, target, out, 0, Cancelled())
    assert len(list(out.iterdir())) == 2


def test_the_export_follows_the_key_of_each_moment(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song = made(tmp_path)
    asked: list[tuple[str, int]] = []
    track = playback.track

    def spy(lib: Any, song: Any, kind: Any, method: Any, semitones: int = 0) -> Any:
        asked.append((kind, semitones))
        return track(lib, song, kind, method, semitones)

    monkeypatch.setattr(playback, "track", spy)
    target = stored(lib.cache_root, quiet(1.0))
    takes = [Take(0, RATE // 2, 0.0, 0), Take(RATE // 2, RATE // 2, 0.5, 2)]
    recording.analyze(
        lib, song, target, takes, "stems", lambda: (Extractor(), "cpu"), NullProgress()
    )
    assert asked == [("mr", 0), ("mr", 2), ("vocals", 0)]


def test_a_cut_file_and_a_cancelled_job_leave_no_result(tmp_path: Path) -> None:
    lib, song = made(tmp_path)
    target = stored(lib.cache_root, quiet(0.5))

    class Cancelled(NullProgress):
        def check_cancelled(self) -> None:
            raise JobCancelled

    for takes, progress, error in (
        ([Take(0, RATE, 0.0, 0)], NullProgress(), ValueError),
        ([Take(0, 100, 0.0, 0)], Cancelled(), JobCancelled),
    ):
        with pytest.raises(error):
            recording.analyze(
                lib, song, target, takes, "stems", lambda: (Extractor(), "cpu"), progress
            )
        with pytest.raises(recording.RecordingNotFound):
            recording.pitch_of(target)


def test_two_jobs_making_the_same_track_publish_it_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song = made(tmp_path)
    both_missed = threading.Barrier(2)
    write, publish = playback_files.write_wav, playback_files.publish_wav
    published: list[Path] = []

    def write_together(root: Path, samples: Any) -> tuple[Path, float]:
        both_missed.wait(5)
        return write(root, samples)

    def count(temp: Path, path: Path, gain: float) -> None:
        published.append(path)
        publish(temp, path, gain)

    monkeypatch.setattr(playback, "write_wav", write_together)
    monkeypatch.setattr(playback, "publish_wav", count)
    with ThreadPoolExecutor(2) as pool:
        jobs = [pool.submit(playback.track, lib, song, "mr", "stems") for _ in range(2)]
        first, second = (job.result(10) for job in jobs)
    assert first == second and published == [first[0]] and first[0].is_file()


def test_requests(tmp_path: Path) -> None:
    lib, song = made(tmp_path)
    target = stored(lib.cache_root, quiet(1.0))
    out = tmp_path / "out"
    out.mkdir()
    base = f"/songs/{song.id}/recordings"
    body = {"takes": [{"frame": 0, "frames": RATE, "position": 0.25, "semitones": 0}]}
    with song_client(tmp_path, pitch_factory=lambda: (Extractor(), "cpu")) as client:
        client.headers.update(HEADERS)
        for name in ("..", "없음", str(uuid.uuid4())):
            assert client.post(f"{base}/{name}/analyze", json=body).status_code == 404
        url = f"{base}/{target.name}"
        assert client.get(f"{url}/pitch").status_code == 404
        wrong = {"takes": [{"frame": 0, "frames": RATE, "position": 0, "semitones": 13}]}
        assert client.post(f"{url}/analyze", json=wrong).status_code == 400
        beyond = {"takes": [{"frame": 0, "frames": RATE, "position": 1e6, "semitones": 0}]}
        assert client.post(f"{url}/analyze", json=beyond).json() == {
            "error": "녹음 위치가 곡 길이를 벗어났습니다."
        }
        job = client.post(f"{url}/analyze", json=body).json()["job_id"]
        done = wait_for(client, job, "done")
        assert done["kind"] == "recording" and done["result"]["start"] == 0.25
        assert client.get(f"{url}/pitch").json()["hop"] == 0.01
        sound = f"{url}/sound?kind=backing&frame=0"
        assert len(client.get(f"{sound}&frames=10").content) == 40
        assert client.get(f"{sound}&frames=99999999").status_code == 400
        assert client.get(f"/songs/{song.id}").json()["job"] is None
        request = {"output_dir": str(out), "voice_db": 3}
        job = client.post(f"{url}/export", json=request).json()["job_id"]
        done = wait_for(client, job, "done")
        assert Path(done["result"]["path"]).parent == out


def test_ten_minutes_are_read_block_by_block(tmp_path: Path) -> None:
    sizes: list[int] = []

    class Watched(np.ndarray):
        def __getitem__(self, key: Any) -> Any:
            found = np.asarray(self)[key]
            sizes.append(found.size)
            return found

    mic = np.zeros(60 * RATE, "<i2").view(Watched)
    started = time.monotonic()
    echo.estimate(mic, np.zeros((2, 60 * RATE), "<i2"), RATE)
    assert max(sizes) <= 9 * RATE and time.monotonic() - started < 5


def test_meta_is_plain_json(tmp_path: Path) -> None:
    lib, song = made(tmp_path)
    target = stored(lib.cache_root, quiet(0.5))
    recording.analyze(
        lib, song, target, [Take(0, RATE // 2, 0.0, 0)], "stems",
        lambda: (Extractor(), "cpu"), NullProgress(),
    )  # fmt: skip
    assert set(json.loads((target / recording.META).read_text())) >= {"start", "voice_gain"}
