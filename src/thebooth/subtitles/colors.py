"""박스가 있을 때 바탕 색에 맞춘 글자·박스 색."""

from __future__ import annotations

from thebooth.tone import Paints, Tone, color

# 박스 안 글자의 (부른 글자, 부를 글자, 외곽선, 그림자). 어두운 쪽은 스타일의 색과 같다.
_SUNG: Paints = {"dark": ("#3D9AFF", 0x00), "light": ("#1D4FD8", 0x00)}
_OUTLINE: Paints = {"dark": ("#000000", 0x00), "light": ("#FFFFFF", 0x00)}
_SHADOW: Paints = {"dark": ("#000000", 0x80), "light": ("#FFFFFF", 0xFF)}
_UNSUNG: Paints = {"dark": ("#FFFFFF", 0x00), "light": ("#1F2533", 0x00)}
_PRONUNCIATION: Paints = {"dark": ("#E6E6E6", 0x00), "light": ("#3A4254", 0x00)}
_TRANSLATION: Paints = {"dark": ("#B4B4B4", 0x00), "light": ("#5B6477", 0x00)}
TEXT_COLORS: dict[str, tuple[Paints, Paints]] = {
    "JP": (_SUNG, _UNSUNG),
    "RUBY": (_SUNG, _UNSUNG),
    "PRON": (_SUNG, _PRONUNCIATION),
    "TRANS": (_TRANSLATION, _TRANSLATION),
}
_BOX: dict[Tone, str] = {"dark": "#000000", "light": "#F3F5F9"}


def text_color(style: str, tone: Tone) -> str:
    paints = (*TEXT_COLORS[style], _OUTLINE, _SHADOW)
    return "".join(color(paint[tone], channel) for channel, paint in enumerate(paints, 1))


def box_color(opacity: int, tone: Tone) -> str:
    return color((_BOX[tone], opacity))
