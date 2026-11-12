"""ASS 자막: 가사와 발음의 글자별 채움 타이밍을 만든다."""

import os
import sys
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

from thebooth import output
from thebooth.align import Alignment
from thebooth.lyrics import LyricUnit

TimedChar = tuple[str, float, float]


@dataclass
class _Block:
    chars: list[TimedChar]
    show: float
    hide: float


def fonts() -> tuple[str, str]:
    if sys.platform == "darwin":
        return "Hiragino Sans", "Apple SD Gothic Neo"
    if sys.platform == "win32":
        return "Yu Gothic", "Malgun Gothic"
    return "Noto Sans CJK JP", "Noto Sans CJK KR"


def _escape(text: str) -> str:
    return text.replace("\\", "＼").replace("{", "｛").replace("}", "｝")


def _timestamp(seconds: float) -> str:
    cs = max(round(seconds * 100), 0)
    hours, cs = divmod(cs, 360000)
    minutes, cs = divmod(cs, 6000)
    secs, cs = divmod(cs, 100)
    return f"{hours}:{minutes:02d}:{secs:02d}.{cs:02d}"


def _kara(items: list[TimedChar], show: float) -> str:
    out: list[str] = []
    cursor = round(show * 100)
    for char, start, end in items:
        start_cs = max(cursor, round(start * 100))
        end_cs = max(start_cs, round(end * 100))
        if start_cs > cursor:
            out.append(f"{{\\k{start_cs - cursor}}}")
        out.append(f"{{\\kf{end_cs - start_cs}}}{_escape(char)}")
        cursor = end_cs
    return "".join(out)


def _characters(unit: LyricUnit, alignment: Alignment) -> list[TimedChar]:
    timed: list[TimedChar] = []
    for index, number, text in zip(
        unit.line_indices, unit.line_numbers, unit.line_texts, strict=True
    ):
        actual = "".join(c for word in alignment[index] for c in word.text if not c.isspace())
        expected = "".join(c for c in text if not c.isspace())
        if actual != expected:
            raise ValueError(f"가사 {number}번째 줄의 정렬 결과가 일치하지 않습니다.")
        for word in alignment[index]:
            chars = [char for char in word.text if not char.isspace()]
            if not chars:
                continue
            duration = (word.end - word.start) / len(chars)
            timed.extend(
                (char, word.start + i * duration, word.start + (i + 1) * duration)
                for i, char in enumerate(chars)
            )
    if not timed:
        raise ValueError(f"가사 {unit.line_numbers[0]}번째 줄의 정렬 결과에 글자가 없습니다.")
    result: list[TimedChar] = []
    offset = 0
    for char in unit.text:
        if char.isspace():
            time = result[-1][2] if result else timed[0][1]
            result.append((char, time, time))
        else:
            _, start, end = timed[offset]
            result.append((char, start, end))
            offset += 1
    return result


def _is_pronunciation_syllable(char: str) -> bool:
    return not char.isspace() and not unicodedata.category(char).startswith(("P", "S"))


def _pronunciation(unit: LyricUnit, chars: list[TimedChar]) -> list[TimedChar]:
    start, end = chars[0][1], chars[-1][2]
    marks = [(0.0, start)]
    total = 0.0
    for (_, char_start, char_end), weight in zip(chars, unit.weights, strict=True):
        if weight:
            marks.append((total, char_start))
            total += weight
            marks.append((total, char_end))

    def at(value: float) -> float:
        if total == 0:
            return start + (end - start) * value
        for (left, t0), (right, t1) in zip(marks, marks[1:], strict=False):
            if left <= value <= right:
                return t0 if left == right else t0 + (t1 - t0) * (value - left) / (right - left)
        return end

    pron = unit.pronunciation or ""

    count = sum(_is_pronunciation_syllable(c) for c in pron)
    ratio = (total if total else 1.0) / max(count, 1)
    result: list[TimedChar] = []
    index = 0
    for char in pron:
        if not _is_pronunciation_syllable(char):
            time = result[-1][2] if result else start
            result.append((char, time, time))
        else:
            result.append((char, at(index * ratio), at((index + 1) * ratio)))
            index += 1
    return result


def _fit_font(text: str, size: float, spacing: float) -> tuple[float | None, bool]:
    """글꼴별 계측 대신 전각·그 외 폭의 근사치를 써 OS마다 같은 기준으로 축소한다."""
    width_factor = sum(
        0.3 if c.isspace() else 1.0 if unicodedata.east_asian_width(c) in ("W", "F") else 0.55
        for c in text
    )
    gaps = max(len(text) - 1, 0) * spacing
    if width_factor * size + gaps <= 1120:
        return None, False
    fitted = max(size * 0.6, int((1120 - gaps) / width_factor * 10) / 10)
    return fitted, width_factor * fitted + gaps > 1120


def _blocks(units: list[LyricUnit], alignment: Alignment) -> list[_Block]:
    blocks: list[_Block] = []
    for index, unit in enumerate(units):
        chars = _characters(unit, alignment)
        start, end = chars[0][1], chars[-1][2]
        show, hide = max(start - 1, 0.0), end + 0.6
        if index >= 2:
            previous = blocks[index - 2]
            show = max(show, previous.hide)
            if start - show < 0.2:
                previous.hide = min(previous.hide, max(previous.chars[-1][2], start - 0.2))
                show = previous.hide
            if show > end:
                raise ValueError(
                    f"가사 {unit.line_numbers[0]}번째 줄의 표시 시간을 배치할 수 없습니다."
                )
        blocks.append(_Block(chars, show, hide))
    return blocks


def generate(units: list[LyricUnit], alignment: Alignment) -> str:
    return generate_with_warnings(units, alignment)[0]


def generate_with_warnings(units: list[LyricUnit], alignment: Alignment) -> tuple[str, int]:
    jp_font, kr_font = fonts()
    header = (
        "[Script Info]\nScriptType: v4.00+\nPlayResX: 1280\nPlayResY: 720\nWrapStyle: 2\n\n"
        "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, "
        "OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, "
        "Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, "
        "MarginV, Encoding\n"
        f"Style: JP,{jp_font},54,&H00FF9A3D,&H00FFFFFF,&H00000000,&H80000000,"
        "-1,0,0,0,100,100,1,0,1,4,2,7,0,0,0,1\n"
        f"Style: PRON,{kr_font},38,&H00FF9A3D,&H00E6E6E6,&H00000000,&H80000000,"
        "-1,0,0,0,100,100,1,0,1,3,2,7,0,0,0,1\n"
        f"Style: TRANS,{kr_font},30,&H00B4B4B4,&H00B4B4B4,&H00000000,&H80000000,"
        "0,0,0,0,100,100,0,0,1,2,1,7,0,0,0,1\n\n"
        "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, "
        "MarginV, Effect, Text\n"
    )
    blocks = _blocks(units, alignment)
    events: list[str] = []
    overflow_count = 0
    for index, (unit, block) in enumerate(zip(units, blocks, strict=True)):
        chars, show, hide = block.chars, block.show, block.hide
        top = index % 2 == 0
        anchor, x, y = (7, 80, 90) if top else (9, 1200, 400)
        times = f"{_timestamp(show)},{_timestamp(hide)}"

        size, overflow = _fit_font(unit.text, 54, 1)
        overflow_count += int(overflow)
        events.append(_event(times, "JP", anchor, x, y, _kara(chars, show), size))
        if unit.pronunciation is not None:
            size, overflow = _fit_font(unit.pronunciation, 38, 1)
            overflow_count += int(overflow)
            events.append(
                _event(
                    times, "PRON", anchor, x, y + 72, _kara(_pronunciation(unit, chars), show), size
                )
            )
        if unit.translation is not None:
            size, overflow = _fit_font(unit.translation, 30, 0)
            overflow_count += int(overflow)
            events.append(
                _event(times, "TRANS", anchor, x, y + 122, _escape(unit.translation), size)
            )
    return header + "\n".join(events) + "\n", overflow_count


def _event(
    times: str, style: str, anchor: int, x: int, y: int, content: str, size: float | None
) -> str:
    font = f"\\fs{size:g}" if size is not None else ""
    return f"Dialogue: 0,{times},{style},,0,0,0,,{{\\an{anchor}\\pos({x},{y}){font}}}{content}"


def _backup(path: Path) -> Path:
    stamp = datetime.now().replace(microsecond=0)
    while True:
        candidate = path.with_name(f"{path.stem}.{stamp:%Y%m%d-%H%M%S}.ass.bak")
        try:
            fd = os.open(candidate, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            stamp += timedelta(seconds=1)
            continue
        os.close(fd)
        try:
            os.replace(path, candidate)
        except BaseException:
            candidate.unlink(missing_ok=True)
            raise
        return candidate


def write(path: Path, units: list[LyricUnit], alignment: Alignment) -> tuple[Path | None, int]:
    content, overflow_count = generate_with_warnings(units, alignment)
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file() and path.read_bytes() == content.encode("utf-8"):
        return None, overflow_count
    tmp = output.temporary_file(path.parent, ".ass")
    backup: Path | None = None
    try:
        tmp.write_text(content, encoding="utf-8", newline="\n")
        if path.exists():
            backup = _backup(path)
        try:
            os.replace(tmp, path)
        except BaseException:
            if backup is not None:
                os.replace(backup, path)
            raise
    finally:
        tmp.unlink(missing_ok=True)
    return backup, overflow_count
