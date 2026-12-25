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
from functools import lru_cache
from pathlib import Path

from fontTools.ttLib import TTCollection, TTFont, TTLibError  # type: ignore[import-untyped]

from thebooth import lyric_theme
from thebooth.subtitles import typefaces
from thebooth.visualizer.common import mono_font

_FONT_LOCK = threading.Lock()
_FONT_LOG = logging.getLogger("fontTools.ttLib.tables.O_S_2f_2")


class _FontMetricsUnavailable(Exception):
    """글꼴을 읽지 못한 경우 캐시하지 않고 다음 요청에서 다시 시도한다."""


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
    jp, box, kr = typefaces.fonts()
    mono = mono_font()
    if sys.platform == "darwin":
        root = Path("/System/Library/Fonts")
        return [
            FontFace("jp", jp, 700, (root / "ヒラギノ角ゴシック W7.ttc",)),
            FontFace("box", box, 400, (root / "ヒラギノ角ゴシック W4.ttc",)),
            FontFace("kr", kr, 400, (root / "AppleSDGothicNeo.ttc",)),
            FontFace("kr-bold", kr, 700, (root / "AppleSDGothicNeo.ttc",)),
            FontFace("mono", mono, 400, (root / "Menlo.ttc",)),
            FontFace("mono-bold", mono, 700, (root / "Menlo.ttc",)),
        ]
    if sys.platform == "win32":
        # Windows 파일명과 family 레코드는 아직 실측하지 못했다.
        root = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
        return [
            FontFace("jp", jp, 700, (root / "YuGothB.ttc",)),
            FontFace("box", box, 400, (root / "YuGothR.ttc",)),
            FontFace("kr", kr, 400, (root / "malgun.ttf",)),
            FontFace("kr-bold", kr, 700, (root / "malgunbd.ttf",)),
            FontFace("mono", mono, 400, (root / "consola.ttf",)),
            FontFace("mono-bold", mono, 700, (root / "consolab.ttf",)),
        ]
    return []


def list_fonts() -> dict[str, object]:
    """미리보기 글꼴. `style`이 있는 것은 그 테마에서만 쓰고, 읽지 못하는 테마 글꼴은 뺀다."""
    return {
        "default_font": typefaces.fonts()[2],
        "fonts": [
            *({"key": face.key, "family": face.family} for face in candidates()),
            *(
                {"key": face.key, "family": face.family, "style": face.style}
                for face in lyric_theme.FACES
                if lyric_theme.face_metrics(face) is not None
            ),
        ],
    }


def file_metrics(path: Path) -> tuple[int, dict[int, int]]:
    """글꼴 파일 하나의 (libass 높이, 코드포인트별 진행폭)."""
    with TTFont(str(path), lazy=True) as font:
        height = _libass_height(font)
        if height is None:
            raise TTLibError("글꼴의 줄 높이를 알 수 없습니다.")
        metrics = font["hmtx"].metrics
        return height, {
            code: int(metrics[glyph][0]) for code, glyph in (font.getBestCmap() or {}).items()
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


def _weight(font: TTFont) -> int:
    if "OS/2" in font:
        return int(font["OS/2"].usWeightClass)
    return 700 if font["head"].macStyle & 1 else 400


def _libass_height(font: TTFont) -> int | None:
    # libass 0.17.5 set_font_metrics / ass_face_set_size:
    # https://github.com/libass/libass/blob/0.17.5/libass/ass_font.c#L267-L299
    # https://github.com/libass/libass/blob/0.17.5/libass/ass_font.c#L480-L489
    # https://github.com/freetype/freetype/blob/VER-2-13-3/src/sfnt/sfobjs.c#L1265-L1305
    # libass는 Win 값을 signed 16비트로 읽어 합이 0이 아니면 사용한다.
    # 여기서는 양수 높이만 폭 환산에 쓰고, 그 외에는 FreeType의 hhea/typo를 쓴다.
    os2 = font.get("OS/2")
    if os2 is not None:
        ascent, descent = os2.usWinAscent, os2.usWinDescent
        ascent = ascent if ascent < 32768 else ascent - 65536
        descent = descent if descent < 32768 else descent - 65536
        win_height = ascent + descent
        if win_height > 0:
            return int(win_height)
    hhea = font.get("hhea")
    # FreeType은 USE_TYPO_METRICS가 켜졌을 때 typo 값을 먼저 고른다.
    if os2 is not None and os2.fsSelection & 128:
        height = os2.sTypoAscender - os2.sTypoDescender
        line_height = height + os2.sTypoLineGap
    elif hhea is not None:
        height = hhea.ascent - hhea.descent
        line_height = height + hhea.lineGap
    else:
        height = line_height = 0
    if height == 0 or line_height == 0:
        if os2 is not None and os2.sTypoAscender != os2.sTypoDescender:
            height = os2.sTypoAscender - os2.sTypoDescender
        else:
            height = font["head"].yMax - font["head"].yMin
    return int(height) if height > 0 else None


@lru_cache(maxsize=8)
def _face_advances(face: FontFace) -> tuple[int, dict[int, int]]:
    """미리보기와 같은 면의 libass 높이와 코드포인트별 진행폭을 읽는다."""
    for source in face.paths:
        try:
            collection = (
                TTCollection(str(source), lazy=True) if source.suffix.lower() == ".ttc" else None
            )
            faces = collection.fonts if collection is not None else [TTFont(str(source), lazy=True)]
            try:
                selected = next(
                    (
                        font
                        for font in faces
                        if _family(font).casefold() == face.family.casefold()
                        and _weight(font) == face.weight
                    ),
                    None,
                )
                if selected is None:
                    continue
                height = _libass_height(selected)
                if height is None:
                    continue
                cmap = selected.getBestCmap() or {}
                metrics = selected["hmtx"].metrics
                return height, {
                    codepoint: int(metrics[glyph][0])
                    for codepoint, glyph in cmap.items()
                    if glyph in metrics
                }
            finally:
                if collection is not None:
                    collection.close()
                else:
                    faces[0].close()
        except (OSError, TTLibError, KeyError, ValueError, ZeroDivisionError):
            continue
    raise _FontMetricsUnavailable


def advances(key: str) -> tuple[int, dict[int, int]] | None:
    """`key` 면의 (libass 높이, 코드포인트별 진행폭). 글꼴을 읽지 못하면 None."""
    face = next((item for item in candidates() if item.key == key), None)
    if face is None:
        return None
    try:
        return _face_advances(face)
    except _FontMetricsUnavailable:
        return None


def jp_advances() -> tuple[int, dict[int, int]] | None:
    return advances("jp")


@lru_cache(maxsize=8)
def face_source(key: str) -> tuple[Path, int] | None:
    """글꼴 면이 든 시스템 파일과 그 안의 순번(.ttc가 아니면 0)."""
    face = next((item for item in candidates() if item.key == key), None)
    if face is None:
        return None
    for source in face.paths:
        try:
            collection = (
                TTCollection(str(source), lazy=True) if source.suffix.lower() == ".ttc" else None
            )
            faces = collection.fonts if collection is not None else [TTFont(str(source), lazy=True)]
            try:
                for index, font in enumerate(faces):
                    if (
                        _family(font).casefold() == face.family.casefold()
                        and _weight(font) == face.weight
                    ):
                        return source, index
            finally:
                if collection is not None:
                    collection.close()
                else:
                    faces[0].close()
        except (OSError, TTLibError, KeyError, ValueError):
            continue
    return None


def face_file(key: str, cache_dir: Path) -> tuple[Path, str] | None:
    for face in lyric_theme.FACES:
        if face.key == key:
            path = lyric_theme.FOLDER / face.file
            usable = path.is_file() and lyric_theme.face_metrics(face) is not None
            return (path, "font/ttf") if usable else None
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
                        and _weight(old) == face.weight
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
                        and _weight(font) == face.weight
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
