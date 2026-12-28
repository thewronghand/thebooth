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
from typing import IO

from thebooth.tone import Shade
from thebooth.video_command import LayerTile
from thebooth.video_options import Resolution, scale
from thebooth.visualizer.common import (
    SQUARE,
    Box,
    Scene,
    SquareStyle,
    VisualizerStyle,
    WideStyle,
    wide_box,
)
from thebooth.visualizer.payload import (
    PendingVisualizerRequest,
    VisualizerFrameSpec,
    VisualizerRequests,
    scene_payload,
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


def layer_box(square: SquareStyle | None, wide: WideStyle | None) -> Box:
    boxes = ([SQUARE] if square is not None else []) + (
        [wide_box(square is not None)] if wide is not None else []
    )
    if not boxes:
        raise ValueError("그릴 비주얼라이저가 없습니다.")
    return (
        min(box[0] for box in boxes),
        min(box[1] for box in boxes),
        max(box[2] for box in boxes),
        max(box[3] for box in boxes),
    )


def _pixels(box: Box, origin: Box, factor: float) -> tuple[int, int, int, int]:
    """`box`의 레이어 안 픽셀 자리 (x, y, 너비, 높이)."""
    return (
        round((box[0] - origin[0]) * factor),
        round((box[1] - origin[1]) * factor),
        round((box[2] - box[0]) * factor),
        round((box[3] - box[1]) * factor),
    )


def layer_tiles(
    square: SquareStyle | None, wide: WideStyle | None, factor: float
) -> tuple[tuple[int, int], tuple[LayerTile, ...]]:
    """보낼 프레임 크기와 조각.

    칸이 하나면 레이어를 그대로 보낸다. 두 칸이면 레이어(두 칸을 감싸는 상자)의 4할 남짓이
    빈 곳이라, 길쭉한 칸을 반으로 잘라 네모난 칸 옆에 위아래로 쌓아 빈 곳을 거의 보내지 않는다.
    프레임 전송·읽기 비용이 보내는 픽셀 수에 비례하기 때문이다. 앱은 레이어 전체를 전처럼 그린 뒤
    조각만 읽어 이 자리에 담고(조각 자리로 옮겨 그리면 래스터 결과가 미세하게 달라진다),
    ffmpeg가 조각을 레이어 자리에 다시 놓아 영상은 그대로다.
    """
    origin = layer_box(square, wide)
    if square is None or wide is None:
        _, _, width, height = _pixels(origin, origin, factor)
        return (width, height), (LayerTile(0, 0, width, height, 0, 0),)
    sx, sy, sw, sh = _pixels(SQUARE, origin, factor)
    wx, wy, ww, wh = _pixels(wide_box(True), origin, factor)
    half = ww // 2
    tiles = (
        LayerTile(0, 0, sw, sh, sx, sy),
        LayerTile(sw, 0, half, wh, wx, wy),
        LayerTile(sw, wh, ww - half, wh, wx + half, wy),
    )
    return (sw + ww - half, max(sh, 2 * wh)), tiles


class Rejected(Exception):
    """받을 수 없는 묶음. `status`는 HTTP 상태 코드다."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


class FrameRequest:
    """키 하나의 레이어. 앱이 보낸 묶음을 순번대로 ffmpeg 표준 입력에 쓴다."""

    def __init__(
        self,
        scene: Scene,
        *,
        shade: Shade,
        opacity: int,
        style: VisualizerStyle = "smooth",
        resolution: Resolution,
        duration: float,
    ) -> None:
        square, wide = scene.square, scene.wide
        self.id = uuid.uuid4().hex
        self.factor = scale(resolution)
        self.box = layer_box(square, wide)
        left, top, right, bottom = self.box
        layer_size = (round((right - left) * self.factor), round((bottom - top) * self.factor))
        self.size, self.tiles = layer_tiles(square, wide, self.factor)
        self.offset = (round(left * self.factor), round(top * self.factor))
        self.duration = duration
        self.fps = FPS
        self.frames = frame_count(duration)
        self.batches = -(-self.frames // BATCH)
        self.spec: VisualizerFrameSpec = {
            **scene_payload(scene.notes, scene.levels, shade, square=square is not None),
            "id": self.id,
            "square_view": square or "off",
            "wide_view": wide or "off",
            "style": style,
            "opacity": opacity,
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
