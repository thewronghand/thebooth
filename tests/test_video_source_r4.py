"""영상 내보내기 잠금과 복구 실패, CLI 안내를 확인한다."""

import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from typer.testing import CliRunner

from tests.conftest import REAL_FFMPEG_OVERRIDE, REAL_MODELS_ROOT
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS
from tests.test_song_library import lyric_file, make_library, make_song, options, song_client
from tests.test_video_source import ass_file, run
from tests.test_video_source_r3 import ready_video
from thebooth import cli, export_prepare, library, lyrics, models, pipeline, tools, video_options
from thebooth.song import SongStatus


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


def _another_thread_can_lock(lib: library.Library) -> bool:
    def attempt() -> bool:
        acquired = lib.lock.acquire(blocking=False)
        if acquired:
            lib.lock.release()
        return acquired

    with ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(attempt).result(timeout=5)


def test_export_reads_are_locked_but_source_probe_is_not(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song = ready_video(ffmpeg, tmp_path)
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
    seen: set[str] = set()
    original_status = lib.status
    original_lyrics = lib._load_lyrics
    original_background = video_options.validate_background
    original_probe = video_options.validate_video

    def status(*args: object, **kwargs: object) -> SongStatus:
        assert not _another_thread_can_lock(lib)
        seen.add("status")
        return original_status(*args, **kwargs)  # type: ignore[arg-type]

    def load_lyrics(song: library.Song) -> tuple[object, object]:
        assert not _another_thread_can_lock(lib)
        seen.add("lyrics")
        return original_lyrics(song)

    def background(path: Path) -> None:
        assert not _another_thread_can_lock(lib)
        seen.add("background")
        original_background(path)

    def probe(path: Path, executable: Path) -> bool:
        assert _another_thread_can_lock(lib)
        seen.add("probe")
        return original_probe(path, executable)

    monkeypatch.setattr(lib, "status", status)
    monkeypatch.setattr(lib, "_load_lyrics", load_lyrics)
    monkeypatch.setattr(export_prepare, "validate_background", background)
    monkeypatch.setattr(export_prepare, "validate_video", probe)
    lib.prepare_export(song.id, options(tmp_path, formats=["mp4"]), video_renderer=lambda *_: None)

    settings = options(tmp_path, formats=["mp4"], background="image")
    lib.prepare_export(song.id, settings, video_renderer=lambda *_: None)
    assert seen == {"status", "lyrics", "background", "probe"}


def test_missing_source_and_background_return_korean_errors(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    assert song.source is not None
    (lib.folder(song.id) / song.source.filename).unlink()
    with song_client(tmp_path) as client:
        response = client.post(
            f"/songs/{song.id}/export",
            headers=HEADERS,
            json={"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(tmp_path)},
        )
    assert response.status_code == 400
    assert "원곡" in response.json()["error"] and "Errno" not in response.json()["error"]

    song = lib.create(_song(tmp_path))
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
    settings = options(tmp_path, formats=["mp4"])
    prepared = lib.prepare_export(song.id, settings, video_renderer=lambda *_: None)
    assert prepared.background_image is not None
    image_path = prepared.background_image
    real_stat = Path.stat
    image_stats = 0

    def vanish(path: Path, *args: object, **kwargs: object) -> os.stat_result:
        nonlocal image_stats
        if path == image_path:
            image_stats += 1
            if image_stats == 3:
                raise FileNotFoundError(2, "synthetic failure")
        return real_stat(path, *args, **kwargs)  # type: ignore[arg-type]

    with monkeypatch.context() as patch:
        patch.setattr(Path, "stat", vanish)
        with pytest.raises(ValueError, match="배경 이미지 파일이 없습니다"):
            lib.recheck(prepared)
    image_path.unlink()
    with song_client(tmp_path, video_renderer=lambda *_: None) as client:
        response = client.post(
            f"/songs/{song.id}/export",
            headers=HEADERS,
            json={"formats": ["mp4"], "variants": [{"key": 0}], "output_dir": str(tmp_path)},
        )
    assert response.status_code == 400
    assert "배경 이미지 파일이 없습니다" in response.json()["error"]
    assert "Errno" not in response.json()["error"]


def test_lyrics_disappearing_during_export_preparation_has_korean_error(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song = ready_video(ffmpeg, tmp_path)
    original = lib._load_lyrics
    calls = 0

    def disappear(song: library.Song) -> tuple[list[str], list[lyrics.LyricUnit]]:
        nonlocal calls
        calls += 1
        if calls == 2:
            raise FileNotFoundError(2, "synthetic failure")
        return original(song)

    monkeypatch.setattr(lib, "_load_lyrics", disappear)
    with pytest.raises(ValueError, match="가사 파일을 확인할 수 없습니다") as exc:
        lib.prepare_export(
            song.id, options(tmp_path, formats=["mp4"]), video_renderer=lambda *_: None
        )
    assert "Errno" not in str(exc.value)


def test_restore_replace_failure_preserves_audio_and_cleans_temps(
    ffmpeg: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib, song = ready_video(ffmpeg, tmp_path)
    folder = lib.folder(song.id)
    target = folder / "source-audio.wav"
    target.write_bytes(b"damaged")
    (folder / ".source-audio-orphan.wav").write_bytes(b"partial")
    original_replace = os.replace

    def cannot_replace(source: str | os.PathLike[str], dest: str | os.PathLike[str]) -> None:
        if Path(dest) == target:
            raise PermissionError(13, "synthetic failure")
        original_replace(source, dest)

    monkeypatch.setattr(os, "replace", cannot_replace)
    with pytest.raises(ValueError, match="추출 음원을 복구하지 못했습니다") as exc:
        lib.load_source_audio(song)
    assert "Errno" not in str(exc.value)
    assert target.read_bytes() == b"damaged"
    assert not list(folder.glob(".source-audio-*.wav"))


def test_missing_ffmpeg_guidance_differs_between_cli_and_app(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("THEBOOTH_FFMPEG", str(tmp_path / "missing-ffmpeg"))
    source = tmp_path / "source.mkv"
    source.write_bytes(b"synthetic")
    output = tmp_path / "output.mp3"
    specs = [
        s for s in models.load_manifest() if s.arch == "ffmpeg" and models.supports_platform(s)
    ]
    if not specs:
        pytest.skip("manifest에 이 플랫폼의 ffmpeg가 없음")
    install = f"thebooth models pull {specs[0].id}"
    with pytest.raises(ValueError, match=install):
        pipeline.validate_make(source, output, 0, models_root=tmp_path / "models")
    make = CliRunner().invoke(cli.app, ["make", str(source), "-o", str(output)])
    assert make.exit_code != 0 and install in make.output
    render = CliRunner().invoke(
        cli.app,
        [
            "video",
            "--ass",
            str(ass_file(tmp_path)),
            "--audio",
            str(_song(tmp_path)),
            "-o",
            str(tmp_path / "output.mp4"),
            "--source-video",
            str(source),
        ],
    )
    assert render.exit_code != 0 and install in render.output
    with song_client(tmp_path) as client:
        response = client.post("/songs", headers=HEADERS, json={"source_path": str(source)})
    assert (
        response.status_code == 400
        and response.json()["error"] == video_options.VIDEO_FFMPEG_MISSING
    )
    assert install not in response.json()["error"]
