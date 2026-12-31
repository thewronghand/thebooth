"""앱 화면이 그린 비주얼라이저 프레임을 받아 내보내기 ffmpeg에 넣는다.

내보내기 작업이 레이어가 필요해지면 `FrameRequests`에 요청을 연다. 앱은 요청을 기다리다가
(`wait`) 그리기 명세를 받아 프레임을 그리고, `BATCH`장씩 순번을 붙여 보낸다. 요청은 받은
묶음을 순번 순서대로 ffmpeg 표준 입력(rawvideo RGBA, 알파를 곱하지 않은 값)에 쓴다. 쓰기가
끝나야 응답이 돌아가므로 앱이 ffmpeg보다 앞서 나가지 않는다.

앱이 사라지거나 멈추면(첫 묶음 `START_SECONDS`, 그 뒤 `GAP_SECONDS` 동안 아무것도 오지 않으면)
내보내기가 실패한다. 작업이 끝나거나 취소되면 요청을 닫고, 그 뒤에 온 묶음은 거절한다.
"""

from __future__ import annotations

import threading
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager, suppress
from typing import IO, NamedTuple, NotRequired, TypedDict

from thebooth.screen_layout import Box, ScreenLayout
from thebooth.tone import Shade
from thebooth.tracker_color import SlotBackdrop, TrackerColors, TrackerPaint, TrackerSlot
from thebooth.video_command import LayerTile
from thebooth.video_options import Resolution, scale
from thebooth.visualizer.common import (
    Scene,
    Slots,
    VisualizerStyle,
)
from thebooth.visualizer.payload import (
    PendingVisualizerRequest,
    SplitSlots,
    VisualizerFrameSpec,
    VisualizerRequests,
    scene_payload,
    split_views,
)

FPS = 30
BATCH = 8
START_SECONDS = 20.0
GAP_SECONDS = 30.0
WAIT_SECONDS = 20.0
STOPPED = "비주얼라이저 프레임을 받지 못했습니다. 앱 화면이 멈췄거나 닫혔습니다."
DRAW_FAILED = "비주얼라이저를 그리지 못했습니다: "
FFMPEG_CLOSED = "영상 인코더가 프레임을 더 받지 않습니다."
INCOMPLETE = "비주얼라이저 프레임을 다 받기 전에 영상 인코더가 끝났습니다."
ENDED = "내보내기가 끝났거나 취소되었습니다."
# 앱은 GONE이면 조용히 멈추고, 다른 거절은 그리기 실패로 알린다.
GONE = 409


def frame_count(end: float) -> int:
    """`end`초까지 30fps 프레임 수."""
    return max(1, round(end * FPS) + 1)


def _boxes(slots: Slots, layout: ScreenLayout) -> tuple[Box | None, Box | None, list[Box]]:
    """그릴 칸의 자리(네모, 길쭉한 칸, 칸을 나눈 레이아웃에만 있는 나머지). 끈 칸은 없다."""
    split = layout.split
    rest: list[Box] = []
    if split is not None:
        places = zip((slots.second, *slots.small), (split.second, *split.small), strict=False)
        rest = [box for style, box in places if style is not None and box is not None]
    return (
        layout.square if slots.square is not None else None,
        layout.wide_box(slots.square is not None) if slots.wide is not None else None,
        rest,
    )


def layer_box(slots: Slots, layout: ScreenLayout) -> Box:
    square, wide, rest = _boxes(slots, layout)
    boxes = [box for box in (square, wide, *rest) if box is not None]
    if not boxes:
        raise ValueError("그릴 비주얼라이저가 없습니다.")
    left, top = min(box[0] for box in boxes), min(box[1] for box in boxes)
    if layout.split is not None:
        # overlay는 yuv420에서 홀수 자리를 한 픽셀 당긴다. 1080p(1.5배)에서도 짝수에서 시작한다.
        left, top = left // 4 * 4, top // 4 * 4
    return (left, top, max(box[2] for box in boxes), max(box[3] for box in boxes))


class _Placed(NamedTuple):
    """레이어 안 픽셀 자리."""

    x: int
    y: int
    width: int
    height: int


def _pixels(box: Box, origin: Box, factor: float) -> _Placed:
    return _Placed(
        round((box[0] - origin[0]) * factor),
        round((box[1] - origin[1]) * factor),
        round((box[2] - box[0]) * factor),
        round((box[3] - box[1]) * factor),
    )


type _Frame = tuple[tuple[int, int], tuple[LayerTile, ...]]


def _beside(square: _Placed, wide: _Placed) -> _Frame:
    """길쭉한 칸을 반으로 잘라 네모난 칸 옆에 위아래로 쌓는다."""
    half = wide.width // 2
    tiles = (
        LayerTile(0, 0, square.width, square.height, square.x, square.y),
        LayerTile(square.width, 0, half, wide.height, wide.x, wide.y),
        LayerTile(square.width, wide.height, wide.width - half, wide.height, wide.x + half, wide.y),
    )
    return (square.width + wide.width - half, max(square.height, 2 * wide.height)), tiles


def _column(square: _Placed, others: list[_Placed]) -> _Frame:
    """네모난 칸 옆에 나머지 칸들을 위아래로 쌓는다."""
    tiles = [LayerTile(0, 0, square.width, square.height, square.x, square.y)]
    top = 0
    for x, y, side, height in others:
        tiles.append(LayerTile(square.width, top, side, height, x, y))
        top += height
    width = square.width + max(part.width for part in others)
    return (width, max(square.height, top)), tuple(tiles)


def _stacked(squares: list[_Placed], wide: _Placed | None) -> _Frame:
    """길쭉한 칸 아래에 네모난 칸들을 나란히 놓는다. 네모난 칸이 하나면 위아래로 잘라 놓는다."""
    tiles: list[LayerTile] = []
    top = width = 0
    if wide is not None:
        tiles.append(LayerTile(0, 0, wide.width, wide.height, wide.x, wide.y))
        width, top = wide.width, wide.height
        if len(squares) == 1:
            x, y, side, height = squares[0]
            half = height // 2
            squares = [_Placed(x, y, side, half), _Placed(x, y + half, side, height - half)]
    left = 0
    for x, y, side, height in squares:
        tiles.append(LayerTile(left, top, side, height, x, y))
        left += side
    return (max(width, left), top + max(part.height for part in squares)), tuple(tiles)


def layer_tiles(slots: Slots, layout: ScreenLayout, factor: float) -> _Frame:
    """보낼 프레임 크기와 조각.

    칸이 하나면 레이어를 그대로 보낸다. 여럿이면 레이어(칸들을 감싸는 상자)에 빈 곳이 많아
    칸만 조각으로 모아 보내고, 모으는 방법 중 프레임이 가장 작은 것을 쓴다.
    프레임 전송·읽기 비용이 보내는 픽셀 수에 비례하기 때문이다. 앱은 레이어 전체를 전처럼 그린 뒤
    조각만 읽어 이 자리에 담고(조각 자리로 옮겨 그리면 래스터 결과가 미세하게 달라진다),
    ffmpeg가 조각을 레이어 자리에 다시 놓아 영상은 그대로다.
    """
    origin = layer_box(slots, layout)
    square_box, wide_box, rest_boxes = _boxes(slots, layout)
    square, wide = (
        _pixels(box, origin, factor) if box is not None else None for box in (square_box, wide_box)
    )
    rest = [_pixels(box, origin, factor) for box in rest_boxes]
    squares = [square, *rest] if square is not None else rest
    if len(squares) + (wide is not None) == 1:
        _, _, width, height = _pixels(origin, origin, factor)
        return (width, height), (LayerTile(0, 0, width, height, 0, 0),)
    frames = [_stacked(squares, wide)]
    if wide is not None and len(squares) == 1:
        frames.append(_beside(squares[0], wide))
    if wide is not None and square is not None and rest:
        frames.append(_column(square, [wide, *rest]))
    return min(frames, key=lambda frame: frame[0][0] * frame[0][1])


class Rejected(Exception):
    """받을 수 없는 묶음. `status`는 HTTP 상태 코드다."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


class _TrackerPayload(TypedDict):
    tracker_colors: NotRequired[TrackerColors]
    backdrops: NotRequired[dict[TrackerSlot, SlotBackdrop]]
    backdrop_loops: NotRequired[dict[TrackerSlot, float]]


def _tracker_payload(trackers: TrackerPaint) -> _TrackerPayload:
    payload: _TrackerPayload = {}
    if trackers.colors:
        payload["tracker_colors"] = trackers.colors
    if trackers.backdrops:
        payload["backdrops"] = trackers.backdrops
    if trackers.loops:
        payload["backdrop_loops"] = trackers.loops
    return payload


class FrameRequest:
    """키 하나의 레이어. 앱이 보낸 묶음을 순번대로 ffmpeg 표준 입력에 쓴다."""

    def __init__(
        self,
        scene: Scene,
        *,
        shade: Shade,
        opacity: int,
        style: VisualizerStyle = "smooth",
        dots: bool = False,
        resolution: Resolution,
        duration: float,
    ) -> None:
        slots, layout = scene.slots, scene.layout
        self.id = uuid.uuid4().hex
        self.factor = scale(resolution)
        self.box = layer_box(slots, layout)
        left, top, right, bottom = self.box
        layer_size = (round((right - left) * self.factor), round((bottom - top) * self.factor))
        self.size, self.tiles = layer_tiles(slots, layout, self.factor)
        self.offset = (round(left * self.factor), round(top * self.factor))
        self.duration = duration
        self.fps = FPS
        self.frames = frame_count(duration)
        self.batches = -(-self.frames // BATCH)
        extra: SplitSlots = {}
        if layout.split is not None:
            extra = split_views(slots, layout.split)
        self.spec: VisualizerFrameSpec = {
            **scene_payload(
                scene.notes,
                scene.levels,
                shade,
                square=slots.square is not None,
                layout=layout,
                sound=scene.sound,
                words=scene.words,
            ),
            "id": self.id,
            "square_view": slots.square or "off",
            "square_source": slots.sources.square,
            "second_source": slots.sources.second,
            "third_source": slots.sources.third,
            "fourth_source": slots.sources.fourth,
            "fifth_source": slots.sources.fifth,
            "wide_view": slots.wide or "off",
            "style": style,
            "dots": dots,
            "opacity": opacity,
            "outlines_off": list(scene.outlines_off),
            "factor": self.factor,
            "layer": {
                "box": self.box,
                "width": layer_size[0],
                "height": layer_size[1],
                "frame": self.size,
                "tiles": [
                    {
                        "x": tile.x,
                        "y": tile.y,
                        "width": tile.width,
                        "height": tile.height,
                        "to_x": tile.to_x,
                        "to_y": tile.to_y,
                    }
                    for tile in self.tiles
                ],
            },
            "frames": self.frames,
            "fps": FPS,
            "batch": BATCH,
            **extra,
            **_tracker_payload(scene.trackers),
        }
        self._condition = threading.Condition()
        self._stdin: IO[bytes] | None = None
        self._next = 0
        self._claimed: set[int] = set()
        self._closed = False
        self._failure: str | None = None
        self._heard = time.monotonic()

    def summary(self) -> PendingVisualizerRequest:
        return {"id": self.id, "frames": self.frames}

    def batch_bytes(self, seq: int) -> int:
        count = min(BATCH, self.frames - seq * BATCH)
        return count * self.size[0] * self.size[1] * 4

    def expect(self, seq: int, size: int) -> None:
        """`seq`번째 묶음이 `size` 바이트로 올 수 있는지 본다. 아니면 `Rejected`(400)."""
        if not 0 <= seq < self.batches:
            raise Rejected(400, "묶음 순번이 범위를 벗어났습니다.")
        if size != self.batch_bytes(seq):
            raise Rejected(400, "묶음 크기가 맞지 않습니다.")

    def attach(self, stdin: IO[bytes]) -> None:
        with self._condition:
            self._stdin = stdin
            self._heard = time.monotonic()
            self._condition.notify_all()

    def write(self, seq: int, body: bytes) -> None:
        """`seq`번째 묶음을 차례가 오면 쓴다. 받을 수 없으면 `Rejected`."""
        self.expect(seq, len(body))
        with self._condition:
            if self._closed:
                raise Rejected(GONE, ENDED)
            if seq in self._claimed or seq < self._next:
                raise Rejected(400, "이미 받은 묶음입니다.")
            self._claimed.add(seq)
            self._heard = time.monotonic()
            self._condition.wait_for(
                lambda: self._closed or (self._next == seq and self._stdin is not None),
                timeout=GAP_SECONDS,
            )
            if self._closed:
                raise Rejected(GONE, ENDED)
            if self._next != seq or self._stdin is None:
                self._claimed.discard(seq)
                raise Rejected(408, "앞 묶음이 오지 않았습니다.")
            stdin = self._stdin
        try:
            stdin.write(body)
            if seq == self.batches - 1:
                stdin.close()
        except (OSError, ValueError) as exc:
            with self._condition:
                if not self._closed:
                    self._failure = FFMPEG_CLOSED
                self._condition.notify_all()
            raise Rejected(GONE, FFMPEG_CLOSED) from exc
        with self._condition:
            self._next = seq + 1
            self._heard = time.monotonic()
            self._condition.notify_all()

    def fail(self, message: str) -> None:
        with self._condition:
            if not self._closed and self._failure is None:
                self._failure = DRAW_FAILED + " ".join(message.split())[:200]
            self._condition.notify_all()

    def check(self) -> None:
        """내보내기 작업이 기다리는 동안 부른다. 앱이 실패를 알렸거나 멈췄으면 `ValueError`."""
        with self._condition:
            if self._failure is not None:
                raise ValueError(self._failure)
            if self._next >= self.batches:
                return
            limit = START_SECONDS if self._next == 0 else GAP_SECONDS
            if time.monotonic() - self._heard > limit:
                raise ValueError(STOPPED)

    def check_complete(self) -> None:
        """영상 인코더가 정상으로 끝난 뒤 부른다. 프레임을 다 넣지 못했으면 `ValueError`."""
        with self._condition:
            if self._failure is not None:
                raise ValueError(self._failure)
            if self._next < self.batches:
                raise ValueError(INCOMPLETE)

    def close(self) -> None:
        with self._condition:
            self._closed = True
            stdin, self._stdin = self._stdin, None
            self._condition.notify_all()
        if stdin is not None:
            with suppress(OSError, ValueError):
                stdin.close()


class FrameRequests:
    """열린 요청 목록. 앱은 `wait`로 목록이 바뀔 때까지 기다린다."""

    def __init__(self) -> None:
        self._condition = threading.Condition()
        self._open: dict[str, FrameRequest] = {}
        self._version = 0
        self._stopped = False

    @contextmanager
    def open(self, request: FrameRequest) -> Iterator[FrameRequest]:
        with self._condition:
            self._open[request.id] = request
            self._version += 1
            self._condition.notify_all()
        try:
            yield request
        finally:
            request.close()
            with self._condition:
                self._open.pop(request.id, None)
                self._version += 1
                self._condition.notify_all()

    def stop(self) -> None:
        """처리 엔진이 끝날 때 부른다. 기다리는 앱 요청과 묶음을 바로 돌려보낸다."""
        with self._condition:
            self._stopped = True
            requests = list(self._open.values())
            self._condition.notify_all()
        for request in requests:
            request.close()

    def get(self, request_id: str) -> FrameRequest | None:
        with self._condition:
            return self._open.get(request_id)

    def wait(self, after: int, timeout: float = WAIT_SECONDS) -> VisualizerRequests:
        with self._condition:
            self._condition.wait_for(
                lambda: self._stopped or self._version != after, timeout=timeout
            )
            requests = list(self._open.values())
            version = self._version
        return {"version": version, "requests": [request.summary() for request in requests]}
