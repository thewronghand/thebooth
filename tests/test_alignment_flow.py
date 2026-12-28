"""합성 신호와 임의 문자열만으로 정렬 문제와 부분 결과를 검증한다."""

import json
import os
import time
import warnings
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tests.flat_options import make_options, without_models
from tests.test_guide_pipeline import FakePitch
from tests.test_pipeline import FakeSeparator, _song
from tests.test_song_library import make_library, options
from thebooth import (
    align,
    align_log,
    alignment_report,
    audio,
    library,
    lyric_alignment,
    lyrics,
    paths,
    pipeline,
    subtitles,
)
from thebooth.lyric_alignment import LyricLines
from thebooth.make_check import PreparedMake
from thebooth.make_options import MakeOptions
from thebooth.progress import NullProgress
from thebooth.song_export import Drawing
from thebooth.subtitles.blocks import place_blocks
from thebooth.video_options import Backdrop


def _issues(lib: library.Library, song_id: str) -> dict[str, Any]:
    issues = lib.detail(lib.read(song_id))["alignment_issues"]
    assert issues is not None
    return issues


def units(tmp_path: Path, lines: list[str]) -> list[lyrics.LyricUnit]:
    file = tmp_path / "made-up.txt"
    file.write_text("\n".join(lines), encoding="utf-8")
    return lyrics.load(file)[1]


def word(text: str, start: float, end: float) -> align.Word:
    return align.Word(text, start, end, 0.8)


def last_two_collapsed(texts: list[str]) -> align.Alignment:
    """네 줄 중 뒤 두 줄이 뭉개진 결과. 앞을 잘라 다시 불러도 똑같이 실패한다."""
    times = [(0.1, 0.3), (0.4, 0.6), (2.0, 2.0), (2.0, 2.0)][-len(texts) :]
    return [[word(text, *time)] for text, time in zip(texts, times, strict=True)]


def test_measured_tail_failure_and_mixed_zero_words(tmp_path: Path) -> None:
    # 실제 실측의 형태: 12번째 줄 끝 87초, 13번째는 4단어 중 3개 길이 0,
    # 14~16번째는 전부 88.5초에 놓여 있다.
    lines = [f"가{i}" for i in range(16)]
    rows = [[word(line, i * 7.0, i * 7.0 + 1)] for i, line in enumerate(lines[:11])]
    rows += [
        [word(lines[11], 86.0, 87.0)],
        [
            word("가", 87.28, 88.5),
            word("1", 88.5, 88.5),
            word("2", 88.5, 88.5),
            word("3", 88.5, 88.5),
        ],
    ]
    rows += [[word(line, 88.5, 88.5)] for line in lines[13:]]
    report = alignment_report.analyze(
        rows, units(tmp_path, lines), np.ones(int(88.5 * 16000), dtype=np.float32)
    )
    assert report.failed_blocks == [13, 14, 15, 16]
    assert report.groups[0]["after"] == 87.0
    assert report.groups[0]["blocks"] == [13, 14, 15, 16]
    assert report.result == "partial"
    assert "13~16번째 줄(4줄)" in report.message
    assert "1분 27초" in report.message


def test_middle_zero_words_are_suspect_not_failure(tmp_path: Path) -> None:
    # 실제 곡 실측: 경고 없이 곡 중간 줄에 길이 0 단어가 절반 이상 생겼고,
    # 기존에는 성공으로 써 왔다.
    # 20ms 검사(10%)에 걸리지 않을 만큼 줄을 둔다.
    lines = [f"가{i}" for i in range(30)]
    rows = [[word(line, i * 10.0, i * 10.0 + 2)] for i, line in enumerate(lines)]
    rows[2] = [word("가", 20.5, 23.4), word("1", 23.4, 23.4), word("2", 23.4, 23.4)]
    report = alignment_report.analyze(
        rows, units(tmp_path, lines), np.ones(300 * 16000, dtype=np.float32), cli=True
    )
    assert report.failed_blocks == [] and report.result == "success"
    assert {"block": 3, "reason": "unstable"} in report.suspects
    assert report.blocks[2]["status"] == "suspect"


def test_last_line_before_audio_end_is_unstable_not_failed(tmp_path: Path) -> None:
    names = ["가" * 20, "나다"]
    rows = [
        [word("가", 0.05 + i * 0.04, 0.08 + i * 0.04) for i in range(20)],
        [word("나", 0.9, 1.0), word("다", 1.0, 1.0)],
    ]
    report = alignment_report.analyze(
        rows, units(tmp_path, names), np.ones(32000, np.float32), cli=True
    )
    assert report.result == "success" and not report.failed_blocks
    assert report.suspects == [{"block": 2, "reason": "unstable"}]


@pytest.mark.parametrize("at,failed", [(1.96, True), (2.04, True), (1.94, False), (2.06, False)])
def test_tail_epsilon_compares_with_trimmed_audio_duration(
    tmp_path: Path, at: float, failed: bool
) -> None:
    names = ["가" * 20, "나다"]
    rows = [
        [word("가", 0.05 + i * 0.04, 0.08 + i * 0.04) for i in range(20)],
        [word("나", 0.9, 1.0), word("다", at, at)],
    ]
    report = alignment_report.analyze(rows, units(tmp_path, names), np.ones(32000, np.float32))
    assert report.failed_blocks == ([2] if failed else [])
    assert report.result == ("partial" if failed else "success")


def test_cli_unstable_last_line_succeeds_and_reuses_cache(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from typer.testing import CliRunner

    from thebooth import cli

    source = _song(tmp_path)
    lyric = tmp_path / "lyrics.txt"
    lyric.write_text("가" * 20 + "\n나다", encoding="utf-8")
    calls = 0

    def factory() -> tuple[align.Aligner, str]:
        def run(_vocals: audio.Audio, _texts: list[str], _language: str) -> align.Alignment:
            nonlocal calls
            calls += 1
            return [
                [word("가", 0.05 + i * 0.04, 0.08 + i * 0.04) for i in range(20)],
                [word("나", 0.9, 1.0), word("다", 1.0, 1.0)],
            ]

        return run, "fake"

    original_validate = pipeline.validate_make

    def validate(
        source: Path, output: Path, key: int, options: MakeOptions, **kwargs: Any
    ) -> PreparedMake:
        ready = without_models(options, factory)
        return original_validate(source, output, key, ready, **kwargs)

    monkeypatch.setattr(pipeline, "validate_make", validate)
    monkeypatch.setattr(pipeline, "separator_for", lambda *_a, **_k: FakeSeparator().factory())
    monkeypatch.setattr(align, "aligner_for", lambda *_a, **_k: factory())
    monkeypatch.setattr(paths, "models_dir", lambda: tmp_path / "models")
    monkeypatch.setattr(paths, "cache_dir", lambda: tmp_path / "cache")
    monkeypatch.setattr(
        pipeline,
        "render_video",
        lambda _ass, _audio, output, *_a, **_k: output.write_bytes(b"video"),
    )
    args = [
        "make",
        str(source),
        "-o",
        str(tmp_path / "out.mp3"),
        "--lyrics",
        str(lyric),
        "--lyrics-lang",
        "ko",
        "--video",
        str(tmp_path / "out.mp4"),
    ]
    for _ in range(2):
        result = CliRunner().invoke(cli.app, args)
        assert result.exit_code == 0, result.output
    assert calls == 1
    assert list((tmp_path / "cache" / "alignment").rglob("*.json"))
    lib = make_library(tmp_path)
    song = lib.create(source)
    lib.save_editor(song.id, "가" * 20 + "\n나다", "ko", [[], []], ruby=False, format="lines")
    separator, pitch = FakeSeparator(), FakePitch()
    prepared = lib.prepare_make(
        song.id,
        separator_factory=separator.factory,
        pitch_factory=pitch.factory,
        aligner_factory=factory,
    )
    made = lib.make(
        song.id,
        prepared,
        separator_factory=separator.factory,
        pitch_factory=pitch.factory,
        aligner_factory=factory,
    )
    assert made["cache_hit"]["alignment"] is True and calls == 1
    assert {"block": 2, "reason": "unstable"} in _issues(lib, song.id)["suspects"]


def test_alignment_exception_preserves_message_without_lyrics_suggestions(tmp_path: Path) -> None:
    def factory() -> tuple[align.Aligner, str]:
        def run(_v: audio.Audio, _texts: list[str], _language: str) -> align.Alignment:
            raise ValueError("가사 강제 정렬에 실패했습니다 (RuntimeError).")

        return run, "fake"

    with pytest.raises(ValueError, match="RuntimeError") as exc:
        lyric_alignment.align_lyrics(
            np.ones((2, audio.SAMPLE_RATE), np.float32),
            LyricLines(["가"], units(tmp_path, ["가"]), "ko"),
            tmp_path,
            NullProgress(),
            factory,
        )
    assert str(exc.value) == "가사 강제 정렬에 실패했습니다 (RuntimeError)."
    assert "부르지 않는 줄" not in str(exc.value)


def test_alignment_cancel_propagates(tmp_path: Path) -> None:
    from thebooth.progress import JobCancelled

    def factory() -> tuple[align.Aligner, str]:
        def run(_v: audio.Audio, _texts: list[str], _language: str) -> align.Alignment:
            raise JobCancelled()

        return run, "fake"

    with pytest.raises(JobCancelled):
        lyric_alignment.align_lyrics(
            np.ones((2, audio.SAMPLE_RATE), np.float32),
            LyricLines(["가"], units(tmp_path, ["가"]), "ko"),
            tmp_path,
            NullProgress(),
            factory,
        )


def test_short_message_limits_block_list_and_embeds_file_lines() -> None:
    report = alignment_report.AlignmentReport(
        12,
        12,
        kind="short",
        short_words=12,
        word_count=12,
        short_blocks=list(range(1, 13)),
        short_line_numbers=list(range(1, 13)),
    )
    alignment_report.describe(report, cli=True)
    assert (
        report.message == "가사 정렬 실패: 20ms 미만 단어 12/12개. 짧게 잡힌 줄: "
        "1~10번째 줄 외 2줄(가사 파일 1~12번째 줄). 가사 파일이 노래와 맞는지 확인하세요."
    )


def test_middle_groups_threshold_and_short_words(tmp_path: Path) -> None:
    names = [f"가{i}" for i in range(6)]
    rows = [[word(name, float(i), float(i) + 0.5)] for i, name in enumerate(names)]
    rows[1] = [word(names[1], 6, 6)]
    rows[4] = [word(names[4], 6, 6)]
    report = alignment_report.analyze(rows, units(tmp_path, names), np.ones(6 * 16000, np.float32))
    assert report.failed_blocks == [2, 5]
    assert [group["after"] for group in report.groups] == [0.5, 3.5]
    assert report.short_words == 0 and report.word_count == 4
    assert report.result == "partial"
    rows[2] = [word(names[2], 6, 6)]
    rows[3] = [word(names[3], 6, 6)]
    many = alignment_report.analyze(
        rows, units(tmp_path, names), np.ones(6 * 16000, np.float32), cli=True
    )
    assert many.kind == "many" and "가사 파일 2~5번째 줄" in many.message
    rows = [[word("a", 1, 1.01), word("b", 1.01, 1.1), word("c", 1.1, 1.2)], [word("d", 2, 2)]]
    report = alignment_report.analyze(
        rows, units(tmp_path, ["abc", "d"]), np.ones(2 * 16000, np.float32)
    )
    assert report.kind == "short" and report.short_words == 1 and report.word_count == 3
    assert report.result == "partial" and report.failed_blocks == [2]  # 3단어 중 1개만 짧음
    assert report.blocks[0]["status"] == "success" and report.message.startswith(
        "짧게 뭉개진 줄이 많습니다"
    )
    cli_report = alignment_report.analyze(
        rows, units(tmp_path, ["abc", "d"]), np.ones(2 * 16000, np.float32), cli=True
    )
    assert "가사 파일 1번째 줄" in cli_report.message
    assert cli_report.result == "failure" and cli_report.failed_blocks == [2]
    rows[0] = [word("a", 1, 1), word("b", 1, 1.1), word("c", 1.1, 1.2)]
    report = alignment_report.analyze(
        rows, units(tmp_path, ["abc", "d"]), np.ones(2 * 16000, np.float32)
    )
    assert report.failed_blocks == [2]  # 첫 줄은 3단어 중 하나만 길이 0
    rows[0] = [word("a", 1, 1), word("b", 1, 1.01), word("c", 1.1, 1.2)]
    report = alignment_report.analyze(
        rows, units(tmp_path, ["abc", "d"]), np.ones(2 * 16000, np.float32)
    )
    assert report.failed_lines == [1] and report.failed_blocks == [1, 2]
    assert report.blocks[0]["status"] == "failed"


def test_multiple_input_lines_map_to_one_editor_block(tmp_path: Path) -> None:
    original = tmp_path / "lyrics.txt"
    extra = tmp_path / "extra.txt"
    original.write_text("가\n나\n\n다", encoding="utf-8")
    extra.write_text("가나\n가나\n\n다\n다", encoding="utf-8")
    _, mapped = lyrics.load(original, extra)
    rows = [[word("가", 0, 1)], [word("나", 3, 3)], [word("다", 3, 4)]]
    report = alignment_report.analyze(rows, mapped, np.ones(4 * 16000, np.float32), cli=True)
    assert report.failed_blocks == [1]
    assert report.groups[0]["line_numbers"] == [2]
    assert "가사 파일 2번째 줄" in report.message


def test_silence_suspects_including_stretched_word_without_repair(tmp_path: Path) -> None:
    names = ["가", "나", "다", "라"]
    rows = [
        [word("가", 0.5, 1.2)],
        [word("나", 1.5, 50.8)],
        [word("다", 51.1, 51.7)],
        [word("라", 52, 53)],
    ]
    signal = np.concatenate(
        [
            np.zeros(16000),
            np.ones(16000),
            np.zeros(49 * 16000),
            np.ones(3 * 16000),
            np.zeros(2 * 16000),
        ]
    ).astype(np.float32)
    report = alignment_report.analyze(rows, units(tmp_path, names), signal)
    assert {item["block"] for item in report.suspects} == {2, 3}
    assert rows[1][0].end == 50.8  # 자동으로 줄이지 않는다
    shorter = np.concatenate(
        [np.ones(2 * 16000), np.zeros(int(4.9 * 16000)), np.ones(2 * 16000)]
    ).astype(np.float32)
    assert alignment_report.analyze(rows, units(tmp_path, names), shorter).suspects == []
    only_edges = np.concatenate([np.zeros(6 * 16000), np.ones(16000), np.zeros(6 * 16000)]).astype(
        np.float32
    )
    assert alignment_report.analyze(rows, units(tmp_path, names), only_edges).suspects == []


def test_silence_neighbors_skip_failed_blocks(tmp_path: Path) -> None:
    names = ["가", "나", "다", "라"]
    rows = [
        [word("가", 0.5, 1.0)],
        [word("나", 1.9, 1.9)],
        [word("다", 8.1, 8.1)],
        [word("라", 8.2, 9.0)],
    ]
    signal = np.concatenate([np.ones(2 * 16000), np.zeros(6 * 16000), np.ones(2 * 16000)]).astype(
        np.float32
    )
    report = alignment_report.analyze(rows, units(tmp_path, names), signal)
    assert report.failed_blocks == [2, 3]
    assert {item["block"] for item in report.suspects} == {1, 4}
    assert all(item["reason"] == "silence" for item in report.suspects)


def test_partial_placement_short_space_still_generates_ass(tmp_path: Path) -> None:
    names = ["가", "나다", "라마", "바사", "아"]
    rows = [
        [word(names[0], 0.2, 1)],
        *[[word(n, 2, 2)] for n in names[1:4]],
        [word(names[4], 1.01, 1.2)],
    ]
    mapped = units(tmp_path, names)
    report = alignment_report.analyze(rows, mapped, np.ones(2 * 16000, np.float32))
    # 이 픽스처는 절반을 넘으므로 분석 뒤 배치 함수만 직접 검증한다.
    placed = alignment_report.place_failed(rows, mapped, report, 2)
    assert report.cramped_blocks == [2, 3, 4]
    assert "임시 타이밍 공간이 부족한 줄" in report.message
    assert len(report.suggestions) <= 4
    assert 1 <= placed[1][0].start <= placed[3][0].end <= 1.01
    assert len(place_blocks(mapped, placed)) == 5
    assert "[Events]" in subtitles.generate(mapped, placed)


def test_pipeline_logs_failures_without_lyric_or_warning_contents(tmp_path: Path) -> None:
    names = ["비밀하나", "비밀둘", "비밀셋", "비밀넷"]
    mapped = units(tmp_path, names)

    def factory() -> tuple[align.Aligner, str]:
        def run(_v: audio.Audio, _l: list[str], _language: str) -> align.Alignment:
            warnings.warn("Failed to align the last secret-word", stacklevel=1)
            return [
                [word(names[0], 0, 0.5)],
                [word(names[1], 0.6, 1)],
                [word(names[2], 2, 2)],
                [word(names[3], 2, 2)],
            ]

        return run, "fake"

    with pytest.raises(alignment_report.AlignmentFailed) as exc:
        lyric_alignment.align_lyrics(
            np.ones((2, 2 * audio.SAMPLE_RATE), np.float32),
            LyricLines(names, mapped, "ko"),
            tmp_path,
            NullProgress(),
            factory,
        )
    report = exc.value.report
    assert report.failed_blocks == [3, 4] and report.log_path
    record = Path(report.log_path).read_text(encoding="utf-8")
    for private in [*names, "secret-word", "made-up.txt"]:
        assert (
            private not in str(exc.value)
            and private not in record
            and private not in json.dumps(report.detail(), ensure_ascii=False)
        )
    assert report.warning_counts["last"] == 2  # 첫 정렬과 다시 정렬


def test_library_partial_saved_and_timing_resolution(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "비밀곡")
    lib.save_editor(song.id, "가\n나\n다\n라", "ko", [[], [], [], []], ruby=False, format="lines")
    sep, pitch = FakeSeparator(), FakePitch()

    def factory() -> tuple[align.Aligner, str]:
        def run(_v: audio.Audio, texts: list[str], _l: str) -> align.Alignment:
            return last_two_collapsed(texts)

        return run, "fake"

    prepared = lib.prepare_make(
        song.id, separator_factory=sep.factory, pitch_factory=pitch.factory, aligner_factory=factory
    )
    lib.make(
        song.id,
        prepared,
        separator_factory=sep.factory,
        pitch_factory=pitch.factory,
        aligner_factory=factory,
    )
    stored = json.loads((lib.folder(song.id) / "alignment.json").read_text(encoding="utf-8"))
    assert stored["report"]["failed_blocks"] == [3, 4]
    assert not list((tmp_path / "cache" / "alignment").rglob("*.json"))
    rows = lib.timing_blocks(song.id)
    assert rows[2]["issue"] == "failed" and not rows[2]["resolved"]
    changed, problems = lib.save_timing_blocks(song.id, [{"index": 2, "span": [0.65, 1.1]}])
    assert not [problem for problem in problems if problem["level"] == "error"]
    assert changed[2]["resolved"] and changed[2]["span"] == [0.65, 1.1]
    assert _issues(lib, song.id)["resolved_blocks"] == [3]
    assert lib.detail(lib.read(song.id))["last_alignment_log"] == stored["report"]["log_path"]
    char_timing = lib.folder(song.id) / "char_timing.json"
    assert json.loads(char_timing.read_text(encoding="utf-8"))["version"] == 2
    assert changed[2]["show"] <= 0.65 and changed[2]["hide"] >= 1.1
    from thebooth import timing

    _, mapped = lib._load_lyrics(lib.read(song.id))
    align_key = {k: v for k, v in stored["key"].items()}
    from thebooth import cache

    aligned = cache.load_alignment_file(lib.folder(song.id) / "alignment.json", align_key, 4)
    assert aligned is not None
    assert "[Events]" in subtitles.generate(mapped, aligned, overrides=timing.overrides(changed))
    reset, problems = lib.save_timing_blocks(song.id, [{"index": 2}])
    assert not [problem for problem in problems if problem["level"] == "error"]
    assert not reset[2]["resolved"]
    row = lib.timing_blocks(song.id)[2]
    chars = [[char["start"], char["end"]] for char in row["chars"]]
    changed, problems = lib.save_timing_blocks(song.id, [{"index": 2, "chars": chars}])
    assert not [problem for problem in problems if problem["level"] == "error"]
    assert changed[2]["resolved"]
    reset, _ = lib.save_timing_blocks(song.id, [{"index": 2}])
    assert not reset[2]["resolved"]
    assert "비밀곡" not in json.dumps(
        lib.detail(lib.read(song.id))["alignment_issues"], ensure_ascii=False
    )


def test_last_failure_is_invalidated_by_lyrics_or_setting_changes(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.save_editor(song.id, "가\n나", "ko", [[], []], ruby=False, format="lines")
    assert lib.detail(lib.read(song.id))["last_alignment_result"] is None
    sep, pitch = FakeSeparator(), FakePitch()

    def factory() -> tuple[align.Aligner, str]:
        return lambda _v, texts, _l: [[word(text, 2, 2)] for text in texts], "fake"

    prepared = lib.prepare_make(
        song.id, separator_factory=sep.factory, pitch_factory=pitch.factory, aligner_factory=factory
    )
    with pytest.raises(alignment_report.AlignmentFailed):
        lib.make(
            song.id,
            prepared,
            separator_factory=sep.factory,
            pitch_factory=pitch.factory,
            aligner_factory=factory,
        )
    failed = lib.detail(lib.read(song.id))
    assert failed["last_alignment_result"] == "failure" and failed["last_alignment_log"]
    lib.update(song.id, settings={"lyrics_lang": "ja"})
    assert lib.detail(lib.read(song.id))["last_alignment_result"] is None
    lib.update(song.id, settings={"lyrics_lang": "ko"})
    assert lib.detail(lib.read(song.id))["last_alignment_result"] == "failure"
    before = lib.detail(lib.read(song.id))["lyrics_revision"]
    lib.save_editor(song.id, "가\n다", "ko", [[], []], ruby=False, format="lines")
    changed = lib.detail(lib.read(song.id))
    assert changed["last_alignment_result"] is None and changed["lyrics_revision"] != before


def test_alignment_exception_does_not_restore_previous_log(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from tests.test_lyrics_pipeline import FakeAligner
    from tests.test_song_library import make_song

    monkeypatch.setattr(paths, "align_log_dir", lambda: tmp_path / "logs")
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.save_editor(song.id, "가\n나", "ko", [[], []], ruby=False, format="lines")
    separator, pitch = FakeSeparator(), FakePitch()
    make_song(lib, song.id, separator, pitch, FakeAligner())
    old = lib.detail(lib.read(song.id))["last_alignment_log"]
    assert old and Path(old).is_file()
    lib.save_editor(song.id, "가\n다", "ko", [[], []], ruby=False, format="lines")

    def factory() -> tuple[align.Aligner, str]:
        def run(_vocals: audio.Audio, _lines: list[str], _language: str) -> align.Alignment:
            raise ValueError("가사 강제 정렬에 실패했습니다 (RuntimeError).")

        return run, "fake"

    prepared = lib.prepare_make(
        song.id,
        separator_factory=separator.factory,
        pitch_factory=pitch.factory,
        aligner_factory=factory,
    )
    with pytest.raises(ValueError, match="RuntimeError"):
        lib.make(
            song.id,
            prepared,
            separator_factory=separator.factory,
            pitch_factory=pitch.factory,
            aligner_factory=factory,
        )
    detail = lib.detail(lib.read(song.id))
    assert detail["last_alignment_result"] == "failure" and detail["last_alignment_log"] is None
    alignment_log = lib.folder(song.id) / "last_alignment_log.json"
    assert json.loads(alignment_log.read_text(encoding="utf-8"))["path"] is None
    assert Path(old).is_file()


def test_log_prune_races_do_not_discard_written_log(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(paths, "align_log_dir", lambda: tmp_path)
    victim = tmp_path / "align-20261118-000000-cli.log"
    victim.write_text("old", encoding="utf-8")
    original_stat = Path.stat
    calls = 0

    def racing_stat(path: Path, *, follow_symlinks: bool = True) -> os.stat_result:
        nonlocal calls
        if path == victim:
            calls += 1
            if calls > 2:
                raise FileNotFoundError("경쟁")
        return original_stat(path, follow_symlinks=follow_symlinks)

    monkeypatch.setattr(Path, "stat", racing_stat)
    report = alignment_report.AlignmentReport(1, 1)

    def write_record() -> Path | None:
        return align_log.write(
            report,
            source="cli",
            language="ko",
            model="whisper-large-v3",
            device="fake",
            original_seconds=2.0,
            trimmed_seconds=2.0,
        )

    saved = write_record()
    assert saved is not None and saved.is_file() and calls == 2

    def fail_prune(_folder: Path) -> None:
        raise OSError("경쟁")

    monkeypatch.setattr(align_log, "_prune", fail_prune)
    saved = write_record()
    assert saved is not None and saved.is_file()


def test_log_prune_skips_disappearing_file_and_continues(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(paths, "align_log_dir", lambda: tmp_path)
    vanished = tmp_path / "align-20261118-000000-cli.log"
    vanished.write_text("old", encoding="utf-8")
    expired = tmp_path / "align-20250101-000000-cli.log"
    expired.write_text("old", encoding="utf-8")
    os.utime(expired, (time.time() - 31 * 86400, time.time() - 31 * 86400))
    original_stat = Path.stat

    def racing_stat(path: Path, *, follow_symlinks: bool = True) -> os.stat_result:
        if path == vanished:
            raise FileNotFoundError("경쟁")
        return original_stat(path, follow_symlinks=follow_symlinks)

    monkeypatch.setattr(Path, "stat", racing_stat)
    saved = align_log.write(
        alignment_report.AlignmentReport(1, 1),
        source="cli",
        language="ko",
        model="whisper-large-v3",
        device="fake",
        original_seconds=2.0,
        trimmed_seconds=2.0,
    )
    assert saved is not None and saved.is_file() and not expired.exists()


def test_timing_last_block_falls_back_if_vocal_header_cannot_be_read(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from tests.test_lyrics_pipeline import FakeAligner
    from tests.test_song_library import make_song
    from thebooth import cache

    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.save_editor(song.id, "가\n나", "ko", [[], []], ruby=False, format="lines")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    original = cache.stem_headers
    calls = 0

    def headers(path: Path) -> Any:
        nonlocal calls
        calls += 1
        return original(path) if calls == 1 else None

    monkeypatch.setattr(cache, "stem_headers", headers)
    last = lib.timing_blocks(song.id)[-1]
    assert last["allowed_end"] >= last["chars"][-1]["end"] > 0


def test_log_retention_and_write_failure(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(paths, "align_log_dir", lambda: tmp_path)
    for i in range(51):
        path = tmp_path / f"align-20260101-000000-cli-{i + 2}.log"
        path.write_text("old", encoding="utf-8")
        os.utime(path, (time.time() - i, time.time() - i))
    old = tmp_path / "align-20250101-000000-cli.log"
    old.write_text("old", encoding="utf-8")
    os.utime(old, (time.time() - 31 * 86400, time.time() - 31 * 86400))
    other = tmp_path / "other.log"
    other.write_text("keep", encoding="utf-8")
    report = alignment_report.AlignmentReport(1, 1)
    saved = align_log.write(
        report,
        source="cli",
        language="ko",
        model="whisper-large-v3",
        device="cpu",
        original_seconds=1,
        trimmed_seconds=1,
    )
    assert (
        saved
        and len(list(tmp_path.glob("align-*.log"))) == 50
        and not old.exists()
        and other.exists()
    )
    monkeypatch.setattr(paths, "align_log_dir", lambda: other / "not-a-folder")
    assert (
        align_log.write(
            report,
            source="cli",
            language="ko",
            model="whisper-large-v3",
            device="cpu",
            original_seconds=1,
            trimmed_seconds=1,
        )
        is None
    )


def test_lyrics_free_export_and_legacy_default(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    sep, pitch = FakeSeparator(), FakePitch()
    prepared = lib.prepare_make(song.id, separator_factory=sep.factory, pitch_factory=pitch.factory)
    lib.make(song.id, prepared, separator_factory=sep.factory, pitch_factory=pitch.factory)

    def render(ass: Path | None, _audio: Path, out: Path) -> None:
        assert ass is None
        out.write_bytes(b"video")

    no_lyrics = options(tmp_path, formats=["mp4"], lyrics=False)
    prepared = lib.prepare_export(song.id, no_lyrics, video_renderer=render)
    result = lib.export(song.id, no_lyrics, prepared, Drawing(video_renderer=render))
    assert "mp4" in result.variants[0]["paths"] and "ass" not in result.variants[0]["paths"]
    assert lib.read(song.id).export_defaults.lyrics is None  # type: ignore[union-attr]
    with pytest.raises(ValueError, match="가사"):
        lib.prepare_export(
            song.id, options(tmp_path, formats=["mp4"], lyrics=None), video_renderer=render
        )


@pytest.mark.parametrize("prior", [None, True, False])
@pytest.mark.parametrize("fmt", ["mp3", "mp4"])
@pytest.mark.parametrize("has_lyrics", [False, True])
def test_unaligned_export_preserves_saved_lyrics_choice(
    tmp_path: Path, prior: bool | None, fmt: str, has_lyrics: bool
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    sep, pitch = FakeSeparator(), FakePitch()
    prepared = lib.prepare_make(song.id, separator_factory=sep.factory, pitch_factory=pitch.factory)
    lib.make(song.id, prepared, separator_factory=sep.factory, pitch_factory=pitch.factory)
    song = lib.read(song.id)
    song.export_defaults = options(tmp_path, formats=["mp3"], lyrics=prior)
    lib.save(song)
    if has_lyrics:
        lib.save_editor(song.id, "가\n나", "ko", [[], []], ruby=False, format="lines")

    def render(ass: Path | None, _audio: Path, out: Path) -> None:
        assert ass is None
        out.write_bytes(b"video")

    export_options = options(tmp_path, formats=[fmt], lyrics=False)
    prepared = lib.prepare_export(song.id, export_options, video_renderer=render)
    result = lib.export(song.id, export_options, prepared, Drawing(video_renderer=render))
    assert fmt in result.variants[0]["paths"]
    stored = lib.read(song.id).export_defaults
    assert isinstance(stored, library.ExportSettings) and stored.lyrics is prior
    assert export_options.lyrics is False


def test_aligned_export_remembers_explicit_lyrics_choice(tmp_path: Path) -> None:
    from tests.test_lyrics_pipeline import FakeAligner
    from tests.test_song_library import make_song

    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.save_editor(song.id, "가\n나", "ko", [[], []], ruby=False, format="lines")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())

    def render(ass: Path | None, _audio: Path, out: Path) -> None:
        assert ass is None
        out.write_bytes(b"video")

    selected = options(tmp_path, formats=["mp4"], lyrics=False)
    prepared = lib.prepare_export(song.id, selected, video_renderer=render)
    lib.export(song.id, selected, prepared, Drawing(video_renderer=render))
    stored = lib.read(song.id).export_defaults
    assert isinstance(stored, library.ExportSettings) and stored.lyrics is False


def test_cli_partial_failure_has_message_and_log_path_without_private_data(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from typer.testing import CliRunner

    from thebooth import cli

    sep = FakeSeparator()
    source = _song(tmp_path).rename(tmp_path / "private-song.wav")
    lyric = tmp_path / "input.txt"
    lyric.write_text("비밀하나\n\n비밀둘\n비밀셋\n비밀넷", encoding="utf-8")

    def factory() -> tuple[align.Aligner, str]:
        def run(_v: audio.Audio, texts: list[str], _l: str) -> align.Alignment:
            warnings.warn("Failed to align the last secret-word", stacklevel=1)
            return last_two_collapsed(texts)

        return run, "fake"

    original_validate = pipeline.validate_make

    def validate(
        source: Path, output: Path, key: int, options: MakeOptions, **kwargs: Any
    ) -> PreparedMake:
        ready = without_models(options, factory)
        return original_validate(source, output, key, ready, **kwargs)

    monkeypatch.setattr(pipeline, "validate_make", validate)
    monkeypatch.setattr(pipeline, "separator_for", lambda *_a, **_k: sep.factory())
    monkeypatch.setattr(align, "aligner_for", lambda *_a, **_k: factory())
    monkeypatch.setattr(paths, "models_dir", lambda: tmp_path / "models")
    monkeypatch.setattr(paths, "cache_dir", lambda: tmp_path / "cache")
    result = CliRunner().invoke(
        cli.app,
        [
            "make",
            str(source),
            "-o",
            str(tmp_path / "mr.mp3"),
            "--lyrics",
            str(lyric),
            "--lyrics-lang",
            "ko",
            "--video",
            str(tmp_path / "video.mp4"),
        ],
    )
    assert result.exit_code != 0
    assert "3~4번째 줄(2줄, 가사 파일 4~5번째 줄)" in result.stderr
    assert "가사 파일 4~5번째 줄" in result.stderr
    assert result.stderr.splitlines()[-1].startswith("정렬 기록: ")
    for private in ("비밀하나", "비밀둘", "비밀셋", "비밀넷", "private-song.wav", "secret-word"):
        assert private not in result.stdout and private not in result.stderr


def test_job_failure_detail_and_sse_are_sanitized(tmp_path: Path) -> None:
    from tests.test_server import HEADERS, parse_sse, wait_for
    from tests.test_song_library import song_client

    def factory() -> tuple[align.Aligner, str]:
        def run(_v: audio.Audio, texts: list[str], _l: str) -> align.Alignment:
            warnings.warn("Alignment aborted secret-word", stacklevel=1)
            return [[word(text, 2, 2)] for text in texts]

        return run, "fake"

    source = _song(tmp_path).rename(tmp_path / "private-source.wav")
    sep, pitch = FakeSeparator(), FakePitch()
    with song_client(
        tmp_path,
        separator_factory=sep.factory,
        pitch_factory=pitch.factory,
        aligner_factory=factory,
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(source), "title": "private-title"}
        ).json()["id"]
        client.put(
            f"/songs/{song_id}/lyrics/editor",
            headers=HEADERS,
            json={
                "text": "비밀하나\n비밀둘",
                "language": "ko",
                "ruby": False,
                "format": "lines",
                "blocks": [{"ruby": []}, {"ruby": []}],
            },
        )
        job_id = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        snapshot = wait_for(client, job_id, "failed")
        assert snapshot["detail"]["kind"] == "alignment"
        assert (
            client.get(f"/songs/{song_id}", headers=HEADERS).json()["last_alignment_log"]
            == snapshot["detail"]["log_path"]
        )
        events = parse_sse(client.get(f"/jobs/{job_id}/events", headers=HEADERS).text)
        serialized = json.dumps([snapshot, events], ensure_ascii=False)
        record = Path(snapshot["detail"]["log_path"]).read_text(encoding="utf-8")
        for private in ("비밀하나", "비밀둘", "secret-word", "private-title", "private-source.wav"):
            assert private not in serialized and private not in record
        assert any(event["event"] == "failed" and event["data"]["detail"] for event in events)


def test_alignment_runtime_error_job_has_no_alignment_detail(tmp_path: Path) -> None:
    from tests.test_server import HEADERS, wait_for
    from tests.test_song_library import song_client

    def factory() -> tuple[align.Aligner, str]:
        def run(_vocals: audio.Audio, _texts: list[str], _language: str) -> align.Alignment:
            raise ValueError("가사 강제 정렬에 실패했습니다 (RuntimeError).")

        return run, "fake"

    sep, pitch = FakeSeparator(), FakePitch()
    with song_client(
        tmp_path,
        separator_factory=sep.factory,
        pitch_factory=pitch.factory,
        aligner_factory=factory,
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        assert (
            client.put(
                f"/songs/{song_id}/lyrics/editor",
                headers=HEADERS,
                json={
                    "text": "가\n나",
                    "language": "ko",
                    "ruby": False,
                    "format": "lines",
                    "blocks": [{"ruby": []}, {"ruby": []}],
                },
            ).status_code
            == 200
        )
        job_id = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        snapshot = wait_for(client, job_id, "failed")
        song = client.get(f"/songs/{song_id}", headers=HEADERS).json()
        assert snapshot["detail"] is None
        assert song["status"]["separation"] == song["status"]["notes"] == "ready"
        assert song["last_alignment_result"] == "failure"


def test_missing_alignment_result_is_logged_without_exception_text(tmp_path: Path) -> None:
    def factory() -> tuple[align.Aligner, str]:
        def run(_v: audio.Audio, _texts: list[str], _l: str) -> align.Alignment:
            warnings.warn("Failed to align text. secret-lyric", stacklevel=1)
            return None  # type: ignore[return-value]

        return run, "fake"

    names = ["비밀가사"]
    with pytest.raises(alignment_report.AlignmentFailed) as exc:
        lyric_alignment.align_lyrics(
            np.ones((2, audio.SAMPLE_RATE), np.float32),
            LyricLines(names, units(tmp_path, names), "ko"),
            tmp_path,
            NullProgress(),
            factory,
        )
    assert exc.value.report.kind == "invalid" and exc.value.report.log_path
    assert "secret-lyric" not in str(exc.value)
    assert "secret-lyric" not in Path(exc.value.report.log_path).read_text(encoding="utf-8")


@pytest.mark.parametrize("background", ["solid", "image", "source"])
def test_video_command_has_no_ass_without_lyrics(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, background: str
) -> None:
    from thebooth import video

    image = tmp_path / "image.png"
    image.write_bytes(b"image")
    source = tmp_path / "source.mp4"
    source.write_bytes(b"video")
    calls: list[list[str]] = []

    def run(
        command: list[str],
        _work: str,
        _reporter: object,
        _duration: float | None,
        _live: object = None,
    ) -> None:
        calls.append(command)
        Path(command[-1]).write_bytes(b"video")

    monkeypatch.setattr(video, "audio_duration", lambda *_a, **_k: 1.0)
    monkeypatch.setattr(video, "_run_ffmpeg", run)
    video.render(
        None,
        tmp_path / "audio.mp3",
        tmp_path / "out.mp4",
        tmp_path / "ffmpeg",
        Backdrop(
            image=image if background == "image" else None,
            source_video=source if background == "source" else None,
        ),
    )
    assert "ass=subtitle.ass" not in " ".join(calls[0])
    if background == "solid":
        assert calls[0][calls[0].index("-vf") + 1] == "null"
    elif background == "image":
        assert "loop=" in calls[0][calls[0].index("-vf") + 1]
    else:
        assert "trim=end_frame=30[v]" in calls[0][calls[0].index("-filter_complex") + 1]


@pytest.mark.slow
def test_real_ffmpeg_renders_video_without_subtitles(tmp_path: Path) -> None:
    import re
    import subprocess

    from pedalboard.io import AudioFile

    from tests.conftest import REAL_MODELS_ROOT
    from thebooth import models, tools, video

    try:
        ffmpeg = tools.ffmpeg_path(REAL_MODELS_ROOT)
    except models.ModelNotInstalledError:
        pytest.skip("manifest ffmpeg가 설치되지 않았습니다")
    sound = tmp_path / "tone.wav"
    phase = np.arange(audio.SAMPLE_RATE) / audio.SAMPLE_RATE
    tone = np.asarray(0.1 * np.sin(2 * np.pi * 440 * phase), dtype=np.float32)
    with AudioFile(str(sound), "w", audio.SAMPLE_RATE, 1) as output:
        output.write(tone[None, :])
    movie = tmp_path / "out.mp4"
    video.render(None, sound, movie, ffmpeg)
    result = subprocess.run(
        [str(ffmpeg), "-nostdin", "-i", str(movie), "-map", "0:v:0", "-f", "null", "-"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    assert "1280x720" in result.stderr
    frames = re.findall(r"frame=\s*(\d+)", result.stderr)
    assert frames and int(frames[-1]) == 30


def test_partial_song_issues_and_events_hide_all_private_inputs(tmp_path: Path) -> None:
    from tests.test_server import HEADERS, parse_sse, wait_for
    from tests.test_song_library import song_client

    def factory() -> tuple[align.Aligner, str]:
        def run(_v: audio.Audio, texts: list[str], _l: str) -> align.Alignment:
            warnings.warn("Failed to align the last secret-word", stacklevel=1)
            return last_two_collapsed(texts)

        return run, "fake"

    sep, pitch = FakeSeparator(), FakePitch()
    source = _song(tmp_path).rename(tmp_path / "private-source.wav")
    with song_client(
        tmp_path,
        separator_factory=sep.factory,
        pitch_factory=pitch.factory,
        aligner_factory=factory,
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(source), "title": "private-title"}
        ).json()["id"]
        client.put(
            f"/songs/{song_id}/lyrics/editor",
            headers=HEADERS,
            json={
                "text": "비밀가\n비밀나\n비밀다\n비밀라",
                "language": "ko",
                "ruby": False,
                "format": "lines",
                "blocks": [{"ruby": []}] * 4,
            },
        )
        job_id = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        snapshot = wait_for(client, job_id, "done")
        events = parse_sse(client.get(f"/jobs/{job_id}/events", headers=HEADERS).text)
        detail = client.get(f"/songs/{song_id}", headers=HEADERS).json()
        issues = detail["alignment_issues"]
        assert issues["failed_blocks"] == [3, 4] and detail["last_alignment_log"]
        serialized = json.dumps([snapshot, events, issues], ensure_ascii=False)
        record = Path(issues["log_path"]).read_text(encoding="utf-8")
        for secret in (
            "비밀가",
            "비밀나",
            "비밀다",
            "비밀라",
            "secret-word",
            "private-title",
            "private-source.wav",
        ):
            assert secret not in serialized and secret not in record


def test_log_write_failure_does_not_change_success(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    not_folder = tmp_path / "file"
    not_folder.write_text("x", encoding="utf-8")
    monkeypatch.setattr(paths, "align_log_dir", lambda: not_folder / "align")
    names = ["가", "나"]

    def factory() -> tuple[align.Aligner, str]:
        return lambda _v, lines, _l: [
            [word(line, i, i + 0.5)] for i, line in enumerate(lines)
        ], "fake"

    aligned, report = lyric_alignment.align_lyrics(
        np.ones((2, audio.SAMPLE_RATE), np.float32),
        LyricLines(names, units(tmp_path, names), "ko"),
        tmp_path,
        NullProgress(),
        factory,
    )
    assert len(aligned) == 2 and report.result == "success" and report.log_path is None


def test_v1_timing_and_old_alignment_metadata_are_read(tmp_path: Path) -> None:
    from tests.test_lyrics_pipeline import FakeAligner
    from tests.test_song_library import make_song
    from thebooth import timing

    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    lib.save_editor(song.id, "가\n나", "ko", [[], []], ruby=False, format="lines")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    rows = lib.timing_blocks(song.id)
    key = rows[0]["key"]
    pair = [[rows[0]["chars"][0]["start"], rows[0]["chars"][0]["end"]]]
    (lib.folder(song.id) / "char_timing.json").write_text(
        json.dumps(
            {
                "version": 1,
                "blocks": {key: [{"occurrence": 0, "chars": pair}]},
                "counts": {key: 1, timing.text_key("나"): 1},
            }
        ),
        encoding="utf-8",
    )
    alignment_path = lib.folder(song.id) / "alignment.json"
    data = json.loads(alignment_path.read_text(encoding="utf-8"))
    data.pop("report")
    alignment_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    restored = lib.timing_blocks(song.id)
    assert restored[0]["modified"] and restored[0]["issue"] is None
    assert restored[0]["chars"][0]["start"] == pair[0][0]
    assert lib.detail(lib.read(song.id))["alignment_issues"] is None


def test_partial_missing_words_are_rebuilt_from_the_input_line(tmp_path: Path) -> None:
    names = ["가", "나다", "다", "라"]
    mapped = units(tmp_path, names)
    rows = [[word("가", 0.1, 0.2)], [], [word("다", 1.0, 1.1)], [word("라", 1.2, 1.3)]]
    report = alignment_report.analyze(rows, mapped, np.ones(2 * 16000, dtype=np.float32))
    assert report.result == "partial" and report.failed_blocks == [2]
    placed = alignment_report.place_failed(rows, mapped, report, 2.0)
    assert placed[1][0].text == "나다" and placed[1][0].end <= 1.0
    assert "[Events]" in subtitles.generate(mapped, placed)


def test_measured_sixth_line_stretched_over_45_second_silence(tmp_path: Path) -> None:
    names = [f"줄{i}" for i in range(1, 13)]
    rows = [[word(name, float(i * 3 + 1), float(i * 3 + 2))] for i, name in enumerate(names[:5])]
    rows.append([word(names[5], 21.0, 68.80)])
    rows.extend([[word(name, 69.0 + i * 3, 70.0 + i * 3)] for i, name in enumerate(names[6:])])
    signal = np.concatenate(
        [np.ones(23 * 16000), np.zeros(45 * 16000), np.ones(20 * 16000)]
    ).astype(np.float32)
    report = alignment_report.analyze(rows, units(tmp_path, names), signal)
    assert report.result == "success"
    assert 6 in {item["block"] for item in report.suspects}
    assert rows[5][0].end == 68.80  # 실측 타이밍을 자동 보정하지 않는다.


def test_alignment_cache_reuse_does_not_write_another_log(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from tests.test_lyrics_pipeline import FakeAligner

    log_dir = tmp_path / "logs"
    monkeypatch.setattr(paths, "align_log_dir", lambda: log_dir)
    original = _song(tmp_path)
    lyric = tmp_path / "lines.txt"
    lyric.write_text("가\n나", encoding="utf-8")
    separator, aligner = FakeSeparator(), FakeAligner()
    for _ in range(2):
        pipeline.make(
            original,
            tmp_path / "mr.mp3",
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
        )
    assert aligner.calls == 1 and len(list(log_dir.glob("align-*.log"))) == 1


def test_library_cache_reuse_clears_previous_lyrics_log(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from tests.test_lyrics_pipeline import FakeAligner
    from tests.test_song_library import make_song

    log_dir = tmp_path / "logs"
    monkeypatch.setattr(paths, "align_log_dir", lambda: log_dir)
    source = _song(tmp_path)
    lyric = tmp_path / "input.txt"
    lyric.write_text("다\n라", encoding="utf-8")
    separator, pitch, aligner = FakeSeparator(), FakePitch(), FakeAligner()
    pipeline.make(
        source,
        tmp_path / "out.mp3",
        0,
        make_options(
            separator_factory=separator.factory,
            lyrics=lyric,
            lyrics_lang="ko",
            video_output=tmp_path / "out.mp4",
            aligner_factory=aligner.factory,
            video_renderer=lambda *_args: None,
        ),
        models_root=tmp_path / "models",
        cache_root=tmp_path / "cache",
    )
    lib = make_library(tmp_path)
    song = lib.create(source)
    lib.save_editor(song.id, "가\n나", "ko", [[], []], ruby=False, format="lines")
    make_song(lib, song.id, separator, pitch, aligner)
    before = lib.detail(lib.read(song.id))
    old = before["last_alignment_log"]
    assert old and Path(old).is_file()
    before_logs = set(log_dir.glob("align-*.log"))
    lib.save_editor(song.id, "다\n라", "ko", [[], []], ruby=False, format="lines")
    result = make_song(lib, song.id, separator, pitch, aligner)
    detail = lib.detail(lib.read(song.id))
    assert result["cache_hit"]["alignment"] is True
    assert detail["status"]["alignment"] == "ready"
    assert detail["last_alignment_result"] == "success" and detail["last_alignment_log"] is None
    assert _issues(lib, song.id)["log_path"] is None
    assert set(log_dir.glob("align-*.log")) == before_logs and Path(old).is_file()
