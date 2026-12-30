"""사람이 고친 ASS에 자막 박스 설정을 입힌다."""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass

from thebooth.subtitles import typefaces
from thebooth.subtitles.box import OUTLINE_NAME, draw_box
from thebooth.subtitles.edited_boxes import EditedBox, edited_boxes, overlapping_boxes
from thebooth.subtitles.edited_line import StyleValues
from thebooth.subtitles.events import dialogue_fields
from thebooth.subtitles.header import EVENT_FORMAT, box_style
from thebooth.video_options import DEFAULT_RESOLUTION, Resolution, alpha, dimensions, timestamp


def has_box_events(content: str) -> bool:
    return any(
        fields is not None and fields[3].strip() == "BOX"
        for fields in (dialogue_fields(line) for line in content.splitlines())
    )


@dataclass(frozen=True)
class _Script:
    lines: list[str]
    style_indices: list[int]  # `Style:` 줄 번호
    box_style: int | None  # 그중 BOX 스타일
    has_box: bool

    def without_boxes(self) -> str:
        kept = (
            line
            for line in self.lines
            if (fields := dialogue_fields(line)) is None or fields[3].strip() != "BOX"
        )
        return "\n".join(kept) + "\n"

    def has_event_format(self) -> bool:
        return any(line.strip().lower() == EVENT_FORMAT.lower() for line in self.lines)

    def lyric_count(self) -> int:
        return sum(
            fields is not None and fields[3].strip() in ("JP", "PRON", "TRANS")
            for fields in (dialogue_fields(line) for line in self.lines)
        )

    def style_values(self) -> StyleValues:
        styles: StyleValues = {}
        for index in self.style_indices:
            fields = self.lines[index][7:].split(",")
            if len(fields) >= 18:
                try:
                    styles[fields[0].strip()] = (
                        float(fields[2]),
                        float(fields[13]),
                        float(fields[16]),
                        float(fields[17]),
                        float(fields[11]) / 100,
                        float(fields[12]) / 100,
                    )
                except ValueError:
                    continue
        return styles


def _read_script(content: str) -> _Script:
    lines = content.splitlines()
    section = next((i for i, line in enumerate(lines) if line.strip() == "[V4+ Styles]"), None)
    indices: list[int] = []
    if section is not None:
        for index in range(section + 1, len(lines)):
            if lines[index].strip().startswith("["):
                break
            if lines[index].startswith("Style: "):
                indices.append(index)
    box = next((i for i in indices if lines[i][7:].split(",", 1)[0].strip() == "BOX"), None)
    return _Script(lines, indices, box, has_box_events(content))


def _check_resolution(content: str, resolution: Resolution) -> bool:
    """스크립트에 해상도가 적혀 있는지. 고른 영상과 다르면 ValueError."""
    x_match = re.search(r"(?im)^\s*PlayResX\s*:\s*(\d+)\s*$", content)
    y_match = re.search(r"(?im)^\s*PlayResY\s*:\s*(\d+)\s*$", content)
    if x_match is None or y_match is None:
        if resolution != DEFAULT_RESOLUTION:
            raise ValueError("ASS 스크립트 해상도와 선택한 영상 해상도가 다릅니다.")
        return False
    if (int(x_match[1]), int(y_match[1])) != dimensions(resolution):
        raise ValueError("ASS 스크립트 해상도와 선택한 영상 해상도가 다릅니다.")
    return True


def _with_opacity(style: str, opacity: int) -> str:
    fields = style.split(",")
    if len(fields) < 5:
        return style
    for index in (3, 4):
        color = re.fullmatch(r"(?i)&H([0-9a-f]{6,8})", fields[index].strip())
        if color:
            fields[index] = f"&H{opacity:02X}{color[1][-6:]}"
    return ",".join(fields)


def _raised(fields: list[str]) -> str:
    """새 박스 위에 오게 한 층 올린 이벤트 줄."""
    try:
        fields[0] = str(int(fields[0]) + 1)
    except ValueError as exc:
        raise ValueError("ASS 이벤트 레이어를 읽을 수 없습니다.") from exc
    return "Dialogue: " + ",".join(fields)


def _recolored_box(fields: list[str], opacity: int) -> str:
    # 이벤트별 알파 재정의가 스타일보다 우선하므로 명시된 값으로 함께 바꾼다.
    fields[9] = re.sub(
        r"\\(alpha|1a)&H[0-9a-fA-F]{1,2}&",
        lambda match: f"\\{match[1]}&H{opacity:02X}&",
        fields[9],
    )
    return "Dialogue: " + ",".join(fields)


def _with_box_style(script: _Script, opacity: int, change_opacity: bool) -> list[str]:
    """BOX 스타일이 없으면 더하고, 있으면 `change_opacity`일 때만 불투명도를 바꾼 줄들."""
    lines = list(script.lines)
    if script.box_style is None:
        lines.insert(script.style_indices[-1] + 1, box_style(typefaces.fonts()[1], opacity))
    elif change_opacity:
        lines[script.box_style] = _with_opacity(lines[script.box_style], opacity)
    return lines


def _change_boxes(lines: list[str], opacity: int) -> list[str]:
    return [
        _recolored_box(fields, opacity)
        if (fields := dialogue_fields(line)) is not None
        and fields[3].strip() == "BOX"
        and fields[4].strip() != OUTLINE_NAME
        else line
        for line in lines
    ]


def _add_boxes(lines: list[str], boxes: list[EditedBox], resolution: Resolution) -> list[str]:
    result: list[str] = []
    for line in lines:
        fields = dialogue_fields(line)
        result.append(line if fields is None else _raised(fields))
        if line.strip().lower() == EVENT_FORMAT.lower():
            for start, end, bounds in boxes:
                times = f"{timestamp(start / 100)},{timestamp(end / 100)}"
                result.append(draw_box(times, bounds, resolution))
    return result


def configure_edited_ass(
    content: str,
    resolution: Resolution,
    box: bool | None,
    box_opacity: int | None,
    *,
    has_background: bool = False,
    on_skipped: Callable[[int], None] | None = None,
    on_overlapping: Callable[[int], None] | None = None,
) -> str:
    """기존 BOX는 명시한 설정만 바꾸며 편집한 원본 문자열을 보존한다."""
    has_resolution = _check_resolution(content, resolution)
    script = _read_script(content)
    known_box = script.has_box or script.box_style is not None
    if box is None and box_opacity is None and known_box:
        return content
    if box is False:
        return script.without_boxes() if script.has_box else content
    if box is None and not (script.has_box if known_box else has_background):
        return content
    opacity = alpha(box_opacity if box_opacity is not None else 60)
    lyric_count = script.lyric_count()
    if not script.has_box and not lyric_count:
        return content

    boxes: list[EditedBox] = []
    if not script.has_box:
        # 스크립트 해상도가 없으면 libass는 384x288로 해석하므로 720 좌표로 박스를 추측하지 않는다.
        if not has_resolution or not script.has_event_format():
            if box is True:
                raise ValueError("박스를 만들려면 ASS 해상도와 표준 이벤트 형식이 필요합니다.")
            if on_skipped is not None:
                on_skipped(lyric_count)
            return content
        boxes, skipped, invalid = edited_boxes(script.lines, script.style_values(), resolution)
        if invalid and box is True:
            raise ValueError("JP·PRON·TRANS 자막의 위치를 읽을 수 없어 박스를 만들 수 없습니다.")
        if skipped and on_skipped is not None:
            on_skipped(skipped)
        if not boxes:
            return content
        overlaps = overlapping_boxes(boxes)
        if overlaps and on_overlapping is not None:
            on_overlapping(overlaps)
    if not script.style_indices:
        raise ValueError("ASS 스타일을 읽을 수 없어 박스를 만들 수 없습니다.")
    lines = _with_box_style(script, opacity, box_opacity is not None)
    if not script.has_box:
        lines = _add_boxes(lines, boxes, resolution)
    elif box_opacity is not None:
        lines = _change_boxes(lines, opacity)
    return "\n".join(lines) + "\n"
