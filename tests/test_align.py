import base64
import gzip
import re
import sys
import types
import warnings
from collections.abc import Callable
from pathlib import Path
from typing import Protocol, cast

import numpy as np
import pytest
import torch

from tests.test_export_progress import Recorder
from thebooth import align, audio, lyric_alignment, models, paths
from thebooth.lyric_alignment import LyricLines
from thebooth.progress import JobCancelled, NullProgress


class _Dimensions(Protocol):
    n_text_layer: int
    n_text_head: int


class _WhisperModel(Protocol):
    dims: _Dimensions
    alignment_heads: torch.Tensor


def test_alignment_loads_explicit_path_and_uses_cpu(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    checkpoint = tmp_path / "large-v3.pt"
    captured: dict[str, object] = {}
    word = types.SimpleNamespace(word="そら", start=1.0, end=1.5, probability=0.8)
    result = types.SimpleNamespace(segments=[types.SimpleNamespace(words=[word])])

    class Model:
        def modules(self) -> list[torch.nn.Module]:
            return []

        def set_alignment_heads(self, heads: bytes) -> None:
            captured["heads"] = heads

        def to(self, device: str) -> "Model":
            captured["moved_to"] = device
            return self

        def align(self, waveform: np.ndarray, text: str, **options: object) -> object:
            captured.update(waveform=waveform, text=text, options=options)
            warnings.warn("そら", stacklevel=1)
            return result

    def load_model(path: str, *, device: str) -> Model:
        captured.update(path=path, device=device)
        return Model()

    module = types.ModuleType("stable_whisper")
    module.load_model = load_model  # type: ignore[attr-defined]
    whisper = types.ModuleType("whisper")
    whisper._ALIGNMENT_HEADS = {"large-v3": b"v3-heads"}  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "stable_whisper", module)
    monkeypatch.setitem(sys.modules, "whisper", whisper)
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    monkeypatch.setattr(align, "require_ready", lambda _root: checkpoint)
    run, device = align.aligner_for(tmp_path)
    mono = np.full(16000, 0.5, dtype=np.float32)
    aligned = run(mono, ["そら"], "ja")
    assert device == "cpu" and captured["path"] == str(checkpoint)
    assert captured["heads"] == b"v3-heads" and captured["moved_to"] == "cpu"
    assert aligned == [[align.Word("そら", 1, 1.5, 0.8)]]
    assert captured["text"] == "そら"
    options = cast(dict[str, object], captured["options"])
    assert callable(options.pop("progress_callback"))
    assert options == {"language": "ja", "original_split": True, "verbose": False}
    waveform = captured["waveform"]
    assert waveform is mono
    assert "そら" not in capsys.readouterr().err


def test_alignment_result_line_count(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    class Model:
        def modules(self) -> list[torch.nn.Module]:
            return []

        def set_alignment_heads(self, _heads: bytes) -> None:
            pass

        def to(self, _device: str) -> "Model":
            return self

        def align(self, *_args: object, **_kwargs: object) -> object:
            return types.SimpleNamespace(segments=[])

    module = types.ModuleType("stable_whisper")
    module.load_model = lambda *_args, **_kwargs: Model()  # type: ignore[attr-defined]
    whisper = types.ModuleType("whisper")
    whisper._ALIGNMENT_HEADS = {"large-v3": b"v3-heads"}  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "stable_whisper", module)
    monkeypatch.setitem(sys.modules, "whisper", whisper)
    monkeypatch.setattr(align, "require_ready", lambda _root: tmp_path / "model.pt")
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    run, _ = align.aligner_for(tmp_path)
    with pytest.raises(ValueError, match="줄 수"):
        run(np.zeros(16000, dtype=np.float32), ["そら"], "ja")


def test_alignment_none_with_failure_warning_remains_failure(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    class Model:
        def modules(self) -> list[torch.nn.Module]:
            return []

        def set_alignment_heads(self, _heads: bytes) -> None:
            pass

        def to(self, _device: str) -> "Model":
            return self

        def align(self, *_args: object, **_kwargs: object) -> None:
            warnings.warn("Failed to align text. secret-word", stacklevel=1)
            return None

    stable = types.ModuleType("stable_whisper")
    stable.load_model = lambda *_args, **_kwargs: Model()  # type: ignore[attr-defined]
    whisper = types.ModuleType("whisper")
    whisper._ALIGNMENT_HEADS = {"large-v3": b"heads"}  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "stable_whisper", stable)
    monkeypatch.setitem(sys.modules, "whisper", whisper)
    monkeypatch.setattr(align, "require_ready", lambda _root: tmp_path / "model.pt")
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    run, _ = align.aligner_for(tmp_path)
    with pytest.raises(ValueError, match="줄 수") as exc:
        lyric_alignment._run_aligner(
            run,
            np.zeros(16000, dtype=np.float32),
            ["そら"],
            "ja",
            align.warning_counts([]),
            NullProgress(),
        )
    assert "secret-word" not in str(exc.value) and "secret-word" not in capsys.readouterr().err


def _tone(seconds: float) -> np.ndarray:
    t = np.arange(int(seconds * audio.SAMPLE_RATE)) / audio.SAMPLE_RATE
    wave = (0.5 * np.sin(2 * np.pi * 220 * t)).astype(np.float32)
    return np.stack((wave, wave))


def test_mono16_lowers_loud_peak() -> None:
    mono = align._mono16(np.full((2, audio.SAMPLE_RATE), 1.5, dtype=np.float32))
    assert mono.shape == (16000,) and np.abs(mono).max() == pytest.approx(0.9, abs=1e-5)


def _silence(seconds: float) -> np.ndarray:
    return np.zeros((2, int(seconds * audio.SAMPLE_RATE)), dtype=np.float32)


def test_trailing_silence_is_trimmed_but_leading_and_middle_kept() -> None:
    # 전주 4초 + 소리 3초 + 간주 10초 + 소리 3초 + 후주 20초
    vocals = np.concatenate((_silence(4), _tone(3), _silence(10), _tone(3), _silence(20)), axis=1)
    mono = align._mono16(vocals)
    # 마지막 소리(20초 지점) 뒤로 여유 1초만 남는다. 앞·중간 무음은 그대로라 시각이 밀리지 않는다.
    assert len(mono) == 21 * 16000
    assert np.abs(mono[: 4 * 16000 - 800]).max() < 1e-4
    assert np.abs(mono[7 * 16000 + 800 : 17 * 16000 - 800]).max() < 1e-4
    assert np.abs(mono[17 * 16000 + 800 : 20 * 16000 - 800]).max() > 0.4


def test_trailing_silence_trim_leaves_short_or_silent_audio_alone() -> None:
    assert len(align._mono16(_tone(3))) == 3 * 16000
    assert len(align._mono16(_silence(5))) == 5 * 16000
    assert len(align._mono16(np.zeros((2, 441), dtype=np.float32))) == 160
    # 끝 무음이 여유(1초)보다 짧으면 자르지 않는다
    assert len(align._mono16(np.concatenate((_tone(3), _silence(0.5)), axis=1))) == 56000


@pytest.mark.slow
def test_real_whisper_loads_from_manifest_path(monkeypatch: pytest.MonkeyPatch) -> None:
    if not models.is_installed(models.get_spec(align.MODEL_ID), paths.models_dir()):
        pytest.skip("whisper-large-v3 미설치 — `thebooth models pull whisper-large-v3`")
    checkpoint = align.require_ready(paths.models_dir())
    assert (
        checkpoint
        == models.model_path(models.get_spec(align.MODEL_ID), paths.models_dir()) / "large-v3.pt"
    )
    import stable_whisper
    import whisper

    original_load = stable_whisper.load_model
    loaded: list[object] = []

    def capture(*args: object, **kwargs: object) -> object:
        model = original_load(*args, **kwargs)
        loaded.append(model)
        return model

    monkeypatch.setattr(stable_whisper, "load_model", capture)
    extractor, device = align.aligner_for(paths.models_dir())
    assert callable(extractor) and device in ("cpu", "cuda")
    assert len(loaded) == 1
    model = cast(_WhisperModel, loaded[0])
    dimensions = model.dims
    heads = model.alignment_heads.to_dense().cpu().numpy()
    expected = np.frombuffer(
        gzip.decompress(base64.b85decode(whisper._ALIGNMENT_HEADS["large-v3"])), dtype=bool
    ).reshape(dimensions.n_text_layer, dimensions.n_text_head)
    np.testing.assert_array_equal(heads, expected)


def _fake_model(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    words: list[tuple[str, float, float]],
    messages: list[str],
) -> align.Aligner:
    class Model:
        def modules(self) -> list[torch.nn.Module]:
            return []

        def set_alignment_heads(self, _heads: bytes) -> None:
            pass

        def to(self, _device: str) -> "Model":
            return self

        def align(self, *_args: object, **_kwargs: object) -> object:
            for message in messages:
                warnings.warn(message, stacklevel=1)
            items = [
                types.SimpleNamespace(word=text, start=start, end=end, probability=0.8)
                for text, start, end in words
            ]
            return types.SimpleNamespace(segments=[types.SimpleNamespace(words=items)])

    stable = types.ModuleType("stable_whisper")
    stable.load_model = lambda *_args, **_kwargs: Model()  # type: ignore[attr-defined]
    whisper = types.ModuleType("whisper")
    whisper._ALIGNMENT_HEADS = {"large-v3": b"heads"}  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "stable_whisper", stable)
    monkeypatch.setitem(sys.modules, "whisper", whisper)
    monkeypatch.setattr(align, "require_ready", lambda _root: tmp_path / "model.pt")
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    return align.aligner_for(tmp_path)[0]


class CancelAfter(Recorder):
    """취소를 `checks`번 확인한 뒤 취소된 작업."""

    def __init__(self, checks: int) -> None:
        super().__init__()
        self.checks = checks

    def check_cancelled(self) -> None:
        self.checks -= 1
        if self.checks < 0:
            raise JobCancelled


def _layered_model(
    monkeypatch: pytest.MonkeyPatch, positions: list[tuple[float, float]], ran: list[float]
) -> None:
    """창마다 계층 두 개를 계산하고 진행을 알리는 가짜 모델."""

    class Model:
        layers = torch.nn.Sequential(torch.nn.Linear(1, 1), torch.nn.Linear(1, 1))

        def modules(self) -> list[torch.nn.Module]:
            return list(self.layers)

        def set_alignment_heads(self, _heads: bytes) -> None:
            pass

        def to(self, _device: str) -> "Model":
            return self

        def align(
            self, *_args: object, progress_callback: Callable[[float, float], None], **_o: object
        ) -> object:
            for done, total in positions:
                self.layers(torch.zeros(1))
                ran.append(done)
                progress_callback(done, total)
            word = types.SimpleNamespace(word="가", start=0.1, end=0.5, probability=0.9)
            return types.SimpleNamespace(segments=[types.SimpleNamespace(words=[word])])

    stable = types.ModuleType("stable_whisper")
    stable.load_model = lambda *_args, **_kwargs: Model()  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "stable_whisper", stable)
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)


def test_alignment_reports_progress(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    _layered_model(monkeypatch, [(60.0, 240.0), (239.9, 240.0), (240.0, 240.0), (0.0, 0.0)], [])
    progress = Recorder()
    run, _ = align.aligner_for(tmp_path, progress=progress, checkpoint=tmp_path / "model.pt")
    run(np.zeros(160, dtype=np.float32), ["가"], "ko")
    assert progress.stages == [("align", 100)]
    assert progress.advances == [25, 99, 100]


@pytest.mark.parametrize(("checks", "finished"), [(2, 0), (3, 0), (4, 1)])
def test_alignment_stops_inside_a_window(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, checks: int, finished: int
) -> None:
    ran: list[float] = []
    _layered_model(monkeypatch, [(1.0, 2.0), (2.0, 2.0)], ran)
    progress = CancelAfter(checks)
    run, _ = align.aligner_for(tmp_path, progress=progress, checkpoint=tmp_path / "model.pt")
    with pytest.raises(JobCancelled):
        run(np.zeros(160, dtype=np.float32), ["가"], "ko")
    assert len(ran) == finished


def test_slow_median_notice_is_not_counted() -> None:
    def noisy(*_args: object) -> align.Alignment:
        for _ in range(3):
            warnings.warn(
                "Failed to launch Triton kernels, likely due to missing CUDA toolkit; "
                "falling back to a slower median kernel implementation...",
                stacklevel=1,
            )
        return []

    counts = align.warning_counts([])
    progress = Recorder()
    sound = np.zeros(160, dtype=np.float32)
    lyric_alignment._run_aligner(noisy, sound, ["가"], "ko", counts, progress)
    assert not any(counts.values()) and progress.messages == []


@pytest.mark.parametrize("kind", ["Alignment aborted", "Failed to align text"])
def test_warning_with_result_is_counted_without_leaking_text(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str], kind: str
) -> None:
    run = _fake_model(monkeypatch, tmp_path, [("あ", 1, 2)], [kind + " secret", kind + " secret"])
    counts = align.warning_counts([])
    progress = Recorder()
    sound = np.zeros(160, dtype=np.float32)
    aligned = lyric_alignment._run_aligner(run, sound, ["あ"], "ja", counts, progress)
    assert aligned == [[align.Word("あ", 1, 2, 0.8)]]
    assert "secret" not in capsys.readouterr().err
    assert sum(counts.values()) == 2
    (message,) = progress.messages
    assert message.startswith("가사 정렬 경고 2건") and "secret" not in message


def test_warning_before_a_failure_is_counted_but_not_announced() -> None:
    def broken(*_args: object) -> align.Alignment:
        warnings.warn("Alignment aborted secret", stacklevel=1)
        raise ValueError("가사 강제 정렬에 실패했습니다.")

    counts = align.warning_counts([])
    progress = Recorder()
    with pytest.raises(ValueError, match="강제 정렬"):
        lyric_alignment._run_aligner(
            broken, np.zeros(160, dtype=np.float32), ["あ"], "ja", counts, progress
        )
    assert counts["aborted"] == 1 and progress.messages == []


def test_short_word_threshold_and_boundary(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    from thebooth import lyrics

    lyric = tmp_path / "lyrics.txt"
    samples = [("あ", float(i), float(i) + (0.01 if i == 0 else 0.02)) for i in range(10)]
    lyric.write_text("あ" * 10, encoding="utf-8")
    lines, units = lyrics.load(lyric)
    run = _fake_model(monkeypatch, tmp_path, samples, [])
    result, _ = lyric_alignment.align_lyrics(
        np.zeros((2, 441), dtype=np.float32),
        LyricLines(lines, units, "ja"),
        tmp_path,
        NullProgress(),
        lambda: (run, "fake"),
    )
    assert len(result[0]) == 10
    lyric.write_text("あ" * 5, encoding="utf-8")
    lines, units = lyrics.load(lyric)
    run = _fake_model(monkeypatch, tmp_path, samples[:5], [])
    with pytest.raises(ValueError, match="20ms 미만 단어 1/5개.*가사 파일이 노래와 맞는지 확인"):
        lyric_alignment.align_lyrics(
            np.zeros((2, 441), dtype=np.float32),
            LyricLines(lines, units, "ja"),
            tmp_path,
            NullProgress(),
            lambda: (run, "fake"),
        )


def test_pipeline_prepares_mono_once_for_real_aligner(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from thebooth import lyrics

    _fake_model(monkeypatch, tmp_path, [("가", 0.1, 0.2)], [])
    path = tmp_path / "lyrics.txt"
    path.write_text("가", encoding="utf-8")
    lines, units = lyrics.load(path)
    original = align._mono16
    calls = 0

    def mono(vocals: audio.Audio) -> np.ndarray:
        nonlocal calls
        calls += 1
        return original(vocals)

    monkeypatch.setattr(align, "_mono16", mono)
    lyric_alignment.align_lyrics(
        np.ones((2, 44100), dtype=np.float32),
        LyricLines(lines, units, "ko"),
        tmp_path,
        NullProgress(),
    )
    assert calls == 1


def test_alignment_exception_includes_class_but_not_message(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    import traceback

    class Model:
        def modules(self) -> list[torch.nn.Module]:
            return []

        def set_alignment_heads(self, _heads: bytes) -> None:
            pass

        def to(self, _device: str) -> "Model":
            return self

        def align(self, *_args: object, **_kwargs: object) -> object:
            raise RuntimeError("private invented text")

    stable = types.ModuleType("stable_whisper")
    stable.load_model = lambda *_args, **_kwargs: Model()  # type: ignore[attr-defined]
    whisper = types.ModuleType("whisper")
    whisper._ALIGNMENT_HEADS = {"large-v3": b"heads"}  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "stable_whisper", stable)
    monkeypatch.setitem(sys.modules, "whisper", whisper)
    monkeypatch.setattr(align, "require_ready", lambda _root: tmp_path / "model.pt")
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    run, _ = align.aligner_for(tmp_path)
    with pytest.raises(ValueError, match="RuntimeError") as error:
        run(np.zeros(160, dtype=np.float32), ["そら"], "ja")
    assert "private invented text" not in str(error.value)
    assert "private invented text" not in "".join(traceback.format_exception(error.value))
    from thebooth import lyrics

    lyric = tmp_path / "lyrics.txt"
    lyric.write_text("そら", encoding="utf-8")
    lines, units = lyrics.load(lyric)
    with pytest.raises(ValueError, match="RuntimeError") as pipeline_error:
        lyric_alignment.align_lyrics(
            np.zeros((2, 441), dtype=np.float32),
            LyricLines(lines, units, "ja"),
            tmp_path,
            NullProgress(),
            lambda: (run, "fake"),
        )
    assert str(pipeline_error.value) == "가사 강제 정렬에 실패했습니다 (RuntimeError)."
    assert "부르지 않는 줄" not in str(pipeline_error.value)


def test_corrupt_checkpoint_reports_repull(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    checkpoint = tmp_path / "large-v3.pt"
    checkpoint.write_bytes(b"invalid checkpoint")
    monkeypatch.setattr(align, "require_ready", lambda _root: checkpoint)
    with pytest.raises(ValueError) as error:
        align.aligner_for(tmp_path)
    message = str(error.value)
    assert "모델 파일을 읽지 못했습니다(" in message
    assert re.search(r"모델 파일을 읽지 못했습니다\([A-Za-z_][A-Za-z0-9_]*\)", message)
    assert "모델 폴더를 지우고 `thebooth models pull whisper-large-v3`로 다시 받으세요" in message
    assert "invalid checkpoint" not in message


@pytest.mark.parametrize("stage", ["set_alignment_heads", "to"])
def test_model_initialization_errors_are_sanitized(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, stage: str
) -> None:
    import traceback

    class Model:
        def modules(self) -> list[torch.nn.Module]:
            return []

        def set_alignment_heads(self, _heads: bytes) -> None:
            if stage == "set_alignment_heads":
                raise RuntimeError("private invented text")

        def to(self, _device: str) -> "Model":
            if stage == "to":
                raise RuntimeError("private invented text")
            return self

    stable = types.ModuleType("stable_whisper")
    stable.load_model = lambda *_args, **_kwargs: Model()  # type: ignore[attr-defined]
    whisper = types.ModuleType("whisper")
    whisper._ALIGNMENT_HEADS = {"large-v3": b"heads"}  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "stable_whisper", stable)
    monkeypatch.setitem(sys.modules, "whisper", whisper)
    monkeypatch.setattr(align, "require_ready", lambda _root: tmp_path / "model.pt")
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    with pytest.raises(ValueError) as error:
        align.aligner_for(tmp_path)
    message = str(error.value)
    assert "모델 파일을 읽지 못했습니다(RuntimeError)" in message
    assert "thebooth models pull whisper-large-v3" in message
    assert "\n" not in message and "private invented text" not in message
    assert "private invented text" not in "".join(traceback.format_exception(error.value))
