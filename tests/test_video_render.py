import re
import subprocess
from pathlib import Path

import numpy as np
import pytest
from pedalboard.io import AudioFile
from typer.testing import CliRunner

from thebooth import audio, cli, models, paths, tools, video


def test_render_command_uses_cwd_and_safe_filename(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    ass = tmp_path / "path with colon:and,characters.ass"
    ass.write_text("[Script Info]\n", encoding="utf-8")
    sound = tmp_path / "sound.mp3"
    sound.write_bytes(b"mp3")
    output = tmp_path / "movie.mp4"
    ffmpeg = tmp_path / "ffmpeg"
    calls: list[list[str]] = []

    def run(args: list[str], **kwargs: object) -> subprocess.CompletedProcess[str]:
        calls.append(args)
        assert kwargs["shell"] is False
        assert kwargs["encoding"] == "utf-8" and kwargs["errors"] == "replace"
        cwd = kwargs["cwd"]
        assert isinstance(cwd, str)
        assert (Path(cwd) / "subtitle.ass").read_text(encoding="utf-8") == "[Script Info]\n"
        Path(args[-1]).write_bytes(b"mp4")
        return subprocess.CompletedProcess(args, 0, "", "")

    monkeypatch.setattr(subprocess, "run", run)
    video.render(ass, sound, output, ffmpeg)
    args = calls[0]
    assert args[args.index("-vf") + 1] == "ass=subtitle.ass"
    assert args[args.index("-i", args.index("-i") + 1) + 1] == str(sound.resolve())
    assert args[args.index("-c:v") + 1] == "libx264"
    assert args[-1] != str(output) and output.read_bytes() == b"mp4"
    assert not list(tmp_path.glob("*.tmp.mp4"))


def test_failed_render_keeps_existing_output(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    ass = tmp_path / "a.ass"
    ass.write_text("test", encoding="utf-8")
    out = tmp_path / "out.mp4"
    out.write_bytes(b"previous")

    def run(args: list[str], **_kwargs: object) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(args, 1, "", "first\nreason\n")

    monkeypatch.setattr(subprocess, "run", run)
    with pytest.raises(ValueError, match="reason"):
        video.render(ass, tmp_path / "song.mp3", out, tmp_path / "ffmpeg")
    assert out.read_bytes() == b"previous"
    assert sorted(path.name for path in tmp_path.iterdir()) == ["a.ass", "out.mp4"]


def test_video_cli_calls_renderer(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    ass, sound, out = tmp_path / "edit.ass", tmp_path / "mr.mp3", tmp_path / "out.mp4"
    ass.write_text("test", encoding="utf-8")
    sound.write_bytes(b"audio")
    calls: list[tuple[Path, Path, Path, Path]] = []

    def render(a: Path, s: Path, o: Path, root: Path) -> None:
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
def test_real_ffmpeg_renders_two_second_video(tmp_path: Path) -> None:
    try:
        ffmpeg = tools.ffmpeg_path(paths.models_dir())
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
    t = np.arange(audio.SAMPLE_RATE * 2) / audio.SAMPLE_RATE
    tone = np.asarray(0.2 * np.sin(2 * np.pi * 440 * t), dtype=np.float32)
    sound = tmp_path / "tone.wav"
    with AudioFile(str(sound), "w", audio.SAMPLE_RATE, 1) as output:
        output.write(tone[None, :])
    result = tmp_path / "result.mp4"
    video.render(ass, sound, result, ffmpeg)
    checked = subprocess.run(
        [str(ffmpeg), "-hide_banner", "-i", str(result), "-f", "null", "-"],
        capture_output=True,
        text=True,
        check=False,
        shell=False,
    )
    assert checked.returncode == 0
    details = checked.stderr.split("Stream mapping:")[0]
    streams = re.findall(r"Stream #0:\d+.*?: (Video|Audio):", details)
    assert sorted(streams) == ["Audio", "Video"]
    duration = re.search(r"Duration: (\d+):(\d+):(\d+\.\d+)", details)
    assert duration is not None
    seconds = int(duration[1]) * 3600 + int(duration[2]) * 60 + float(duration[3])
    assert seconds == pytest.approx(2, abs=0.3)


def test_render_timeout_keeps_old_output_and_cleans_temporary_file(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    ass = tmp_path / "a.ass"
    ass.write_text("test", encoding="utf-8")
    out = tmp_path / "out.mp4"
    out.write_bytes(b"previous")

    def run(args: list[str], **kwargs: object) -> subprocess.CompletedProcess[str]:
        assert kwargs["timeout"] == 7200
        raise subprocess.TimeoutExpired(args, 7200)

    monkeypatch.setattr(subprocess, "run", run)
    with pytest.raises(ValueError, match="2시간"):
        video.render(ass, tmp_path / "audio.mp3", out, tmp_path / "ffmpeg")
    assert out.read_bytes() == b"previous"
    assert sorted(path.name for path in tmp_path.iterdir()) == ["a.ass", "out.mp4"]
