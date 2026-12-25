"""합성 입력으로 영상 원본 판정과 렌더 경로를 확인한다."""

import json
import math
import os
import subprocess
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from pedalboard.io import AudioFile
from typer.testing import CliRunner, Result

from tests.conftest import REAL_FFMPEG_OVERRIDE, REAL_MODELS_ROOT
from tests.flat_options import flat, make_options, without_models
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import lyric_file, make_library, make_song, song_client
from thebooth import (
    audio,
    cache,
    cli,
    models,
    paths,
    pipeline,
    song_source,
    tools,
    video,
    video_options,
)
from thebooth.make_check import PreparedMake
from thebooth.make_options import MakeOptions
from thebooth.subtitle_look import SubtitleLook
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


def run(ffmpeg: Path, *args: str) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        [str(ffmpeg), "-nostdin", "-hide_banner", "-loglevel", "error", *args],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        check=True,
    )


def movie(ffmpeg: Path, target: Path, *, silent: bool = False, duration: str = "1.2") -> Path:
    args = ["-f", "lavfi", "-i", f"testsrc2=size=96x64:rate=30:duration={duration}"]
    if not silent:
        args += ["-f", "lavfi", "-i", f"sine=frequency=440:duration={duration}"]
    args += ["-c:v", "libvpx-vp9" if target.suffix == ".webm" else "libx264"]
    if not silent:
        args += ["-c:a", "libopus" if target.suffix in (".webm", ".mkv") else "aac"]
    run(ffmpeg, *args, "-y", str(target))
    return target


def ass_file(tmp_path: Path, resolution: str = "1280x720") -> Path:
    width, height = resolution.split("x")
    ass = tmp_path / f"{resolution}.ass"
    ass.write_text(
        f"[Script Info]\nPlayResX: {width}\nPlayResY: {height}\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, "
        "BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, "
        "BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, "
        "Effect, Text\n",
        encoding="utf-8",
    )
    return ass


@pytest.mark.parametrize("extension", [".mp4", ".mkv", ".webm"])
def test_detect_video_containers(ffmpeg: Path, tmp_path: Path, extension: str) -> None:
    source = movie(ffmpeg, tmp_path / ("input" + extension))
    assert video_options.detect_video(source, tmp_path / "models")[0] is True


@pytest.mark.parametrize("extension", [".m4a", ".mp3"])
def test_attached_cover_is_not_video(ffmpeg: Path, tmp_path: Path, extension: str) -> None:
    cover = tmp_path / "cover.jpg"
    run(
        ffmpeg,
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=32x32:duration=0.1",
        "-frames:v",
        "1",
        str(cover),
    )
    target = tmp_path / ("audio" + extension)
    run(
        ffmpeg,
        "-f",
        "lavfi",
        "-i",
        "sine=duration=0.5",
        "-i",
        str(cover),
        "-map",
        "0:a",
        "-map",
        "1:v",
        "-c:a",
        "libmp3lame" if extension == ".mp3" else "aac",
        "-c:v",
        "copy",
        "-disposition:v",
        "attached_pic",
        str(target),
    )
    assert not video_options.validate_video(target, ffmpeg)
    assert not video_options.detect_video(target, tmp_path / "models")[0]


def test_video_errors_and_missing_tool(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    silent = movie(ffmpeg, tmp_path / "silent.mp4", silent=True)
    with pytest.raises(ValueError, match=video_options.VIDEO_NO_AUDIO):
        video_options.detect_video(silent, tmp_path / "models")
    with pytest.raises(ValueError, match=video_options.VIDEO_NO_AUDIO):
        pipeline.validate_make(silent, tmp_path / "out.mp3", 0, models_root=tmp_path / "models")
    invalid = tmp_path / "broken.mp4"
    invalid.write_bytes(b"broken")
    with pytest.raises(ValueError, match=video_options.VIDEO_UNREADABLE):
        video_options.detect_video(invalid, tmp_path / "models")
    source = movie(ffmpeg, tmp_path / "original.mp4")
    invalid.write_bytes(source.read_bytes()[:200])
    with pytest.raises(ValueError, match=video_options.VIDEO_UNREADABLE):
        video_options.detect_video(invalid, tmp_path / "models")
    lib = make_library(tmp_path)
    with pytest.raises(ValueError, match=video_options.VIDEO_NO_AUDIO):
        lib.create(silent)
    assert not list(lib.root.iterdir())
    monkeypatch.setenv("THEBOOTH_FFMPEG", str(tmp_path / "missing"))
    assert not video_options.detect_video(source, tmp_path / "models")[0]
    webm = tmp_path / "input.webm"
    webm.write_bytes(b"old audio")
    assert not video_options.detect_video(webm, tmp_path / "models")[0]
    for suffix in (".mov", ".m4v", ".mkv"):
        with pytest.raises(ValueError, match=video_options.VIDEO_FFMPEG_MISSING):
            video_options.detect_video(tmp_path / ("input" + suffix), tmp_path / "models")


def test_audio_only_mp4_and_existing_mp4_are_not_reclassified(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    audio_only = tmp_path / "audio.mp4"
    run(ffmpeg, "-f", "lavfi", "-i", "sine=duration=0.5", "-c:a", "aac", str(audio_only))
    lib = make_library(tmp_path)
    song = lib.create(audio_only)
    assert song.source is not None
    assert not song.source.video and not (lib.folder(song.id) / "source-audio.wav").exists()
    source = movie(ffmpeg, tmp_path / "video.mp4")
    monkeypatch.setenv("THEBOOTH_FFMPEG", str(tmp_path / "missing"))
    old = lib.create(source)
    monkeypatch.setenv("THEBOOTH_FFMPEG", str(ffmpeg))
    old_source = lib.read(old.id).source
    assert old_source is not None and not old_source.video


def test_extract_delayed_audio(ffmpeg: Path, tmp_path: Path) -> None:
    source = tmp_path / "delayed.mp4"
    run(
        ffmpeg,
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=64x64:rate=30:duration=2",
        "-itsoffset",
        "0.3",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=1",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        str(source),
    )
    wav = tmp_path / "sound.wav"
    video_options.extract_video_audio(source, wav, ffmpeg)
    with AudioFile(str(wav)) as stream:
        assert stream.samplerate == 44100 and stream.num_channels == 2
        assert stream.frames / stream.samplerate == pytest.approx(1.3, abs=0.05)
        samples = stream.read(stream.frames)
    assert np.max(np.abs(samples[:, : int(0.2 * 44100)])) < 0.001
    assert np.max(np.abs(samples[:, int(0.4 * 44100) :])) > 0.01


def frame_values(ffmpeg: Path, path: Path, video_filter: str = "scale=1:1,format=gray") -> bytes:
    return run(
        ffmpeg,
        "-i",
        str(path),
        "-map",
        "0:V:0",
        "-vf",
        video_filter,
        "-fps_mode",
        "passthrough",
        "-f",
        "rawvideo",
        "-",
    ).stdout


@pytest.mark.parametrize("resolution", ["1280x720", "1920x1080"])
def test_video_render_frame_count_size_and_determinism(
    ffmpeg: Path, tmp_path: Path, resolution: str
) -> None:
    source = movie(ffmpeg, tmp_path / "input.mp4", duration="0.4")
    sound = tmp_path / "sound.wav"
    with AudioFile(str(sound), "w", audio.SAMPLE_RATE, 2) as output:
        output.write(np.zeros((2, 44100 + 735), dtype=np.float32))
    ass = ass_file(tmp_path, resolution)
    outputs = [tmp_path / "first.mp4", tmp_path / "second.mp4"]
    for result in outputs:
        video.render(
            ass,
            sound,
            result,
            ffmpeg,
            Backdrop(source_video=source, resolution=resolution),  # type: ignore[arg-type]
        )
    assert outputs[0].read_bytes() == outputs[1].read_bytes()
    expected = math.ceil(math.nextafter((44100 + 735) / 44100 * 30, -math.inf))
    assert len(frame_values(ffmpeg, outputs[0])) == expected
    probe = subprocess.run(
        [str(ffmpeg), "-hide_banner", "-i", str(outputs[0])], capture_output=True, check=False
    ).stderr.decode(errors="replace")
    assert resolution in probe and "30 fps" in probe


def test_delayed_video_and_audio_sync(ffmpeg: Path, tmp_path: Path) -> None:
    source = tmp_path / "sync.mp4"
    run(
        ffmpeg,
        "-itsoffset",
        "0.5",
        "-f",
        "lavfi",
        "-i",
        "color=black:size=64x64:rate=30:duration=3,drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='eq(mod(n,30),5)'",
        "-itsoffset",
        "0.3",
        "-f",
        "lavfi",
        "-i",
        r"aevalsrc=if(lt(mod(t+0.8333333333\,1)\,0.01)\,0.8\,0):s=44100:d=3",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        str(source),
    )
    sound = tmp_path / "sync.wav"
    video_options.extract_video_audio(source, sound, ffmpeg)
    output = tmp_path / "render.mp4"
    video.render(ass_file(tmp_path), sound, output, ffmpeg, Backdrop(source_video=source))
    original = frame_values(ffmpeg, source, "fps=30:start_time=0,scale=1:1,format=gray")
    rendered = frame_values(ffmpeg, output)
    original_flashes = [i for i, value in enumerate(original) if value > 200]
    rendered_flashes = [i for i, value in enumerate(rendered) if value > 200]
    assert len(original_flashes) >= 2 and len(rendered_flashes) >= 2
    assert all(abs(a - b) <= 1 for a, b in zip(original_flashes, rendered_flashes, strict=False))

    # 렌더된 AAC와 추출 PCM에서 클릭의 위치도 비교한다.
    def click_times(path: Path) -> np.ndarray:
        raw = run(
            ffmpeg, "-i", str(path), "-map", "0:a:0", "-ac", "1", "-ar", "44100", "-f", "f32le", "-"
        ).stdout
        values = np.frombuffer(raw, dtype="<f4")
        active = np.flatnonzero(np.abs(values) > 0.25)
        starts = active[np.r_[True, np.diff(active) > 4410]]
        return starts / 44100

    original_clicks, rendered_clicks = click_times(sound), click_times(output)
    assert len(original_clicks) >= 2 and len(rendered_clicks) >= 2
    np.testing.assert_allclose(original_clicks[:2], rendered_clicks[:2], atol=1 / 30)


def test_library_server_cache_defaults_and_damage(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = movie(ffmpeg, tmp_path / "input.mkv")
    separator, extractor, aligner = FakeSeparator(), FakePitch(), FakeAligner()
    cli_result = pipeline.make(
        source,
        tmp_path / "cli.mp3",
        0,
        make_options(separator_factory=separator.factory),
        models_root=tmp_path / "models",
        cache_root=tmp_path / "cache",
    )
    assert not cli_result.cache_hit
    lib = make_library(tmp_path)
    song = lib.create(source)
    folder = lib.folder(song.id)
    assert song.source is not None
    assert song.source.video and (folder / "source-audio.wav").is_file()
    assert song.source.sha256 == cache.file_sha256(source)
    assert pipeline._cache_key("htdemucs", video_source=True) != pipeline._cache_key("htdemucs")
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    assert make_song(lib, song.id, separator, extractor, aligner)["cache_hit"]["separation"]
    audio_song = lib.create(_song(tmp_path))
    lib.set_lyrics(audio_song.id, lyric_file(tmp_path), None, "ja")
    make_song(lib, audio_song.id, separator, extractor, aligner)

    def renderer(_ass: Path | None, _audio: Path, output: Path) -> None:
        output.write_bytes(b"synthetic output")

    with song_client(tmp_path, video_renderer=renderer) as client:
        mix = client.get(f"/songs/{song.id}/audio", headers=HEADERS)
        assert mix.status_code == 200 and mix.headers["content-type"].startswith("audio/")
        assert mix.content == (folder / "source-audio.wav").read_bytes()
        payload = {"formats": ["mp4"], "variants": [{"key": 0}], "output_dir": str(tmp_path)}
        for song_id, background in ((audio_song.id, "source"), (song.id, "image")):
            response = client.post(
                f"/songs/{song_id}/export",
                headers=HEADERS,
                json={**payload, "background": background},
            )
            assert response.status_code == 400 and "배경" in response.json()["error"]
        response = client.post(
            f"/songs/{song.id}/export", headers=HEADERS, json={**payload, "background": "solid"}
        )
        assert response.status_code == 202
        wait_for(client, response.json()["job_id"], "done")
        detail = client.get(f"/songs/{song.id}", headers=HEADERS).json()
        assert detail["export_defaults"]["background"] == "solid"
        extracted = folder / "source-audio.wav"
        stat = extracted.stat()
        original = extracted.read_bytes()
        hashed: list[Path] = []
        sha256 = cache.file_sha256

        def record_hash(path: Path) -> str:
            hashed.append(path)
            return sha256(path)

        with monkeypatch.context() as context:
            context.setattr(cache, "file_sha256", record_hash)
            context.setattr(
                song_source, "AudioFile", lambda *_args: pytest.fail("음원 파일을 열었습니다")
            )
            assert client.get("/songs", headers=HEADERS).status_code == 200
            assert client.get(f"/songs/{song.id}", headers=HEADERS).status_code == 200
            assert client.get(f"/songs/{song.id}/audio", headers=HEADERS).status_code == 200
            assert song.source is not None
            assert extracted not in hashed and folder / song.source.filename not in hashed

        os.utime(extracted, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000))
        detail = client.get(f"/songs/{song.id}", headers=HEADERS).json()
        assert not detail["unreadable"] and detail["status"]["separation"] == "stale"
        response = client.post(f"/songs/{song.id}/make", headers=HEADERS)
        assert response.status_code == 202
        wait_for(client, response.json()["job_id"], "done")
        assert extracted.read_bytes() == original
        current = lib.read(song.id).source
        assert current is not None
        assert current.audio_mtime_ns == extracted.stat().st_mtime_ns

        extracted.write_bytes(original + b"x")
        detail = client.get(f"/songs/{song.id}", headers=HEADERS).json()
        assert not detail["unreadable"] and detail["status"]["separation"] == "stale"
        response = client.post(
            f"/songs/{song.id}/export", headers=HEADERS, json={**payload, "background": "solid"}
        )
        assert response.status_code == 202
        wait_for(client, response.json()["job_id"], "done")
        assert extracted.read_bytes() == original

        extracted.unlink()
        detail = client.get(f"/songs/{song.id}", headers=HEADERS).json()
        assert not detail["unreadable"] and detail["status"]["separation"] == "stale"
        response = client.post(f"/songs/{song.id}/make", headers=HEADERS)
        assert response.status_code == 202
        wait_for(client, response.json()["job_id"], "done")
        assert extracted.read_bytes() == original

        stat = extracted.stat()
        with extracted.open("r+b") as damaged:
            damaged.seek(-1, 2)
            last = damaged.read(1)
            damaged.seek(-1, 2)
            damaged.write(bytes([last[0] ^ 1]))
        os.utime(extracted, ns=(stat.st_atime_ns, stat.st_mtime_ns))
        assert client.get(f"/songs/{song.id}", headers=HEADERS).status_code == 200
        assert not next(
            row for row in client.get("/songs", headers=HEADERS).json() if row["id"] == song.id
        )["unreadable"]
        response = client.post(f"/songs/{song.id}/make", headers=HEADERS)
        assert response.status_code == 202
        wait_for(client, response.json()["job_id"], "done")
        assert extracted.read_bytes() == original


def test_legacy_metadata_and_cli_validation(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    metadata = lib.folder(song.id) / "song.json"
    raw = json.loads(metadata.read_text(encoding="utf-8"))
    for field in ("video", "audio_size", "audio_sha256"):
        raw["source"].pop(field)
    metadata.write_text(json.dumps(raw), encoding="utf-8")
    legacy = lib.read(song.id).source
    assert legacy is not None and legacy.video is False
    source = movie(ffmpeg, tmp_path / "input.mp4")
    monkeypatch.setattr(paths, "models_dir", lambda: tmp_path / "models")
    lyric = lyric_file(tmp_path)

    def prepare(path: Path, background: video_options.Background) -> PreparedMake:
        return pipeline.validate_make(
            path,
            tmp_path / "out.mp3",
            0,
            make_options(
                video_background=background,
                lyrics=lyric,
                video_output=tmp_path / "movie.mp4",
                aligner_factory=FakeAligner().factory,
                video_renderer=lambda *_: None,
            ),
            models_root=tmp_path / "models",
        )

    with pytest.raises(ValueError, match="원본 영상"):
        prepare(_song(tmp_path), "source")
    with pytest.raises(ValueError, match="배경 이미지"):
        prepare(source, "image")
    assert prepare(source, "solid").source_video
    ass = ass_file(tmp_path)
    sound = _song(tmp_path)
    rendered: list[Path | None] = []

    def render(
        _a: Path, _b: Path, _c: Path, _d: Path, backdrop: Backdrop, **_kwargs: object
    ) -> None:
        rendered.append(backdrop.source_video)

    monkeypatch.setattr(video, "render_with_installed_tool", render)
    args = [
        "video",
        "--ass",
        str(ass),
        "--audio",
        str(sound),
        "-o",
        str(tmp_path / "edit.mp4"),
        "--source-video",
        str(source),
    ]
    result = CliRunner().invoke(cli.app, args)
    assert result.exit_code == 0 and rendered == [source]
    result = CliRunner().invoke(cli.app, [*args, "--background", str(tmp_path / "x.png")])
    assert result.exit_code == 2 and "함께" in result.output


def test_cli_video_background_choices(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = movie(ffmpeg, tmp_path / "input.mp4")
    sound = _song(tmp_path)
    lyric = lyric_file(tmp_path)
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
    monkeypatch.setattr(paths, "models_dir", lambda: tmp_path / "models")
    original_validate = pipeline.validate_make

    def validate(
        source: Path, output: Path, key: int, options: MakeOptions, **kwargs: Any
    ) -> PreparedMake:
        ready = without_models(options, FakeAligner().factory)
        return original_validate(source, output, key, ready, **kwargs)

    calls: list[dict[str, object]] = []

    def make(
        _input: Path, output: Path, _key: int, options: MakeOptions, **kwargs: object
    ) -> pipeline.MakeResult:
        calls.append(flat(options, **kwargs))
        return pipeline.MakeResult(output, None, False, "fake")

    monkeypatch.setattr(pipeline, "validate_make", validate)
    monkeypatch.setattr(pipeline, "make", make)

    def invoke(input_path: Path, *extra: str) -> Result:
        return CliRunner().invoke(
            cli.app,
            [
                "make",
                str(input_path),
                "-o",
                str(tmp_path / "out.mp3"),
                "--lyrics",
                str(lyric),
                "--video",
                str(tmp_path / "out.mp4"),
                *extra,
            ],
        )

    for input_path, background, expected in (
        (sound, "source", "원본 영상"),
        (source, "image", "--video-background image에는 --background가 필요합니다."),
        (source, "invalid", "영상 배경"),
    ):
        result = invoke(input_path, "--video-background", background)
        assert result.exit_code == 2 and expected in result.output
    for extra, expected_option in (
        ((), None),
        (("--video-background", "source"), "source"),
        (("--video-background", "solid"), "solid"),
        (("--video-background", "image", "--background", str(image)), "image"),
    ):
        result = invoke(source, *extra)
        assert result.exit_code == 0
        assert calls[-1]["video_background"] == expected_option
        assert isinstance(calls[-1]["prepared"], PreparedMake)
        assert calls[-1]["prepared"].source_video
    result = CliRunner().invoke(
        cli.app,
        ["make", str(source), "-o", str(tmp_path / "out.mp3"), "--video-background", "invalid"],
    )
    assert result.exit_code == 0 and "--video-background는 적용되지 않습니다" in result.output


def _chosen(backdrop: Any) -> dict[str, object]:
    """고른 배경. 원본 영상은 골랐을 때만 넣는다."""
    chosen: dict[str, object] = {"background": backdrop.image}
    if backdrop.source_video is not None:
        chosen["source_video"] = backdrop.source_video
    return chosen


def test_cli_default_render_selection_and_box(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = movie(ffmpeg, tmp_path / "input.mp4")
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
    lyric = lyric_file(tmp_path)
    separator, aligner = FakeSeparator(), FakeAligner()
    render_calls: list[dict[str, object]] = []
    box_calls: list[bool] = []
    original_render, original_subtitles = pipeline.render_video, pipeline.write_subtitles

    def render(*args: object, **kwargs: object) -> None:
        render_calls.append(_chosen(kwargs["backdrop"]))
        original_render(*args, **kwargs)  # type: ignore[arg-type]

    def subtitles(
        path: Path, units: Any, aligned: Any, look: SubtitleLook, **kwargs: Any
    ) -> tuple[Path | None, int]:
        box_calls.append(look.box)
        return original_subtitles(path, units, aligned, look, **kwargs)

    monkeypatch.setattr(pipeline, "render_video", render)
    monkeypatch.setattr(pipeline, "write_subtitles", subtitles)

    def renderer(_ass: Path | None, _audio: Path, output: Path) -> None:
        output.write_bytes(b"synthetic")

    for index, (background, selection) in enumerate(((None, None), (image, None), (None, "solid"))):
        pipeline.make(
            source,
            tmp_path / f"audio-{index}.mp3",
            0,
            make_options(
                separator_factory=separator.factory,
                lyrics=lyric,
                video_output=tmp_path / f"output-{index}.mp4",
                aligner_factory=aligner.factory,
                video_renderer=renderer,
                background=background,
                video_background=selection,
            ),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )
    assert box_calls == [True, True, False]
    assert render_calls[0]["source_video"] == source
    assert render_calls[1]["background"] == image
    assert render_calls[2]["background"] is None and "source_video" not in render_calls[2]


def test_extraction_failure_removes_incoming(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = movie(ffmpeg, tmp_path / "input.mp4")
    lib = make_library(tmp_path)

    def fail(_source: Path, target: Path, _ffmpeg: Path) -> None:
        target.write_bytes(b"partial")
        raise ValueError(video_options.VIDEO_UNREADABLE)

    monkeypatch.setattr(song_source, "extract_video_audio", fail)
    with pytest.raises(ValueError, match=video_options.VIDEO_UNREADABLE):
        lib.create(source)
    assert not list(lib.root.iterdir())


def test_probe_uses_safe_environment_and_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("THEBOOTH_TOKEN", "test-token")
    commands: list[list[str]] = []

    def fake_run(command: list[str], **kwargs: object) -> subprocess.CompletedProcess[bytes]:
        commands.append(command)
        assert kwargs["timeout"] == 30
        assert "THEBOOTH_TOKEN" not in kwargs["env"]  # type: ignore[operator]
        return subprocess.CompletedProcess(command, 0, stderr=b"")

    monkeypatch.setattr(subprocess, "run", fake_run)
    assert video_options.validate_video(Path("input.mp4"), Path("ffmpeg"))
    assert [command[command.index("-map") + 1] for command in commands] == ["0:V:0", "0:a:0"]
    assert all("-xerror" in command for command in commands)

    def timeout(command: list[str], **_kwargs: object) -> subprocess.CompletedProcess[bytes]:
        raise subprocess.TimeoutExpired(command, 30)

    monkeypatch.setattr(subprocess, "run", timeout)
    with pytest.raises(ValueError, match=video_options.VIDEO_UNREADABLE):
        video_options.validate_video(Path("input.mp4"), Path("ffmpeg"))
