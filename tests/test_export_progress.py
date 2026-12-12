"""내보내기 진행이 키 안의 실제 일(레이어 그리기·ffmpeg 렌더)을 따라 꾸준히 오르는지."""

import subprocess
from pathlib import Path
from typing import Any

import pytest

from tests.fake_ffmpeg import FakeProcess
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_song_library import lyric_file, make_library, make_song, options
from tests.test_visualizer import _melody, _wav
from thebooth import tools, video
from thebooth.library import KEY_UNITS, _key_spans
from thebooth.progress import JobCancelled, NullProgress, SpanProgress
from thebooth.tone import DARK
from thebooth.visualizer import frames
from thebooth.visualizer.common import Scene
from thebooth.visualizer.frames import Layer, Overlay


class Recorder(NullProgress):
    def __init__(self) -> None:
        self.stages: list[tuple[str, int | None]] = []
        self.advances: list[int] = []
        self.messages: list[str] = []
        self.cancel = False

    def stage(self, name: str, total: int | None = None) -> None:
        self.stages.append((name, total))

    def advance(self, done: int) -> None:
        self.advances.append(done)

    def message(self, text: str) -> None:
        self.messages.append(text)

    def check_cancelled(self) -> None:
        if self.cancel:
            raise JobCancelled()


def _rising(values: list[int]) -> bool:
    return all(a < b for a, b in zip(values, values[1:], strict=False))


def test_span_progress_moves_inner_progress_into_its_span_without_going_back() -> None:
    outer = Recorder()
    part = SpanProgress(outer, 100, 50)
    part.stage("render")
    part.advance(5)
    part.stage("render", 10)
    part.message("안쪽 문구")
    part.advance(5)
    part.advance(5)
    part.stage("render", 10)
    part.advance(2)
    part.advance(20)
    assert outer.advances == [125, 150]
    assert outer.stages == [] and outer.messages == []
    outer.cancel = True
    with pytest.raises(JobCancelled):
        part.check_cancelled()


def test_key_spans_split_one_key_by_the_steps_it_has(tmp_path: Path) -> None:
    assert _key_spans(options(tmp_path)) == {"audio": (0, KEY_UNITS)}
    full = _key_spans(options(tmp_path, formats=["mp3", "mp4"], save_vocals=True))
    assert list(full) == ["audio", "vocals", "subtitles", "video"]
    starts = [start for start, _ in full.values()]
    ends = [end for _, end in full.values()]
    assert starts[0] == 0 and ends[-1] == KEY_UNITS
    assert starts[1:] == ends[:-1] and _rising(ends)
    assert list(_key_spans(options(tmp_path, formats=["mp4"], lyrics=False))) == ["audio", "video"]


def _ffmpeg_progress(times: list[int]) -> str:
    return "".join(f"out_time_us={value}\n" for value in times)


def test_single_key_export_rises_during_the_mp4_render(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    fake_bin = tmp_path / "ffmpeg"
    fake_bin.write_bytes(b"tool")
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: fake_bin)
    monkeypatch.setattr(tools, "check_ass", lambda _path: None)
    times = [100_000, 300_000, 600_000, 900_000]
    monkeypatch.setattr(
        subprocess,
        "Popen",
        lambda command, **kw: FakeProcess(
            command, stderr=kw["stderr"], progress=_ffmpeg_progress(times)
        ),
    )
    settings = options(tmp_path, formats=["mp3", "mp4"])
    prepared = lib.prepare_export(song.id, settings)
    progress = Recorder()
    lib.export(song.id, settings, prepared, progress=progress)
    assert progress.stages == [("export", KEY_UNITS)]
    assert _rising(progress.advances) and progress.advances[-1] == KEY_UNITS
    start, end = _key_spans(settings)["video"]
    assert len([value for value in progress.advances if start < value < end]) == len(times)
    assert progress.messages[0].endswith("오디오 만드는 중")
    assert progress.messages[-1].endswith("MP4 렌더 중")


class ProgressingEncode:
    def __call__(
        self, overlay: Overlay, out: Path, ffmpeg: Path, codec: str, **values: Any
    ) -> Layer:
        reporter = values["progress"]
        reporter.stage("render", 4)
        for done in range(1, 5):
            reporter.advance(done)
        out.write_bytes(b"layer")
        return overlay.layer()


def test_render_with_a_layer_reports_drawing_then_encoding_as_one_rising_bar(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    sound = tmp_path / "sound.wav"
    _wav(sound)
    monkeypatch.setattr(frames, "encode", ProgressingEncode())
    times = [250_000, 500_000, 750_000]
    monkeypatch.setattr(
        subprocess,
        "Popen",
        lambda command, **kw: FakeProcess(
            command, stderr=kw["stderr"], progress=_ffmpeg_progress(times)
        ),
    )
    progress = Recorder()
    overlay = Overlay(Scene(_melody(), "graph", "bars"), "1280x720", DARK, 60)
    video.render(
        None,
        sound,
        tmp_path / "out.mp4",
        tmp_path / "ffmpeg",
        progress=progress,
        overlay=overlay,
        resolution="1280x720",
    )
    assert progress.stages == [("render", None), ("render", video.RENDER_UNITS)]
    assert _rising(progress.advances)
    drawing = [value for value in progress.advances if value <= video.LAYER_UNITS]
    encoding = [value for value in progress.advances if value > video.LAYER_UNITS]
    assert drawing == [video.LAYER_UNITS * done // 4 for done in range(1, 5)]
    assert len(encoding) == len(times) and encoding[-1] < video.RENDER_UNITS
    assert progress.messages == [video.RENDER_MESSAGE]
