"""skia로 칸을 그리는 도구: 바탕 색 전환을 따르는 색, 글꼴, 바탕, 글자."""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

import skia

from thebooth import fonts
from thebooth.tone import CHANGE_SECONDS, TEXT_CHANGE_SECONDS, Paint, Paints, Shade, Tone
from thebooth.visualizer.common import MIN_PANEL_OPACITY, Box
from thebooth.visualizer.palette import EDGE, HALO, PANEL

HALO_WIDTH = 3.2  # 글자 외곽선(양쪽으로 그려지므로 1.6px 테두리)


def _argb(paint: Paint) -> tuple[float, float, float, float]:
    value, alpha = paint
    return (
        (255 - alpha) / 255,
        int(value[1:3], 16) / 255,
        int(value[3:5], 16) / 255,
        int(value[5:7], 16) / 255,
    )


def _pack(channels: tuple[float, float, float, float], multiply: float) -> int:
    alpha, red, green, blue = channels
    a = max(0, min(255, round(alpha * multiply * 255)))
    return (a << 24) | (round(red * 255) << 16) | (round(green * 255) << 8) | round(blue * 255)


def _blend(start: Tone, end: Tone, amount: float, paints: Paints) -> tuple[float, ...]:
    before, after = _argb(paints[start]), _argb(paints[end])
    return tuple(a + (b - a) * amount for a, b in zip(before, after, strict=True))


def tone_at(shade: Shade, moment: float, seconds: float) -> tuple[Tone, Tone, float]:
    """그 순간의 바탕: (바뀌기 전, 바뀐 뒤, 바뀐 정도 0~1). 바뀌는 중이 아니면 양쪽이 같다."""
    current = shade.changes[0][1]
    for at, following in shade.changes[1:]:
        begin, finish = at - seconds / 2, at + seconds / 2
        if moment >= finish:
            current = following
        elif moment > begin:
            return current, following, (moment - begin) / seconds
        else:
            break
    return current, current, 0.0


@lru_cache(maxsize=4)
def typeface(bold: bool) -> skia.Typeface:
    """앱의 고정폭 글꼴 파일. FreeType으로 읽어 맥·Windows가 같은 방식으로 그린다."""
    source = fonts.face_source("mono-bold" if bold else "mono")
    if source is not None:
        path, index = source
        loaded = skia.FontMgr.New_Custom_Empty().makeFromFile(str(path), index)
        if loaded is not None:
            return loaded
    style = skia.FontStyle.Bold() if bold else skia.FontStyle.Normal()
    fallback = skia.FontMgr().legacyMakeTypeface("", style)
    return fallback if fallback is not None else skia.Typeface.MakeEmpty()


@lru_cache(maxsize=32)
def font(size: float, bold: bool = False) -> skia.Font:
    made = skia.Font(typeface(bold), size)
    made.setSubpixel(True)
    made.setEdging(skia.Font.Edging.kAntiAlias)
    return made


@lru_cache(maxsize=2048)
def _blob(text: str, size: float, bold: bool) -> tuple[skia.TextBlob, float, float]:
    """글자 덩어리, 폭, 세로 가운데까지의 기준선 거리."""
    face = font(size, bold)
    metrics = face.getMetrics()
    blob = skia.TextBlob.MakeFromString(text, face)
    return blob, face.measureText(text), -(metrics.fAscent + metrics.fDescent) / 2


@dataclass(frozen=True)
class Look:
    """칸을 그리는 데 필요한 설정. `opacity`는 자막 박스 불투명도(%)다."""

    shade: Shade
    opacity: int = MIN_PANEL_OPACITY

    @property
    def panel_opacity(self) -> float:
        return max(self.opacity, MIN_PANEL_OPACITY) / 100

    def color(
        self, paints: Paints, moment: float, seconds: float = CHANGE_SECONDS, multiply: float = 1.0
    ) -> int:
        start, end, amount = tone_at(self.shade, moment, seconds)
        if start == end:
            return _pack(_argb(paints[start]), multiply)
        alpha, red, green, blue = _blend(start, end, amount, paints)
        return _pack((alpha, red, green, blue), multiply)

    def fill(self, paints: Paints, moment: float, multiply: float = 1.0) -> skia.Paint:
        return skia.Paint(Color=self.color(paints, moment, multiply=multiply), AntiAlias=True)

    def stroke(
        self,
        paints: Paints,
        moment: float,
        width: float,
        *,
        multiply: float = 1.0,
        cap: skia.Paint.Cap = skia.Paint.kRound_Cap,
    ) -> skia.Paint:
        return skia.Paint(
            Color=self.color(paints, moment, multiply=multiply),
            Style=skia.Paint.kStroke_Style,
            StrokeWidth=width,
            StrokeCap=cap,
            AntiAlias=True,
        )

    def panel(self, canvas: skia.Canvas, box: Box, moment: float) -> None:
        """칸의 바탕과 1px 테두리."""
        left, top, right, bottom = box
        tone_paints: Paints = {
            tone: (value, round(255 * (1 - self.panel_opacity))) for tone, value in PANEL.items()
        }
        canvas.drawRect(
            skia.Rect.MakeLTRB(left, top, right, bottom), self.fill(tone_paints, moment)
        )
        edge = self.stroke(EDGE, moment, 1.0, cap=skia.Paint.kButt_Cap)
        edge.setAntiAlias(False)
        canvas.drawRect(skia.Rect.MakeLTRB(left + 0.5, top + 0.5, right - 0.5, bottom - 0.5), edge)

    def text(
        self,
        canvas: skia.Canvas,
        at: tuple[float, float],
        size: float,
        paints: Paints,
        body: str,
        moment: float,
        *,
        anchor: int = 4,
        bold: bool = False,
    ) -> None:
        """ASS \\an과 같은 기준점: 4는 왼쪽, 5는 가운데, 6은 오른쪽(모두 세로 가운데)."""
        blob, width, baseline = _blob(body, size, bold)
        x = at[0] - (width / 2 if anchor == 5 else width if anchor == 6 else 0.0)
        y = at[1] + baseline
        halo = self.stroke(HALO, moment, HALO_WIDTH)
        halo.setColor(self.color(HALO, moment, TEXT_CHANGE_SECONDS))
        halo.setStrokeJoin(skia.Paint.kRound_Join)
        canvas.drawTextBlob(blob, x, y, halo)
        fill = skia.Paint(Color=self.color(paints, moment, TEXT_CHANGE_SECONDS), AntiAlias=True)
        canvas.drawTextBlob(blob, x, y, fill)


def pill(left: float, top: float, width: float, height: float) -> skia.RRect:
    """양 끝이 둥근 막대. 폭과 높이가 같으면 원이다."""
    radius = min(width, height) / 2
    return skia.RRect.MakeRectXY(skia.Rect.MakeXYWH(left, top, width, height), radius, radius)
