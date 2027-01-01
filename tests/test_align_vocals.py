"""카라오케 모델 곡의 정렬이 크게 어긋났을 때 다른 보컬로 다시 정렬하는지 검증한다."""

import json
import weakref
from dataclasses import replace
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tests.test_export_progress import Recorder
from tests.test_guide_pipeline import FakePitch
from tests.test_pipeline import FakeSeparator, _song
from tests.test_song_library import make_library
from thebooth import (
    align,
    alignment_report,
    audio,
    cache,
    lyric_alignment,
    pipeline,
    song_make,
    song_status,
)
from thebooth.make_options import Separator
from thebooth.progress import JobCancelled, Progress
from thebooth.song_make import ALIGN_VOCALS_MODEL, KARAOKE_MODEL
from thebooth.stems import Stems

LINES = ["가", "나", "다", "라"]


@pytest.fixture(autouse=True)
def without_restarts(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(lyric_alignment, "MAX_RESTARTS", 0)


def rows(texts: list[str], good: int) -> align.Alignment:
    """앞의 good줄만 맞고 나머지는 한 시각에 뭉개진 결과."""
    return [
        [align.Word(text, i * 0.2, i * 0.2 + 0.2 if i < good else i * 0.2, 0.9)]
        for i, text in enumerate(texts)
    ]


class Run:
    def __init__(
        self, tmp_path: Path, model_id: str, results: list[align.Alignment | Exception]
    ) -> None:
        self.lib = make_library(tmp_path)
        self.song_id = self.lib.create(_song(tmp_path), "곡").id
        self.lib.save_editor(
            self.song_id, "\n".join(LINES), "ko", [[]] * 4, ruby=False, format="lines"
        )
        song = self.lib.read(self.song_id)
        song.make_settings.model_id = model_id
        self.lib.save(song)
        self.results = results
        self.sounds: list[align.Mono16] = []
        self.separator = FakeSeparator()

    def aligner(self) -> tuple[align.Aligner, str]:
        def run(mono: align.Mono16, texts: list[str], _language: str) -> align.Alignment:
            self.sounds.append(mono)
            result = self.results[len(self.sounds) - 1]
            if isinstance(result, Exception):
                raise result
            return result

        return run, "fake"

    def make(self, separator: Any = None, progress: Progress | None = None) -> dict[str, Any]:
        sep, pitch = separator or self.separator.factory, FakePitch()
        prepared = self.lib.prepare_make(
            self.song_id,
            separator_factory=sep,
            pitch_factory=pitch.factory,
            aligner_factory=self.aligner,
        )
        self.lib.make(
            self.song_id,
            prepared,
            progress=progress,
            separator_factory=sep,
            pitch_factory=pitch.factory,
            aligner_factory=self.aligner,
        )
        stored = json.loads(
            (self.lib.folder(self.song_id) / "alignment.json").read_text(encoding="utf-8")
        )
        return stored  # type: ignore[no-any-return]


def test_karaoke_song_uses_other_vocals_only_for_alignment(tmp_path: Path) -> None:
    run = Run(tmp_path, KARAOKE_MODEL, [rows(LINES, 1), rows(LINES, 4)])
    calls = 0

    def factory() -> tuple[Separator, str]:
        nonlocal calls
        calls += 1
        level = 0.5 if calls == 1 else 0.25

        def separate(mix: audio.Audio) -> Stems:
            part = (mix * level).astype(np.float32)
            return Stems(vocals=part, accompaniment=part)

        return separate, "fake"

    stored = run.make(factory)
    assert calls == 2 and len(run.sounds) == 2
    np.testing.assert_allclose(run.sounds[1], run.sounds[0] / 2, atol=1e-5)
    assert stored["report"]["result"] == "success"
    # 곡의 보컬은 카라오케 모델 결과 그대로다.
    vocals = np.load(run.lib.folder(run.song_id) / "stems" / "vocals.npy")
    mix = run.lib.load_source_audio(run.lib.read(run.song_id))
    np.testing.assert_allclose(vocals, mix * 0.5, atol=1e-6)
    assert run.lib.status(run.lib.read(run.song_id))["alignment"] == "ready"


def test_progress_is_cleared_before_other_vocals_are_separated(tmp_path: Path) -> None:
    class Calls(Recorder):
        def message(self, text: str) -> None:
            if text.startswith("가사가 크게 어긋나"):
                before.append(self.stages[-2:])

    before: list[list[tuple[str, int | None]]] = []
    Run(tmp_path, KARAOKE_MODEL, [rows(LINES, 1), rows(LINES, 4)]).make(progress=Calls())
    assert before == [[("align", None), ("align", None)]]


@pytest.mark.parametrize(
    ("model_id", "good"),
    [
        ("htdemucs", 1),
        ("melband-roformer-karaoke", 4),
        ("melband-roformer-karaoke", 3),  # 몇 줄만 실패하면 다시 하지 않는다
    ],
)
def test_other_vocals_are_not_used(tmp_path: Path, model_id: str, good: int) -> None:
    run = Run(tmp_path, model_id, [rows(LINES, good)])
    run.make()
    assert run.separator.calls == 1 and len(run.sounds) == 1


@pytest.mark.parametrize("second", [rows(LINES, 1), ValueError("실패")])
def test_first_result_is_kept_when_retry_is_not_better(
    tmp_path: Path, second: align.Alignment | Exception
) -> None:
    run = Run(tmp_path, KARAOKE_MODEL, [rows(LINES, 1), second])
    stored = run.make()
    assert len(run.sounds) == 2
    assert stored["report"]["failed_blocks"] == [2, 3, 4]


def test_cancel_during_retry_stops_the_job(tmp_path: Path) -> None:
    run = Run(tmp_path, KARAOKE_MODEL, [rows(LINES, 1), JobCancelled()])
    with pytest.raises(JobCancelled):
        run.make()
    assert not (run.lib.folder(run.song_id) / "alignment.json").exists()


def test_failed_first_alignment_is_replaced_and_its_aligner_released(tmp_path: Path) -> None:
    run = Run(tmp_path, KARAOKE_MODEL, [])
    results = [rows(LINES, 0), rows(LINES, 4)]
    used: list[weakref.ref[Any]] = []

    def aligner() -> tuple[align.Aligner, str]:
        class Model:
            pass

        model = Model()
        used.append(weakref.ref(model))

        def align_once(_m: align.Mono16, _t: list[str], _l: str) -> align.Alignment:
            assert model is not None
            return results[len(used) - 1]

        # 실제 정렬기처럼 자신을 참조해 수거가 돌아야 풀린다.
        setattr(align_once, "itself", align_once)  # noqa: B010
        return align_once, "fake"

    def separator() -> tuple[Separator, str]:
        assert all(ref() is None for ref in used)
        return run.separator.factory()

    run.aligner = aligner  # type: ignore[method-assign]
    assert run.make(separator)["report"]["result"] == "success"
    assert len(used) == 2


def test_saved_separation_of_the_other_model_is_reused(tmp_path: Path) -> None:
    run = Run(tmp_path, KARAOKE_MODEL, [rows(LINES, 1), rows(LINES, 4)])
    song = run.lib.read(run.song_id)
    mix = run.lib.load_source_audio(song)
    part = (mix * 0.25).astype(np.float32)
    cache.save(
        run.lib.cache_root,
        song_status.separation_input_sha(song),
        pipeline._cache_key(ALIGN_VOCALS_MODEL),
        Stems(vocals=part, accompaniment=part),
    )
    assert run.make()["report"]["result"] == "success"
    assert run.separator.calls == 1
    np.testing.assert_allclose(run.sounds[1], run.sounds[0] / 2, atol=1e-5)


def test_both_alignments_failing_reports_the_first_failure(tmp_path: Path) -> None:
    run = Run(tmp_path, KARAOKE_MODEL, [rows(LINES, 0), rows(LINES, 0)])
    with pytest.raises(alignment_report.AlignmentFailed) as caught:
        run.make()
    assert len(run.sounds) == 2
    log = run.lib.detail(run.lib.read(run.song_id))["last_alignment_log"]
    assert log is not None and log == caught.value.report.log_path


def test_cancel_after_failed_first_alignment(tmp_path: Path) -> None:
    run = Run(tmp_path, KARAOKE_MODEL, [rows(LINES, 0), JobCancelled()])
    with pytest.raises(JobCancelled):
        run.make()


def test_missing_model_keeps_first_result(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    run = Run(tmp_path, KARAOKE_MODEL, [rows(LINES, 1)])
    align_once = song_make._align

    def without_separator(work: song_make._Work, *sounds: Any) -> Any:
        factories = replace(work.factories, separator=None)
        return align_once(replace(work, factories=factories), *sounds)

    monkeypatch.setattr(song_make, "_align", without_separator)
    assert run.make()["report"]["failed_blocks"] == [2, 3, 4]
    assert run.separator.calls == 1 and len(run.sounds) == 1
