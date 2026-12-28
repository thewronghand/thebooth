"""ASS의 스크립트 정보와 스타일 표."""

from __future__ import annotations

import unicodedata
from dataclasses import dataclass

from thebooth.video_options import Resolution, dimensions, scale

EVENT_FORMAT = "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"


@dataclass(frozen=True)
class Styles:
    """기본 줄(JP·PRON·TRANS) 말고 더 쓰는 스타일."""

    # 박스를 그릴 때의 ASS 알파
    box: int | None
    ruby: bool
    # 제목 카드에 쓸 제목. 카드가 없으면 빈 글
    card: str
    countdown: bool
    # 아랫줄에 쓸 제목. 아랫줄이 없으면 None
    footer: str | None = None
    upcoming: bool = False


FOOT_SIZE = 24.0


def hangul(text: str) -> bool:
    return any(unicodedata.name(char, "").startswith("HANGUL") for char in text)


def box_style(font: str, opacity: int) -> str:
    return (
        f"Style: BOX,{font},1,&H{opacity:02X}000000,&H{opacity:02X}000000,"
        "&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1"
    )


def _card_styles(title: str, jp_font: str, kr_font: str, factor: float) -> str:
    card_font = kr_font if hangul(title) else jp_font
    return (
        f"Style: CARD,{card_font},{64 * factor:g},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,"
        f"-1,0,0,0,100,100,0,0,1,{4 * factor:g},{2 * factor:g},5,0,0,0,1\n"
        f"Style: CARDSUB,{kr_font},{36 * factor:g},&H00E6E6E6,&H00E6E6E6,&H00000000,&H80000000,"
        f"-1,0,0,0,100,100,0,0,1,{3 * factor:g},{2 * factor:g},5,0,0,0,1\n"
    )


def header(resolution: Resolution, fonts: tuple[str, str, str], styles: Styles) -> str:
    """`[Events]`의 형식 줄까지. `fonts`는 (JP, BOX, 한글) 글꼴 이름이다."""
    width, height = dimensions(resolution)
    factor = scale(resolution)
    jp_font, box_font, kr_font = fonts
    text = (
        f"[Script Info]\nScriptType: v4.00+\nPlayResX: {width}\n"
        f"PlayResY: {height}\nWrapStyle: 2\n\n"
        "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, "
        "OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, "
        "Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, "
        "MarginV, Encoding\n"
        f"Style: JP,{jp_font},{54 * factor:g},&H00FF9A3D,&H00FFFFFF,&H00000000,&H80000000,"
        f"-1,0,0,0,100,100,{factor:g},0,1,{4 * factor:g},{2 * factor:g},7,0,0,0,1\n"
        f"Style: PRON,{kr_font},{38 * factor:g},&H00FF9A3D,&H00E6E6E6,&H00000000,&H80000000,"
        f"-1,0,0,0,100,100,{factor:g},0,1,{3 * factor:g},{2 * factor:g},7,0,0,0,1\n"
        f"Style: TRANS,{kr_font},{30 * factor:g},&H00B4B4B4,&H00B4B4B4,&H00000000,&H80000000,"
        f"0,0,0,0,100,100,0,0,1,{2 * factor:g},{factor:g},7,0,0,0,1\n"
    )
    if styles.box is not None:
        text += box_style(box_font, styles.box) + "\n"
    if styles.ruby:
        text += (
            f"Style: RUBY,{jp_font},{54 * 0.45 * factor:g},"
            "&H00FF9A3D,&H00FFFFFF,&H00000000,&H80000000,"
            f"-1,0,0,0,100,100,{factor:g},0,1,"
            f"{4 * 0.45 * factor:g},{2 * 0.45 * factor:g},8,0,0,0,1\n"
        )
    if styles.card:
        text += _card_styles(styles.card, jp_font, kr_font, factor)
    if styles.countdown:
        text += (
            f"Style: COUNTDOWN,{jp_font},{40 * factor:g},"
            "&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,"
            f"-1,0,0,0,100,100,{factor:g},0,1,{3 * factor:g},{2 * factor:g},7,0,0,0,1\n"
        )
    if styles.upcoming:
        text += (
            f"Style: NEXT,{jp_font},{54 * factor:g},&H00B4B4B4,&H00B4B4B4,&H00000000,&H80000000,"
            f"-1,0,0,0,100,100,{factor:g},0,1,0,0,7,0,0,0,1\n"
            f"Style: NEXTPRON,{kr_font},{38 * factor:g},&H00B4B4B4,&H00B4B4B4,&H00000000,"
            f"&H80000000,-1,0,0,0,100,100,{factor:g},0,1,0,0,7,0,0,0,1\n"
        )
    if styles.footer is not None:
        text += (
            f"Style: FOOT,{kr_font if hangul(styles.footer) else jp_font},{FOOT_SIZE * factor:g},"
            "&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,"
            "0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1\n"
        )
    return text + f"\n[Events]\n{EVENT_FORMAT}\n"
