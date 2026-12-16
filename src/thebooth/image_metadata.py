"""배경 사진에서 위치·기기·날짜 같은 정보를 뺀다. 그림 자료는 다시 압축하지 않고 그대로 옮긴다.

보이는 데 필요한 조각만 골라 남기고(색 프로필·투명도·애니메이션), 사진을 돌려 보이게 하는
회전 값은 그 값 하나만 든 새 EXIF로 바꿔 넣는다.
"""

from __future__ import annotations

import struct
import zlib
from collections.abc import Iterator

_BROKEN = "배경 이미지를 읽을 수 없습니다. 다른 이미지를 골라 주세요."
_EXIF = b"Exif\0\0"
_PNG = b"\x89PNG\r\n\x1a\n"
_PNG_KEPT = frozenset(
    (
        *(b"IHDR", b"PLTE", b"IDAT", b"IEND", b"tRNS", b"acTL", b"fcTL", b"fdAT", b"bKGD"),
        *(b"gAMA", b"cHRM", b"sRGB", b"iCCP", b"cICP", b"mDCV", b"cLLI", b"sBIT", b"pHYs"),
    )
)
_WEBP_KEPT = frozenset((b"VP8 ", b"VP8L", b"VP8X", b"ALPH", b"ANIM", b"ANMF", b"ICCP"))
_WEBP_XMP_FLAG = 0x04
_WEBP_EXIF_FLAG = 0x08


def strip(data: bytes) -> bytes:
    if data.startswith(b"\xff\xd8"):
        return b"".join(_jpeg(data))
    if data.startswith(_PNG):
        return b"".join(_png(data))
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return _webp(data)
    raise ValueError(_BROKEN)


def _orientation(tiff: bytes) -> int:
    """EXIF의 회전 값(1~8). 없거나 읽을 수 없으면 1(그대로)."""
    order = {b"II*\0": "<", b"MM\0*": ">"}.get(tiff[:4])
    if order is None:
        return 1
    try:
        (start,) = struct.unpack_from(order + "I", tiff, 4)
        (count,) = struct.unpack_from(order + "H", tiff, start)
        for index in range(count):
            at = start + 2 + index * 12
            tag, kind = struct.unpack_from(order + "HH", tiff, at)
            if (tag, kind) == (0x0112, 3):
                (value,) = struct.unpack_from(order + "H", tiff, at + 8)
                return value if 1 <= value <= 8 else 1
    except struct.error:
        pass
    return 1


def _rotation_only(tiff: bytes) -> bytes | None:
    value = _orientation(tiff)
    if value == 1:
        return None
    return b"MM\0*" + struct.pack(">IHHHIHHI", 8, 1, 0x0112, 3, 1, value, 0, 0)


def _jpeg(data: bytes) -> Iterator[bytes]:
    yield data[:2]
    at = 2
    rotated = False
    while at < len(data):
        if data[at] != 0xFF or at + 1 >= len(data):
            raise ValueError(_BROKEN)
        marker = data[at + 1]
        if marker == 0xFF:
            at += 1
            continue
        if marker == 0xD9:
            # 끝 표지 뒤에 붙은 것(휴대폰이 덧붙이는 다른 사진·영상과 그 정보)은 옮기지 않는다.
            yield data[at : at + 2]
            return
        if at + 4 > len(data):
            raise ValueError(_BROKEN)
        end = at + 2 + int.from_bytes(data[at + 2 : at + 4], "big")
        if end < at + 4 or end > len(data):
            raise ValueError(_BROKEN)
        body = data[at + 4 : end]
        if marker == 0xE1 and body.startswith(_EXIF):
            tiff = _rotation_only(body[len(_EXIF) :])
            if tiff is not None and not rotated:
                rotated = True
                content = _EXIF + tiff
                yield b"\xff\xe1" + struct.pack(">H", len(content) + 2) + content
        elif _jpeg_kept(marker, body):
            yield data[at:end]
        at = end
        if marker == 0xDA:
            at = _scan_end(data, end)
            yield data[end:at]


def _jpeg_kept(marker: int, body: bytes) -> bool:
    if marker == 0xE0:
        return body.startswith(b"JFIF\0")
    if marker == 0xE2:
        return body.startswith(b"ICC_PROFILE\0")
    if marker == 0xEE:
        return body.startswith(b"Adobe")
    return not (0xE0 <= marker <= 0xEF or marker == 0xFE)


def _scan_end(data: bytes, at: int) -> int:
    """압축된 그림 자료가 끝나고 다음 표지가 시작하는 자리."""
    while (at := data.find(b"\xff", at)) >= 0 and at + 1 < len(data):
        follow = data[at + 1]
        if follow == 0xFF:
            at += 1
        elif follow == 0 or 0xD0 <= follow <= 0xD7:
            at += 2
        else:
            return at
    return len(data)


def _png(data: bytes) -> Iterator[bytes]:
    yield _PNG
    at = len(_PNG)
    while at < len(data):
        if at + 12 > len(data):
            raise ValueError(_BROKEN)
        end = at + 12 + int.from_bytes(data[at : at + 4], "big")
        if end > len(data):
            raise ValueError(_BROKEN)
        kind = data[at + 4 : at + 8]
        if kind in _PNG_KEPT:
            yield data[at:end]
        elif kind == b"eXIf":
            tiff = _rotation_only(data[at + 8 : end - 4])
            if tiff is not None:
                body = kind + tiff
                yield struct.pack(">I", len(tiff)) + body + struct.pack(">I", zlib.crc32(body))
        if kind == b"IEND":
            return
        at = end


def _webp(data: bytes) -> bytes:
    chunks: list[tuple[bytes, bytes]] = []
    at = 12
    limit = min(len(data), 8 + int.from_bytes(data[4:8], "little"))
    while at < limit:
        size = int.from_bytes(data[at + 4 : at + 8], "little")
        if at + 8 + size > limit:
            raise ValueError(_BROKEN)
        kind, body = data[at : at + 4], data[at + 8 : at + 8 + size]
        if kind == b"EXIF":
            tiff = _rotation_only(body.removeprefix(_EXIF))
            if tiff is not None:
                chunks.append((kind, tiff))
        elif kind in _WEBP_KEPT:
            chunks.append((kind, body))
        at += 8 + size + size % 2
    if chunks and chunks[0][0] == b"VP8X" and chunks[0][1]:
        body = chunks[0][1]
        flags = body[0] & ~(_WEBP_XMP_FLAG | _WEBP_EXIF_FLAG)
        if any(kind == b"EXIF" for kind, _ in chunks):
            flags |= _WEBP_EXIF_FLAG
        chunks[0] = (b"VP8X", bytes([flags]) + body[1:])
    packed = b"WEBP" + b"".join(
        kind + struct.pack("<I", len(body)) + body + b"\0" * (len(body) % 2)
        for kind, body in chunks
    )
    return b"RIFF" + struct.pack("<I", len(packed)) + packed
