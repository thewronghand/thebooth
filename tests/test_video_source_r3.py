"""복구, 준비 중 동시성, 실제 영상의 시간·방향을 합성 입력으로 확인한다."""

import math
import os
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pytest
from pedalboard.io import AudioFile
from typer.testing import CliRunner

from tests.conftest import REAL_FFMPEG_OVERRIDE, REAL_MODELS_ROOT
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS
from tests.test_song_library import lyric_file, make_library, make_song, options, song_client
from tests.test_video_source import ass_file, frame_values, movie, run
from thebooth import (
    audio,
    cli,
    export_prepare,
    library,
    models,
    pipeline,
    song_source,
    tools,
    video,
    video_options,
)
from thebooth.prepared_job import PreparedJob
from thebooth.song_export import Drawing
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


def ready_video(ffmpeg: Path, tmp_path: Path) -> tuple[library.Library, library.Song]:
    source = movie(ffmpeg, tmp_path / "input.mp4")
    lib = make_library(tmp_path)
    song = lib.create(source)
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    return lib, lib.read(song.id)


def test_original_damage_blocks_recovery(ffmpeg: Path, tmp_path: Path) -> None:
    lib, song = ready_video(ffmpeg, tmp_path)
    folder = lib.folder(song.id)
    extracted = folder / "source-audio.wav"
    extracted.unlink()
    assert song.source is not None
    original = folder / song.source.filename
    stat = original.stat()
    with original.open("r+b") as stream:
        stream.seek(-1, 2)
        value = stream.read(1)
        stream.seek(-1, 2)
        stream.write(bytes([value[0] ^ 1]))
    os.utime(original, ns=(stat.st_atime_ns, stat.st_mtime_ns))
    separator, pitch, aligner = FakeSeparator(), FakePitch(), FakeAligner()
    prepared = lib.prepare_make(
        song.id,
        separator_factory=separator.factory,
        pitch_factory=pitch.factory,
        aligner_factory=aligner.factory,
    )
    with pytest.raises(ValueError, match="원곡이 변경"):
        lib.make(
            song.id,
            prepared,
            separator_factory=separator.factory,
            pitch_factory=pitch.factory,
            aligner_factory=aligner.factory,
        )
    assert not extracted.exists()
    assert not list(folder.glob(".source-audio-*.wav"))


def test_failed_recovery_preserves_existing_file(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song = ready_video(ffmpeg, tmp_path)
    extracted = lib.folder(song.id) / "source-audio.wav"
    extracted.write_bytes(b"damaged")

    def fail(_source: Path, target: Path, _ffmpeg: Path) -> None:
        target.write_bytes(b"partial")
        raise ValueError("합성 추출 오류")

    monkeypatch.setattr(song_source, "extract_video_audio", fail)
    separator, pitch, aligner = FakeSeparator(), FakePitch(), FakeAligner()
    prepared = lib.prepare_make(
        song.id,
        separator_factory=separator.factory,
        pitch_factory=pitch.factory,
        aligner_factory=aligner.factory,
    )
    with pytest.raises(ValueError, match="합성 추출 오류"):
        lib.make(
            song.id,
            prepared,
            separator_factory=separator.factory,
            pitch_factory=pitch.factory,
            aligner_factory=aligner.factory,
        )
    assert extracted.read_bytes() == b"damaged"
    assert not list(extracted.parent.glob(".source-audio-*.wav"))


def test_source_video_longer_than_audio_has_exact_frame_count(ffmpeg: Path, tmp_path: Path) -> None:
    source = movie(ffmpeg, tmp_path / "source.mp4", duration="2.0")
    sound = tmp_path / "audio.wav"
    frames = audio.SAMPLE_RATE + 735
    with AudioFile(str(sound), "w", audio.SAMPLE_RATE, 2) as stream:
        stream.write(np.zeros((2, frames), dtype=np.float32))
    result = tmp_path / "output.mp4"
    video.render(ass_file(tmp_path), sound, result, ffmpeg, Backdrop(source_video=source))
    expected = math.ceil(math.nextafter(frames / audio.SAMPLE_RATE * 30, -math.inf))
    assert len(frame_values(ffmpeg, result)) == expected


def test_rotation_metadata_drives_cover_direction(ffmpeg: Path, tmp_path: Path) -> None:
    base, rotated = tmp_path / "base.mp4", tmp_path / "rotated.mp4"
    run(
        ffmpeg,
        "-f",
        "lavfi",
        "-i",
        "color=black:size=160x90:rate=30:duration=0.5,drawbox=x=60:y=10:w=40:h=70:color=white:t=fill",
        "-c:v",
        "libx264",
        str(base),
    )
    run(ffmpeg, "-display_rotation", "90", "-i", str(base), "-c", "copy", str(rotated))
    probe = subprocess.run(
        [str(ffmpeg), "-hide_banner", "-i", str(rotated)], capture_output=True, check=False
    )
    assert b"display matrix: rotation of 90.00 degrees" in probe.stderr.lower()
    sound = tmp_path / "audio.wav"
    with AudioFile(str(sound), "w", audio.SAMPLE_RATE, 1) as stream:
        stream.write(np.zeros((1, audio.SAMPLE_RATE // 2), dtype=np.float32))
    result = tmp_path / "output.mp4"
    video.render(ass_file(tmp_path), sound, result, ffmpeg, Backdrop(source_video=rotated))
    raw = run(
        ffmpeg, "-i", str(result), "-frames:v", "1", "-vf", "format=gray", "-f", "rawvideo", "-"
    ).stdout
    frame = np.frombuffer(raw, dtype=np.uint8).reshape(720, 1280)
    ys, xs = np.where(frame > 180)
    width, height = int(xs.max() - xs.min() + 1), int(ys.max() - ys.min() + 1)
    assert width / height == pytest.approx(70 / 40, rel=0.08)


def test_source_changed_during_probe_is_rejected(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song = ready_video(ffmpeg, tmp_path)

    def change(path: Path, _ffmpeg: Path) -> bool:
        stat = path.stat()
        os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000))
        return True

    monkeypatch.setattr(export_prepare, "validate_video", change)
    with pytest.raises(ValueError, match="준비된 원곡이 변경"):
        lib.prepare_export(
            song.id, options(tmp_path, formats=["mp4"]), video_renderer=lambda *_: None
        )


def test_export_probe_does_not_hold_global_lock_and_rechecks_job(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song = ready_video(ffmpeg, tmp_path)
    started, release, making, finish = (threading.Event() for _ in range(4))
    original = video_options.validate_video

    def slow(path: Path, executable: Path) -> bool:
        started.set()
        assert release.wait(5)
        return original(path, executable)

    def slow_make(
        _lib: library.Library, song_id: str, _prepared: PreparedJob, **_kwargs: object
    ) -> dict[str, str]:
        making.set()
        assert finish.wait(5)
        return {"song_id": song_id}

    monkeypatch.setattr(export_prepare, "validate_video", slow)
    monkeypatch.setattr(library.Library, "make", slow_make)
    payload = {"formats": ["mp4"], "variants": [{"key": 0}], "output_dir": str(tmp_path)}
    with (
        song_client(tmp_path, video_renderer=lambda *_: None) as client,
        ThreadPoolExecutor(max_workers=2) as pool,
    ):
        request = pool.submit(
            client.post, f"/songs/{song.id}/export", headers=HEADERS, json=payload
        )
        try:
            assert started.wait(5)
            detail = pool.submit(client.get, f"/songs/{song.id}", headers=HEADERS)
            assert detail.result(timeout=2).status_code == 200
            made = client.post(f"/songs/{song.id}/make", headers=HEADERS)
            assert made.status_code == 202 and making.wait(5)
            release.set()
            assert request.result(timeout=5).status_code == 409
        finally:
            release.set()
            finish.set()


def test_automatic_background_is_frozen_at_prepare(ffmpeg: Path, tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    seen: list[str] = []

    def renderer(ass: Path | None, _sound: Path, output: Path) -> None:
        assert ass is not None
        seen.append(ass.read_text(encoding="utf-8"))
        output.write_bytes(b"synthetic")

    settings = options(tmp_path, formats=["mp4"])
    prepared = lib.prepare_export(song.id, settings, video_renderer=renderer)
    assert prepared.background == "solid"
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
    lib.export(song.id, settings, prepared, Drawing(video_renderer=renderer))
    assert "Style: BOX," not in seen[0]
    assert lib.read(song.id).background is not None


def test_cli_background_ignored_without_video(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source, image = _song(tmp_path), tmp_path / "image.png"
    image.write_bytes(b"synthetic")

    def fake_make(
        _source: Path, output: Path, _key: int, *_args: object, **_kwargs: object
    ) -> pipeline.MakeResult:
        return pipeline.MakeResult(output, None, False, "fake")

    monkeypatch.setattr(pipeline, "make", fake_make)
    for selection in ("source", "solid", "image"):
        result = CliRunner().invoke(
            cli.app,
            [
                "make",
                str(source),
                "-o",
                str(tmp_path / "out.mp3"),
                "--background",
                str(image),
                "--video-background",
                selection,
            ],
        )
        assert result.exit_code == 0 and "--video가 없어" in result.output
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
            "image",
        ],
    )
    assert (
        result.exit_code == 2
        and "--video-background image에는 --background가 필요합니다." in result.output
    )


def test_format_whitelist_is_used_for_probe_and_extraction(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    commands: list[list[str]] = []

    def fake(command: list[str], **_kwargs: object) -> subprocess.CompletedProcess[bytes]:
        commands.append(command)
        return subprocess.CompletedProcess(command, 0, stderr=b"")

    monkeypatch.setattr(subprocess, "run", fake)
    source = tmp_path / "source.mp4"
    assert video_options.validate_video(source, tmp_path / "ffmpeg")
    video_options.extract_video_audio(source, tmp_path / "out.wav", tmp_path / "ffmpeg")
    assert len(commands) == 3
    for command in commands:
        pos = command.index("-format_whitelist")
        assert command[pos + 1] == video_options.VIDEO_FORMAT_WHITELIST
        assert pos < command.index("-i")
        assert "-xerror" in command


def test_midstream_damage_can_pass_probe_and_render(ffmpeg: Path, tmp_path: Path) -> None:
    source = tmp_path / "original.mp4"
    run(
        ffmpeg,
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=192x108:rate=30:duration=3",
        "-f",
        "lavfi",
        "-i",
        "sine=duration=3",
        "-c:v",
        "libx264",
        "-bf",
        "0",
        "-g",
        "30",
        "-c:a",
        "aac",
        str(source),
    )
    original = source.read_bytes()
    payload = original.index(b"mdat") + 4
    sound = tmp_path / "sound.wav"
    with AudioFile(str(sound), "w", audio.SAMPLE_RATE, 1) as stream:
        stream.write(np.zeros((1, 3 * audio.SAMPLE_RATE), dtype=np.float32))
    for fraction in (0.5, 0.7, 0.85):
        damaged = bytearray(original)
        offset = payload + int((len(damaged) - payload) * fraction)
        damaged[offset : offset + 250] = bytes(250)
        candidate = tmp_path / f"damaged-{fraction}.mp4"
        candidate.write_bytes(damaged)
        try:
            if not video_options.validate_video(candidate, ffmpeg):
                continue
        except ValueError:
            continue
        decoded = subprocess.run(
            [
                str(ffmpeg),
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-i",
                str(candidate),
                "-map",
                "0:V:0",
                "-f",
                "null",
                "-",
            ],
            capture_output=True,
            check=False,
        )
        if decoded.returncode != 0 or not decoded.stderr:
            continue
        result = tmp_path / f"result-{fraction}.mp4"
        try:
            video.render(
                ass_file(tmp_path), sound, result, ffmpeg, Backdrop(source_video=candidate)
            )
        except video.RenderError:
            continue
        assert len(frame_values(ffmpeg, result)) == 90
        return
    pytest.fail("첫 프레임 이후 복구 가능한 손상을 재현하지 못했습니다")
