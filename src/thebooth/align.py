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
    return mono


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
