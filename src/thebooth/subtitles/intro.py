"""곡 정보 카드와 카운트다운 이벤트."""

from __future__ import annotations

from thebooth import lyric_theme
from thebooth.subtitles.events import Lettering, Spot, event
from thebooth.subtitles.karaoke import escape
from thebooth.subtitles.widths import fit_card
from thebooth.video_options import Resolution, coordinate, dimensions, scale, timestamp
from thebooth.visualizer.common import VisualizerStyle

Countdown = tuple[tuple[float, float], Spot]  # ((시작, 끝), 자리)


def card_events(
    title: str, artist: str | None, end: float, resolution: Resolution, theme: VisualizerStyle
) -> tuple[list[str], int]:
    """곡 정보 카드와, 줄여도 화면을 넘는 줄 수."""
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


def countdown_events(
    countdowns: list[Countdown], card_end: float, resolution: Resolution, theme: VisualizerStyle
) -> list[str]:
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
            lettering = Lettering(40, font=lyric_theme.line_font(theme, "COUNTDOWN", "●"))
            events.append(event(times, "COUNTDOWN", spot, "●" * dots, lettering, scale(resolution)))
    return events
