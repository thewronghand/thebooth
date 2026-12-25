import json
from pathlib import Path, PureWindowsPath
from typing import Any, Literal

import pytest
from typer.testing import CliRunner

from tests.flat_options import flat, make_options, without_models
from tests.test_pipeline import FakeSeparator, _song
from thebooth import align, audio, cache, cli, lyrics, models, pipeline
from thebooth.make_check import PathConflictError, PreparedMake, validate_lyrics_language
from thebooth.make_options import MakeOptions
from thebooth.subtitle_look import SubtitleLook


class FakeAligner:
    def __init__(self) -> None:
        self.calls = 0

    def factory(self) -> tuple[align.Aligner, str]:
        def run(_vocals: audio.Audio, lines: list[str], _language: str) -> align.Alignment:
            self.calls += 1
            return [[align.Word(text, 1.0 + i, 1.8 + i, 0.9)] for i, text in enumerate(lines)]

        return run, "fake"


def test_pipeline_writes_ass_renders_mp3_and_reuses_alignment(tmp_path: Path) -> None:
    song = _song(tmp_path)
    lyric_path = tmp_path / "lyrics.txt"
    lyric_path.write_text("そら\nうみ\n", encoding="utf-8")
    separator, aligner = FakeSeparator(), FakeAligner()
    calls: list[tuple[Path, Path, Path]] = []

    def render(ass: Path | None, audio_path: Path, video_path: Path) -> None:
        assert ass is not None
        calls.append((ass, audio_path, video_path))
        assert ass.is_file() and audio_path.is_file()
        video_path.write_bytes(b"fake mp4")

    def run(key: int = 0) -> pipeline.MakeResult:
        return pipeline.make(
            song,
            tmp_path / "mr.mp3",
            key,
            make_options(
                separator_factory=separator.factory,
                lyrics=lyric_path,
                video_output=tmp_path / "movie.mp4",
                aligner_factory=aligner.factory,
                video_renderer=render,
            ),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )

    first = run()
    second = run(2)
    assert first.video_output == tmp_path / "movie.mp4"
    assert first.ass_output == tmp_path / "movie.ass" and first.ass_output.is_file()
    assert calls[0] == (tmp_path / "movie.ass", tmp_path / "mr.mp3", tmp_path / "movie.mp4")
    assert not first.alignment_cache_hit and second.alignment_cache_hit
    assert separator.calls == aligner.calls == 1
    lyric_path.write_text("そら\nあめ\n", encoding="utf-8")
    third = run()
    assert not third.alignment_cache_hit and aligner.calls == 2 and separator.calls == 1


def test_make_rejects_invalid_image_before_separation_and_alignment(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    source, lyric, image = tmp_path / "song.wav", tmp_path / "lyrics.txt", tmp_path / "bad.png"
    source.write_bytes(b"synthetic")
    lyric.write_text("A", encoding="utf-8")
    image.write_bytes(b"not an image")
    separator, aligner = FakeSeparator(), FakeAligner()
    monkeypatch.delenv("THEBOOTH_FFMPEG", raising=False)

    def never_read(_path: Path) -> audio.Audio:
        raise AssertionError("이미지 검사 전에 오디오를 읽으면 안 됩니다")

    monkeypatch.setattr(audio, "load_audio", never_read)
    with pytest.raises(ValueError, match="이미지"):
        pipeline.make(
            source,
            tmp_path / "out.mp3",
            0,
            make_options(
                separator_factory=separator.factory,
                lyrics=lyric,
                video_output=tmp_path / "out.mp4",
                aligner_factory=aligner.factory,
                video_renderer=lambda *_args: None,
                background=image,
            ),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )
    assert separator.calls == aligner.calls == 0

    original_validate = pipeline.validate_make

    def validate(
        source: Path, output: Path, key: int, options: MakeOptions, **kwargs: Any
    ) -> PreparedMake:
        ready = without_models(options, aligner.factory)
        return original_validate(source, output, key, ready, **kwargs)

    monkeypatch.setattr(pipeline, "validate_make", validate)
    monkeypatch.setattr(pipeline, "separator_for", lambda *_args, **_kwargs: separator.factory())
    monkeypatch.setattr("thebooth.paths.models_dir", lambda: tmp_path / "models")
    monkeypatch.setattr("thebooth.paths.cache_dir", lambda: tmp_path / "cache")
    result = CliRunner().invoke(
        cli.app,
        [
            "make",
            str(source),
            "-o",
            str(tmp_path / "out.mp3"),
            "--lyrics",
            str(lyric),
            "--video",
            str(tmp_path / "out.mp4"),
            "--background",
            str(image),
        ],
    )
    assert result.exit_code == 2 and "이미지" in result.output
    assert separator.calls == aligner.calls == 0


def test_bad_pair_and_missing_lyrics_fail_before_audio(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    lyric_path = tmp_path / "lyrics.txt"
    lyric_path.write_text("そら\n", encoding="utf-8")
    extra = tmp_path / "extra.txt"
    extra.write_text("うみ\n우미\n", encoding="utf-8")
    separator = FakeSeparator()

    def never_read(_path: Path) -> audio.Audio:
        raise AssertionError("오디오를 먼저 읽으면 안 됩니다")

    monkeypatch.setattr(audio, "load_audio", never_read)
    with pytest.raises(ValueError, match="1번째 단위와 가사 1번째 줄"):
        pipeline.make(
            tmp_path / "input",
            tmp_path / "out.mp3",
            0,
            make_options(
                separator_factory=separator.factory,
                video_output=tmp_path / "out.mp4",
                lyrics=lyric_path,
                lyrics_extra=extra,
            ),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )
    with pytest.raises(ValueError, match="영상에는 가사 파일이 필요합니다"):
        pipeline.make(
            tmp_path / "input",
            tmp_path / "out.mp3",
            0,
            make_options(separator_factory=separator.factory, video_output=tmp_path / "out.mp4"),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )
    assert separator.calls == 0


@pytest.mark.parametrize(
    ("lyrics", "message"),
    [(None, "영상에는 가사 파일이 필요합니다"), (Path("l.txt"), "영상 출력은 .mp4만 지원합니다")],
)
def test_video_path_without_name_gets_our_message(
    tmp_path: Path, lyrics: Path | None, message: str
) -> None:
    with pytest.raises(ValueError, match=message):
        pipeline.validate_make(
            tmp_path / "input",
            tmp_path / "out.mp3",
            0,
            make_options(video_output=Path("."), lyrics=lyrics),
            models_root=tmp_path / "models",
        )


def test_missing_align_model_and_ffmpeg_checked_before_audio(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    lyric_path = tmp_path / "lyrics.txt"
    lyric_path.write_text("そら", encoding="utf-8")
    monkeypatch.delenv("THEBOOTH_FFMPEG", raising=False)
    monkeypatch.setattr(models, "current_platform", lambda: "darwin-arm64")
    monkeypatch.setattr(
        audio, "load_audio", lambda _path: pytest.fail("오디오를 먼저 읽으면 안 됩니다")
    )
    with pytest.raises(models.ModelNotInstalledError, match="models pull whisper-large-v3"):
        pipeline.make(
            tmp_path / "in",
            tmp_path / "out.mp3",
            0,
            make_options(lyrics=lyric_path, video_output=tmp_path / "out.mp4"),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )
    with pytest.raises(models.ModelNotInstalledError, match="models pull ffmpeg-macos-arm64"):
        pipeline.make(
            tmp_path / "in",
            tmp_path / "out.mp3",
            0,
            make_options(
                lyrics=lyric_path,
                video_output=tmp_path / "out.mp4",
                aligner_factory=FakeAligner().factory,
            ),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )


@pytest.mark.parametrize("conflict", ["video", "ass", "lyrics"])
def test_video_path_conflicts_are_early(
    tmp_path: Path, conflict: Literal["video", "ass", "lyrics"]
) -> None:
    lyrics = tmp_path / "lyrics.txt"
    lyrics.write_text("そら", encoding="utf-8")
    video_path = tmp_path / "out.mp4"
    source = (
        video_path
        if conflict == "video"
        else (video_path.with_suffix(".ass") if conflict == "ass" else tmp_path / "in.wav")
    )
    if conflict == "lyrics":
        lyrics = video_path.with_suffix(".ass")
    with pytest.raises(PathConflictError):
        pipeline.make(
            source,
            tmp_path / "out.mp3",
            0,
            make_options(lyrics=lyrics, video_output=video_path),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )


def test_cli_options_and_missing_video_lyrics(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    song = _song(tmp_path)
    calls: list[dict[str, object]] = []

    def make(
        _input: Path, output: Path, _semitones: int, options: MakeOptions, **kwargs: object
    ) -> pipeline.MakeResult:
        calls.append(flat(options, **kwargs))
        video_output = options.video.output
        return pipeline.MakeResult(
            output,
            None,
            True,
            None,
            video_output=video_output if isinstance(video_output, Path) else None,
            ass_output=tmp_path / "video.ass" if video_output else None,
        )

    monkeypatch.setattr(pipeline, "make", make)
    original_validate = pipeline.validate_make

    def validate(
        source: Path, output: Path, key: int, options: MakeOptions, **kwargs: Any
    ) -> PreparedMake:
        ready = without_models(options, FakeAligner().factory)
        return original_validate(source, output, key, ready, **kwargs)

    monkeypatch.setattr(pipeline, "validate_make", validate)
    lyric_path, extra_path = tmp_path / "x.txt", tmp_path / "extra.txt"
    lyric_path.write_text("abc\n", encoding="utf-8")
    extra_path.write_text("abc\nreading\n", encoding="utf-8")
    base = ["make", str(song), "-o", str(tmp_path / "out.mp3")]
    result = CliRunner().invoke(cli.app, [*base, "--video", str(tmp_path / "video.mp4")])
    assert result.exit_code == 2 and not calls
    result = CliRunner().invoke(cli.app, [*base, "--lyrics-lang", ""])
    assert result.exit_code == 2 and not calls
    result = CliRunner().invoke(cli.app, [*base, "--lyrics", "unused.txt"])
    assert result.exit_code == 0 and "적용되지 않습니다" in result.output
    result = CliRunner().invoke(cli.app, [*base, "--lyrics-extra", "unused.txt"])
    assert result.exit_code == 0 and "적용되지 않습니다" in result.output
    result = CliRunner().invoke(
        cli.app,
        [
            *base,
            "--lyrics",
            str(lyric_path),
            "--lyrics-extra",
            str(extra_path),
            "--lyrics-lang",
            "ko",
            "--video",
            str(tmp_path / "video.mp4"),
        ],
    )
    assert result.exit_code == 0 and "영상 저장" in result.output and "ASS 저장" in result.output
    assert calls[-1]["lyrics_lang"] == "ko" and calls[-1]["lyrics_extra"] == extra_path
    assert CliRunner().invoke(cli.app, [*base, "--lyrics", "x", "--video", "x.mov"]).exit_code == 2


def test_alignment_cache_key_and_short_path(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    key: dict[str, str | int] = {
        "input_sha": "a" * 64,
        "model_key": pipeline._cache_key("melband-roformer-karaoke"),
        "lyrics_sha": "b" * 64,
        "language": "ja",
        "alignment_model_sha": "c" * 64,
        "version": 1,
    }
    data = [[align.Word("そら", 1, 2, 0.9)]]
    cache.save_alignment(tmp_path, key, data)
    path = cache.alignment_path(tmp_path, key)
    assert cache.load_alignment(tmp_path, key, 1) == data
    assert json.loads(path.read_text(encoding="utf-8"))["key"] == key
    root = PureWindowsPath("C:/Users", "a" * 20, "AppData/Local/thebooth/Cache")
    assert len(str(root / PureWindowsPath(*path.relative_to(tmp_path).parts))) <= 240
    altered = {**key, "language": "ko"}
    monkeypatch.setattr(cache, "alignment_path", lambda *_args: path)
    assert cache.load_alignment(tmp_path, altered, 1) is None
    path.write_text("{bad", encoding="utf-8")
    assert cache.load_alignment(tmp_path, key, 1) is None
    assert not list(tmp_path.rglob("*.tmp"))


def test_alignment_failure_does_not_cache_and_normal_result_does(tmp_path: Path) -> None:
    song = _song(tmp_path)
    lyrics = tmp_path / "lyrics.txt"
    lyrics.write_text("あいうえお", encoding="utf-8")
    bad = [
        [
            align.Word(c, i * 0.1, i * 0.1 + (0.01 if i == 0 else 0.1), 0.9)
            for i, c in enumerate("あいうえお")
        ]
    ]
    calls = 0

    def factory() -> tuple[align.Aligner, str]:
        def run(_vocals: audio.Audio, _lines: list[str], _language: str) -> align.Alignment:
            nonlocal calls
            calls += 1
            return bad if calls == 1 else [[align.Word("あいうえお", 1, 2, 0.9)]]

        return run, "fake"

    def run() -> pipeline.MakeResult:
        return pipeline.make(
            song,
            tmp_path / "mr.mp3",
            0,
            make_options(
                separator_factory=FakeSeparator().factory,
                lyrics=lyrics,
                video_output=tmp_path / "video.mp4",
                aligner_factory=factory,
                video_renderer=lambda *_args: None,
            ),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )

    with pytest.raises(ValueError, match="20ms 미만"):
        run()
    assert not list((tmp_path / "cache" / "alignment").rglob("*.json"))
    assert not run().alignment_cache_hit
    assert run().alignment_cache_hit and calls == 2


def test_edited_ass_is_backed_up_but_identical_is_untouched(tmp_path: Path) -> None:
    song = _song(tmp_path)
    lyric_path = tmp_path / "lyrics.txt"
    lyric_path.write_text("そら", encoding="utf-8")
    aligner = FakeAligner()

    def run() -> pipeline.MakeResult:
        return pipeline.make(
            song,
            tmp_path / "mr.mp3",
            0,
            make_options(
                separator_factory=FakeSeparator().factory,
                lyrics=lyric_path,
                video_output=tmp_path / "video.mp4",
                aligner_factory=aligner.factory,
                video_renderer=lambda *_args: None,
            ),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )

    first = run()
    assert first.ass_output is not None and first.ass_backup is None
    initial = first.ass_output.read_bytes()
    inode = first.ass_output.stat().st_ino
    second = run()
    assert second.ass_backup is None and first.ass_output.stat().st_ino == inode
    first.ass_output.write_bytes(b"edited ass")
    third = run()
    assert third.ass_backup is not None and third.ass_backup.read_bytes() == b"edited ass"
    assert third.ass_backup.name.startswith("video.") and third.ass_backup.name.endswith(".ass.bak")
    assert first.ass_output.read_bytes() == initial
    first.ass_output.write_bytes(b"edited again")
    fourth = run()
    assert fourth.ass_backup is not None and fourth.ass_backup != third.ass_backup
    assert fourth.ass_backup.read_bytes() == b"edited again"
    assert third.ass_backup.read_bytes() == b"edited ass"


def test_cli_reports_backup_and_width_count(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    def fake_make(
        _input: Path, output: Path, _semitones: int, *_args: object, **_kwargs: object
    ) -> pipeline.MakeResult:
        return pipeline.MakeResult(
            output,
            None,
            True,
            None,
            video_output=tmp_path / "video.mp4",
            ass_output=tmp_path / "video.ass",
            ass_backup=tmp_path / "video.20261112-120000.ass.bak",
            subtitle_overflow_count=2,
        )

    monkeypatch.setattr(pipeline, "make", fake_make)
    original_validate = pipeline.validate_make

    def validate(
        source: Path, output: Path, key: int, options: MakeOptions, **kwargs: Any
    ) -> PreparedMake:
        ready = without_models(options, FakeAligner().factory)
        return original_validate(source, output, key, ready, **kwargs)

    monkeypatch.setattr(pipeline, "validate_make", validate)
    lyric_path = tmp_path / "lyrics.txt"
    lyric_path.write_text("abc\n", encoding="utf-8")
    result = CliRunner().invoke(
        cli.app,
        [
            "make",
            str(_song(tmp_path)),
            "-o",
            str(tmp_path / "mr.mp3"),
            "--lyrics",
            str(lyric_path),
            "--video",
            str(tmp_path / "video.mp4"),
        ],
    )
    assert result.exit_code == 0
    assert "video.20261112-120000.ass.bak" in result.output
    assert "자막 너비 경고: 2줄" in result.output


def test_pipeline_returns_overflow_warning_count(tmp_path: Path) -> None:
    lyric_path = tmp_path / "lyrics.txt"
    lyric_path.write_text("あ" * 100, encoding="utf-8")
    result = pipeline.make(
        _song(tmp_path),
        tmp_path / "mr.mp3",
        0,
        make_options(
            separator_factory=FakeSeparator().factory,
            lyrics=lyric_path,
            video_output=tmp_path / "video.mp4",
            aligner_factory=FakeAligner().factory,
            video_renderer=lambda *_args: None,
        ),
        models_root=tmp_path / "models",
        cache_root=tmp_path / "cache",
    )
    assert result.subtitle_overflow_count == 1


def test_invalid_language_fails_before_audio_and_cli_exits_2(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    song = _song(tmp_path)
    separator = FakeSeparator()
    monkeypatch.setattr(audio, "load_audio", lambda _path: pytest.fail("오디오 읽기는 안 됩니다"))
    with pytest.raises(ValueError, match="지원하지 않는 언어 코드: jp"):
        pipeline.make(
            song,
            tmp_path / "out.mp3",
            0,
            make_options(
                separator_factory=separator.factory,
                lyrics_lang="jp",
                lyrics=tmp_path / "lyrics.txt",
                video_output=tmp_path / "out.mp4",
            ),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )
    assert separator.calls == 0
    result = CliRunner().invoke(
        cli.app,
        [
            "make",
            str(song),
            "-o",
            str(tmp_path / "out.mp3"),
            "--lyrics",
            "lyrics.txt",
            "--video",
            str(tmp_path / "out.mp4"),
            "--lyrics-lang",
            "jp",
        ],
    )
    assert result.exit_code == 2 and "지원하지 않는 언어 코드: jp" in result.output


@pytest.mark.parametrize(
    ("language", "expected"), [("ja", "ja"), ("Japanese", "ja"), ("EN", "en"), ("korean", "ko")]
)
def test_language_codes_and_names_are_accepted(language: str, expected: str) -> None:
    assert validate_lyrics_language(language) == expected


def test_ass_failure_keeps_valid_alignment_cache(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from thebooth import subtitles

    song = _song(tmp_path)
    lyric_path = tmp_path / "lyrics.txt"
    lyric_path.write_text("そら", encoding="utf-8")
    aligner = FakeAligner()
    original = subtitles.write
    calls = 0

    def write(
        path: Path,
        units: list[lyrics.LyricUnit],
        alignment: align.Alignment,
        look: SubtitleLook,
        **kwargs: Any,
    ) -> tuple[Path | None, int]:
        nonlocal calls
        calls += 1
        if calls == 1:
            raise ValueError("ASS 단계 오류")
        return original(path, units, alignment, look, **kwargs)

    monkeypatch.setattr(subtitles, "write", write)

    def run() -> pipeline.MakeResult:
        return pipeline.make(
            song,
            tmp_path / "mr.mp3",
            0,
            make_options(
                separator_factory=FakeSeparator().factory,
                lyrics=lyric_path,
                video_output=tmp_path / "video.mp4",
                aligner_factory=aligner.factory,
                video_renderer=lambda *_args: None,
            ),
            models_root=tmp_path / "models",
            cache_root=tmp_path / "cache",
        )

    with pytest.raises(ValueError, match="ASS 단계 오류"):
        run()
    assert len(list((tmp_path / "cache" / "alignment").rglob("*.json"))) == 1
    assert run().alignment_cache_hit and aligner.calls == 1
