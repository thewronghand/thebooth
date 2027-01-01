"""앱 테마에 맞춘 가사 색과 글꼴.

색은 `subtitles`가 기본 테마로 만든 ASS의 색 값을 바꾼다. 폰 앱도 테마 자막이 없는 옛 연습 파일을
같은 표로 바꾼다(`app/src/renderer/src/phone/subtitleColors.ts`). 글꼴은 줄마다 고른다.
"""

from __future__ import annotations

import json
import re
import shutil
import sys
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from thebooth.visualizer.common import VisualizerStyle

FOLDER = Path(__file__).with_name("theme_fonts")

# 글자(채널 1·2)와 외곽선·그림자(채널 3·4)는 같은 흰색·검정이라도 뜻이 달라 표를 나눈다.
# 앞에서부터 어두운 바탕의 부른 글자·부를 글자·발음·번역·박스, 이어서 밝은 바탕의 같은 순서.
# 끝의 둘은 가사 칸 테두리(어두운 바탕, 밝은 바탕)다.
_TEXT = (
    *("#3D9AFF", "#FFFFFF", "#E6E6E6", "#B4B4B4", "#000000"),
    *("#1D4FD8", "#1F2533", "#3A4254", "#5B6477", "#F3F5F9"),
    *("#8EA0C4", "#8791A6"),
)
_EDGE = ("#000000", "#FFFFFF")
Colors = tuple[dict[str, str], dict[str, str]]


def _colors(text: tuple[str, ...], edge: tuple[str, str]) -> Colors:
    return dict(zip(_TEXT, text, strict=True)), dict(zip(_EDGE, edge, strict=True))


COLORS: dict[VisualizerStyle, Colors] = {
    "smooth": ({}, {}),
    "dots": _colors(
        (
            *("#FFB000", "#FFF6E4", "#E8E0D0", "#BFB39A", "#0C0A07"),
            *("#8F5200", "#1C1B19", "#3D382F", "#6B5530", "#F7F6F3"),
            *("#C98A1A", "#A8916A"),
        ),
        ("#0C0A07", "#F7F6F3"),
    ),
    "rpg": _colors(
        (
            *("#FFD93B", "#FFFFFF", "#C9D3FF", "#B7C4FF", "#0D1338"),
            *("#2F49C7", "#161D4A", "#2E3350", "#454F85", "#E6ECFB"),
            *("#B7C4FF", "#5F6BA8"),
        ),
        ("#0D1338", "#E6ECFB"),
    ),
    "synth": _colors(
        (
            *("#FF7A59", "#F3EEFF", "#D9CFF3", "#BFB3E8", "#120F2E"),
            *("#B01C56", "#2B1552", "#452A6B", "#5D4480", "#F8E9EF"),
            *("#6A5BBD", "#A98BBD"),
        ),
        ("#120F2E", "#F8E9EF"),
    ),
    "dither": _colors(
        (
            *("#B39DE6", "#F5F3F8", "#D3D0D8", "#B1AEB6", "#19171B"),
            *("#7350B8", "#29272B", "#403D43", "#565359", "#F1EDF8"),
            *("#77727C", "#A5A1A9"),
        ),
        ("#19171B", "#F1EDF8"),
    ),
    "akira": _colors(
        (
            *("#E0709B", "#F6DFE8", "#DDBFCB", "#C79AAC", "#1B181A"),
            *("#B01E5C", "#4A0D27", "#6B2743", "#86405C", "#F6F0F1"),
            *("#8D4A64", "#C97A9B"),
        ),
        ("#1B181A", "#F6F0F1"),
    ),
    "jelly": _colors(
        (
            *("#F093A8", "#F6F3F4", "#D4D0D2", "#B2AEB0", "#181516"),
            *("#B23A5C", "#292829", "#3F3D3E", "#555354", "#FAF7F6"),
            *("#7D6F74", "#CFC4C6"),
        ),
        ("#181516", "#FAF7F6"),
    ),
    "riso": _colors(
        (
            *("#F29AC0", "#D3E2F0", "#BCCEE1", "#A5BBD3", "#1C1B30"),
            *("#B0306F", "#264A78", "#315180", "#3D5B84", "#E9EBEF"),
            *("#5F769F", "#7F9CC0"),
        ),
        ("#1C1B30", "#E9EBEF"),
    ),
}


def recolor(ass: str, theme: VisualizerStyle) -> str:
    """스타일 줄과 `{}` 안의 색만 바꾼다. 가사 글자는 건드리지 않는다."""
    if theme == "smooth":
        return ass
    text, edge = COLORS[theme]

    def swap(blue_green_red: str, colors: dict[str, str]) -> str:
        blue, green, red = blue_green_red[:2], blue_green_red[2:4], blue_green_red[4:]
        found = colors.get(f"#{red}{green}{blue}")
        return blue_green_red if found is None else found[5:7] + found[3:5] + found[1:3]

    def style(line: str) -> str:
        fields = line.split(",")
        for index in range(3, 7):
            value = fields[index]
            fields[index] = value[:4] + swap(value[4:], text if index < 5 else edge)
        return ",".join(fields)

    def tags(block: re.Match[str]) -> str:
        return re.sub(
            r"\\([1-4])c&H([0-9A-F]{6})&",
            lambda tag: f"\\{tag[1]}c&H{swap(tag[2], text if tag[1] in '12' else edge)}&",
            block[0],
        )

    return "\n".join(
        style(line) if line.startswith("Style: ") else re.sub(r"\{[^}]*\}", tags, line)
        for line in ass.split("\n")
    )


@dataclass(frozen=True)
class ThemeFace:
    key: str
    style: VisualizerStyle
    family: str
    weight: int
    file: str


# 폰 앱을 묶는 스크립트(`app/scripts/prepare-phone-assets.mjs`)도 같은 목록을 읽는다.
FACES = tuple(
    ThemeFace(**face) for face in json.loads((FOLDER / "fonts.json").read_text(encoding="utf-8"))
)


_FACE = {face.key: face for face in FACES}
# 글꼴이 따로 있는 테마. 나머지는 기본 테마의 글꼴을 쓴다.
LETTERED = frozenset(face.style for face in FACES)
_reported: set[str] = set()


@lru_cache(maxsize=len(FACES))
def _read(face: ThemeFace) -> tuple[int, dict[int, int]]:
    from thebooth import fonts

    return fonts.file_metrics(FOLDER / face.file)


def _report(face: ThemeFace, exc: Exception) -> None:
    if face.key not in _reported:
        _reported.add(face.key)
        print(
            f"[lyrics] 테마 글꼴을 읽지 못해 시스템 글꼴로 그립니다: "
            f"{face.file} ({type(exc).__name__})",
            file=sys.stderr,
            flush=True,
        )


def face_metrics(face: ThemeFace) -> tuple[int, dict[int, int]] | None:
    """테마 글꼴의 (줄 높이, 진행폭). 파일이 없거나 깨졌으면 알리고 None."""
    try:
        return _read(face)
    except Exception as exc:  # fontTools는 깨진 자리에 따라 여러 종류의 예외를 낸다.
        _report(face, exc)
        return None


@dataclass(frozen=True)
class LineFont:
    """한 줄에 쓸 테마 글꼴. `scale`은 기본 글꼴 크기에 곱하는 값이다."""

    face: ThemeFace
    scale: float
    metrics: tuple[float, dict[int, int]]  # 기본 글꼴의 크기로 나눠 쓰는 (줄 높이, 진행폭)

    @property
    def tag(self) -> str:
        return f"\\fn{self.face.family}"

    @property
    def plain(self) -> str:
        # 한 굵기뿐인 도트 글꼴에 굵게를 켜면 libass가 획을 번지게 한다.
        return "\\b0" if self.face.style == "rpg" else ""


# 720p에서 도트 한 칸이 픽셀에 맞는 크기(48·32·24)가 되게 한다.
_RPG_SCALES = {
    "JP": 48 / 54,
    "RUBY": 48 / 54,
    "PRON": 32 / 38,
    "TRANS": 24 / 30,
    "CARD": 48 / 64,
    "CARDSUB": 32 / 36,
    "COUNTDOWN": 32 / 40,
    "FOOT": 24 / 24,
}
_TUI_SCALE = 0.9


def _japanese(char: str) -> bool:
    name = unicodedata.name(char, "")
    return name.startswith(("HIRAGANA", "KATAKANA", "HALFWIDTH KATAKANA", "CJK", "IDEOGRAPHIC"))


def line_font(theme: VisualizerStyle, style: str, text: str) -> LineFont | None:
    """이 줄에 쓸 테마 글꼴. 줄 전체를 지금 글꼴로 그려야 하면 None.

    테마 글꼴에 없는 글자가 하나라도 있거나, 글꼴 파일을 읽지 못한 경우다.
    """
    if theme not in LETTERED:
        return None
    if theme == "rpg":
        face, scale = _FACE["rpg"], _RPG_SCALES[style]
    elif style == "COUNTDOWN" or any(map(_japanese, text)):
        # D2Coding의 ●는 반각이라 작고, 가나와 한자는 일부만 있어 줄마다 글꼴이 갈린다.
        return None
    else:
        face, scale = _FACE["tui" if style == "TRANS" else "tui-bold"], _TUI_SCALE
    found = face_metrics(face)
    if found is None or any(ord(char) not in found[1] for char in text):
        return None
    return LineFont(face, scale, (found[0] / scale, found[1]))


def named_metrics(family: str, bold: bool) -> tuple[int, dict[int, int]] | None:
    """`.ass`에 적힌 이름이 읽을 수 있는 테마 글꼴이면 그 글꼴의 (줄 높이, 진행폭)."""
    found = sorted((face for face in FACES if face.family == family), key=lambda face: face.weight)
    return face_metrics(found[-1] if bold else found[0]) if found else None


def copy_used(ass: str, folder: Path) -> bool:
    """`.ass`가 이름을 적은 테마 글꼴을 `folder`에 모은다. 시스템에 없어 ffmpeg에 따로 넘겨야 한다.

    읽지 못하는 글꼴은 빼고, 하나도 없으면 False다.
    """
    copied = False
    for face in FACES:
        if face.family not in ass or face_metrics(face) is None:
            continue
        folder.mkdir(exist_ok=True)
        try:
            shutil.copyfile(FOLDER / face.file, folder / face.file)
        except OSError as exc:
            (folder / face.file).unlink(missing_ok=True)
            _report(face, exc)
        else:
            copied = True
    return copied
