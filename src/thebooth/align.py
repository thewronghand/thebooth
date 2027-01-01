"""분리된 보컬에 사용자가 제공한 가사를 강제 정렬한다."""

import sys
from collections.abc import Callable
from contextlib import redirect_stdout
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import numpy as np
import numpy.typing as npt
from scipy.signal import resample_poly

from thebooth import gpu_failure, models
from thebooth.audio import SAMPLE_RATE, Audio
from thebooth.progress import JobCancelled, NullProgress, Progress

MODEL_ID = "whisper-large-v3"
ALIGNMENT_CACHE_VERSION = 2  # 성공 결과의 표현과 정렬값은 변하지 않는다

# 끝 무음 판정: 0.5초 창의 RMS가 가장 큰 창보다 40dB 넘게 작으면 무음으로 본다 (16kHz 기준)
_SILENCE_WINDOW = 8000
_SILENCE_RATIO = 0.01
_TAIL_MARGIN = 16000  # 마지막 소리 뒤에 남기는 여유 (1초)


@dataclass(frozen=True)
class Word:
    text: str
    start: float
    end: float
    probability: float


Alignment = list[list[Word]]
Mono16 = npt.NDArray[np.float32]  # 16kHz 모노
Aligner = Callable[[Mono16, list[str], str], Alignment]


class _WhisperWord(Protocol):
    word: str
    start: float
    end: float
    probability: float | None


class _WhisperSegment(Protocol):
    words: list[_WhisperWord]


class _WhisperResult(Protocol):
    segments: list[_WhisperSegment]


class _WhisperModel(Protocol):
    """stable-ts가 정렬 기능을 더한 whisper 모델."""

    def align(
        self,
        audio: Mono16,
        text: str,
        *,
        language: str,
        original_split: bool,
        verbose: bool,
        progress_callback: Callable[[float, float], None],
    ) -> _WhisperResult | None: ...


class AlignmentResultInvalid(ValueError):
    def __init__(self, actual: int, expected: int) -> None:
        self.actual = actual
        super().__init__(f"정렬 결과 줄 수가 다릅니다: {actual}/{expected}")


def require_ready(models_root: Path) -> Path:
    spec = models.require_installed(MODEL_ID, models_root)
    return models.model_path(spec, models_root) / spec.files[0].name


def _mono16(vocals: Audio) -> npt.NDArray[np.float32]:
    mono = np.asarray(resample_poly(vocals.mean(axis=0), 16000, SAMPLE_RATE), dtype=np.float32)
    peak = float(np.abs(mono).max(initial=0.0))
    if peak > 0.9:
        mono *= 0.9 / peak
    return _trim_trailing_silence(mono)


def _trim_trailing_silence(mono: npt.NDArray[np.float32]) -> npt.NDArray[np.float32]:
    """보컬이 끝난 뒤의 무음(후주)을 잘라낸다.

    남은 가사가 몇 줄 안 되는데 뒤가 길게 비어 있으면 stable-ts가 마지막 줄들을 포기한다.
    끝만 자르므로 시각 기준(곡 시작)은 그대로다. 전주·간주는 정렬기가 건너뛰므로 두지 않는다.
    """
    count = len(mono) // _SILENCE_WINDOW
    if count == 0:
        return mono
    windows = mono[: count * _SILENCE_WINDOW].reshape(count, _SILENCE_WINDOW)
    rms = np.sqrt(np.mean(np.square(windows, dtype=np.float64), axis=1))
    loud = np.nonzero(rms > rms.max() * _SILENCE_RATIO)[0]
    if len(loud) == 0:
        return mono
    return mono[: (int(loud[-1]) + 1) * _SILENCE_WINDOW + _TAIL_MARGIN]


def _load_model(checkpoint: Path, device: str, reporter: Progress) -> _WhisperModel:
    import stable_whisper
    import torch
    import whisper

    def stop_if_cancelled(*_call: object) -> None:
        reporter.check_cancelled()

    try:
        with redirect_stdout(sys.stderr):
            model = stable_whisper.load_model(str(checkpoint), device="cpu")
        # 경로 로드는 모델별 정렬 헤드를 생략하므로 별도로 복원한다.
        model.set_alignment_heads(whisper._ALIGNMENT_HEADS["large-v3"])
        for layer in model.modules():
            # CPU에서는 한 창이 수십 초 걸릴 수 있어 창 사이가 아니라 계층마다 취소를 확인한다.
            layer.register_forward_pre_hook(stop_if_cancelled)
            # 모델 파일이 16비트라 되돌려도 값은 같다. 계산은 whisper가 가중치를 입력에 맞춰
            # 32비트로 바꿔서 한다. LayerNorm과 임베딩은 그렇게 바꾸지 않아 32비트로 둔다.
            if device == "cuda" and isinstance(layer, (torch.nn.Linear, torch.nn.Conv1d)):
                layer.half()
        loaded: _WhisperModel = model.to(device)
        return loaded
    except Exception as e:
        if gpu_failure.is_gpu_error(e):
            raise
        raise ValueError(
            f"모델 파일을 읽지 못했습니다({type(e).__name__}). 모델 폴더를 지우고 "
            f"`thebooth models pull {MODEL_ID}`로 다시 받으세요."
        ) from None


def aligner_for(
    models_root: Path,
    *,
    progress: Progress | None = None,
    checkpoint: Path | None = None,
    device: str | None = None,
) -> tuple[Aligner, str]:
    reporter = progress if progress is not None else NullProgress()
    reporter.check_cancelled()
    if checkpoint is None:
        checkpoint = require_ready(models_root)
    if device is None:
        from thebooth.devices import select_device

        # 정렬은 mps를 쓰지 않는다.
        device = "cuda" if select_device() == "cuda" else "cpu"
    model = _load_model(checkpoint, device, reporter)

    def report(done: float, total: float) -> None:
        reporter.check_cancelled()
        if total > 0:
            reporter.advance(int(done * 100 / total))

    def run(mono16: Mono16, lines: list[str], language: str) -> Alignment:
        reporter.check_cancelled()
        reporter.stage("align", total=100)
        try:
            with redirect_stdout(sys.stderr):
                result = model.align(
                    mono16,
                    "\n".join(lines),
                    language=language,
                    original_split=True,
                    verbose=False,
                    progress_callback=report,
                )
        except JobCancelled:
            raise
        except Exception as e:
            if gpu_failure.is_gpu_error(e):
                raise
            raise ValueError(f"가사 강제 정렬에 실패했습니다 ({type(e).__name__}).") from None
        if result is None or len(result.segments) != len(lines):
            actual = 0 if result is None else len(result.segments)
            raise AlignmentResultInvalid(actual, len(lines))
        aligned = [
            [
                Word(w.word, float(w.start), float(w.end), float(w.probability or 0))
                for w in seg.words
            ]
            for seg in result.segments
        ]
        return aligned

    return run, device


def warning_counts(messages: list[str]) -> dict[str, int]:
    """경고 원문을 보관하지 않고 종류만 센다."""
    counts = {"aborted": 0, "last": 0, "segments": 0, "empty": 0, "other": 0}
    for message in messages:
        lower = message.lower()
        if "aborted" in lower:
            kind = "aborted"
        elif "failed to align the last" in lower:
            kind = "last"
        elif "segments failed to align" in lower:
            kind = "segments"
        elif "failed to align text" in lower:
            kind = "empty"
        else:
            kind = "other"
        counts[kind] += 1
    return counts
