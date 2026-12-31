"""영상 렌더에 쓰는 ffmpeg 명령."""

from __future__ import annotations

import math
from pathlib import Path
from typing import IO, NamedTuple, Protocol

from thebooth.gif_timing import GifTiming
from thebooth.upright_video import fitting, screen_size
from thebooth.video_options import (
    GIF_FORMAT_WHITELIST,
    VIDEO_FORMAT_WHITELIST,
    Backdrop,
    Closeup,
    Resolution,
    SlotLayer,
    coordinate,
    dimensions,
)


class LayerTile(NamedTuple):
    """보낸 프레임의 (x, y)부터 width×height 조각을 레이어의 (to_x, to_y)에 놓는다."""

    x: int
    y: int
    width: int
    height: int
    to_x: int
    to_y: int


class LiveLayer(Protocol):
    """앱이 그려 보내는 비주얼라이저 레이어. ffmpeg 표준 입력으로 프레임을 받는다.

    `size`는 보내는 프레임 크기다. 조각(`tiles`)이 여럿이면 ffmpeg가 조각을 레이어 자리에
    다시 놓고(나머지는 투명) 그 레이어를 영상의 `offset`에 겹친다.
    """

    size: tuple[int, int]
    offset: tuple[int, int]
    tiles: tuple[LayerTile, ...]
    fps: int
    duration: float

    def attach(self, stdin: IO[bytes]) -> None: ...

    def check(self) -> None: ...

    def check_complete(self) -> None: ...


def _color(value: str) -> str:
    return value.replace("#", "0x")


def _size(backdrop: Backdrop) -> tuple[int, int]:
    """배경과 레이어를 겹치는 화면의 크기."""
    if backdrop.upright is not None:
        return screen_size(backdrop.resolution)
    return dimensions(backdrop.resolution)


def _frame_count(duration: float) -> int:
    """30fps로 `duration`초를 채우는 프레임 수."""
    return math.ceil(math.nextafter(duration * 30, -math.inf))


def _layers(live: LiveLayer | None, subtitle: str | None, backdrop: Backdrop, frames: int) -> str:
    """배경 다음에 이어 붙일 필터: 칸에 넣은 파일, 비주얼라이저 레이어(세 번째 입력), 자막.

    세로 화면은 레이어가 없어도 칸의 파일을 놓고, 마지막에 9:16으로 맞춘다.
    """
    steps = ""
    if live is not None:
        x, y = live.offset
        assemble, layer = _assemble(live.tiles)
        under, base = _slot_overlays(backdrop.slots, frames, 3)
        steps = f"[base];{under}{assemble}{base}{layer}overlay=x={x}:y={y}:eof_action=pass"
    elif backdrop.upright is not None and backdrop.slots:
        under, base = _slot_overlays(backdrop.slots, frames, 2)
        steps = f"[base];{under}{base}null"
    if subtitle is not None:
        steps += "," + subtitle
    if (canvas := backdrop.upright) is not None:
        steps += "," + fitting(backdrop.resolution, _color(canvas))
    return steps + "[v]"


def _slot_overlays(slots: tuple[SlotLayer, ...], frames: int, first: int) -> tuple[str, str]:
    """칸에 넣은 파일(`first`번 입력부터)을 배경에 차례로 겹치는 필터와 그 결과의 이름."""
    steps, base = "", "[base]"
    for index, slot in enumerate(slots):
        x, y = slot.offset
        steps += f"[{index + first}:v]{_slot_picture(slot, index, frames)}[slot{index}];"
        steps += f"{base}[slot{index}]overlay=x={x}:y={y}[under{index}];"
        base = f"[under{index}]"
    return steps, base


def _slot_picture(slot: SlotLayer, index: int, frames: int) -> str:
    if not slot.ticks:
        return "null"
    # 되풀이한 프레임의 번호로 시각을 매긴다. 실수로 더하지 않아 바퀴마다 어긋나지 않는다.
    looped = (
        f"settb=1/{slot.TICKS},setpts='floor(N/{slot.frames})*{slot.ticks}"
        f"+mod(N,{slot.frames})*{slot.FRAME}',fps=30:start_time=0:round=up,"
        f"trim=end_frame={frames}"
    )
    if not slot.mask:
        return looped
    width, height = slot.size
    return (
        f"{looped}[moving{index}];color=c=black:s={width}x{height}:r=30:d=0.03,format=gray,"
        f"geq=lum='255*{slot.mask}'[mask{index}];[moving{index}][mask{index}]alphamerge"
    )


def _slot_inputs(slots: tuple[SlotLayer, ...]) -> list[str]:
    inputs: list[str] = []
    for slot in slots:
        still = ("-f", "image2", "-pattern_type", "none")
        inputs += [*(("-stream_loop", "-1") if slot.ticks else still), "-i", str(slot.path)]
    return inputs


def _assemble(tiles: tuple[LayerTile, ...]) -> tuple[str, str]:
    """세 번째 입력(보낸 프레임)을 레이어로 맞추는 필터와 그 레이어 이름.

    조각이 하나면 보낸 프레임이 곧 레이어다. 여럿이면 잘라서 레이어 자리에 다시 놓는다.
    """
    if len(tiles) == 1:
        return "", "[2:v]"
    count = len(tiles)
    pieces = "".join(f"[piece{index}]" for index in range(count))
    crops = "".join(
        f"[piece{index}]crop={tile.width}:{tile.height}:{tile.x}:{tile.y}[tile{index}];"
        for index, tile in enumerate(tiles)
    )
    names = "".join(f"[tile{index}]" for index in range(count))
    layout = "|".join(f"{tile.to_x}_{tile.to_y}" for tile in tiles)
    return (
        f"[2:v]split={count}{pieces};{crops}"
        f"{names}xstack=inputs={count}:layout={layout}:fill=0x00000000[layer];"
    ), "[layer]"


def _picture_input(backdrop: Backdrop, duration: float) -> list[str]:
    if backdrop.source_video is not None:
        return [
            "-format_whitelist",
            VIDEO_FORMAT_WHITELIST,
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            str(backdrop.source_video),
        ]
    if backdrop.image is not None:
        return [
            "-f",
            "image2",
            "-framerate",
            "30",
            "-pattern_type",
            "none",
            "-i",
            str(backdrop.image),
        ]
    width, height = _size(backdrop)
    color = _color(backdrop.upright) if backdrop.upright is not None else "0x101418"
    return ["-f", "lavfi", "-i", f"color=c={color}:s={width}x{height}:r=30:d={duration:.12f}"]


def _layer_input(live: LiveLayer | None) -> list[str]:
    if live is None:
        return []
    width, height = live.size
    return [
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        f"{width}x{height}",
        "-r",
        str(live.fps),
        "-i",
        "pipe:0",
    ]


def _grown(width: int, height: int) -> str:
    """비율을 지키며 `width`×`height`를 덮을 만큼 키우거나 줄이는 필터."""
    return f"scale={width}:{height}:force_original_aspect_ratio=increase:out_range=tv"


def _closeup(closeup: Closeup, resolution: Resolution) -> tuple[str, int, int]:
    """확대한 그림 칸을 만드는 필터와 놓을 자리."""
    left, top, right, bottom = (coordinate(value, resolution) for value in closeup.box)
    width, height = right - left, bottom - top
    whole_width, whole_height = round(width * closeup.zoom), round(height * closeup.zoom)
    x = round((whole_width - width) * closeup.focus[0])
    y = round((whole_height - height) * closeup.focus[1])
    # yuv420은 짝수 자리에서만 잘리므로 색 정보를 줄이기 전에 자른다.
    fill = (
        f"{_grown(whole_width, whole_height)},format=yuv444p,crop={whole_width}:{whole_height},"
        f"crop={width}:{height}:{x}:{y},setsar=1,format=yuv420p"
    )
    return fill, left, top


def _gray(contrast: float, *, luma_only: bool) -> str:
    """CSS의 `grayscale(1) contrast(contrast)`와 같은 밝기를 내는 필터.

    색 변환 방식을 적지 않은 영상을 ffmpeg는 BT.601로, 미리보기는 BT.709로 읽는다. 그런 영상은
    RGB를 거치지 않고 밝기만 남긴다. CSS의 흑백이 BT.709의 밝기라 결과가 같다.
    """
    if luma_only:
        # yuv420은 짝수 자리에서만 잘리므로 색 정보를 줄이기 전에 자르게 한다.
        return f"format=yuv444p,lutyuv=y='clip((val-125.5)*{contrast}+125.5,16,235)':u=128:v=128,"
    weights = "0.2126:0.7152:0.0722:0"
    level = f"clip((val-127.5)*{contrast}+127.5,0,255)"
    return (
        f"format=gbrp,colorchannelmixer={weights}:{weights}:{weights},"
        f"lutrgb=r='{level}':g='{level}':b='{level}',"
    )


def _fill(backdrop: Backdrop) -> str:
    """화면(또는 그림 칸)을 꽉 채우고 넘치는 곳을 자르는 필터. 칸 둘레는 바탕 색으로 채운다."""
    resolution, inset = backdrop.resolution, backdrop.inset
    screen_width, screen_height = width, height = _size(backdrop)
    canvas = tint = ""
    if inset is not None:
        left, top, right, bottom = (coordinate(value, resolution) for value in inset.box)
        width, height = right - left, bottom - top
        color = _color(inset.canvas)
        if inset.gray_contrast is not None:
            tint = _gray(inset.gray_contrast, luma_only=backdrop.luma_only)
        canvas = f",pad={screen_width}:{screen_height}:{left}:{top}:color={color}"
    filled = f"{_grown(width, height)},crop={width}:{height},{tint}setsar=1,format=yuv420p{canvas}"
    if inset is None or inset.closeup is None:
        return filled
    near, left, top = _closeup(inset.closeup, resolution)
    return (
        f"split[whole][near];[whole]{filled}[placed];[near]{near}[closeup];"
        f"[placed][closeup]overlay=x={left}:y={top}"
    )


def _source_filters(
    backdrop: Backdrop, duration: float, subtitle: str | None, live: LiveLayer | None
) -> list[str]:
    graph = (
        "[0:V:0]fps=30:start_time=0,scale=iw*sar:ih,setsar=1,"
        f"{_fill(backdrop)},"
        f"tpad=stop_mode=clone:stop=-1,trim=end_frame={_frame_count(duration)}"
    )
    return [
        "-filter_complex",
        graph + _layers(live, subtitle, backdrop, _frame_count(duration)),
        "-map",
        "[v]",
        "-map",
        "1:a:0",
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
    ]


def _still_filters(
    backdrop: Backdrop, duration: float, subtitle: str | None, live: LiveLayer | None
) -> list[str]:
    still = (
        f"{_fill(backdrop)},loop=loop={max(0, _frame_count(duration) - 1)}:size=1:start=0"
        if backdrop.image is not None
        else None
    )
    if live is not None or backdrop.upright is not None:
        layers = _layers(live, subtitle, backdrop, _frame_count(duration))
        graph = f"[0:v]{still or 'null'}{layers}"
        return ["-filter_complex", graph, "-map", "[v]", "-map", "1:a"]
    filters = ",".join(step for step in (still, subtitle) if step) or "null"
    return ["-vf", filters, "-map", "0:v", "-map", "1:a"]


def _encoding(*, tv_range: bool) -> list[str]:
    return [
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        *(["-color_range", "tv"] if tv_range else []),
        "-profile:v",
        "high",
        "-level",
        "4.0",
        "-c:a",
        "aac",
        "-b:a",
        "256k",
        "-ar",
        "44100",
        "-movflags",
        "+faststart",
    ]


def render_command(
    ffmpeg: Path,
    backdrop: Backdrop,
    audio: Path,
    target: Path,
    duration: float,
    subtitle: str | None,
    live: LiveLayer | None,
) -> list[str]:
    """배경·소리·레이어 순서로 입력을 넣고 `subtitle` 필터를 맨 위에 그리는 명령."""
    filters = (
        _source_filters(backdrop, duration, subtitle, live)
        if backdrop.source_video is not None
        else _still_filters(backdrop, duration, subtitle, live)
    )
    return [
        str(ffmpeg),
        # 레이어는 표준 입력으로 받는다.
        *([] if live is not None else ["-nostdin"]),
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        *_picture_input(backdrop, duration),
        "-i",
        str(audio),
        *_layer_input(live),
        *_slot_inputs(backdrop.slots),
        *filters,
        *_encoding(tv_range=backdrop.source_video is not None or backdrop.image is not None),
        "-progress",
        "pipe:1",
        str(target),
    ]


def proxy_command(ffmpeg: Path, source: Path, target: Path, duration: float) -> list[str]:
    """편집기 미리보기용 작은 영상(소리 없음)."""
    graph = (
        "[0:V:0]fps=30:start_time=0,scale=iw*sar:ih,setsar=1,"
        "scale=-2:540,setsar=1,format=yuv420p,tpad=stop_mode=clone:stop=-1,"
        f"trim=end_frame={_frame_count(duration)}[v]"
    )
    return [
        str(ffmpeg),
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-format_whitelist",
        VIDEO_FORMAT_WHITELIST,
        "-protocol_whitelist",
        "file,pipe",
        "-i",
        str(source),
        "-filter_complex",
        graph,
        "-map",
        "[v]",
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        "-g",
        "30",
        "-keyint_min",
        "30",
        "-sc_threshold",
        "0",
        "-movflags",
        "+faststart",
        "-progress",
        "pipe:1",
        str(target),
    ]


# 화면의 칸에 넣는 영상
CLIP_SECONDS = 60.0
CLIP_SHORT_SIDE = 720
CLIP_FPS = 30
# 60초를 가득 채워도 20MB를 넘지 않는다. (2400×60 + 4800)kbit = 18.6MB
CLIP_MAX_KBPS = 2400
_TO_SDR = (
    "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,"
    "tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,"
)


def _clip_side(length: str) -> str:
    return f"max(2,trunc(min({CLIP_SHORT_SIDE},{length})/2)*2)"


_CLIP_SIZE = (
    "scale=iw*sar:ih,setsar=1,"
    f"scale=w='if(gt(iw,ih),-2,{_clip_side('iw')})':h='if(gt(iw,ih),{_clip_side('ih')},-2)',"
    "setsar=1"
)


def _clip(
    ffmpeg: Path, source: Path, target: Path, formats: str, graph: str, *options: str
) -> list[str]:
    return [
        *(str(ffmpeg), "-nostdin", "-hide_banner", "-loglevel", "error", "-y"),
        *("-format_whitelist", formats, "-protocol_whitelist", "file,pipe"),
        *options,
        *("-i", str(source), "-map", "0:V:0", "-t", f"{CLIP_SECONDS:g}", "-vf", graph),
        *("-fpsmax", str(CLIP_FPS), "-an", "-sn", "-dn"),
        *("-map_metadata", "-1", "-map_chapters", "-1", "-write_tmcd", "0"),
        *("-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p"),
        *("-maxrate", f"{CLIP_MAX_KBPS}k", "-bufsize", f"{CLIP_MAX_KBPS * 2}k"),
        *("-movflags", "+faststart", "-progress", "pipe:1", str(target)),
    ]


def clip_command(ffmpeg: Path, source: Path, target: Path, *, hdr: bool) -> list[str]:
    """칸에서 되풀이할 짧은 영상(소리와 찍은 곳 정보 없음). 회전 정보는 ffmpeg가 먼저 적용한다."""
    graph = f"{_CLIP_SIZE},{_TO_SDR if hdr else ''}format=yuv420p"
    return _clip(ffmpeg, source, target, VIDEO_FORMAT_WHITELIST, graph)


def gif_clip_command(ffmpeg: Path, source: Path, target: Path, timing: GifTiming) -> list[str]:
    """칸에서 되풀이할 GIF. 1초가 안 되면 온전한 바퀴를 이어 붙여 1초를 넘긴다."""
    # 한 장짜리는 움직이지 않으므로 적힌 시간과 관계없이 1초로 만든다.
    seconds = timing.seconds if timing.frames > 1 else 1.0
    turn = max(1, round(min(seconds, CLIP_SECONDS) * CLIP_FPS))
    turns = math.ceil(CLIP_FPS / turn)
    repeated = f",loop=loop={turns - 1}:size={turn}:start=0" if turns > 1 else ""
    # `loop`는 한 바퀴를 메모리에 담으므로 크기를 먼저 줄인다.
    # 마지막 장면을 적힌 시간만큼 보이도록 늘린 뒤 한 바퀴의 길이에서 자른다.
    graph = (
        f"{_CLIP_SIZE},format=yuv420p,fps={CLIP_FPS}:start_time=0,"
        f"tpad=stop_mode=clone:stop=-1,trim=end_frame={turn}{repeated}"
    )
    return _clip(ffmpeg, source, target, GIF_FORMAT_WHITELIST, graph, "-trans_color", "0")
