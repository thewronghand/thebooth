import math
import os
import re
import subprocess
from fractions import Fraction
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from pedalboard.io import AudioFile
from typer.testing import CliRunner

from tests.conftest import REAL_FFMPEG_OVERRIDE, REAL_MODELS_ROOT
from tests.fake_ffmpeg import FakeProcess
from thebooth import audio, cli, models, paths, tools, video
from thebooth.progress import NullProgress


def test_render_command_uses_cwd_and_safe_filename(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    ass = tmp_path / "path with colon:and,characters.ass"
    ass.write_text("[Script Info]\n", encoding="utf-8")
    sound = tmp_path / "sound.wav"
    frames = audio.SAMPLE_RATE + 1
    with AudioFile(str(sound), "w", audio.SAMPLE_RATE, 1) as wav:
        wav.write(np.zeros((1, frames), dtype=np.float32))
    output = tmp_path / "movie.mp4"
    ffmpeg = tmp_path / "ffmpeg"
    calls: list[list[str]] = []

    def popen(args: list[str], **kwargs: Any) -> FakeProcess:
        calls.append(args)
        assert kwargs["shell"] is False
        assert kwargs["encoding"] == "utf-8" and kwargs["errors"] == "replace"
        cwd = kwargs["cwd"]
        assert isinstance(cwd, str)
        assert (Path(cwd) / "subtitle.ass").read_text(encoding="utf-8") == "[Script Info]\n"
        return FakeProcess(args, stderr=kwargs["stderr"], progress="out_time_us=250000\n")

    class RecordingProgress(NullProgress):
        def __init__(self) -> None:
            self.stages: list[tuple[str, int | None]] = []

        def stage(self, name: str, total: int | None = None) -> None:
            self.stages.append((name, total))

    monkeypatch.setattr(subprocess, "Popen", popen)
    reporter = RecordingProgress()
    video.render(ass, sound, output, ffmpeg, progress=reporter)
    args = calls[0]
    assert args[args.index("-vf") + 1] == "ass=subtitle.ass"
    assert args[args.index("-i", args.index("-i") + 1) + 1] == str(sound.resolve())
    assert args[args.index("-c:v") + 1] == "libx264"
    duration = frames / audio.SAMPLE_RATE
    background = args[args.index("-i") + 1]
    assert float(background.rsplit(":d=", 1)[1]) == pytest.approx(duration, abs=1e-12)
    assert "-shortest" not in args
    assert reporter.stages == [("render", None), ("render", int(duration * 1_000_000))]
    assert args[-1] != str(output) and output.read_bytes() == b"fake video"
    assert not list(tmp_path.glob("*.tmp.mp4"))


def test_failed_render_keeps_existing_output(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    ass = tmp_path / "a.ass"
    ass.write_text("test", encoding="utf-8")
    out = tmp_path / "out.mp4"
    out.write_bytes(b"previous")

    def popen(args: list[str], **kwargs: Any) -> FakeProcess:
        return FakeProcess(args, stderr=kwargs["stderr"], error="first\nreason\n", returncode=1)

    monkeypatch.setattr(subprocess, "Popen", popen)
    monkeypatch.setattr(video, "audio_duration", lambda _audio, **_kwargs: 1.0)
    with pytest.raises(ValueError, match="reason") as exc:
        video.render(ass, tmp_path / "song.mp3", out, tmp_path / "ffmpeg")
    assert str(exc.value) == "ffmpeg 렌더 실패: first\nreason"
    assert out.read_bytes() == b"previous"
    assert sorted(path.name for path in tmp_path.iterdir()) == ["a.ass", "out.mp4"]


def test_render_rejects_audio_without_readable_duration(tmp_path: Path) -> None:
    ass, sound, output = tmp_path / "a.ass", tmp_path / "bad.mp3", tmp_path / "out.mp4"
    ass.write_text("[Script Info]\n", encoding="utf-8")
    sound.write_bytes(b"not audio")
    with pytest.raises(ValueError, match="오디오 길이를 확인할 수 없습니다"):
        video.render(ass, sound, output, tmp_path / "ffmpeg")
    assert not output.exists()


def test_video_cli_calls_renderer(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    ass, sound, out = tmp_path / "edit.ass", tmp_path / "mr.mp3", tmp_path / "out.mp4"
    ass.write_text("[Script Info]\nPlayResX: 1280\nPlayResY: 720\n", encoding="utf-8")
    sound.write_bytes(b"audio")
    calls: list[tuple[Path, Path, Path, Path]] = []

    def render(a: Path, s: Path, o: Path, root: Path, *_args: object, **_kwargs: object) -> None:
        calls.append((a, s, o, root))

    monkeypatch.setattr(video, "render_with_installed_tool", render)
    monkeypatch.setattr(paths, "models_dir", lambda: tmp_path / "models")
    result = CliRunner().invoke(
        cli.app, ["video", "--ass", str(ass), "--audio", str(sound), "-o", str(out)]
    )
    assert result.exit_code == 0 and str(out) in result.output
    assert calls == [(ass, sound, out, tmp_path / "models")]
    bad = CliRunner().invoke(
        cli.app, ["video", "--ass", str(ass), "--audio", str(sound), "-o", str(sound)]
    )
    assert bad.exit_code == 2 and len(calls) == 1


@pytest.mark.slow
@pytest.mark.parametrize(
    ("suffix", "frames"),
    [(".wav", 45570), (".wav", 45571), (".wav", 88200), (".wav", 88201), (".mp3", 45471)],
)
def test_real_ffmpeg_renders_deterministic_video(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, suffix: str, frames: int
) -> None:
    if REAL_FFMPEG_OVERRIDE is not None:
        monkeypatch.setenv("THEBOOTH_FFMPEG", REAL_FFMPEG_OVERRIDE)
    try:
        ffmpeg = tools.ffmpeg_path(REAL_MODELS_ROOT)
    except models.ModelNotInstalledError:
        pytest.skip("ffmpeg 미설치 — manifest 도구 또는 THEBOOTH_FFMPEG 필요")
    tools.check_ass(ffmpeg)
    ass = tmp_path / "example.ass"
    ass.write_text(
        "[Script Info]\nScriptType: v4.00+\nPlayResX: 1280\nPlayResY: 720\n"
        "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, "
        "OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, "
        "Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, "
        "MarginV, Encoding\n"
        "Style: Default,Arial,54,&H00FF9A3D,&H00FFFFFF,&H00000000,&H80000000,"
        "-1,0,0,0,100,100,0,0,1,4,2,7,0,0,0,1\n"
        "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, "
        "MarginV, Effect, Text\n"
        "Dialogue: 0,0:00:00.00,0:00:01.80,Default,,0,0,0,,{\\kf100}hello\n",
        encoding="utf-8",
    )
    t = np.arange(frames) / audio.SAMPLE_RATE
    tone = np.asarray(0.2 * np.sin(2 * np.pi * 440 * t), dtype=np.float32)
    sound = tmp_path / f"tone{suffix}"
    if suffix == ".mp3":
        audio.write_mp3(sound, tone[None, :])
    else:
        with AudioFile(str(sound), "w", audio.SAMPLE_RATE, 1) as output:
            output.write(tone[None, :])
    with AudioFile(str(sound)) as source:
        assert getattr(source, "exact_duration_known", True)
        duration = Fraction(source.frames, int(source.samplerate))
    result = tmp_path / "result.mp4"
    repeated = tmp_path / "repeated.mp4"
    video.render(ass, sound, result, ffmpeg)

    def previous_duration(path: Path, *, progress: object = None) -> float:
        with AudioFile(str(path)) as source:
            return float(source.frames / source.samplerate)

    # 정확한 길이를 가진 입력은 이전 길이 계산과 동일한 영상을 만든다.
    monkeypatch.setattr(video, "audio_duration", previous_duration)
    video.render(ass, sound, repeated, ffmpeg)
    assert result.read_bytes() == repeated.read_bytes()
    checked = subprocess.run(
        [
            str(ffmpeg),
            "-hide_banner",
            "-i",
            str(result),
            "-map",
            "0:v:0",
            "-an",
            "-progress",
            "pipe:1",
            "-nostats",
            "-f",
            "null",
            "-",
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
        shell=False,
        stdin=subprocess.DEVNULL,
        env={key: value for key, value in os.environ.items() if key.upper() != "THEBOOTH_TOKEN"},
        timeout=30,
    )
    assert checked.returncode == 0
    details = checked.stderr.split("Stream mapping:")[0]
    streams = re.findall(r"Stream #0:\d+.*?: (Video|Audio):", details)
    assert sorted(streams) == ["Audio", "Video"]
    frame_counts = re.findall(r"(?m)^frame=\s*(\d+)$", checked.stdout)
    assert frame_counts and int(frame_counts[-1]) == math.ceil(duration * 30)


def test_render_timeout_keeps_old_output_and_cleans_temporary_file(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    ass = tmp_path / "a.ass"
    ass.write_text("test", encoding="utf-8")
    out = tmp_path / "out.mp4"
    out.write_bytes(b"previous")

    def popen(args: list[str], **kwargs: Any) -> FakeProcess:
        return FakeProcess(args, stderr=kwargs["stderr"], returncode=None)

    monkeypatch.setattr(subprocess, "Popen", popen)
    monkeypatch.setattr(video, "RENDER_TIMEOUT", -1)
    monkeypatch.setattr(video, "audio_duration", lambda _audio, **_kwargs: 1.0)
    with pytest.raises(ValueError, match="2시간"):
        video.render(ass, tmp_path / "audio.mp3", out, tmp_path / "ffmpeg")
    assert out.read_bytes() == b"previous"
    assert sorted(path.name for path in tmp_path.iterdir()) == ["a.ass", "out.mp4"]
