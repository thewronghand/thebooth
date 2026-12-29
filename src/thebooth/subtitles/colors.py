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
# 칸을 나눈 레이아웃에서만 칠한다. 전체 배경에서는 스타일의 색을 그대로 쓴다.
_SPLIT_COLORS: dict[str, tuple[Paints, Paints]] = {
    "CARD": (_UNSUNG, _UNSUNG),
    "CARDSUB": (_PRONUNCIATION, _PRONUNCIATION),
    "COUNTDOWN": (_UNSUNG, _UNSUNG),
    "FOOT": (_TRANSLATION, _TRANSLATION),
}
# 비주얼라이저 칸의 테두리(`palette.ts`의 `EDGE`)와 같은 색이다.
_FRAME: Paints = {"dark": ("#8EA0C4", 0xB0), "light": ("#8791A6", 0x40)}
_BOX: dict[Tone, str] = {"dark": "#000000", "light": "#F3F5F9"}


def text_color(style: str, tone: Tone) -> str:
    paints = (*(TEXT_COLORS | _SPLIT_COLORS)[style], _OUTLINE, _SHADOW)
    return "".join(color(paint[tone], channel) for channel, paint in enumerate(paints, 1))


def bar_color(tone: Tone, *, filled: bool) -> str:
    """진행 막대의 지난 만큼(`filled`)과 전체 길이."""
    return color(_UNSUNG[tone] if filled else (_TRANSLATION[tone][0], 0x90))


def frame_color(tone: Tone) -> str:
    return color(_FRAME[tone])


def tracking_color(tone: Tone) -> str:
    return color(_SUNG[tone])


def box_color(opacity: int, tone: Tone) -> str:
    return color((_BOX[tone], opacity))
