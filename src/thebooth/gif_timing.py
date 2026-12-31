"""GIF 한 바퀴의 길이. 압축을 풀지 않고 블록만 훑는다."""

from __future__ import annotations

from typing import IO, NamedTuple

BROKEN = "GIF 파일의 구조가 올바르지 않습니다."
# 이보다 짧게 적힌 장면은 브라우저도 ffmpeg도 0.1초로 튼다(단위 0.01초).
_SHORTEST, _USUAL = 2, 10
_EXTENSION, _FRAME, _END = 0x21, 0x2C, 0x3B
_CONTROL = 0xF9


class GifTiming(NamedTuple):
    frames: int
    seconds: float


def _read(stream: IO[bytes], size: int) -> bytes:
    data = stream.read(size)
    if len(data) != size:
        raise ValueError(BROKEN)
    return data


def _skip_colors(stream: IO[bytes], flags: int) -> None:
    if flags & 0x80:
        _read(stream, 3 * 2 ** ((flags & 7) + 1))


def _skip_blocks(stream: IO[bytes]) -> None:
    while size := _read(stream, 1)[0]:
        _read(stream, size)


def read(stream: IO[bytes]) -> GifTiming:
    if _read(stream, 6) not in (b"GIF87a", b"GIF89a"):
        raise ValueError(BROKEN)
    _skip_colors(stream, _read(stream, 7)[4])
    frames = total = delay = 0
    # 끝 표시 없이 끊긴 GIF도 읽은 장면까지는 튼다.
    while (mark := stream.read(1)) and mark[0] != _END:
        if mark[0] == _EXTENSION:
            if _read(stream, 1)[0] == _CONTROL:
                control = _read(stream, 5)
                delay = int.from_bytes(control[2:4], "little")
            _skip_blocks(stream)
        elif mark[0] == _FRAME:
            _skip_colors(stream, _read(stream, 9)[8])
            _read(stream, 1)
            _skip_blocks(stream)
            frames, total = frames + 1, total + (delay if delay >= _SHORTEST else _USUAL)
            delay = 0
        else:
            raise ValueError(BROKEN)
    if frames == 0:
        raise ValueError(BROKEN)
    return GifTiming(frames, total / 100)
