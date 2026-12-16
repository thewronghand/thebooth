"""배경 사진에서 위치·기기 정보를 빼도 그림과 회전은 그대로여야 한다."""

from __future__ import annotations

import struct
from pathlib import Path

import pytest

from tests.practice_fixture import png
from tests.test_video_source import run
from tests.test_visualizer import _real_ffmpeg
from thebooth import image_metadata

SECRETS = (b"SecretPhone", b"SecretPlace", b"SecretNote")


def tiff(order: str, rotation: int) -> bytes:
    """기기 이름·GPS 묶음·회전 값이 든 EXIF."""
    camera = SECRETS[0] + b"\0"
    place = SECRETS[1] + b"\0"
    after = 8 + 2 + 3 * 12 + 4
    gps = after + len(camera)
    return b"".join(
        (
            b"II*\0" if order == "<" else b"MM\0*",
            struct.pack(order + "IH", 8, 3),
            struct.pack(order + "HHII", 0x010F, 2, len(camera), after),
            struct.pack(order + "HHIHH", 0x0112, 3, 1, rotation, 0),
            struct.pack(order + "HHII", 0x8825, 4, 1, gps),
            struct.pack(order + "I", 0),
            camera,
            struct.pack(order + "HHHII", 1, 0x001D, 2, len(place), gps + 18),
            struct.pack(order + "I", 0),
            place,
        )
    )


def segment(marker: int, body: bytes) -> bytes:
    return bytes((0xFF, marker)) + struct.pack(">H", len(body) + 2) + body


def webp_chunk(kind: bytes, body: bytes) -> bytes:
    return kind + struct.pack("<I", len(body)) + body + b"\0" * (len(body) % 2)


def drawn(path: Path, *codec: str) -> bytes:
    ffmpeg = _real_ffmpeg()
    source = ("-f", "lavfi", "-i", "testsrc2=size=64x48:rate=1:duration=1")
    run(ffmpeg, *source, "-frames:v", "1", *codec, str(path))
    return path.read_bytes()


def pixels(path: Path, data: bytes) -> bytes:
    path.write_bytes(data)
    raw = path.with_suffix(".rgb")
    run(_real_ffmpeg(), "-i", str(path), "-f", "rawvideo", "-pix_fmt", "rgb24", str(raw))
    return raw.read_bytes()


def assert_clean(data: bytes) -> None:
    assert not [secret for secret in SECRETS if secret in data]


@pytest.mark.parametrize("order", ["<", ">"])
@pytest.mark.parametrize("rotation", [1, 6])
def test_jpeg(tmp_path: Path, order: str, rotation: int) -> None:
    plain = drawn(tmp_path / "a.jpg", "-q:v", "2")
    icc = segment(0xE2, b"ICC_PROFILE\0\x01\x01color")
    private = b"".join(
        (
            segment(0xE1, b"Exif\0\0" + tiff(order, rotation)),
            segment(0xE1, b"http://ns.adobe.com/xap/1.0/\0" + SECRETS[2]),
            icc,
            segment(0xE2, b"MPF\0" + SECRETS[2]),
            segment(0xED, SECRETS[2]),
            segment(0xFE, SECRETS[2]),
        )
    )
    photo = plain[:2] + private + plain[2:] + plain[:2] + private + plain[2:]
    result = image_metadata.strip(photo)
    assert_clean(result)
    assert icc in result and result.endswith(b"\xff\xd9")
    assert pixels(tmp_path / "before.jpg", photo) == pixels(tmp_path / "after.jpg", result)
    exif = result.find(b"Exif\0\0")
    assert image_metadata._orientation(result[exif + 6 :]) == rotation if rotation > 1 else exif < 0
    assert image_metadata.strip(result) == result


def test_jpeg_with_several_scans() -> None:
    scan = segment(0xDA, b"scan") + b"\x01\xff\x00\x02\xff\xd0\x03"
    table = segment(0xC4, b"table")
    body = scan + table + scan
    photo = b"\xff\xd8" + scan + segment(0xFE, SECRETS[2]) + table + scan + b"\xff\xd9"
    assert image_metadata.strip(photo) == b"\xff\xd8" + body + b"\xff\xd9"
    assert image_metadata.strip(photo[:-2]) == b"\xff\xd8" + body


def test_png() -> None:
    exif = (b"eXIf", tiff(">", 8))
    notes = [(kind, SECRETS[2]) for kind in (b"tEXt", b"zTXt", b"iTXt", b"tIME", b"prVt")]
    colour = (b"gAMA", struct.pack(">I", 45455))
    result = image_metadata.strip(png(colour, exif, *notes) + SECRETS[2])
    assert_clean(result)
    assert result == png(colour, (b"eXIf", image_metadata._rotation_only(tiff("<", 8)) or b""))
    assert image_metadata.strip(png(colour, (b"eXIf", tiff(">", 1)))) == png(colour)


def test_webp() -> None:
    def webp(flags: int, *chunks: tuple[bytes, bytes]) -> bytes:
        head = (b"VP8X", bytes([flags]) + bytes(9))
        body = b"WEBP" + b"".join(webp_chunk(*item) for item in (head, *chunks))
        return b"RIFF" + struct.pack("<I", len(body)) + body

    image = [(b"ICCP", b"color"), (b"VP8L", b"picture")]
    xmp = (b"XMP ", SECRETS[2])
    turned = image_metadata.strip(webp(0x2C, *image, (b"EXIF", tiff("<", 3)), xmp) + SECRETS[2])
    assert_clean(turned)
    small = image_metadata._rotation_only(tiff("<", 3)) or b""
    assert turned == webp(0x28, *image, (b"EXIF", small))
    flat = image_metadata.strip(webp(0x2C, *image, (b"EXIF", tiff("<", 1)), xmp))
    assert flat == webp(0x20, *image)


@pytest.mark.parametrize("data", [b"", b"GIF89a", png()[:50], b"\xff\xd8\xff\xe1\xff\xff"])
def test_a_picture_that_cannot_be_read_is_refused(data: bytes) -> None:
    with pytest.raises(ValueError, match="배경 이미지를 읽을 수 없습니다"):
        image_metadata.strip(data)
