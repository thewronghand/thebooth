"""추출 음원을 원본 영상에서 다시 뽑았을 때 처리 결과의 신선도와 오류 문구를 확인한다."""

import json
from pathlib import Path

import pytest

from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator
from tests.test_song_library import options
from tests.test_video_source import run
from tests.test_video_source_r3 import ffmpeg as ffmpeg  # noqa: F401 — 픽스처 재사용
from tests.test_video_source_r3 import ready_video
from thebooth import cache, library, song_source, video_options
from thebooth.song_export import Drawing


def _remake(lib: library.Library, song_id: str, separator: FakeSeparator) -> None:
    pitch, aligner = FakePitch(), FakeAligner()
    prepared = lib.prepare_make(
        song_id,
        separator_factory=separator.factory,
        pitch_factory=pitch.factory,
        aligner_factory=aligner.factory,
    )
    lib.make(
        song_id,
        prepared,
        separator_factory=separator.factory,
        pitch_factory=pitch.factory,
        aligner_factory=aligner.factory,
    )


def _renderer(_ass: Path | None, _sound: Path, output: Path) -> None:
    output.write_bytes(b"synthetic")


def test_different_reextraction_stales_results_and_blocks_export(
    ffmpeg: Path,  # noqa: F811
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    lib, song = ready_video(ffmpeg, tmp_path)
    folder = lib.folder(song.id)
    assert lib.status(lib.read(song.id))["separation"] == "ready"
    assert song.source is not None
    old_sha = song.source.audio_sha256
    (folder / "source-audio.wav").unlink()

    def different(source: Path, target: Path, executable: Path) -> None:
        # 다른 ffmpeg로 뽑은 것처럼 마지막 샘플 한 바이트만 바꾼다(WAV 형식은 유지).
        video_options.extract_video_audio(source, target, executable)
        data = bytearray(target.read_bytes())
        data[-1] ^= 0x01
        target.write_bytes(bytes(data))

    monkeypatch.setattr(song_source, "extract_video_audio", different)
    settings = options(tmp_path, formats=["mp4"])
    prepared = lib.prepare_export(song.id, settings, video_renderer=_renderer)
    with pytest.raises(ValueError, match="이전과 달라졌습니다"):
        lib.export(song.id, settings, prepared, Drawing(video_renderer=_renderer))
    current = lib.read(song.id)
    assert current.source is not None
    assert current.source.audio_sha256 != old_sha
    state = lib.status(current)
    assert state["separation"] == "stale"
    assert state["notes"] == "stale"
    assert state["alignment"] == "stale"

    separator = FakeSeparator()
    _remake(lib, song.id, separator)
    assert separator.calls == 1  # 옛 추출 음원 기준 캐시를 다시 쓰지 않는다
    assert lib.status(lib.read(song.id))["separation"] == "ready"


def test_identical_reextraction_keeps_results(ffmpeg: Path, tmp_path: Path) -> None:  # noqa: F811
    lib, song = ready_video(ffmpeg, tmp_path)
    (lib.folder(song.id) / "source-audio.wav").unlink()
    settings = options(tmp_path, formats=["mp4"])
    prepared = lib.prepare_export(song.id, settings, video_renderer=_renderer)
    lib.export(song.id, settings, prepared, Drawing(video_renderer=_renderer))
    current = lib.read(song.id)
    assert current.source is not None and song.source is not None
    assert current.source.audio_sha256 == song.source.audio_sha256
    assert lib.status(current)["separation"] == "ready"


def test_unreadable_extracted_audio_is_reported_in_korean(
    ffmpeg: Path,  # noqa: F811
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    lib, song = ready_video(ffmpeg, tmp_path)
    target = lib.folder(song.id) / "source-audio.wav"
    original = cache.file_sha256

    def denied(path: Path) -> str:
        if Path(path) == target:
            raise PermissionError(13, "synthetic denial", str(path))
        return original(path)

    monkeypatch.setattr(cache, "file_sha256", denied)
    with pytest.raises(ValueError, match="추출 음원을 읽지 못했습니다") as exc:
        lib.load_source_audio(song)
    assert "Errno" not in str(exc.value)


def test_extracted_wav_has_no_source_tags_or_encoder_version(
    ffmpeg: Path,  # noqa: F811
    tmp_path: Path,
) -> None:
    source = tmp_path / "tagged.mp4"
    run(
        ffmpeg,
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=64x48:duration=1",
        "-f",
        "lavfi",
        "-i",
        "sine=duration=1",
        "-metadata",
        "title=SYNTHETICTITLE",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        "-shortest",
        str(source),
    )
    target = tmp_path / "audio.wav"
    video_options.extract_video_audio(source, target, ffmpeg)
    data = target.read_bytes()
    # 헤더에 원본 태그·ffmpeg 버전이 들어가면 같은 소리여도 sha가 달라져 캐시가 깨진다.
    assert b"SYNTHETICTITLE" not in data
    assert b"Lavf" not in data


def test_video_source_without_audio_record_is_unreadable(
    ffmpeg: Path,  # noqa: F811
    tmp_path: Path,
) -> None:
    lib, song = ready_video(ffmpeg, tmp_path)
    path = lib.folder(song.id) / "song.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    data["source"]["audio_sha256"] = None
    path.write_text(json.dumps(data), encoding="utf-8")
    with pytest.raises(library.UnreadableSong):
        lib.read(song.id)
