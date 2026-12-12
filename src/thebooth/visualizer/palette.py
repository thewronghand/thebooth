"""비주얼라이저 색. 채도를 낮춘 남색 계열이고, 바탕 색(어둡게·밝게)마다 따로 둔다."""

from __future__ import annotations

from thebooth.tone import Paints, Tone

# 바탕의 투명도는 자막 박스와 같은 설정을 쓰되 최소 불투명도가 있다(common.MIN_PANEL_OPACITY).
PANEL: dict[Tone, str] = {"dark": "#0B0F18", "light": "#E9ECF2"}
EDGE: Paints = {"dark": ("#8EA0C4", 0xB0), "light": ("#8791A6", 0x40)}
GRID: Paints = {"dark": ("#B8C6E6", 0xE8), "light": ("#8791A6", 0xC8)}
BAND: Paints = {"dark": ("#B8C6E6", 0xF8), "light": ("#8791A6", 0xF0)}
OCTAVE: Paints = {"dark": ("#B8C6E6", 0xC8), "light": ("#6C7690", 0x90)}
LABEL: Paints = {"dark": ("#A9B7D6", 0x40), "light": ("#59627A", 0x30)}
UPCOMING: Paints = {"dark": ("#8FA6DA", 0x80), "light": ("#4C63C4", 0x80)}
UPCOMING_LINK: Paints = {"dark": ("#8FA6DA", 0xA0), "light": ("#4C63C4", 0x98)}
SUNG: Paints = {"dark": ("#6F97FF", 0x10), "light": ("#2F49D1", 0x00)}
HIGHLIGHT: Paints = {"dark": ("#6F97FF", 0xD8), "light": ("#2F49D1", 0xE0)}
HIGHLIGHT_LINE: Paints = {"dark": ("#6F97FF", 0x98), "light": ("#2F49D1", 0xA0)}
GLOW: Paints = {"dark": ("#5B86FF", 0x00), "light": ("#2F49D1", 0x30)}
NOW: Paints = {"dark": ("#DCE7FF", 0x00), "light": ("#2F49D1", 0x00)}
INK: Paints = {"dark": ("#F2F6FF", 0x00), "light": ("#20242E", 0x00)}
TEAL: Paints = {"dark": ("#7FB3C8", 0x30), "light": ("#3F7F97", 0x20)}
TEAL_FAINT: Paints = {"dark": ("#7FB3C8", 0xB8), "light": ("#3F7F97", 0xB0)}
TEAL_LINE: Paints = {"dark": ("#7FB3C8", 0xB0), "light": ("#3F7F97", 0xA8)}
MINT: Paints = {"dark": ("#86B8A8", 0x30), "light": ("#3E8270", 0x20)}
TICK: Paints = {"dark": ("#F2F6FF", 0x78), "light": ("#20242E", 0x70)}
CLEAR: Paints = {"dark": ("#000000", 0xFF), "light": ("#000000", 0xFF)}
# 바탕이 옅어도 글자가 배경에 묻히지 않게 하는 외곽선
HALO: Paints = {tone: (value, 0x50) for tone, value in PANEL.items()}


def faded(paints: Paints, alpha: int) -> Paints:
    """같은 색을 다른 투명도로."""
    return {tone: (value, alpha) for tone, (value, _) in paints.items()}
