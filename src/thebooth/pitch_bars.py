"""음표를 영상 아래 계기판에 그린다(ASS 그리기).

오른쪽은 흐르는 음정 막대다. 막대는 일정한 속도로 왼쪽으로 흐르고, 음표가 시작하는 순간 왼쪽
끝이 재생선에 닿는다. 재생선 오른쪽은 부를 음, 왼쪽은 부른 음이라 같은 막대를 두 색으로 겹쳐
그리고 재생선에서 자른다. 왼쪽은 지금 음을 보여 주는 음 시계와 수치다.
"""

from __future__ import annotations

import math
import sys
from dataclasses import replace
from typing import TYPE_CHECKING

from thebooth.tone import CHANGE_SECONDS, TEXT_CHANGE_SECONDS, Paints, Shade, Tone, color
from thebooth.video_options import Resolution, alpha, scale, timestamp

if TYPE_CHECKING:
    from collections.abc import Callable

    from thebooth.melody import Note

# 720p 기준 좌표. 세 줄 가사의 아래쪽 자막 박스가 589에서 끝나므로 계기판은 그 아래에 둔다.
PANEL_LEFT, PANEL_TOP, PANEL_RIGHT, PANEL_BOTTOM = 40.0, 598.0, 1240.0, 708.0
ROLL_LEFT = 306.0  # 이 왼쪽은 음 시계와 수치
LINE_X = 460.0
ROLL_PADDING = 8.0
SPEED = 165.0  # 초당 px
BAR_HEIGHT = 5.0
BAR_GAP = 1.0  # 이어지는 음표 사이 틈
MIN_BAR_WIDTH = 5.0
LINK_SECONDS = 0.35  # 이보다 짧은 틈은 다음 음까지 선으로 잇는다
MIN_SEMITONES = 12  # 음역이 좁은 곡에서 반음 차이가 과장되지 않게 하는 최소 범위
MIN_GRID_STEP = 5.0  # 반음 줄 간격이 이보다 좁으면 온음마다 긋는다
DIAL_X, DIAL_RADIUS = 98.0, 41.0
LABEL_X, VALUE_X = 160.0, 206.0
HOLD_SECONDS = 0.25  # 이보다 짧은 틈에서는 지금 음 표시를 끄지 않는다
MIN_NOW_SECONDS = 0.12
SPAN_JOIN_SECONDS = 1.0  # 이보다 짧은 빈틈에서는 계기판을 껐다 켜지 않는다
FADE_MS = 200

NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
INTERVALS = ("", "m2", "M2", "m3", "M3", "P4", "TT", "P5", "m6", "M6", "m7", "M7", "P8")

Intervals = list[tuple[float, float]]

# 바탕의 투명도는 자막 박스와 같은 설정을 쓴다.
PANEL: dict[Tone, str] = {"dark": "#0B0F18", "light": "#E9ECF2"}
EDGE: Paints = {"dark": ("#8EA0C4", 0xB0), "light": ("#8791A6", 0x40)}
GRID: Paints = {"dark": ("#B8C6E6", 0xDC), "light": ("#8791A6", 0xB0)}
OCTAVE: Paints = {"dark": ("#B8C6E6", 0xA0), "light": ("#6C7690", 0x60)}
LABEL: Paints = {"dark": ("#A9B7D6", 0x18), "light": ("#59627A", 0x10)}
UPCOMING: Paints = {"dark": ("#8FA6DA", 0x58), "light": ("#4C63C4", 0x50)}
UPCOMING_LINK: Paints = {"dark": ("#8FA6DA", 0x98), "light": ("#4C63C4", 0x90)}
SUNG: Paints = {"dark": ("#6F97FF", 0x00), "light": ("#2F49D1", 0x00)}
SUNG_LINK: Paints = {"dark": ("#6F97FF", 0x90), "light": ("#2F49D1", 0x80)}
GLOW: Paints = {"dark": ("#5B86FF", 0x10), "light": ("#2F49D1", 0x40)}
NOW: Paints = {"dark": ("#DCE7FF", 0x00), "light": ("#2F49D1", 0x00)}
INK: Paints = {"dark": ("#F2F6FF", 0x00), "light": ("#20242E", 0x00)}
CLEAR: Paints = {"dark": ("#000000", 0xFF), "light": ("#000000", 0xFF)}
# 바탕이 옅어도 글자가 배경에 묻히지 않게 하는 외곽선
HALO: Paints = {tone: (value, 0x50) for tone, value in PANEL.items()}


def mono_font() -> str:
    if sys.platform == "darwin":
        return "Menlo"
    if sys.platform == "win32":
        return "Consolas"
    return "DejaVu Sans Mono"


def note_name(midi: int) -> str:
    return f"{NAMES[midi % 12]}{midi // 12 - 1}"


def transpose(notes: list[Note], semitones: int) -> list[Note]:
    """부르는 키의 음이름이 나오도록 음표를 옮긴다."""
    return [replace(note, midi=note.midi + semitones) for note in notes]


def styles() -> str:
    """도형(BAR*)과 글자(BARTEXT) 스타일. 색은 이벤트에서 정한다."""
    shape = "Arial,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7"
    text = shape.replace("Arial", mono_font())
    return "".join(
        f"Style: {name},{body},0,0,0,1\n"
        for name, body in (
            ("BARPANEL", shape),
            ("BAR", shape),
            ("BARSUNG", shape),
            ("BARLINK", shape),
            ("BARNOW", shape),
            ("BARTEXT", text),
        )
    )


def _range(notes: list[Note]) -> tuple[float, float]:
    """잘못 잡힌 음 몇 개가 전체 높이를 누르지 않게 위아래 2%는 끝에 붙인다."""
    midi = sorted(note.midi for note in notes)
    last = len(midi) - 1
    low, high = float(midi[math.floor(last * 0.02)]), float(midi[math.ceil(last * 0.98)])
    missing = MIN_SEMITONES - (high - low)
    return (low - missing / 2, high + missing / 2) if missing > 0 else (low, high)


def _path(points: list[tuple[str, tuple[float, ...]]]) -> str:
    """\\p4(1/8px) 좌표의 도형."""
    return " ".join(f"{op} " + " ".join(str(round(v * 8)) for v in values) for op, values in points)


def _rounded(width: float, height: float) -> str:
    """양 끝이 둥근 막대. 폭과 높이가 같으면 원이다."""
    r = min(width, height) / 2
    k = r * 0.55228475
    return _path(
        [
            ("m", (r, 0)),
            ("l", (width - r, 0)),
            ("b", (width - r + k, 0, width, r - k, width, r)),
            ("l", (width, height - r)),
            ("b", (width, height - r + k, width - r + k, height, width - r, height)),
            ("l", (r, height)),
            ("b", (r - k, height, 0, height - r + k, 0, height - r)),
            ("l", (0, r)),
            ("b", (0, r - k, r - k, 0, r, 0)),
        ]
    )


def _rect(left: float, top: float, width: float, height: float) -> str:
    right, bottom = left + width, top + height
    return _path([("m", (left, top)), ("l", (right, top, right, bottom, left, bottom))])


def _stroke(x1: float, y1: float, x2: float, y2: float, width: float) -> str:
    """두 점을 잇는 두께 있는 선."""
    length = math.hypot(x2 - x1, y2 - y1) or 1.0
    dx, dy = -(y2 - y1) / length * width / 2, (x2 - x1) / length * width / 2
    return _path(
        [
            ("m", (x1 + dx, y1 + dy)),
            ("l", (x2 + dx, y2 + dy, x2 - dx, y2 - dy, x1 - dx, y1 - dy)),
        ]
    )


def _circle(radius: float) -> str:
    points = [(radius * math.cos(a), radius * math.sin(a)) for a in _turns(60)]
    return _path([("m", points[0]), ("l", tuple(v for point in points[1:] for v in point))])


def _turns(count: int) -> list[float]:
    return [2 * math.pi * index / count for index in range(count)]


def _spans(intervals: Intervals) -> Intervals:
    spans: Intervals = []
    for start, end in sorted(intervals):
        if spans and start - spans[-1][1] < SPAN_JOIN_SECONDS:
            spans[-1] = (spans[-1][0], max(spans[-1][1], end))
        else:
            spans.append((start, end))
    return spans


def _held(notes: list[Note]) -> list[tuple[float, float, int]]:
    """지금 음 표시가 켜져 있는 (시작, 끝, midi). 짧은 틈은 앞 음이 이어서 채운다."""
    held: list[tuple[float, float, int]] = []
    for index, note in enumerate(notes):
        end = max(note.end, note.start + MIN_NOW_SECONDS)
        if index + 1 < len(notes):
            following = notes[index + 1].start
            if following < end or following - note.end < HOLD_SECONDS:
                end = following
        if end > note.start:
            held.append((note.start, end, note.midi))
    return held


def _step_text(previous: int | None, midi: int) -> str:
    change = 0 if previous is None else midi - previous
    if change == 0:
        return "—"
    interval = f" · {INTERVALS[abs(change)]}" if abs(change) < len(INTERVALS) else ""
    return f"{change:+d}{interval} {'▲' if change > 0 else '▼'}"


class _Canvas:
    """720p 좌표를 출력 해상도로 옮겨 이벤트를 쌓는다."""

    def __init__(self, resolution: Resolution, shade: Shade) -> None:
        self.factor = scale(resolution)
        self.shade = shade
        self.lines: list[str] = []

    def add(self, style: str, start: float, end: float, tags: str, body: str) -> None:
        if timestamp(start) != timestamp(end):
            self.lines.append(
                f"Dialogue: 0,{timestamp(start)},{timestamp(end)},{style},,0,0,0,,{{{tags}}}{body}"
            )

    def paint(
        self,
        span: tuple[float, float],
        fill: Paints,
        outline: Paints | None = None,
        seconds: float = CHANGE_SECONDS,
    ) -> str:
        return self.shade.tags(
            *span,
            lambda tone: color(fill[tone]) + (color(outline[tone], 3) if outline else ""),
            seconds,
        )

    def shape(
        self,
        style: str,
        span: tuple[float, float],
        at: tuple[float, float],
        fill: Paints,
        drawing: str,
        tags: str = "",
        outline: Paints | None = None,
    ) -> None:
        x, y = (value * self.factor for value in at)
        self.add(
            style,
            *span,
            f"\\an7\\pos({x:g},{y:g}){self._zoom()}{self.paint(span, fill, outline)}{tags}\\p4",
            drawing,
        )

    def text(
        self,
        span: tuple[float, float],
        at: tuple[float, float],
        size: float,
        fill: Paints,
        body: str,
        tags: str = "",
    ) -> None:
        x, y = (value * self.factor for value in at)
        self.add(
            "BARTEXT",
            *span,
            f"\\an4\\pos({x:g},{y:g})\\fs{size * self.factor:g}\\bord{1.6 * self.factor:g}"
            f"{self.paint(span, fill, HALO, TEXT_CHANGE_SECONDS)}{tags}",
            body,
        )

    def clip(self, left: float, right: float) -> str:
        edges = (left, PANEL_TOP, right, PANEL_BOTTOM)
        return "\\clip(" + ",".join(str(round(edge * self.factor)) for edge in edges) + ")"

    def flow(
        self,
        style: str,
        span: tuple[float, float],
        start: float,
        y: float,
        window: tuple[float, float],
        fill: Paints,
        drawing: str,
    ) -> None:
        """`start`에 왼쪽 끝이 재생선에 닿도록 흐르는 도형."""
        # 이벤트 시각은 1/100초로 잘리므로 자른 시각에서 위치를 다시 구한다.
        first, last = math.floor(span[0] * 100) / 100, math.ceil(span[1] * 100) / 100
        x1, x2 = ((LINE_X + (start - at) * SPEED) * self.factor for at in (first, last))
        level = y * self.factor
        self.add(
            style,
            first,
            last,
            f"\\an7\\move({x1:.2f},{level:.2f},{x2:.2f},{level:.2f}){self.clip(*window)}"
            f"{self._zoom()}{self.paint((first, last), fill)}\\p4",
            drawing,
        )

    def _zoom(self) -> str:
        return "" if self.factor == 1 else f"\\fscx{self.factor * 100:g}\\fscy{self.factor * 100:g}"


def _flow(canvas: _Canvas, notes: list[Note], level: Callable[[float], float]) -> Intervals:
    """막대와 음을 잇는 선을 그리고, 각 음표가 화면에 있는 구간을 돌려준다."""
    lead, trail = (PANEL_RIGHT - LINE_X) / SPEED, (LINE_X - ROLL_LEFT) / SPEED
    ahead, behind = (LINE_X, PANEL_RIGHT), (ROLL_LEFT, LINE_X)

    def draw(
        style: str, start: float, width: float, y: float, paints: tuple[Paints, Paints], path: str
    ) -> None:
        passed = start + width / SPEED
        upcoming, sung = paints
        canvas.flow(style, (max(0.0, start - lead), passed), start, y, ahead, upcoming, path)
        sung_style = "BARSUNG" if style == "BAR" else style
        canvas.flow(sung_style, (start, passed + trail), start, y, behind, sung, path)

    for note, following in zip(notes, notes[1:], strict=False):
        gap = following.start - note.end
        rise = level(following.midi) - level(note.midi)
        if 0 <= gap < LINK_SECONDS and rise:
            path = _stroke(0, 0, gap * SPEED + 1, rise, 1.3)
            paints = (UPCOMING_LINK, SUNG_LINK)
            width = gap * SPEED + 1
            draw("BARLINK", note.end, width, level(note.midi), paints, path)
    visible: Intervals = []
    for note in notes:
        width = max((note.end - note.start) * SPEED - BAR_GAP, MIN_BAR_WIDTH)
        path = _rounded(width, BAR_HEIGHT)
        y = level(note.midi) - BAR_HEIGHT / 2
        draw("BAR", note.start, width, y, (UPCOMING, SUNG), path)
        visible.append((max(0.0, note.start - lead), note.start + width / SPEED + trail))
    return visible


def _dial(midi: int, radius: float = DIAL_RADIUS) -> tuple[float, float]:
    """음 시계에서 음이름의 자리. C가 12시, 반음마다 30도."""
    angle = 2 * math.pi * (midi % 12) / 12
    return radius * math.sin(angle), -radius * math.cos(angle)


def _frame(
    canvas: _Canvas, span: tuple[float, float], rows: dict[int, float], opacity: int
) -> None:
    """계기판 바탕, 반음 격자, 음 시계 눈금."""
    fade = f"\\fad({FADE_MS},{FADE_MS})"
    width, height = PANEL_RIGHT - PANEL_LEFT, PANEL_BOTTOM - PANEL_TOP

    def draw(at: tuple[float, float], fill: Paints, *paths: str) -> None:
        canvas.shape("BARPANEL", span, at, fill, " ".join(paths), fade)

    panel: Paints = {tone: (value, alpha(opacity)) for tone, value in PANEL.items()}
    draw((PANEL_LEFT, PANEL_TOP), panel, _rect(0, 0, width, height))
    draw(
        (PANEL_LEFT, PANEL_TOP),
        EDGE,
        _rect(0, 0, width, 1),
        _rect(0, height - 1, width, 1),
        _rect(0, 1, 1, height - 2),
        _rect(width - 1, 1, 1, height - 2),
        _rect(ROLL_LEFT - PANEL_LEFT, 1, 1, height - 2),
    )
    left, roll = ROLL_LEFT + 1, PANEL_RIGHT - ROLL_LEFT - 2
    lines = [_rect(0, y - PANEL_TOP - 0.5, roll, 1) for midi, y in rows.items() if midi % 12]
    octaves = {midi: y - PANEL_TOP for midi, y in rows.items() if midi % 12 == 0}
    draw((left, PANEL_TOP), GRID, *lines)
    for midi, y in octaves.items():
        draw((left, PANEL_TOP), OCTAVE, _rect(0, y - 0.5, roll, 1))
        at = (left + 6, PANEL_TOP + min(max(y, 9), height - 9))
        canvas.text(span, at, 13, LABEL, note_name(midi), fade)
    center = (DIAL_X, (PANEL_TOP + PANEL_BOTTOM) / 2)
    for ratio in (1, 2 / 3, 1 / 3):
        ring = f"\\bord{0.6 * canvas.factor:g}{fade}"
        path = _circle(DIAL_RADIUS * ratio)
        canvas.shape("BARPANEL", span, center, CLEAR, path, ring, OCTAVE)
    draw(center, GRID, *(_stroke(0, 0, *_dial(midi), 1) for midi in range(12)))
    ticks = (_dial(midi) for midi in range(12))
    draw(center, LABEL, *(_rect(x - 1.5, y - 1.5, 3, 3) for x, y in ticks))
    for row, label in enumerate(("NOTE", "FREQ", "STEP")):
        canvas.text(span, (LABEL_X, _row(row)), 13, LABEL, label, fade)


def _row(index: int) -> float:
    return (PANEL_TOP + PANEL_BOTTOM) / 2 + (index - 1) * 27


def _now(
    canvas: _Canvas,
    span: tuple[float, float],
    y: float,
    midi: int,
    previous: int | None,
    trail: list[int],
) -> None:
    """지금 부르는 음: 재생선 위의 빛, 음 시계 바늘, 수치."""
    center = (DIAL_X, (PANEL_TOP + PANEL_BOTTOM) / 2)
    x, dy = _dial(midi)
    path = [*trail, midi]
    links = [
        _stroke(*_dial(before), *_dial(after), 1.2)
        for before, after in zip(path, path[1:], strict=False)
        if before % 12 != after % 12
    ]
    if links:
        canvas.shape("BARNOW", span, center, UPCOMING_LINK, " ".join(links))
    canvas.shape("BARNOW", span, center, SUNG, _stroke(0, 0, x, dy, 2.4))
    spots = (
        ((LINE_X, y), (26.0, 18.0), 9, canvas.clip(ROLL_LEFT, PANEL_RIGHT)),
        ((center[0] + x, center[1] + dy), (16.0, 16.0), 5, canvas.clip(PANEL_LEFT, ROLL_LEFT)),
    )
    for (cx, cy), (width, height), blur, clip in spots:
        glow = f"\\blur{blur * canvas.factor:g}\\fad(50,120){clip}"
        at = (cx - width / 2, cy - height / 2)
        canvas.shape("BARNOW", span, at, GLOW, _rounded(width, height), glow)
        canvas.shape("BARNOW", span, (cx - 4, cy - 4), NOW, _rounded(8, 8))
    frequency = 440 * 2 ** ((midi - 69) / 12)
    canvas.text(span, (VALUE_X, _row(0)), 18, SUNG, note_name(midi), "\\b1")
    canvas.text(span, (VALUE_X, _row(1)), 15, INK, f"{frequency:.1f} Hz")
    canvas.text(span, (VALUE_X, _row(2)), 15, INK, _step_text(previous, midi))


def events(notes: list[Note], resolution: Resolution, shade: Shade, opacity: int) -> list[str]:
    """계기판 이벤트. 가사보다 먼저 넣으면 같은 레이어에서 가사 아래에 그려진다."""
    if not notes:
        return []
    low, high = _range(notes)
    bottom, top = low - 1, high + 1
    step = (PANEL_BOTTOM - PANEL_TOP - 2 * ROLL_PADDING) / (top - bottom)

    def row(midi: float) -> float:
        return PANEL_BOTTOM - ROLL_PADDING - (midi - bottom) * step

    def level(midi: float) -> float:
        return row(min(max(midi, low), high))

    every = 1 if step >= MIN_GRID_STEP else 2
    shown = range(math.ceil(bottom), math.floor(top) + 1)
    rows = {midi: row(midi) for midi in shown if midi % 12 % every == 0}

    flowing = _Canvas(resolution, shade)
    visible = _flow(flowing, notes, level)
    frame = _Canvas(resolution, shade)
    for span in _spans(visible):
        _frame(frame, span, rows, opacity)
    now = _Canvas(resolution, shade)
    for span in _spans(visible):
        now.shape(
            "BARNOW",
            span,
            (LINE_X - 0.75, PANEL_TOP),
            INK,
            _rect(0, 0, 1.5, PANEL_BOTTOM - PANEL_TOP),
            f"\\fad({FADE_MS},{FADE_MS})",
        )
    previous: int | None = None
    trail: list[int] = []
    for start, end, midi in _held(notes):
        _now(now, (start, end), level(midi), midi, previous, trail)
        previous = midi
        trail = [*trail[-2:], midi]
    return [*frame.lines, *flowing.lines, *now.lines]
