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
    from thebooth.pitch_curve import PitchCurve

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
    return load_stems(entry_dir(root, input_sha, model_key))


def load_stems(folder: Path, *, mmap: bool = False) -> Stems | None:
    vocals, accompaniment = folder / "vocals.npy", folder / "accompaniment.npy"
    try:
        if not (vocals.is_file() and accompaniment.is_file()):
            return None
        loaded = []
        for path in (vocals, accompaniment):
            item = np.load(path, mmap_mode="r" if mmap else None)
            if not isinstance(item, np.ndarray):
                close = getattr(item, "close", None)
                if callable(close):
                    close()
                return None
            loaded.append(item)
        return Stems(vocals=loaded[0], accompaniment=loaded[1])
    except Exception:
        return None  # 깨진 캐시는 없는 것으로 보고 다시 분리한다


def stem_headers(folder: Path) -> list[tuple[tuple[int, ...], np.dtype[np.generic]]] | None:
    """스템 파일의 shape·dtype만 읽고 바로 닫는다.

    목록 조회용. Windows는 열려 있거나 메모리 매핑된 파일을 `os.replace`로 바꾸지 못하므로
    목록이 스템을 매핑해 두면 겹친 만들기의 스템 교체가 실패한다. 잘린 파일은 None.
    """
    headers: list[tuple[tuple[int, ...], np.dtype[np.generic]]] = []
    try:
        for name in ("vocals", "accompaniment"):
            path = folder / f"{name}.npy"
            with path.open("rb") as fp:
                version = np.lib.format.read_magic(fp)
                if version == (1, 0):
                    shape, fortran, dtype = np.lib.format.read_array_header_1_0(fp)
                elif version == (2, 0):
                    shape, fortran, dtype = np.lib.format.read_array_header_2_0(fp)
                else:
                    return None
                data_start = fp.tell()
            if fortran or dtype.hasobject:
                return None
            if path.stat().st_size != data_start + math.prod(shape) * dtype.itemsize:
                return None
            headers.append((tuple(shape), dtype))
    except Exception:
        return None
    return headers


def save(root: Path, input_sha: str, model_key: str, stems: Stems) -> None:
    save_stems(entry_dir(root, input_sha, model_key), stems)


def save_stems(folder: Path, stems: Stems) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    for name, data in (("vocals", stems.vocals), ("accompaniment", stems.accompaniment)):
        tmp = folder / f"{name}.tmp.npy"
        try:
            with tmp.open("wb") as fp:
                np.save(fp, data)
                fp.flush()
                os.fsync(fp.fileno())
            os.replace(tmp, folder / f"{name}.npy")
        finally:
            tmp.unlink(missing_ok=True)


def melody_path(root: Path, input_sha: str, model_key: str, extractor_key: str) -> Path:
    digest = hashlib.sha256(extractor_key.encode("utf-8")).hexdigest()[:12]
    return root / "melody" / model_key / digest / f"{input_sha}.json"


def load_melody(
    root: Path, input_sha: str, model_key: str, extractor_key: str
) -> list[Note] | None:
    return load_melody_file(melody_path(root, input_sha, model_key, extractor_key), extractor_key)


def load_melody_file(path: Path, extractor_key: str) -> list[Note] | None:
    from thebooth.melody import Note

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


def load_curve_file(path: Path, extractor_key: str) -> PitchCurve | None:
    """음표와 함께 저장한 평탄화 전 음높이."""
    from thebooth import pitch_curve

    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError):
        return None
    if not isinstance(raw, dict) or raw.get("extractor_key") != extractor_key:
        return None
    return pitch_curve.from_json(raw.get("curve"))


def save_melody(
    root: Path,
    input_sha: str,
    model_key: str,
    extractor_key: str,
    notes: list[Note],
    curve: PitchCurve | None = None,
) -> None:
    path = melody_path(root, input_sha, model_key, extractor_key)
    save_melody_file(path, extractor_key, notes, curve)


def save_melody_file(
    path: Path, extractor_key: str, notes: list[Note], curve: PitchCurve | None = None
) -> None:
    from thebooth import pitch_curve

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
                    **({} if curve is None else {"curve": pitch_curve.to_json(curve)}),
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
    return load_alignment_file(alignment_path(root, key), key, line_count)


def load_alignment_file(
    path: Path, key: dict[str, str | int], line_count: int
) -> list[list[Word]] | None:
    from thebooth.align import Word

    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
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
    save_alignment_file(alignment_path(root, key), key, lines)


def save_alignment_file(
    path: Path,
    key: dict[str, str | int],
    lines: list[list[Word]],
    report: dict[str, object] | None = None,
) -> None:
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
                    **({"report": report} if report is not None else {}),
                },
                fp,
                ensure_ascii=False,
                allow_nan=False,
            )
        os.replace(tmp, path)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)
