"""곡 정보 카드와 카운트다운 이벤트."""

from __future__ import annotations

from thebooth import lyric_theme
from thebooth.subtitle_look import SubtitleLook
from thebooth.subtitles.colors import text_color
from thebooth.subtitles.events import Lettering, Spot, event
from thebooth.subtitles.flow import split_anchor
from thebooth.subtitles.header import hangul
from thebooth.subtitles.karaoke import escape
from thebooth.subtitles.typefaces import Faces
from thebooth.subtitles.widths import box_width_factor, fit_card
from thebooth.video_options import coordinate, dimensions, scale, timestamp

Countdown = tuple[tuple[float, float], Spot]  # ((시작, 끝), 자리)


def _flat(style: str, look: SubtitleLook) -> str:
    """칸을 나눈 레이아웃에서 바탕에 맞춘 글자색. 외곽선과 그림자는 없앤다."""
    if look.layout.split is None:
        return ""
    return f"{{\\bord0\\shad0{text_color(style, look.shade.first)}}}"


def _split_card_events(
    title: str, artist: str | None, end: float, look: SubtitleLook, faces: Faces | None
) -> tuple[list[str], int]:
    """가사 칸 안에서 가사와 같은 쪽을 맞춘 곡 정보 카드와, 많이 줄여야 하는 줄 수."""
    split, resolution = look.layout.split, look.resolution
    assert split is not None
    left, top, right, bottom = split.lyrics
    middle = (top + bottom) / 2
    anchor, x = split_anchor(split)
    area = ",".join(str(coordinate(value, resolution)) for value in split.lyrics)
    rows = [("CARD", title, 64.0, middle - 32 if artist else middle)]
    if artist:
        rows.append(("CARDSUB", artist, 36.0, middle + 33))
    events: list[str] = []
    overflow_count = 0
    for style, text, nominal, y in rows:
        font = lyric_theme.line_font(look.theme, style, escape(text))
        face = "PRON" if style == "CARDSUB" or hangul(text) else "JP"
        own = font.metrics if font is not None else None
        width = box_width_factor(text, face, faces, own) * nominal
        ratio = min(1.0, (right - left) / width) if width > 0 else 1.0
        overflow_count += int(ratio < 0.6)
        content = f"{{\\fad(200,200)\\clip({area})}}{_flat(style, look)}{escape(text)}"
        spot = Spot(anchor - 3, coordinate(x, resolution), coordinate(y, resolution))
        lettering = Lettering(nominal, nominal * ratio, font)
        times = f"{timestamp(0)},{timestamp(end)}"
        events.append(event(times, style, spot, content, lettering, scale(resolution)))
    return events, overflow_count


def card_events(
    title: str, artist: str | None, end: float, look: SubtitleLook, faces: Faces | None
) -> tuple[list[str], int]:
    """곡 정보 카드와, 줄여도 화면을 넘는 줄 수."""
    if look.layout.split is not None:
        return _split_card_events(title, artist, end, look, faces)
    resolution, theme = look.resolution, look.theme
    width, height = dimensions(resolution)
    times = f"{timestamp(0)},{timestamp(end)}"
    clip = f"{{\\clip(0,0,{width},{height})}}"
    rows = [("CARD", title, 64, 320 if artist else 360)]
    if artist:
        rows.append(("CARDSUB", artist, 36, 385))
    events: list[str] = []
    overflow_count = 0
    for style, text, nominal, y in rows:
        font = lyric_theme.line_font(theme, style, escape(text))
        size, overflow = fit_card(text, nominal, font.metrics if font else None)
        overflow_count += int(overflow)
        spot = Spot(5, coordinate(640, resolution), coordinate(y, resolution))
        content = r"{\fad(200,200)}" + clip + escape(text)
        lettering = Lettering(nominal, size, font)
        events.append(event(times, style, spot, content, lettering, scale(resolution)))
    return events, overflow_count


def countdown_events(countdowns: list[Countdown], card_end: float, look: SubtitleLook) -> list[str]:
    """줄이 시작하기 전 1초마다 하나씩 줄어드는 점. 카드가 보이는 동안은 뺀다."""
    events: list[str] = []
    for (begin, end), spot in countdowns:
        begin = max(begin, card_end)
        begin_cs, end_cs = round(begin * 100), round(end * 100)
        for dots in (3, 2, 1):
            left, right = end_cs - dots * 100, end_cs - (dots - 1) * 100
            if left < begin_cs:
                continue
            times = f"{timestamp(left / 100)},{timestamp(right / 100)}"
            lettering = Lettering(40, font=lyric_theme.line_font(look.theme, "COUNTDOWN", "●"))
            content = _flat("COUNTDOWN", look) + "●" * dots
            events.append(
                event(times, "COUNTDOWN", spot, content, lettering, scale(look.resolution))
            )
    return events
