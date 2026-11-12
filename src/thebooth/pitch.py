"""분리 보컬의 10ms 간격 음높이 추출. 모델은 실제 사용 시에만 로드한다."""

import sys
from collections.abc import Callable
from contextlib import redirect_stdout
from dataclasses import dataclass
from importlib.util import find_spec
from pathlib import Path
from typing import Literal

import numpy as np
import numpy.typing as npt
from scipy.signal import resample_poly

from thebooth import cache, models
from thebooth.audio import SAMPLE_RATE, Audio
from thebooth.progress import NullProgress, Progress

PitchName = Literal["fcpe", "rmvpe"]
F0_SAMPLE_RATE = 16000
F0_HOP = 160
HOP_SECONDS = F0_HOP / F0_SAMPLE_RATE
INPUT_PEAK = 0.9
# 노래 음역 밖 f0는 두 추출기 공통 후처리에서 무성으로 본다.
F0_MIN_HZ = 60.0
F0_MAX_HZ = 1200.0
# 이 파일의 추론 상수는 전부 extractor_key에 들어간다. 키에 없는 처리(음표화 등)를 바꾸면
# melody.MELODY_CACHE_VERSION을 올린다.
FCPE_THRESHOLD = 0.006
FCPE_DECODER_MODE = "local_argmax"
FCPE_INTERP_UV = False
RMVPE_THRESHOLD = 0.03
FCPE_SHA256 = "b9aeaeb673436eeda50ceafd632aa681aa63417e52eae4207503d180c9b10015"


@dataclass(frozen=True)
class F0Track:
    f0: npt.NDArray[np.float32]
    hop_seconds: float = HOP_SECONDS


PitchExtractor = Callable[[Audio], F0Track]


def _mask_range(f0: npt.NDArray[np.float32]) -> npt.NDArray[np.float32]:
    f0 = f0.copy()
    f0[(f0 < F0_MIN_HZ) | (f0 > F0_MAX_HZ)] = 0
    return f0


def extractor_key(name: PitchName) -> str:
    """가중치 sha256 + 추론 설정. 어느 쪽이 바뀌어도 음표 캐시가 갈린다."""
    common = (
        f"sr{SAMPLE_RATE}-{F0_SAMPLE_RATE}-hop{F0_HOP}-in{INPUT_PEAK}-f0{F0_MIN_HZ:g}-{F0_MAX_HZ:g}"
    )
    if name == "fcpe":
        return (
            f"fcpe-{FCPE_SHA256}-t{FCPE_THRESHOLD}-"
            f"decoder{FCPE_DECODER_MODE}-interp{FCPE_INTERP_UV}-{common}"
        )
    if name == "rmvpe":
        sha = models.get_spec("rmvpe").files[0].sha256
        return f"rmvpe-{sha}-t{RMVPE_THRESHOLD}-{common}"
    raise ValueError(f"지원하지 않는 음높이 추출기: {name}")


def _bundled_fcpe_path() -> Path:
    spec = find_spec("torchfcpe")
    if spec is None or spec.origin is None:
        raise ValueError("torchfcpe 패키지의 FCPE 가중치를 찾을 수 없습니다.")
    return Path(spec.origin).parent / "assets" / "fcpe_c_v001.pt"


def require_ready(name: PitchName, models_root: Path) -> Path:
    """모델을 로드하지 않고 가중치의 준비 상태와 명시 경로를 확인한다."""
    if name == "fcpe":
        checkpoint = _bundled_fcpe_path()
        try:
            actual_sha = cache.file_sha256(checkpoint)
        except OSError as e:
            raise ValueError(f"FCPE 동봉 가중치를 읽지 못했습니다: {checkpoint}") from e
        if actual_sha != FCPE_SHA256:
            raise ValueError(
                "FCPE 동봉 가중치의 sha256이 다릅니다. "
                f"torchfcpe 패키지 버전을 확인하세요 (기대 {FCPE_SHA256}, 실제 {actual_sha})."
            )
        return checkpoint
    if name == "rmvpe":
        spec = models.require_installed("rmvpe", models_root)
        return models.model_path(spec, models_root) / spec.files[0].name
    raise ValueError(f"지원하지 않는 음높이 추출기: {name}")


def _mono16(vocals: Audio) -> npt.NDArray[np.float32]:
    mono = vocals.mean(axis=0)
    resampled = np.asarray(resample_poly(mono, F0_SAMPLE_RATE, SAMPLE_RATE), dtype=np.float32)
    peak = float(np.abs(resampled).max(initial=0.0))
    if peak > INPUT_PEAK:
        resampled *= INPUT_PEAK / peak
    return resampled


def extractor_for(
    name: PitchName,
    models_root: Path,
    *,
    progress: Progress | None = None,
    checkpoint: Path | None = None,
) -> tuple[PitchExtractor, str]:
    """가중치를 검증하거나 설치를 확인한 뒤 추출 함수와 장치를 돌려준다."""
    reporter = progress if progress is not None else NullProgress()
    reporter.check_cancelled()
    if checkpoint is None:
        checkpoint = require_ready(name, models_root)
    if name == "fcpe":
        import torch
        import torchfcpe

        from thebooth.devices import select_device

        device = select_device()
        # 패키지가 로드 진행 정보를 stdout에 출력하므로 CLI 진행 표시와 같이 stderr로 보낸다.
        with redirect_stdout(sys.stderr):
            model = torchfcpe.spawn_infer_model_from_pt(str(checkpoint), device, bundled_model=True)

        def extract_fcpe(vocals: Audio) -> F0Track:
            reporter.check_cancelled()
            mono = _mono16(vocals)
            x = torch.from_numpy(mono)[None, :, None].to(device)
            with redirect_stdout(sys.stderr):
                f0 = model.infer(
                    x,
                    sr=F0_SAMPLE_RATE,
                    decoder_mode=FCPE_DECODER_MODE,
                    threshold=FCPE_THRESHOLD,
                    interp_uv=FCPE_INTERP_UV,
                    output_interp_target_length=len(mono) // F0_HOP + 1,
                )
            return F0Track(_mask_range(np.asarray(f0[0, :, 0].cpu().numpy(), dtype=np.float32)))

        return extract_fcpe, device

    if name == "rmvpe":
        from thebooth.devices import select_device
        from thebooth.rmvpe_model import RMVPE

        device = select_device()
        model = RMVPE(checkpoint, device)

        def extract_rmvpe(vocals: Audio) -> F0Track:
            reporter.check_cancelled()
            f0 = model.infer_from_audio(_mono16(vocals), thred=RMVPE_THRESHOLD)
            return F0Track(_mask_range(np.asarray(f0, dtype=np.float32)))

        return extract_rmvpe, device

    raise ValueError(f"지원하지 않는 음높이 추출기: {name}")
