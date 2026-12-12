"""길쭉한 칸: 위는 보컬 음량 파형, 아래는 음높이 줄에 칸을 흩뿌린 히트맵.

둘 다 일정한 속도로 왼쪽으로 흐른다. 히트맵은 음높이를 열 줄로 나눠 부르는 음의 줄에 작은 칸을
놓고, 칸의 진하기는 그때 음량이다. 재생선만 진하게, 나머지는 옅게 둔다.
"""

from __future__ import annotations

import math
from typing import TYPE_CHECKING

from thebooth.visualizer.canvas import Canvas, rect, rounded
from thebooth.visualizer.common import Scene, fade_tag, level_at, note_range, panel, spans, wide_box
from thebooth.visualizer.palette import GRID, MINT, SUNG, TEAL, UPCOMING, faded

if TYPE_CHECKING:
    from thebooth.melody import Note
    from thebooth.tone import Shade
    from thebooth.video_options import Resolution

PADDING = 18.0
LINE_RATIO = 0.42  # 재생선 위치(칸 폭 대비)
WINDOW_SECONDS = 11.0  # 칸 폭에 보이는 시간
BASELINE = 40.0  # 칸 위에서 파형 바닥선까지
WAVE_HEIGHT = 22.0
WAVE_STEP, WAVE_WIDTH = 6.0, 2.8
HEAT_TOP = 50.0
ROWS, ROW_HEIGHT, ROW_GAP = 10, 3.6, 1.6
CELL_STEP, CELL_WIDTH = 9.0, 7.0
CHUNK_SECONDS = 4.0  # 흐르는 도형을 이 길이씩 나눠 그린다
SPAN_JOIN_SECONDS = 1.0
SHADES = 4  # 칸 진하기 단계
# 단계별 (지난 칸, 다가올 칸) 불투명도 0~1
CELL_OPACITY = tuple(
    (0.2 + 0.55 * (i + 0.5) / SHADES, 0.08 + 0.22 * (i + 0.5) / SHADES) for i in range(SHADES)
)


def _alpha(opacity: float) -> int:
    return round(255 * (1 - opacity))


def events(scene: Scene, resolution: Resolution, shade: Shade, opacity: int) -> list[str]:
    notes = scene.notes
    box = wide_box(scene.square is not None)
    left, top, right, bottom = box
    start_x, end_x = left + PADDING, right - PADDING
    line = start_x + (end_x - start_x) * LINE_RATIO
    speed = (end_x - start_x) / WINDOW_SECONDS
    lead, trail = (end_x - line) / speed, (line - start_x) / speed
    frame, flowing, now = (Canvas(resolution, shade) for _ in range(3))
    visible = spans([(max(0.0, n.start - lead), n.end + trail) for n in notes], SPAN_JOIN_SECONDS)
    fade = fade_tag()
    for span in visible:
        panel(frame, span, box, opacity)
        frame.shape(
            "VIZPANEL",
            span,
            (start_x, top + BASELINE),
            faded(GRID, 0xE0),
            rect(0, 0, end_x - start_x, 1.1),
            fade,
        )
        dots = " ".join(rounded(6, 6, i * 11, 0) for i in range(3))
        frame.shape("VIZPANEL", span, (start_x, top + 9), faded(SUNG, 0x50), dots, fade)
        dashes = " ".join(rect(i * 52, 0, width, 2.6) for i, width in enumerate((46, 38, 42)))
        frame.shape("VIZPANEL", span, (end_x - 150, top + 11), faded(GRID, 0xD0), dashes, fade)
        now.shape(
            "VIZNOW", span, (line - 1.1, top + 8), SUNG, rect(0, 0, 2.2, bottom - top - 16), fade
        )

    low, high = note_range(notes)
    ahead, behind = (line, top, end_x, bottom), (start_x, top, line, bottom)
    flow = (line, speed)
    for span in visible:
        first = span[0] - trail
        count = math.ceil((span[1] + lead - first) / CHUNK_SECONDS)
        for index in range(count):
            begin = first + index * CHUNK_SECONDS
            finish = begin + CHUNK_SECONDS
            shown = (max(0.0, begin - lead), finish + trail)
            wave = _wave(scene, begin, finish, speed)
            if wave:
                flowing.flow(
                    "VIZ",
                    (shown[0], finish),
                    begin,
                    flow,
                    top + BASELINE - WAVE_HEIGHT,
                    ahead,
                    faded(TEAL, 0xB8),
                    wave,
                )
                flowing.flow(
                    "VIZ",
                    (begin, shown[1]),
                    begin,
                    flow,
                    top + BASELINE - WAVE_HEIGHT,
                    behind,
                    faded(MINT, 0x40),
                    wave,
                )
            for level, cells in enumerate(_cells(scene, notes, (low, high), begin, finish, speed)):
                if not cells:
                    continue
                past, upcoming = CELL_OPACITY[level]
                y = top + HEAT_TOP
                flowing.flow(
                    "VIZ",
                    (shown[0], finish),
                    begin,
                    flow,
                    y,
                    ahead,
                    faded(UPCOMING, _alpha(upcoming)),
                    cells,
                )
                flowing.flow(
                    "VIZ",
                    (begin, shown[1]),
                    begin,
                    flow,
                    y,
                    behind,
                    faded(SUNG, _alpha(past)),
                    cells,
                )
    return [*frame.lines, *flowing.lines, *now.lines]


def _wave(scene: Scene, begin: float, finish: float, speed: float) -> str:
    """[begin, finish) 구간의 음량 막대. 도형 좌표 x=0이 `begin`, 아래쪽이 바닥선이다."""
    bars: list[str] = []
    x = 0.0
    width = (finish - begin) * speed
    while x < width:
        level = level_at(scene, begin + x / speed)
        height = max(1.0, level * WAVE_HEIGHT)
        bars.append(rect(x, WAVE_HEIGHT - height, WAVE_WIDTH, height))
        x += WAVE_STEP
    return " ".join(bars)


def _cells(
    scene: Scene,
    notes: list[Note],
    midi_range: tuple[float, float],
    begin: float,
    finish: float,
    speed: float,
) -> list[str]:
    """[begin, finish) 구간 히트맵 칸을 진하기 단계별로 묶는다."""
    low, high = midi_range
    groups: list[list[str]] = [[] for _ in range(SHADES)]
    for note in notes:
        if note.end <= begin or note.start >= finish:
            continue
        row = round((high - min(max(note.midi, low), high)) / max(high - low, 1) * (ROWS - 1))
        start = max(note.start, begin)
        x = (start - begin) * speed
        stop = (min(note.end, finish) - begin) * speed
        while x < stop:
            heat = level_at(scene, begin + x / speed)
            level = min(SHADES - 1, int(heat * SHADES))
            width = min(CELL_WIDTH, stop - x)
            groups[level].append(rect(x, row * (ROW_HEIGHT + ROW_GAP), width, ROW_HEIGHT))
            if heat > 0.75:
                neighbour = row - 1 if row > ROWS // 2 else row + 1
                groups[0].append(
                    rect(x + 2, neighbour * (ROW_HEIGHT + ROW_GAP), min(4.0, width), ROW_HEIGHT)
                )
            x += CELL_STEP
    return [" ".join(group) for group in groups]
