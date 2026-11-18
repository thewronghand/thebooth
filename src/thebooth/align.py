"""분리된 보컬에 사용자가 제공한 가사를 강제 정렬한다."""

import sys
import warnings
from collections.abc import Callable
from contextlib import redirect_stdout
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import numpy.typing as npt
from scipy.signal import resample_poly

from thebooth import models
from thebooth.audio import SAMPLE_RATE, Audio
from thebooth.progress import NullProgress, Progress

MODEL_ID = "whisper-large-v3"
ALIGNMENT_CACHE_VERSION = 2  # 이전 캐시에는 중단·실패 경고 기록이 없어 재사용하지 않는다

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
Aligner = Callable[[Audio, list[str], str], Alignment]


def validate_alignment(alignment: Alignment) -> None:
    words = [word for line in alignment for word in line]
    # 20ms 경계가 부동소수점 오차로 짧다고 판정되지 않도록 한다.
    short = sum(word.end - word.start < 0.02 - 1e-9 for word in words)
    if not words or short * 10 > len(words):
        raise ValueError(
            f"가사 정렬 실패: 20ms 미만 단어 {short}/{len(words)}개. "
            "가사 파일이 노래와 맞는지 확인하세요."
        )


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


def aligner_for(
    models_root: Path, *, progress: Progress | None = None, checkpoint: Path | None = None
) -> tuple[Aligner, str]:
    reporter = progress if progress is not None else NullProgress()
    reporter.check_cancelled()
    if checkpoint is None:
        checkpoint = require_ready(models_root)
    import stable_whisper
    import torch
    import whisper

    device = "cuda" if torch.cuda.is_available() else "cpu"
    try:
        with redirect_stdout(sys.stderr):
            model = stable_whisper.load_model(str(checkpoint), device=device)
        # 경로 로드는 모델별 정렬 헤드를 생략하므로 별도로 복원한다.
        model.set_alignment_heads(whisper._ALIGNMENT_HEADS["large-v3"])
        model = model.to(device)
    except Exception as e:
        raise ValueError(
            f"모델 파일을 읽지 못했습니다({type(e).__name__}). 모델 폴더를 지우고 "
            f"`thebooth models pull {MODEL_ID}`로 다시 받으세요."
        ) from None

    def run(vocals: Audio, lines: list[str], language: str) -> Alignment:
        # 일부 stable-ts 경고는 단어를 포함할 수 있으므로 콘솔에 출력하지 않는다.
        reporter.check_cancelled()
        try:
            with warnings.catch_warnings(record=True) as caught, redirect_stdout(sys.stderr):
                warnings.simplefilter("always")
                result = model.align(
                    _mono16(vocals),
                    "\n".join(lines),
                    language=language,
                    original_split=True,
                    verbose=False,
                )
        except Exception as e:
            raise ValueError(f"가사 강제 정렬에 실패했습니다 ({type(e).__name__}).") from None
        aborted = sum("aborted" in str(w.message).lower() for w in caught)
        failed = sum("failed to align" in str(w.message).lower() for w in caught)
        other = sum(
            "aborted" not in str(w.message).lower()
            and "failed to align" not in str(w.message).lower()
            for w in caught
        )
        if caught:
            reporter.message(
                f"가사 정렬 경고 {len(caught)}건 (중단 {aborted}, 실패 {failed}, 기타 {other})"
            )
        if aborted or failed:
            raise ValueError(
                f"가사 정렬 실패: 경고 {len(caught)}건 (중단 {aborted}, 실패 {failed}). "
                "가사 파일이 노래와 맞는지 확인하세요."
            )
        if result is None or len(result.segments) != len(lines):
            actual = 0 if result is None else len(result.segments)
            raise ValueError(f"정렬 결과 줄 수가 다릅니다: {actual}/{len(lines)}")
        aligned = [
            [
                Word(w.word, float(w.start), float(w.end), float(w.probability or 0))
                for w in seg.words
            ]
            for seg in result.segments
        ]
        validate_alignment(aligned)
        return aligned

    return run, device
