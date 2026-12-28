"""Mel-Band RoFormer 보컬 분리.

모델 코드는 lucidrains `bs-roformer` 0.3.10 (MIT). 커뮤니티 체크포인트(Kim·becruily)는 이 버전과
state_dict 키가 정확히 맞는다 — 0.4 이후는 구조가 바뀌어 로드되지 않으므로 버전을 고정한다.
구간 나누기·겹쳐 더하기는 학습 쪽 추론 코드(ZFTurbo Music-Source-Separation-Training)와
같은 방식으로 직접 한다. audio-separator는 출력 시점·음량이 원곡과 어긋나고
자체 다운로드를 해서 쓰지 않는다.
"""

import pickle
from collections.abc import Callable
from pathlib import Path

import numpy as np
import numpy.typing as npt
import torch
import torch.nn.functional as F  # noqa: N812
from bs_roformer import MelBandRoformer

from thebooth.audio import Audio
from thebooth.models import RoformerConfig
from thebooth.progress import NullProgress, Progress
from thebooth.stems import Stems

# 입력 피크가 이보다 크면 줄여서 넣고 출력에서 되돌린다. 음압 높은 마스터는 +4dBFS까지 나오는데
# 모델은 ±1 안의 소리로 학습됐다. 청취 비교한 audio-separator 결과와 같은 조건(피크 0.9).
INPUT_PEAK = 0.9

# (처리한 구간 수, 전체 구간 수)
ChunkProgress = Callable[[int, int], None]


def load_model(config: RoformerConfig, checkpoint: Path, device: str) -> MelBandRoformer:
    hop = int(config["model"]["stft_hop_length"])
    if int(config["chunk_size"]) % hop:
        # 0.3.10은 출력 길이를 hop 배수로 자른다 — 나누어떨어져야 구간 길이와 출력 길이가 같다
        raise ValueError(f"chunk_size({config['chunk_size']})가 hop({hop})의 배수가 아닙니다")
    model = MelBandRoformer(**config["model"])
    try:
        state = torch.load(checkpoint, map_location="cpu", weights_only=True)
        model.load_state_dict(state)  # strict — 키가 하나라도 다르면 실패해야 한다
    except (RuntimeError, pickle.UnpicklingError, EOFError) as e:
        # 크기만 같은 손상 파일이거나 manifest 설정이 체크포인트와 안 맞는 경우
        raise ValueError(
            f"모델 파일을 읽지 못했습니다 ({checkpoint.name}): {e}. "
            f"모델 폴더를 지우고 `thebooth models pull`로 다시 받으세요."
        ) from e
    return model.eval().to(device)


def _window(chunk: int, step: int) -> torch.Tensor:
    """구간 양끝을 선형으로 줄이는 창. 겹치지 않으면(step ≥ chunk) 평평하게 — 0으로 나누지 않게."""
    window = torch.ones(chunk)
    if step >= chunk:
        return window
    fade = chunk // 10
    window[:fade] = torch.linspace(0, 1, fade)
    window[-fade:] = torch.linspace(1, 0, fade)
    return window


def demix(
    mix: Audio,
    model: MelBandRoformer,
    *,
    num_stems: int,
    chunk_size: int,
    num_overlap: int,
    device: str,
    on_chunk: ChunkProgress | None = None,
    progress: Progress | None = None,
) -> npt.NDArray[np.float32]:
    """`mix`(2, N)를 `chunk_size` 구간으로 잘라 추론하고 겹쳐 더한다. 결과 모양은 (스템 수, 2, N).

    구간은 `chunk_size // num_overlap`씩 밀린다 — 겹침이 클수록 경계가 매끄럽고 그만큼 느리다.
    """
    step = chunk_size // num_overlap
    border = chunk_size - step
    x = torch.from_numpy(mix)
    length = x.shape[1]
    # 앞뒤를 반사 패딩해 곡 처음·끝도 여러 구간이 겹쳐 덮게 한다
    padded = border > 0 and length > 2 * border
    if padded:
        x = F.pad(x[None], (border, border), mode="reflect")[0]
    total = x.shape[1]

    base_window = _window(chunk_size, step)
    fade = chunk_size // 10
    result = torch.zeros(num_stems, 2, total)
    weight = torch.zeros(total)
    starts = list(range(0, total, step))
    reporter = progress if progress is not None else NullProgress()
    reporter.stage("separate", len(starts))
    with torch.inference_mode():
        for done, start in enumerate(starts, 1):
            reporter.check_cancelled()
            part = x[:, start : start + chunk_size]
            n = part.shape[1]
            if n < chunk_size:
                mode = "reflect" if n > chunk_size // 2 + 1 else "constant"
                part = F.pad(part[None], (0, chunk_size - n), mode=mode)[0]
            out = model(part[None].to(device)).float().cpu()[0]
            if num_stems == 1:
                out = out[None]
            window = base_window.clone()
            if start == 0 and step < chunk_size:
                window[:fade] = 1  # 곡 맨 앞은 다른 구간이 덮지 않으므로 줄이지 않는다
            if start + chunk_size >= total and step < chunk_size:
                window[-fade:] = 1
            result[..., start : start + n] += out[..., :n] * window[:n]
            weight[start : start + n] += window[:n]
            reporter.advance(done)
            if done < len(starts):
                reporter.check_cancelled()
            if on_chunk:
                on_chunk(done, len(starts))

    estimated = result / weight.clamp(min=1e-8)
    if padded:
        estimated = estimated[..., border:-border]
    return np.ascontiguousarray(estimated.numpy(), dtype=np.float32)


def separate(
    mix: Audio,
    model: MelBandRoformer,
    config: RoformerConfig,
    device: str,
    on_chunk: ChunkProgress | None = None,
    *,
    progress: Progress | None = None,
) -> Stems:
    """보컬/반주로 나눈다. 스템이 보컬 하나뿐인 모델은 반주 = 원곡 − 보컬."""
    stems: list[str] = config["stems"]
    if "vocals" not in stems:
        raise ValueError(f"보컬 스템이 없는 모델: {stems}")

    peak = float(np.abs(mix).max(initial=0.0))
    scale = INPUT_PEAK / peak if peak > INPUT_PEAK else 1.0
    out = demix(
        (mix * scale).astype(np.float32),
        model,
        num_stems=len(stems),
        chunk_size=int(config["chunk_size"]),
        num_overlap=int(config["num_overlap"]),
        device=device,
        on_chunk=on_chunk,
        progress=progress,
    )
    out /= scale

    vocals = out[stems.index("vocals")]
    if "instrumental" in stems:
        accompaniment = out[stems.index("instrumental")]
    else:
        accompaniment = (mix - vocals).astype(np.float32)
    return Stems(
        vocals=np.ascontiguousarray(vocals), accompaniment=np.ascontiguousarray(accompaniment)
    )
