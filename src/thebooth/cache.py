"""분리 결과 캐시. 키만 바꿔 다시 만들 때 재분리(수십 초~분)를 건너뛰기 위한 것.

키 = 입력 파일 바이트 sha256 + 모델 id. 파일 이름·경로가 바뀌어도 내용이 같으면 재사용한다.
사용자 PC의 캐시 폴더에만 저장하고 밖으로 내보내지 않는다.
"""

import hashlib
import os
from pathlib import Path

import numpy as np

from thebooth.stems import Stems

_CHUNK = 1024 * 1024


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fp:
        while chunk := fp.read(_CHUNK):
            digest.update(chunk)
    return digest.hexdigest()


def entry_dir(root: Path, input_sha: str, model_id: str) -> Path:
    return root / "separations" / model_id / input_sha


def load(root: Path, input_sha: str, model_id: str) -> Stems | None:
    folder = entry_dir(root, input_sha, model_id)
    vocals, accompaniment = folder / "vocals.npy", folder / "accompaniment.npy"
    if not (vocals.is_file() and accompaniment.is_file()):
        return None
    try:
        return Stems(vocals=np.load(vocals), accompaniment=np.load(accompaniment))
    except (OSError, ValueError):
        return None  # 깨진 캐시는 없는 것으로 보고 다시 분리한다


def save(root: Path, input_sha: str, model_id: str, stems: Stems) -> None:
    folder = entry_dir(root, input_sha, model_id)
    folder.mkdir(parents=True, exist_ok=True)
    for name, data in (("vocals", stems.vocals), ("accompaniment", stems.accompaniment)):
        tmp = folder / f"{name}.tmp.npy"
        np.save(tmp, data)
        os.replace(tmp, folder / f"{name}.npy")  # 중간에 죽어도 반쪽짜리 파일이 남지 않게
