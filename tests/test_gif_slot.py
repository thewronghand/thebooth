"""세로 화면의 칸에 넣는 GIF."""

from __future__ import annotations

import io
import subprocess
from pathlib import Path

import pytest

from tests.test_pipeline import _song
from tests.test_slot_media import _converted, _facts, _length, clip, ffmpeg, put, stored
from tests.test_song_library import make_library
from tests.test_video_source import run
from thebooth import gif_timing, song_slot_media, tools
from thebooth.song_slot_media import GIF_FFMPEG_MISSING, GIF_UNREADABLE
from thebooth.video_command import CLIP_SECONDS, gif_clip_command

__all__ = ["ffmpeg"]


def gif(*delays: int, tail: bytes = b";") -> bytes:
    """장면마다 색이 다른 1x1 GIF(두 색: 검정, 흰색)."""
    head = b"GIF89a\x01\x00\x01\x00\x80\x00\x00" + b"\x00\x00\x00\xff\xff\xff"
    body = b"".join(
        b"\x21\xf9\x04\x00" + delay.to_bytes(2, "little") + b"\x00\x00"
        b"\x2c\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02"
        + (b"\x44" if index % 2 == 0 else b"\x4c")
        + b"\x01\x00"
        for index, delay in enumerate(delays)
    )
    return head + body + tail


def _brightness(tool: Path, path: Path) -> list[int]:
    """장면마다 가운데 점의 밝기."""
    found = subprocess.run(
        [str(tool), "-v", "error", "-i", str(path), "-vf", "scale=1:1", "-pix_fmt", "gray"]
        + ["-f", "rawvideo", "-"],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        check=True,
    )
    return list(found.stdout)


@pytest.mark.parametrize(
    ("delays", "frames", "seconds"),
    [((20, 30), 2, 0.5), ((0,), 1, 0.1), ((1, 2), 2, 0.12), ((300, 5), 2, 3.05)],
)
def test_the_length_of_one_turn(delays: tuple[int, ...], frames: int, seconds: float) -> None:
    for tail in (b";", b""):
        timing = gif_timing.read(io.BytesIO(gif(*delays, tail=tail)))
        assert timing.frames == frames
        assert timing.seconds == pytest.approx(seconds)


@pytest.mark.parametrize("data", [b"", b"GIF89a", b"GIF89a" + bytes(7) + b";", gif(10)[:-5]])
def test_a_cut_gif_is_refused(data: bytes) -> None:
    with pytest.raises(ValueError, match=gif_timing.BROKEN):
        gif_timing.read(io.BytesIO(data))


@pytest.mark.parametrize(
    ("delays", "frames"),
    [
        ((20, 20), 36),  # 0.4초 세 바퀴
        ((60, 60), 36),  # 1초를 넘으면 한 바퀴
        ((10, 80), 54),  # 0.9초 두 바퀴. 오래 보이는 마지막 장면도 그대로다.
        ((50,), 30),  # 한 장짜리
    ],
)
def test_a_short_gif_is_filled_with_whole_turns(
    tmp_path: Path, ffmpeg: Path, delays: tuple[int, ...], frames: int
) -> None:
    source = clip(tmp_path, "짧은.GIF", gif(*delays))
    lib = make_library(tmp_path)
    song = put(lib, lib.create(_song(tmp_path)).id, "closeup", source)
    media = song.slot_media["closeup"]
    assert (media.kind, media.original_name) == ("video", "짧은.GIF")
    path = lib.folder(song.id) / media.filename
    assert path.suffix == ".mp4"
    shown = _brightness(ffmpeg, path)
    assert len(shown) == frames
    first = [round(delay * 0.3) for delay in delays]
    turn = sum(first) if len(delays) > 1 else frames
    assert shown[turn:] == pytest.approx(shown[: frames - turn], abs=6)
    if len(delays) > 1:
        assert (shown[0] > 128) != (shown[turn - 1] > 128)
        assert sum((value > 128) == (shown[0] > 128) for value in shown[:turn]) == first[0]


def test_a_long_gif_keeps_the_first_minute(tmp_path: Path, ffmpeg: Path) -> None:
    pattern = ("-f", "lavfi", "-i", "testsrc=s=64x48:r=2:d=70")
    _, facts = _converted(tmp_path, ffmpeg, *pattern, name="긴.gif")
    assert _length(facts) == pytest.approx(CLIP_SECONDS, abs=0.1)
    assert "Audio:" not in facts


def test_the_clear_part_of_a_gif_is_black(tmp_path: Path, ffmpeg: Path) -> None:
    white = gif(50).replace(b"\x00\x00\x00\xff\xff\xff", b"\xff\xff\xff\x00\x00\x00")
    clear = white.replace(b"\x21\xf9\x04\x00", b"\x21\xf9\x04\x01")
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    for data, bright in ((white, True), (clear, False)):
        media = put(lib, song.id, "third", clip(tmp_path, "a.gif", data)).slot_media["third"]
        assert (_brightness(ffmpeg, lib.folder(song.id) / media.filename)[0] > 128) is bright


def test_wrong_gifs_leave_the_old_file(tmp_path: Path, ffmpeg: Path) -> None:
    lib = make_library(tmp_path)
    song = put(lib, lib.create(_song(tmp_path)).id, "third", clip(tmp_path, "a.gif", gif(10, 10)))
    video = tmp_path / "video.mp4"
    run(ffmpeg, "-f", "lavfi", "-i", "testsrc=s=64x48:r=5:d=1", str(video))
    for data in (b"broken", video.read_bytes(), gif(10)[:-5]):
        with pytest.raises(ValueError) as caught:
            put(lib, song.id, "third", clip(tmp_path, "b.gif", data))
        assert str(caught.value) == GIF_UNREADABLE
    assert stored(lib, song.id) == {song.slot_media["third"].filename}
    assert "Video: h264" in _facts(ffmpeg, lib.folder(song.id) / song.slot_media["third"].filename)


def test_a_gif_needs_ffmpeg_and_is_only_for_slots(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    source = clip(tmp_path, "a.gif", gif(10, 10))
    monkeypatch.setattr(song_slot_media, "_ffmpeg", lambda _lib: None)
    with pytest.raises(ValueError, match=GIF_FFMPEG_MISSING):
        put(lib, song.id, "third", source)
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: tmp_path / "ffmpeg")
    with pytest.raises(ValueError):
        lib.set_background(song.id, source)
    assert lib.read(song.id).background == song.background


def test_a_short_gif_is_made_small_before_it_is_kept_in_memory(tmp_path: Path) -> None:
    command = gif_clip_command(tmp_path, tmp_path, tmp_path, gif_timing.GifTiming(2, 0.4))
    graph = command[command.index("-vf") + 1]
    assert graph.rindex("scale=") < graph.index("loop=")
