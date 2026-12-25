"""영상 원본의 빠른 조회와 배경 렌더 회귀를 합성 입력으로 확인한다."""

import subprocess
from pathlib import Path

import numpy as np
import pytest
from pedalboard.io import AudioFile
from typer.testing import CliRunner

from tests.conftest import REAL_FFMPEG_OVERRIDE, REAL_MODELS_ROOT
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_song_library import lyric_file, make_library, make_song, options
from tests.test_video_source import ass_file, movie, run
from thebooth import (
    audio,
    cache,
    cli,
    export_prepare,
    models,
    song_source,
    tools,
    video,
    video_options,
)
from thebooth.progress import Progress
from thebooth.video_options import Backdrop


@pytest.fixture
def ffmpeg(monkeypatch: pytest.MonkeyPatch) -> Path:
    if REAL_FFMPEG_OVERRIDE is not None:
        monkeypatch.setenv("THEBOOTH_FFMPEG", REAL_FFMPEG_OVERRIDE)
    try:
        executable = tools.ffmpeg_path(REAL_MODELS_ROOT)
    except models.ModelNotInstalledError:
        pytest.skip("ffmpeg 미설치")
    monkeypatch.setenv("THEBOOTH_FFMPEG", str(executable))
    return executable


def test_listing_video_without_hash_or_audio_open(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = movie(ffmpeg, tmp_path / "input.mp4")
    lib = make_library(tmp_path)
    song = lib.create(source)
    assert song.source is not None
    assert (
        song.source.audio_mtime_ns == (lib.folder(song.id) / "source-audio.wav").stat().st_mtime_ns
    )

    def no_hash(_path: Path) -> str:
        pytest.fail("목록 조회에서 해시를 계산했습니다")

    def no_audio(*_args: object) -> None:
        pytest.fail("목록 조회에서 음원 파일을 열었습니다")

    monkeypatch.setattr(cache, "file_sha256", no_hash)
    monkeypatch.setattr(song_source, "AudioFile", no_audio)
    assert not lib.list()[0]["unreadable"]
    assert not lib.detail(lib.read(song.id))["unreadable"]


def test_source_render_command_scopes_input_and_metadata(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source, sound, result = tmp_path / "source.mp4", tmp_path / "sound.wav", tmp_path / "out.mp4"
    source.write_bytes(b"synthetic")
    with AudioFile(str(sound), "w", audio.SAMPLE_RATE, 1) as wav:
        wav.write(np.zeros((1, 44100), dtype=np.float32))
    commands: list[list[str]] = []

    def fake_run(
        command: list[str],
        _work: str,
        _reporter: Progress,
        _duration: float | None,
        _live: object = None,
    ) -> None:
        commands.append(command)
        Path(command[-1]).write_bytes(b"synthetic")

    monkeypatch.setattr(video, "_run_ffmpeg", fake_run)
    video.render(
        ass_file(tmp_path), sound, result, tmp_path / "ffmpeg", Backdrop(source_video=source)
    )
    command = commands[0]
    first_input = command.index("-i")
    assert command[first_input - 2 : first_input] == ["-protocol_whitelist", "file,pipe"]
    assert command[first_input - 4 : first_input - 2] == [
        "-format_whitelist",
        video_options.VIDEO_FORMAT_WHITELIST,
    ]
    assert "-xerror" not in command
    assert command[first_input + 1] == str(source.resolve())
    assert command[command.index("-map_metadata") + 1] == "-1"
    assert command[command.index("-map_chapters") + 1] == "-1"
    assert command[command.index("-filter_complex") + 1] == (
        "[0:V:0]fps=30:start_time=0,scale=iw*sar:ih,setsar=1,"
        "scale=1280:720:force_original_aspect_ratio=increase:out_range=tv,"
        "crop=1280:720,setsar=1,format=yuv420p,"
        "tpad=stop_mode=clone:stop=-1,trim=end_frame=30,ass=subtitle.ass[v]"
    )


def test_anamorphic_source_preserves_display_shape(ffmpeg: Path, tmp_path: Path) -> None:
    source = tmp_path / "anamorphic.mp4"
    run(
        ffmpeg,
        "-f",
        "lavfi",
        "-i",
        "color=black:size=720x480:rate=30:duration=0.4,"
        "drawbox=x=290:y=160:w=135:h=160:color=white:t=fill,setsar=32/27",
        "-f",
        "lavfi",
        "-i",
        "sine=duration=0.4",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        str(source),
    )
    sound = tmp_path / "sound.wav"
    with AudioFile(str(sound), "w", audio.SAMPLE_RATE, 1) as wav:
        wav.write(np.zeros((1, audio.SAMPLE_RATE // 2), dtype=np.float32))
    result = tmp_path / "out.mp4"
    video.render(ass_file(tmp_path), sound, result, ffmpeg, Backdrop(source_video=source))
    raw = run(
        ffmpeg, "-i", str(result), "-frames:v", "1", "-vf", "format=gray", "-f", "rawvideo", "-"
    ).stdout
    image = np.frombuffer(raw, dtype=np.uint8).reshape(720, 1280)
    ys, xs = np.where(image > 180)
    width, height = int(xs.max() - xs.min() + 1), int(ys.max() - ys.min() + 1)
    assert width == pytest.approx(height, rel=0.03)
    assert width > 200


def test_source_metadata_and_chapters_are_not_copied(ffmpeg: Path, tmp_path: Path) -> None:
    source = movie(ffmpeg, tmp_path / "source.mp4")
    metadata = tmp_path / "metadata.txt"
    metadata.write_text(
        ";FFMETADATA1\ntitle=synthetic-title\n[CHAPTER]\nTIMEBASE=1/1000\n"
        "START=0\nEND=300\ntitle=synthetic-chapter\n",
        encoding="utf-8",
    )
    tagged = tmp_path / "tagged.mp4"
    run(
        ffmpeg,
        "-i",
        str(source),
        "-f",
        "ffmetadata",
        "-i",
        str(metadata),
        "-map",
        "0",
        "-map_metadata",
        "1",
        "-map_chapters",
        "1",
        "-c",
        "copy",
        "-metadata:s:v:0",
        "handler_name=synthetic-stream",
        str(tagged),
    )
    before = run(ffmpeg, "-i", str(tagged), "-f", "ffmetadata", "-").stdout.decode()
    assert "synthetic-title" in before and "synthetic-chapter" in before
    sound = tmp_path / "sound.wav"
    with AudioFile(str(sound), "w", audio.SAMPLE_RATE, 1) as wav:
        wav.write(np.zeros((1, audio.SAMPLE_RATE // 2), dtype=np.float32))
    result = tmp_path / "out.mp4"
    video.render(ass_file(tmp_path), sound, result, ffmpeg, Backdrop(source_video=tagged))
    after = run(ffmpeg, "-i", str(result), "-f", "ffmetadata", "-").stdout.decode()
    assert "synthetic-title" not in after and "synthetic-chapter" not in after
    probe = subprocess.run(
        [str(ffmpeg), "-hide_banner", "-i", str(result)], capture_output=True, check=False
    )
    assert b"synthetic-stream" not in probe.stderr


def test_make_rejects_conflicting_background_options(tmp_path: Path) -> None:
    source, image = _song(tmp_path), tmp_path / "image.png"
    image.write_bytes(b"synthetic")
    for selection in ("source", "solid"):
        result = CliRunner().invoke(
            cli.app,
            [
                "make",
                str(source),
                "-o",
                str(tmp_path / "out.mp3"),
                "--video",
                str(tmp_path / "out.mp4"),
                "--video-background",
                selection,
                "--background",
                str(image),
            ],
        )
        assert result.exit_code == 2 and "함께 지정할 수 없습니다" in result.output


def test_export_only_probes_selected_source(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = movie(ffmpeg, tmp_path / "input.mp4")
    lib = make_library(tmp_path)
    song = lib.create(source)
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    image = tmp_path / "background.png"
    run(
        ffmpeg,
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=32x32:duration=0.1",
        "-frames:v",
        "1",
        str(image),
    )
    lib.set_background(song.id, image)

    def renderer(_ass: Path | None, _sound: Path, _out: Path) -> None:
        pass

    probes: list[Path] = []
    original = video_options.validate_video

    def probe(path: Path, executable: Path) -> bool:
        probes.append(path)
        return original(path, executable)

    monkeypatch.setattr(export_prepare, "validate_video", probe)
    for selection in ("solid", "image"):
        lib.prepare_export(
            song.id,
            options(tmp_path, formats=["mp4"], background=selection),
            video_renderer=renderer,
        )
    assert not probes
    lib.prepare_export(
        song.id, options(tmp_path, formats=["mp4"], background="source"), video_renderer=renderer
    )
    assert song.source is not None
    assert probes == [lib.folder(song.id) / song.source.filename]

    def no_ffmpeg(_root: Path) -> Path:
        raise models.ModelNotInstalledError("미설치")

    monkeypatch.setattr(tools, "ffmpeg_path", no_ffmpeg)
    lib.prepare_export(
        song.id, options(tmp_path, formats=["mp4"], background="solid"), video_renderer=renderer
    )
    with pytest.raises(ValueError, match="ffmpeg"):
        lib.prepare_export(
            song.id,
            options(tmp_path, formats=["mp4"], background="source"),
            video_renderer=renderer,
        )
