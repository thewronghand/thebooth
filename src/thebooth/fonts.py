"""미리보기에 필요한 시스템 글꼴 면만 고르고 캐시한다."""

from __future__ import annotations

import hashlib
import logging
import os
import re
import sys
import tempfile
import threading
from contextlib import suppress
from dataclasses import dataclass
from pathlib import Path

from fontTools.ttLib import TTCollection, TTFont, TTLibError  # type: ignore[import-untyped]

from thebooth import subtitles

_FONT_LOCK = threading.Lock()
_FONT_LOG = logging.getLogger("fontTools.ttLib.tables.O_S_2f_2")


class _BoldWarningFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        return not record.getMessage().startswith("fsSelection bit 5 (bold) and ")


@dataclass(frozen=True)
class FontFace:
    key: str
    family: str
    weight: int
    paths: tuple[Path, ...]


def candidates() -> list[FontFace]:
    jp, box, kr = subtitles.fonts()
    if sys.platform == "darwin":
        root = Path("/System/Library/Fonts")
        return [
            FontFace("jp", jp, 700, (root / "ヒラギノ角ゴシック W7.ttc",)),
            FontFace("box", box, 400, (root / "ヒラギノ角ゴシック W4.ttc",)),
            FontFace("kr", kr, 400, (root / "AppleSDGothicNeo.ttc",)),
            FontFace("kr-bold", kr, 700, (root / "AppleSDGothicNeo.ttc",)),
        ]
    if sys.platform == "win32":
        # Windows 파일명과 family 레코드는 아직 실측하지 못했다.
        root = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
        return [
            FontFace("jp", jp, 700, (root / "YuGothB.ttc",)),
            FontFace("box", box, 400, (root / "YuGothR.ttc",)),
            FontFace("kr", kr, 400, (root / "malgun.ttf",)),
            FontFace("kr-bold", kr, 700, (root / "malgunbd.ttf",)),
        ]
    return []


def list_fonts() -> dict[str, object]:
    return {
        "default_font": subtitles.fonts()[2],
        "fonts": [{"key": face.key, "family": face.family} for face in candidates()],
    }


def _family(font: TTFont) -> str:
    names = [record for record in font["name"].names if record.nameID == 1]
    # Windows 영문 family가 있으면 그 이름이 libass와 ASS의 기준이다.
    names.sort(key=lambda record: record.platformID != 3 or record.langID != 0x409)
    for record in names:
        try:
            return str(record.toUnicode())
        except (UnicodeError, ValueError):
            continue
    return ""


def face_file(key: str, cache_dir: Path) -> tuple[Path, str] | None:
    with _FONT_LOCK:
        return _face_file(key, cache_dir)


def _prune(cache_dir: Path, prefix: str, keep: Path, face: FontFace) -> None:
    for path in cache_dir.iterdir():
        if path == keep or path.suffix not in (".ttf", ".otf"):
            continue
        stale = path.name.startswith(prefix + "-")
        if re.fullmatch(r"[0-9a-f]{64}", path.stem):
            try:
                with TTFont(str(path), lazy=True) as old:
                    stale = (
                        _family(old).casefold() == face.family.casefold()
                        and old["OS/2"].usWeightClass == face.weight
                    )
            except (OSError, TTLibError, KeyError, ValueError):
                continue
        if stale:
            # Windows에서 다른 응답이 읽는 동안에는 다음 추출 때 다시 정리한다.
            with suppress(PermissionError):
                path.unlink()


def _face_file(key: str, cache_dir: Path) -> tuple[Path, str] | None:
    face = next((item for item in candidates() if item.key == key), None)
    if face is None:
        return None
    for source in face.paths:
        try:
            stat = source.stat()
            identity = (
                f"{source.resolve()}\0{stat.st_size}\0{stat.st_mtime_ns}"
                f"\0{face.family}\0{face.weight}"
            )
            digest = hashlib.sha256(identity.encode("utf-8")).hexdigest()
            prefix = hashlib.sha256(face.key.encode("utf-8")).hexdigest()[:16]
            for suffix, media in ((".ttf", "font/ttf"), (".otf", "font/otf")):
                cached = cache_dir / f"{prefix}-{digest}{suffix}"
                if cached.is_file():
                    return cached, media
                legacy = cache_dir / (digest + suffix)
                if legacy.is_file():
                    os.replace(legacy, cached)
                    _prune(cache_dir, prefix, cached, face)
                    return cached, media
            if source.suffix.lower() == ".ttc":
                collection = TTCollection(str(source), lazy=True)
                fonts = collection.fonts
            else:
                collection = None
                fonts = [TTFont(str(source), lazy=True)]
            try:
                selected = next(
                    (
                        font
                        for font in fonts
                        if _family(font).casefold() == face.family.casefold()
                        and font["OS/2"].usWeightClass == face.weight
                    ),
                    None,
                )
                if selected is None:
                    continue
                suffix = ".otf" if selected.sfntVersion == "OTTO" else ".ttf"
                media = "font/otf" if suffix == ".otf" else "font/ttf"
                cache_dir.mkdir(parents=True, exist_ok=True)
                fd, name = tempfile.mkstemp(prefix=".font-", suffix=suffix, dir=cache_dir)
                os.close(fd)
                tmp = Path(name)
                try:
                    previous_level = _FONT_LOG.level
                    warning_filter = _BoldWarningFilter()
                    _FONT_LOG.addFilter(warning_filter)
                    _FONT_LOG.setLevel(max(previous_level, logging.WARNING))
                    try:
                        selected.save(str(tmp))
                    finally:
                        _FONT_LOG.setLevel(previous_level)
                        _FONT_LOG.removeFilter(warning_filter)
                    cached = cache_dir / f"{prefix}-{digest}{suffix}"
                    os.replace(tmp, cached)
                    _prune(cache_dir, prefix, cached, face)
                finally:
                    tmp.unlink(missing_ok=True)
                return cached, media
            finally:
                if collection is not None:
                    collection.close()
                else:
                    fonts[0].close()
        except (OSError, TTLibError, KeyError, ValueError):
            continue
    return None
