"""분리 결과 캐시. 키만 바꿔 다시 만들 때 재분리(수십 초~분)를 건너뛰기 위한 것.

키 = 입력 파일 바이트 sha256 + 모델 키(모델 id·가중치 해시·처리 버전).
파일 이름·경로가 바뀌어도 내용이 같으면 재사용한다.
사용자 PC의 캐시 폴더에만 저장하고 밖으로 내보내지 않는다.
float32 그대로 저장해 4분 곡 하나에 약 170MB를 쓴다. 자동 정리는 없다(폴더를 지우면 됨).
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import tempfile
from pathlib import Path
from typing import TYPE_CHECKING

import numpy as np

from thebooth.stems import Stems

if TYPE_CHECKING:
    from thebooth.align import Word
    from thebooth.melody import Note

_CHUNK = 1024 * 1024


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fp:
        while chunk := fp.read(_CHUNK):
            digest.update(chunk)
    return digest.hexdigest()


def entry_dir(root: Path, input_sha: str, model_key: str) -> Path:
    return root / "separations" / model_key / input_sha


def load(root: Path, input_sha: str, model_key: str) -> Stems | None:
    folder = entry_dir(root, input_sha, model_key)
    vocals, accompaniment = folder / "vocals.npy", folder / "accompaniment.npy"
    if not (vocals.is_file() and accompaniment.is_file()):
        return None
    try:
        return Stems(vocals=np.load(vocals), accompaniment=np.load(accompaniment))
    except (OSError, ValueError):
        return None  # 깨진 캐시는 없는 것으로 보고 다시 분리한다


def save(root: Path, input_sha: str, model_key: str, stems: Stems) -> None:
    folder = entry_dir(root, input_sha, model_key)
    folder.mkdir(parents=True, exist_ok=True)
    for name, data in (("vocals", stems.vocals), ("accompaniment", stems.accompaniment)):
        tmp = folder / f"{name}.tmp.npy"
        np.save(tmp, data)
        os.replace(tmp, folder / f"{name}.npy")  # 중간에 죽어도 반쪽짜리 파일이 남지 않게


def melody_path(root: Path, input_sha: str, model_key: str, extractor_key: str) -> Path:
    digest = hashlib.sha256(extractor_key.encode("utf-8")).hexdigest()[:12]
    return root / "melody" / model_key / digest / f"{input_sha}.json"


def load_melody(
    root: Path, input_sha: str, model_key: str, extractor_key: str
) -> list[Note] | None:
    from thebooth.melody import Note

    path = melody_path(root, input_sha, model_key, extractor_key)
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict) or raw.get("extractor_key") != extractor_key:
            return None
        rows = raw.get("notes")
        if not isinstance(rows, list):
            return None
        notes: list[Note] = []
        for row in rows:
            if not isinstance(row, list) or len(row) != 3:
                return None
            start, end, midi = row
            if (
                type(start) not in (int, float)
                or type(end) not in (int, float)
                or type(midi) is not int
                or not math.isfinite(start)
                or not math.isfinite(end)
                or not 0 <= start < end
                or not 1 <= midi <= 127
                or (notes and start < notes[-1].end)
            ):
                return None
            notes.append(Note(float(start), float(end), midi))
        return notes
    except (OSError, UnicodeError, ValueError, OverflowError):
        return None  # 깨진 캐시는 없는 것으로 보고 다시 추출한다


def save_melody(
    root: Path, input_sha: str, model_key: str, extractor_key: str, notes: list[Note]
) -> None:
    path = melody_path(root, input_sha, model_key, extractor_key)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent, suffix=".tmp", delete=False
        ) as fp:
            tmp = Path(fp.name)
            json.dump(
                {
                    "extractor_key": extractor_key,
                    "notes": [[n.start, n.end, n.midi] for n in notes],
                },
                fp,
                allow_nan=False,
            )
        os.replace(tmp, path)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)


def alignment_path(root: Path, key: dict[str, str | int]) -> Path:
    """키의 긴 부분은 짧은 해시 폴더로 바꿔 Windows 경로 길이를 제한한다."""
    serialized = json.dumps(key, sort_keys=True, ensure_ascii=False)
    digest = hashlib.sha256(serialized.encode("utf-8")).hexdigest()[:12]
    return root / "alignment" / str(key["model_key"]) / digest / f"{key['input_sha']}.json"


def load_alignment(
    root: Path, key: dict[str, str | int], line_count: int
) -> list[list[Word]] | None:
    from thebooth.align import Word

    try:
        raw = json.loads(alignment_path(root, key).read_text(encoding="utf-8"))
        if not isinstance(raw, dict) or raw.get("key") != key:
            return None
        rows = raw.get("lines")
        if not isinstance(rows, list) or len(rows) != line_count:
            return None
        result: list[list[Word]] = []
        for row in rows:
            if not isinstance(row, list) or not row:
                return None
            words: list[Word] = []
            for entry in row:
                if not isinstance(entry, list) or len(entry) != 4:
                    return None
                text, start, end, probability = entry
                if (
                    not isinstance(text, str)
                    or any(
                        type(value) not in (int, float) or not math.isfinite(value)
                        for value in (start, end, probability)
                    )
                    or not 0 <= start <= end
                    or not 0 <= probability <= 1
                ):
                    return None
                words.append(Word(text, float(start), float(end), float(probability)))
            if not any(word.text.strip() for word in words):
                return None
            result.append(words)
        return result
    except (OSError, UnicodeError, ValueError, OverflowError):
        return None


def save_alignment(root: Path, key: dict[str, str | int], lines: list[list[Word]]) -> None:
    path = alignment_path(root, key)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent, suffix=".tmp", delete=False
        ) as fp:
            tmp = Path(fp.name)
            json.dump(
                {
                    "key": key,
                    "lines": [
                        [[w.text, w.start, w.end, w.probability] for w in line] for line in lines
                    ],
                },
                fp,
                ensure_ascii=False,
                allow_nan=False,
            )
        os.replace(tmp, path)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)
