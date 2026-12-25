"""사이드카 사전 검사와 오디오 길이의 경계 조건."""

import io
import os
import subprocess
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
import numpy.typing as npt
import pytest
from pedalboard.io import AudioFile
from typer.testing import CliRunner

from tests.conftest import REAL_FFMPEG_OVERRIDE, REAL_MODELS_ROOT
from tests.fake_ffmpeg import FakeProcess
from tests.flat_options import make_options
from tests.test_jobs import wait_for
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_progress_sidecar import RecordingProgress
from thebooth import audio, cli, jobs, models, paths, pipeline, tools, video
from thebooth.progress import ConsoleProgress, JobCancelled, NullProgress


class EstimatedAudio:
    frames = 10
    samplerate = 44100
    exact_duration_known = False

    def __init__(self) -> None:
        self.sizes = iter((65536, 137, 0))
        self.requests: list[int] = []
        self.closed = False

    def __enter__(self) -> "EstimatedAudio":
        return self

    def __exit__(self, *_args: object) -> None:
        self.closed = True

    def read(self, requested: int) -> npt.NDArray[np.float32]:
        self.requests.append(requested)
        return np.zeros((1, next(self.sizes)), dtype=np.float32)


def test_estimated_audio_duration_counts_chunks_and_can_cancel(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    source = EstimatedAudio()
    monkeypatch.setattr(video, "AudioFile", lambda _path: source)
    assert video.audio_duration(tmp_path / "input.mp3") == pytest.approx((65536 + 137) / 44100)
    assert source.requests == [65536, 65536, 65536] and source.closed

    class CancelAfterChunk(NullProgress):
        def __init__(self) -> None:
            self.checks = 0

        def check_cancelled(self) -> None:
            self.checks += 1
            if self.checks == 2:
                raise JobCancelled()

    source = EstimatedAudio()
    with pytest.raises(JobCancelled):
        video.audio_duration(tmp_path / "input.mp3", progress=CancelAfterChunk())
    assert source.requests == [65536] and source.closed


@pytest.mark.parametrize("has_exact_property", [True, False])
def test_exact_or_unspecified_duration_uses_metadata(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, has_exact_property: bool
) -> None:
    class Source:
        frames = 441
        samplerate = 44100

        def __enter__(self) -> "Source":
            return self

        def __exit__(self, *_args: object) -> None:
            pass

        def read(self, _requested: int) -> npt.NDArray[np.float32]:
            pytest.fail("정확하거나 속성이 없으면 오디오를 다시 읽지 않습니다")

    source = Source()
    if has_exact_property:
        source.exact_duration_known = True  # type: ignore[attr-defined]
    monkeypatch.setattr(video, "AudioFile", lambda _path: source)
    assert video.audio_duration(tmp_path / "input.wav") == pytest.approx(0.01)


@pytest.mark.slow
def test_headerless_mp3_duration_matches_decoded_frames(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    if REAL_FFMPEG_OVERRIDE is not None:
        monkeypatch.setenv("THEBOOTH_FFMPEG", REAL_FFMPEG_OVERRIDE)
    try:
        ffmpeg = tools.ffmpeg_path(REAL_MODELS_ROOT)
    except models.ModelNotInstalledError:
        pytest.skip("ffmpeg 미설치 — manifest 도구 또는 THEBOOTH_FFMPEG 필요")
    wav, mp3 = tmp_path / "tone.wav", tmp_path / "headerless.mp3"
    t = np.arange(220501) / audio.SAMPLE_RATE
    tone = np.asarray(0.2 * np.sin(2 * np.pi * 440 * t), dtype=np.float32)
    with AudioFile(str(wav), "w", audio.SAMPLE_RATE, 1) as source:
        source.write(tone[None, :])
    subprocess.run(
        [
            str(ffmpeg),
            "-nostdin",
            "-loglevel",
            "error",
            "-y",
            "-i",
            str(wav),
            "-c:a",
            "libmp3lame",
            "-b:a",
            "192k",
            "-write_xing",
            "0",
            str(mp3),
        ],
        check=True,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        env={key: value for key, value in os.environ.items() if key.upper() != "THEBOOTH_TOKEN"},
        timeout=30,
    )
    # 파일 끝의 비오디오 바이트 때문에 파일 크기 기반 추정이 실제보다 길어진다.
    with mp3.open("ab") as output:
        output.write(bytes(40000))
    with AudioFile(str(mp3)) as source:
        assert source.exact_duration_known is False
        estimated, samplerate = source.frames, source.samplerate
        decoded = 0
        while True:
            count = source.read(4096).shape[1]
            if not count:
                break
            decoded += count
    assert decoded < estimated
    assert video.audio_duration(mp3) == pytest.approx(decoded / samplerate)


def test_missing_model_still_exits_one(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(paths, "models_dir", lambda: tmp_path / "models")
    monkeypatch.setattr(paths, "cache_dir", lambda: tmp_path / "cache")
    result = CliRunner().invoke(
        cli.app, ["make", str(_song(tmp_path)), "-o", str(tmp_path / "out.mp3")]
    )
    assert result.exit_code == 1 and "실패:" in result.stderr


def test_download_console_shows_units_on_both_sizes() -> None:
    stream = io.StringIO()
    reporter = ConsoleProgress(stream=stream)
    reporter.stage("download", 45_600_000)
    reporter.advance(12_300_000)
    assert "12.3MB/45.6MB" in stream.getvalue()


def test_missing_and_removed_job_have_no_events(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(jobs, "COMPLETED_LIMIT", 1)
    queue = jobs.JobQueue()
    try:
        assert queue.events_after("missing", 0) == []
        first = queue.submit("pull", lambda _progress: None)
        wait_for(queue, first, "done")
        second = queue.submit("pull", lambda _progress: None)
        wait_for(queue, second, "done")
        assert queue.get(first) is None and queue.events_after(first, 0) == []
        assert queue.events_after(second, 0)
    finally:
        queue.shutdown()


@pytest.mark.parametrize("injected_renderer", [True, False])
def test_pipeline_starts_render_once(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, injected_renderer: bool
) -> None:
    lyric = tmp_path / "lyrics.txt"
    lyric.write_text("synthetic\n", encoding="utf-8")
    separator, aligner, reporter = FakeSeparator(), FakeAligner(), RecordingProgress()
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: tmp_path / "ffmpeg")
    monkeypatch.setattr(tools, "check_ass", lambda _path: None)

    def popen(args: list[str], **kwargs: Any) -> FakeProcess:
        return FakeProcess(args, stderr=kwargs["stderr"], progress="out_time_us=250000\n")

    def fake_render(_ass: Path | None, _sound: Path, output: Path) -> None:
        output.write_bytes(b"fake video")

    monkeypatch.setattr(subprocess, "Popen", popen)
    renderer: Callable[[Path | None, Path, Path], None] | None = (
        fake_render if injected_renderer else None
    )
    pipeline.make(
        _song(tmp_path),
        tmp_path / "out.mp3",
        0,
        make_options(
            separator_factory=separator.factory,
            lyrics=lyric,
            video_output=tmp_path / "out.mp4",
            aligner_factory=aligner.factory,
            video_renderer=renderer,
        ),
        models_root=tmp_path / "models",
        cache_root=tmp_path / "cache",
        progress=reporter,
    )
    render_stages = [stage for stage in reporter.stages if stage[0] == "render"]
    assert render_stages.count(("render", None)) == 1
    assert len(render_stages) == (1 if injected_renderer else 2)


def test_pipeline_reports_alignment_stage_on_cache_hit(tmp_path: Path) -> None:
    song = _song(tmp_path)
    lyric = tmp_path / "lyrics.txt"
    lyric.write_text("synthetic\n", encoding="utf-8")
    separator, aligner = FakeSeparator(), FakeAligner()

    def run(reporter: RecordingProgress) -> pipeline.MakeResult:
        return pipeline.make(
            song,
            tmp_path / "out.mp3",
            0,
            make_options(
                separator_factory=separator.factory,
                lyrics=lyric,
                video_output=tmp_path / "out.mp4",
                aligner_factory=aligner.factory,
                video_renderer=lambda *_args: None,
            ),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
            progress=reporter,
        )

    first_progress, cached_progress = RecordingProgress(), RecordingProgress()
    first, cached = run(first_progress), run(cached_progress)
    assert not first.alignment_cache_hit and cached.alignment_cache_hit
    assert separator.calls == aligner.calls == 1
    assert [stage for stage, _ in first_progress.stages] == [
        "load",
        "separate",
        "write",
        "align",
        "write",
        "render",
    ]
    assert [stage for stage, _ in cached_progress.stages] == [
        "load",
        "write",
        "align",
        "write",
        "render",
    ]


class _OrderedProgress(RecordingProgress):
    def __init__(self) -> None:
        super().__init__()
        self.calls: list[tuple[str, str]] = []

    def stage(self, name: str, total: int | None = None) -> None:
        super().stage(name, total)
        self.calls.append(("stage", name))

    def message(self, text: str) -> None:
        self.calls.append(("message", text))


@pytest.mark.parametrize("injected_renderer", [True, False])
def test_render_message_follows_render_stage(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, injected_renderer: bool
) -> None:
    # 사이드카는 단계가 바뀌면 message를 비우므로, 렌더 안내는 render 단계 진입 뒤에 와야 남는다.
    from thebooth import video

    lyric = tmp_path / "lyrics.txt"
    lyric.write_text("synthetic\n", encoding="utf-8")
    separator, aligner, reporter = FakeSeparator(), FakeAligner(), _OrderedProgress()
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: tmp_path / "ffmpeg")
    monkeypatch.setattr(tools, "check_ass", lambda _path: None)

    def popen(args: list[str], **kwargs: Any) -> FakeProcess:
        return FakeProcess(args, stderr=kwargs["stderr"], progress="out_time_us=250000\n")

    def fake_render(_ass: Path | None, _sound: Path, output: Path) -> None:
        output.write_bytes(b"fake video")

    monkeypatch.setattr(subprocess, "Popen", popen)
    renderer: Callable[[Path | None, Path, Path], None] | None = (
        fake_render if injected_renderer else None
    )
    pipeline.make(
        _song(tmp_path),
        tmp_path / "out.mp3",
        0,
        make_options(
            separator_factory=separator.factory,
            lyrics=lyric,
            video_output=tmp_path / "out.mp4",
            aligner_factory=aligner.factory,
            video_renderer=renderer,
        ),
        models_root=tmp_path / "models",
        cache_root=tmp_path / "cache",
        progress=reporter,
    )
    first_render = reporter.calls.index(("stage", "render"))
    assert reporter.calls.count(("message", video.RENDER_MESSAGE)) == 1
    assert reporter.calls.index(("message", video.RENDER_MESSAGE)) > first_render
