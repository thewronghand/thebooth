"""합성 데이터로 자막 좌표, 이미지 렌더와 CLI 설정을 검증한다."""

import hashlib
import re
import struct
import subprocess
import sys
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from pedalboard.io import AudioFile
from typer.testing import CliRunner

from tests.conftest import REAL_FFMPEG_OVERRIDE, REAL_MODELS_ROOT
from tests.fake_ffmpeg import FakeProcess
from tests.flat_options import flat, subtitle_look
from thebooth import audio, cli, fonts, models, paths, subtitles, tools, video
from thebooth.align import Word
from thebooth.lyrics import LyricUnit
from thebooth.make_check import PreparedMake
from thebooth.make_options import MakeOptions
from thebooth.subtitles import typefaces
from thebooth.subtitles.widths import box_width_factor, fit_font
from thebooth.video_options import Backdrop, alpha


def sample() -> tuple[list[LyricUnit], list[list[Word]]]:
    units = [
        LyricUnit("A" * 30, (1,), (0,), "B" * 40, "C" * 60, (1,) * 30, ("A" * 30,)),
        LyricUnit("D", (2,), (1,), None, None, (1,), ("D",)),
    ]
    return units, [[Word("A" * 30, 2, 4, 1)], [Word("D", 5, 6, 1)]]


def events(text: str, style: str) -> list[str]:
    rows = [line for line in text.splitlines() if line.startswith("Dialogue:")]
    return [
        line
        for line in rows
        if (fields := line[9:].lstrip().split(",", 9))
        and len(fields) == 10
        and fields[3].strip() == style
    ]


def test_golden_default_and_1080_proportions(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        typefaces, "fonts", lambda: ("Hiragino Sans", "Hiragino Sans", "Apple SD Gothic Neo")
    )
    units, alignment = sample()
    original = subtitles.generate(units, alignment)
    assert hashlib.sha256(original.encode()).hexdigest() == (
        "0053eca047f44b3e7813e1c84fffc5adcfa3d1c2aeb017853ac9977c5d93cbf7"
    )
    assert "Style: BOX," not in original and not events(original, "BOX")
    hd = subtitles.generate(units, alignment, subtitle_look(resolution="1920x1080"))
    assert "PlayResX: 1920\nPlayResY: 1080" in hd
    assert "Style: JP,Hiragino Sans,81," in hd
    assert "Style: PRON,Apple SD Gothic Neo,57," in hd
    assert ",1.5,0,1,6,3,7," in hd
    assert r"\pos(120,135)" in events(hd, "JP")[0]
    assert r"\pos(1800,600)" in events(hd, "JP")[1]
    assert r"\pos(120,243)" in events(hd, "PRON")[0]
    for style in ("JP", "PRON", "TRANS"):
        base = re.search(r"\\fs([\d.]+)", events(original, style)[0])
        scaled = re.search(r"\\fs([\d.]+)", events(hd, style)[0])
        if base:
            assert scaled and float(scaled[1]) == pytest.approx(float(base[1]) * 1.5)
    # 폭 한계도 영상 좌표에서 1120의 1.5배가 된다.
    wide = chr(0xFF21) * 30
    fitted, overflow = fit_font(wide, 54, 1)
    assert fitted is not None and not overflow
    assert (len(wide) * fitted + len(wide) - 1) * 1.5 <= 1680


def test_box_layers_opacity_height_and_clipping() -> None:
    units, alignment = sample()
    look = subtitle_look(box=True, box_opacity=60, outlines_off=("lyrics",))
    text = subtitles.generate(units, alignment, look)
    boxes = events(text, "BOX")
    assert len(boxes) == 2 and "Style: BOX," in text
    assert "&H66000000" in text
    assert alpha(10) == 230 and alpha(100) == 0 and alpha(50) == 128
    for index, event in enumerate(boxes):
        assert event.startswith("Dialogue: 0,") and r"\p1" in event
        assert event.split(",")[1:3] == events(text, "JP")[index].split(",")[1:3]
    assert all(event.startswith("Dialogue: 1,") for event in events(text, "JP"))
    heights = [int(re.search(r"l \d+ \d+ b .*? l \d+ (\d+) b", event)[1]) for event in boxes]  # type: ignore[index]
    assert heights[0] > heights[1]  # 세 줄과 한 줄의 차이
    short = units[1]
    two = LyricUnit(
        short.text,
        short.line_numbers,
        (0,),
        "E",
        None,
        short.weights,
        short.line_texts,
    )
    partial = subtitles.generate([two], [alignment[1]], subtitle_look(box=True))
    partial_height = re.search(r"l \d+ \d+ b .*? l \d+ (\d+) b", events(partial, "BOX")[0])
    assert partial_height is not None and heights[1] < int(partial_height[1]) < heights[0]
    long = chr(0xFF21) * 200
    unit = LyricUnit(long, (1,), (0,), None, None, (1,) * len(long), (long,))
    clipped = subtitles.generate([unit], [[Word(long, 2, 4, 1)]], subtitle_look(box=True))
    drawing = events(clipped, "BOX")[0]
    assert r"\pos(56,72)" in drawing
    assert "l 1280 " not in drawing
    # 시작점과 최댓값을 합쳐 화면 폭을 넘지 않는다.
    assert max(int(n) for n in re.findall(r"(?:m|l|b) (\d+)", drawing)) <= 1280 - 56
    hd = subtitles.generate(units, alignment, subtitle_look(resolution="1920x1080", box=True))
    assert r"\pos(84,108)" in events(hd, "BOX")[0]


@pytest.mark.parametrize("resolution", ["1280x720", "1920x1080"])
@pytest.mark.parametrize("with_image", [False, True])
def test_render_command_options(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, resolution: Any, with_image: bool
) -> None:
    calls: list[list[str]] = []

    def popen(command: list[str], **kwargs: Any) -> FakeProcess:
        calls.append(command)
        return FakeProcess(command, stderr=kwargs["stderr"])

    monkeypatch.setattr(subprocess, "Popen", popen)
    monkeypatch.setattr(video, "audio_duration", lambda _audio, **_kwargs: 1.125)
    ass, image = tmp_path / "test.ass", tmp_path / "image.PNG"
    ass.write_text("[Script Info]\n", encoding="utf-8")
    image.write_bytes(b"synthetic")
    video.render(
        ass,
        tmp_path / "audio.wav",
        tmp_path / "out.mp4",
        tmp_path / "ffmpeg",
        Backdrop(image=image if with_image else None, resolution=resolution),
    )
    command = calls[0]
    width, height = resolution.split("x")
    if with_image:
        assert command[command.index("-framerate") : command.index("-framerate") + 4] == [
            "-framerate",
            "30",
            "-pattern_type",
            "none",
        ]
        assert command[command.index("-i") + 1] == str(image.resolve())
        assert command[command.index("-vf") + 1] == (
            f"scale={width}:{height}:force_original_aspect_ratio=increase:out_range=tv,"
            f"crop={width}:{height},setsar=1,format=yuv420p,"
            "loop=loop=33:size=1:start=0,ass=subtitle.ass"
        )
    else:
        assert f"s={resolution}" in command[command.index("-i") + 1]
        assert command[command.index("-vf") + 1] == "ass=subtitle.ass"
    assert command[command.index("-profile:v") + 1] == "high"
    assert command[command.index("-level") + 1] == "4.0"


def test_video_cli_validates_resolution_and_edits_box_on_copy(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    units, aligned = sample()
    source, sound, image, out = (
        tmp_path / name for name in ("in.ass", "in.wav", "in.png", "out.mp4")
    )
    original = subtitles.generate(units, aligned, subtitle_look(resolution="1920x1080"))
    source.write_text(original, encoding="utf-8")
    sound.write_bytes(b"synthetic")
    image.write_bytes(b"synthetic")
    seen: list[tuple[str, dict[str, object]]] = []

    def render(
        a: Path, _s: Path, _o: Path, _root: Path, backdrop: Backdrop, **_kwargs: object
    ) -> None:
        chosen: dict[str, object] = {
            "background": backdrop.image,
            "resolution": backdrop.resolution,
        }
        seen.append((a.read_text(encoding="utf-8"), chosen))

    monkeypatch.setattr(video, "render_with_installed_tool", render)
    monkeypatch.setattr(paths, "models_dir", lambda: tmp_path / "models")
    args = ["video", "--ass", str(source), "--audio", str(sound), "-o", str(out)]
    bad = CliRunner().invoke(cli.app, args)
    assert bad.exit_code == 2 and "해상도" in bad.output and not seen
    result = CliRunner().invoke(
        cli.app,
        [*args, "--resolution", "1920x1080", "--background", str(image), "--box-opacity", "50"],
    )
    assert result.exit_code == 0
    assert len(events(seen[0][0], "BOX")) == 2 and "&H80000000" in seen[0][0]
    assert source.read_text(encoding="utf-8") == original
    assert seen[0][1]["background"] == image and seen[0][1]["resolution"] == "1920x1080"
    with_box = subtitles.generate(units, aligned, subtitle_look(resolution="1920x1080", box=True))
    source.write_text(with_box, encoding="utf-8")
    result = CliRunner().invoke(cli.app, [*args, "--resolution", "1920x1080", "--no-box"])
    assert result.exit_code == 0 and not events(seen[-1][0], "BOX")
    assert source.read_text(encoding="utf-8") == with_box


def test_real_ffmpeg_1080_cover_duration_and_exif(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    if REAL_FFMPEG_OVERRIDE is not None:
        monkeypatch.setenv("THEBOOTH_FFMPEG", REAL_FFMPEG_OVERRIDE)
    try:
        ffmpeg = tools.ffmpeg_path(REAL_MODELS_ROOT)
    except models.ModelNotInstalledError:
        pytest.skip("ffmpeg 미설치 — manifest 도구 또는 THEBOOTH_FFMPEG 필요")
    tools.check_ass(ffmpeg)

    def run(*args: str) -> subprocess.CompletedProcess[bytes]:
        return subprocess.run([str(ffmpeg), "-hide_banner", *args], capture_output=True, check=True)

    ass = tmp_path / "blank.ass"
    ass.write_text(
        subtitles.generate([], [], subtitle_look(resolution="1920x1080")), encoding="utf-8"
    )
    sound = tmp_path / "tone.wav"
    with AudioFile(str(sound), "w", audio.SAMPLE_RATE, 1) as output:
        output.write(np.zeros((1, audio.SAMPLE_RATE // 2), dtype=np.float32))
    images: list[Path] = []
    for name, size in (("wide.png", "160x120"), ("tall.png", "90x160")):
        image = tmp_path / name
        run(
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            f"testsrc2=size={size}",
            "-frames:v",
            "1",
            "-update",
            "1",
            str(image),
        )
        if name == "wide.png":
            image = image.rename(tmp_path / "wide%02d.png")
        images.append(image)
    jpeg, rotated = tmp_path / "base.jpg", tmp_path / "oriented.jpg"
    run(
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=red:s=160x90,drawbox=x=80:y=0:w=80:h=90:color=blue:t=fill",
        "-frames:v",
        "1",
        "-update",
        "1",
        str(jpeg),
    )
    source = jpeg.read_bytes()
    tiff = (
        b"II"
        + struct.pack("<HIH", 42, 8, 1)
        + struct.pack("<HHIHH", 0x112, 3, 1, 6, 0)
        + struct.pack("<I", 0)
    )
    exif = b"Exif\0\0" + tiff
    rotated.write_bytes(
        source[:2] + b"\xff\xe1" + struct.pack(">H", len(exif) + 2) + exif + source[2:]
    )
    images.append(rotated)
    for index, image in enumerate(images):
        result = tmp_path / f"render-{index}.mp4"
        video.render(ass, sound, result, ffmpeg, Backdrop(image=image, resolution="1920x1080"))
        probe = subprocess.run(
            [str(ffmpeg), "-hide_banner", "-i", str(result)], capture_output=True
        )
        info = probe.stderr.decode(errors="replace")
        assert "1920x1080" in info and "start: 0.000000" in info
        stream = next(line for line in info.splitlines() if "Video: h264" in line)
        assert "30 fps" in stream and "yuv420p(" in stream and "(pc" not in stream
        if image == rotated:
            assert "yuv420p(tv" in stream
        progress = run(
            "-loglevel",
            "error",
            "-i",
            str(result),
            "-map",
            "0:v:0",
            "-an",
            "-progress",
            "pipe:1",
            "-f",
            "null",
            "-",
        ).stdout.decode()
        frames = re.findall(r"(?m)^frame=\s*(\d+)", progress)
        assert frames and int(frames[-1]) == 15
        duration = re.search(r"Duration: (\d+):(\d+):([\d.]+)", info)
        assert duration is not None
        seconds = int(duration[1]) * 3600 + int(duration[2]) * 60 + float(duration[3])
        assert seconds == pytest.approx(0.5, abs=0.07)
        if image == rotated:
            frame = run(
                "-loglevel",
                "error",
                "-i",
                str(result),
                "-frames:v",
                "1",
                "-vf",
                "scale=16:9",
                "-pix_fmt",
                "rgb24",
                "-f",
                "rawvideo",
                "-",
            ).stdout
            top = frame[(1 * 16 + 8) * 3 : (1 * 16 + 8) * 3 + 3]
            bottom = frame[(7 * 16 + 8) * 3 : (7 * 16 + 8) * 3 + 3]
            assert top[0] > top[2] * 2 and bottom[2] > bottom[0] * 2

    unit = LyricUnit("X", (1,), (0,), None, None, (1,), ("X",))
    boxed = tmp_path / "boxed.ass"
    boxed.write_text(
        subtitles.generate(
            [unit], [[Word("X", 0.1, 0.4, 1)]], subtitle_look(resolution="1920x1080", box=True)
        ),
        encoding="utf-8",
    )
    boxed_movie = tmp_path / "boxed.mp4"
    video.render(boxed, sound, boxed_movie, ffmpeg, Backdrop(image=rotated, resolution="1920x1080"))

    def top_pixel(movie: Path) -> bytes:
        return run(
            "-loglevel",
            "error",
            "-i",
            str(movie),
            "-frames:v",
            "1",
            "-vf",
            "crop=2:2:100:125",
            "-pix_fmt",
            "rgb24",
            "-f",
            "rawvideo",
            "-",
        ).stdout[:3]

    clear, covered = top_pixel(tmp_path / "render-2.mp4"), top_pixel(boxed_movie)
    assert clear[0] > 200 and 0.25 < covered[0] / clear[0] < 0.55


def test_make_cli_forwards_video_options(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    from thebooth import pipeline

    source, image = tmp_path / "source.wav", tmp_path / "background.jpg"
    source.write_bytes(b"synthetic")
    image.write_bytes(b"synthetic")
    calls: list[dict[str, Any]] = []

    def validate(
        _source: Path, _output: Path, _key: int, options: MakeOptions, **kwargs: Any
    ) -> PreparedMake:
        calls.append(flat(options, **kwargs))
        return PreparedMake("ja", [], [], None)

    def make(
        _source: Path, output: Path, _key: int, options: MakeOptions, **kwargs: Any
    ) -> pipeline.MakeResult:
        calls.append(flat(options, **kwargs))
        return pipeline.MakeResult(output, None, True, None)

    monkeypatch.setattr(pipeline, "validate_make", validate)
    monkeypatch.setattr(pipeline, "make", make)
    args = [
        "make",
        str(source),
        "-o",
        str(tmp_path / "output.mp3"),
        "--background",
        str(image),
        "--video",
        str(tmp_path / "output.mp4"),
        "--box",
        "--box-opacity",
        "45",
        "--resolution",
        "1920x1080",
    ]
    result = CliRunner().invoke(cli.app, args)
    assert result.exit_code == 0
    for call in calls:
        assert call["background"] == image and call["box"] is True
        assert call["box_opacity"] == 45 and call["resolution"] == "1920x1080"
    result = CliRunner().invoke(cli.app, [*args, "--no-box"])
    assert result.exit_code == 0 and calls[-1]["box"] is False
    result = CliRunner().invoke(cli.app, [*args, "--resolution", "1024x768"])
    assert result.exit_code == 2 and "해상도" in result.output


def test_existing_boxes_are_preserved_unless_cli_options_are_explicit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    units, aligned = sample()
    ass = subtitles.generate(units, aligned, subtitle_look(box=True, box_opacity=35))
    ass = ass.replace(r"\p1}", r"\alpha&H22&\p1}", 1)
    ass = ass.replace("[Events]", "[Aegisub Project Garbage]\nVideo Zoom Percent: 0.5\n\n[Events]")
    source, audio_path, image = (tmp_path / name for name in ("edit.ass", "audio.wav", "x.png"))
    source.write_text(ass, encoding="utf-8")
    audio_path.write_bytes(b"synthetic")
    image.write_bytes(b"synthetic")
    seen: list[str] = []

    def render(
        path: Path, _audio: Path, _output: Path, _root: Path, *_args: object, **_kwargs: object
    ) -> None:
        seen.append(path.read_text(encoding="utf-8"))

    monkeypatch.setattr(video, "render_with_installed_tool", render)
    args = [
        "video",
        "--ass",
        str(source),
        "--audio",
        str(audio_path),
        "-o",
        str(tmp_path / "out.mp4"),
    ]
    for extra in ([], ["--background", str(image)], ["--box"]):
        result = CliRunner().invoke(cli.app, [*args, *extra])
        assert result.exit_code == 0 and seen[-1] == ass
    result = CliRunner().invoke(cli.app, [*args, "--box-opacity", "60"])
    assert result.exit_code == 0 and "&H66000000" in seen[-1]
    assert r"\alpha&H66&" in seen[-1]
    assert source.read_text(encoding="utf-8") == ass
    result = CliRunner().invoke(cli.app, [*args, "--no-box"])
    assert result.exit_code == 0 and not events(seen[-1], "BOX")

    # 사용자가 BOX 이벤트를 모두 지웠어도 남은 스타일은 편집 의도로 보존한다.
    without_events = (
        "\n".join(line for line in ass.splitlines() if line not in events(ass, "BOX")) + "\n"
    )
    source.write_text(without_events, encoding="utf-8")
    result = CliRunner().invoke(cli.app, [*args, "--background", str(image)])
    assert result.exit_code == 0 and seen[-1] == without_events
    result = CliRunner().invoke(cli.app, [*args, "--box"])
    assert result.exit_code == 0 and len(events(seen[-1], "BOX")) == 2


def test_box_style_detection_and_insertion_use_ass_fields() -> None:
    units, aligned = sample()
    ass = subtitles.generate(units, aligned)
    ass = ass.replace("[Events]", "[Aegisub Project Garbage]\nVideo Zoom Percent: 0.5\n\n[Events]")
    # 텍스트 또는 Name에 BOX가 들어 있어도 BOX 스타일이 아니다.
    ass = ass.replace(",JP,,0,0,0,,", ",JP,BOX,0,0,0,,", 1)
    first_jp = events(ass, "JP")[0]
    ass = ass.replace(first_jp, first_jp + ",BOX,", 1)
    assert subtitles.configure_edited_ass(ass, "1280x720", None, None) == ass
    edited = subtitles.configure_edited_ass(ass, "1280x720", True, 60)
    assert len(events(edited, "BOX")) == 2
    assert edited.index("Style: BOX,") < edited.index("[Aegisub Project Garbage]")
    assert edited.index("Style: BOX,") > edited.index("Style: TRANS,")
    removed = subtitles.configure_edited_ass(edited, "1280x720", False, None)
    assert ",JP,BOX," in removed and not events(removed, "BOX")


def test_make_without_video_warns_and_ignores_video_options(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from thebooth import pipeline

    source = tmp_path / "source.wav"
    source.write_bytes(b"synthetic")
    calls: list[dict[str, Any]] = []

    def validate(
        _source: Path, _output: Path, _key: int, options: MakeOptions, **kwargs: Any
    ) -> PreparedMake:
        calls.append(flat(options, **kwargs))
        return PreparedMake("ja", [], [], None)

    def make(
        _source: Path, output: Path, _key: int, options: MakeOptions, **kwargs: Any
    ) -> pipeline.MakeResult:
        calls.append(flat(options, **kwargs))
        return pipeline.MakeResult(output, None, True, None)

    monkeypatch.setattr(pipeline, "validate_make", validate)
    monkeypatch.setattr(pipeline, "make", make)
    result = CliRunner().invoke(
        cli.app,
        [
            "make",
            str(source),
            "-o",
            str(tmp_path / "out.mp3"),
            "--background",
            "not-found.jpg",
            "--box",
            "--box-opacity",
            "42",
            "--resolution",
            "not-supported",
        ],
    )
    assert result.exit_code == 0 and "--video가 없어" in result.output
    assert all(call["resolution"] == "1280x720" for call in calls)
    assert all(call["video_output"] is None for call in calls)
    for extra in (
        ["--background", "missing.jpg"],
        ["--no-box"],
        ["--box-opacity", "60"],
        ["--resolution", "1280x720"],
    ):
        result = CliRunner().invoke(
            cli.app, ["make", str(source), "-o", str(tmp_path / "out.mp3"), *extra]
        )
        assert result.exit_code == 0 and "--video가 없어" in result.output
    result = CliRunner().invoke(cli.app, ["make", str(source), "-o", str(tmp_path / "out.mp3")])
    assert result.exit_code == 0 and "--video가 없어" not in result.output


def test_render_output_collision_names_background(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    ass, audio_path, output = tmp_path / "a.ass", tmp_path / "a.wav", tmp_path / "picture.mp4"
    alias = tmp_path / "picture.jpg"
    output.write_bytes(b"synthetic")
    try:
        alias.symlink_to(output)
    except OSError:
        pytest.skip("이 환경에서 심볼릭 링크를 만들 수 없습니다.")
    monkeypatch.setattr(video, "audio_duration", lambda _audio, **_kwargs: 1.0)
    with pytest.raises(ValueError, match="배경 이미지"):
        video.render(ass, audio_path, output, tmp_path / "ffmpeg", Backdrop(image=alias))


@pytest.mark.parametrize("resolution", ["1280x720", "1920x1080"])
@pytest.mark.parametrize(
    "kind",
    [
        "cjk",
        "fitted",
        "ascii",
        "pron",
        "translation",
        "halfwidth-kana",
        "kana-pron",
        "latin1",
        "ellipsis",
        "mixed-ellipsis",
        "music",
        "star",
        "mark",
    ],
)
def test_real_box_contains_glyphs_with_nearby_margins(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, resolution: Any, kind: str
) -> None:
    if REAL_FFMPEG_OVERRIDE is not None:
        monkeypatch.setenv("THEBOOTH_FFMPEG", REAL_FFMPEG_OVERRIDE)
    try:
        ffmpeg = tools.ffmpeg_path(REAL_MODELS_ROOT)
    except models.ModelNotInstalledError:
        pytest.skip("ffmpeg 미설치 — manifest 도구 또는 THEBOOTH_FFMPEG 필요")
    cjk = "".join(chr(value) for value in (0x6F22, 0x3042, 0x30A2, 0x6587, 0x3044)) * 3
    mixed = "MWiiA789!?@w0aZ" * 2
    text = {
        "cjk": cjk,
        "fitted": chr(0x6F22) * 30,
        "ascii": mixed,
        "halfwidth-kana": chr(0xFF76) * 16,
        "latin1": chr(0xE9) * 20,
        "ellipsis": chr(0x2026) * 12,
        "mixed-ellipsis": chr(0x3042) * 10 + chr(0x2026) * 2,
        "music": chr(0x266A) * 12,
        "star": chr(0x2606) * 12,
        "mark": chr(0x203B) * 12,
    }.get(kind, "A")
    pron = chr(0xAC00) * 20 if kind == "pron" else chr(0xFF76) * 16 if kind == "kana-pron" else None
    trans = mixed if kind == "translation" else None
    units = [
        LyricUnit(text, (i + 1,), (i,), pron, trans, (1,) * len(text), (text,)) for i in range(2)
    ]
    look = subtitle_look(resolution=resolution, box=True, outlines_off=("lyrics",))
    content = subtitles.generate(units, [[Word(text, 0.1, 0.3, 1)]] * 2, look)
    boxes = events(content, "BOX")
    box_only = (
        "\n".join(
            line
            for line in content.splitlines()
            if not line.startswith("Dialogue:") or line in boxes
        )
        + "\n"
    )
    width, height = (int(value) for value in resolution.split("x"))
    factor = height / 720
    frames = []
    for script in (box_only, content):
        ass = tmp_path / "box.ass"
        ass.write_text(script, encoding="utf-8")
        rendered = subprocess.run(
            [
                str(ffmpeg),
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                f"color=c=0x808080:s={resolution}:r=30:d=1",
                "-vf",
                "ass=box.ass",
                "-ss",
                "0.5",
                "-frames:v",
                "1",
                "-pix_fmt",
                "rgb24",
                "-f",
                "rawvideo",
                "-",
            ],
            cwd=tmp_path,
            capture_output=True,
            check=True,
        )
        frames.append(
            np.frombuffer(rendered.stdout, dtype=np.uint8).reshape(height, width, 3).astype(int)
        )
    box_frame, full_frame = frames
    box_pixels = np.max(np.abs(box_frame - 128), axis=2) > 10
    glyph_pixels = np.max(np.abs(full_frame - box_frame), axis=2) > 10
    for index, event in enumerate(boxes):
        position = re.search(r"\\pos\((\d+),(\d+)\)", event)
        bounds = re.search(r"l (\d+) (\d+) b", event.split(" b ", 1)[1])
        assert position is not None and bounds is not None
        left, right = int(position[1]), int(position[1]) + int(bounds[1])
        y1, y2 = (50, 350) if index == 0 else (380, 680)
        y1, y2 = round(y1 * factor), round(y2 * factor)
        xs = np.where(glyph_pixels[y1:y2])[1]
        assert xs.size > 0
        margin = right - int(xs.max()) - 1 if index == 0 else int(xs.min()) - left
        limit = 90 if kind == "latin1" else 45
        minimum = 0 if kind == "latin1" else 10
        assert minimum * factor <= margin <= limit * factor
        assert not np.any(glyph_pixels[y1:y2] & ~box_pixels[y1:y2])


def test_png_background_has_limited_range_luma(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    if REAL_FFMPEG_OVERRIDE is not None:
        monkeypatch.setenv("THEBOOTH_FFMPEG", REAL_FFMPEG_OVERRIDE)
    try:
        ffmpeg = tools.ffmpeg_path(REAL_MODELS_ROOT)
    except models.ModelNotInstalledError:
        pytest.skip("ffmpeg 미설치 — manifest 도구 또는 THEBOOTH_FFMPEG 필요")
    image, sound, ass, result = (
        tmp_path / name for name in ("test.png", "a.wav", "a.ass", "a.mp4")
    )
    subprocess.run(
        [
            str(ffmpeg),
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=black:s=160x120,drawbox=x=80:y=0:w=80:h=120:color=white:t=fill",
            "-frames:v",
            "1",
            "-update",
            "1",
            str(image),
        ],
        check=True,
        capture_output=True,
    )
    with AudioFile(str(sound), "w", audio.SAMPLE_RATE, 1) as output:
        output.write(np.zeros((1, audio.SAMPLE_RATE // 5), dtype=np.float32))
    ass.write_text(subtitles.generate([], []), encoding="utf-8")
    video.render(ass, sound, result, ffmpeg, Backdrop(image=image))
    frame = subprocess.run(
        [
            str(ffmpeg),
            "-loglevel",
            "error",
            "-i",
            str(result),
            "-frames:v",
            "1",
            "-pix_fmt",
            "yuv420p",
            "-f",
            "rawvideo",
            "-",
        ],
        check=True,
        capture_output=True,
    ).stdout
    luma = np.frombuffer(frame, dtype=np.uint8, count=1280 * 720).reshape(720, 1280)
    assert int(luma[360, 320]) == pytest.approx(16, abs=3)
    assert int(luma[360, 960]) == pytest.approx(235, abs=3)


@pytest.mark.parametrize("frames", [1, 31, 62, 125])
def test_render_frame_count_handles_float_boundary(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, frames: int
) -> None:
    captured: list[list[str]] = []
    monkeypatch.setattr(video, "audio_duration", lambda _audio, **_kwargs: frames / 30)

    def popen(command: list[str], **kwargs: Any) -> FakeProcess:
        captured.append(command)
        return FakeProcess(command, stderr=kwargs["stderr"])

    monkeypatch.setattr(subprocess, "Popen", popen)
    ass, background = tmp_path / "a.ass", tmp_path / "background.png"
    ass.write_text("[Script Info]\n", encoding="utf-8")
    background.write_bytes(b"synthetic")
    video.render(
        ass,
        tmp_path / "audio.wav",
        tmp_path / "out.mp4",
        tmp_path / "ffmpeg",
        Backdrop(image=background),
    )
    assert f"loop=loop={frames - 1}:size=1:start=0" in captured[0][captured[0].index("-vf") + 1]


def test_real_frame_count_at_audio_boundaries(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    if REAL_FFMPEG_OVERRIDE is not None:
        monkeypatch.setenv("THEBOOTH_FFMPEG", REAL_FFMPEG_OVERRIDE)
    try:
        ffmpeg = tools.ffmpeg_path(REAL_MODELS_ROOT)
    except models.ModelNotInstalledError:
        pytest.skip("ffmpeg 미설치 — manifest 도구 또는 THEBOOTH_FFMPEG 필요")
    image = tmp_path / "background.png"
    subprocess.run(
        [
            str(ffmpeg),
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=red:s=16x16",
            "-frames:v",
            "1",
            "-update",
            "1",
            str(image),
        ],
        check=True,
        capture_output=True,
    )
    ass = tmp_path / "test.ass"
    ass.write_text(subtitles.generate([], []), encoding="utf-8")
    for samples, expected in ((1470, 1), (1471, 2), (1470 * 31, 31), (1470 * 31 + 1, 32)):
        sound, result = tmp_path / "sound.wav", tmp_path / "output.mp4"
        with AudioFile(str(sound), "w", audio.SAMPLE_RATE, 1) as output:
            output.write(np.zeros((1, samples), dtype=np.float32))
        video.render(ass, sound, result, ffmpeg, Backdrop(image=image))
        check = subprocess.run(
            [
                str(ffmpeg),
                "-loglevel",
                "error",
                "-i",
                str(result),
                "-map",
                "0:v:0",
                "-an",
                "-progress",
                "pipe:1",
                "-f",
                "null",
                "-",
            ],
            check=True,
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        count = re.findall(r"(?m)^frame=\s*(\d+)", check.stdout)
        assert count and int(count[-1]) == expected


def test_new_box_uses_edited_font_spacing_outline_and_shadow() -> None:
    text = chr(0x6F22) * 10
    unit = LyricUnit(text, (1,), (0,), None, None, (1,) * len(text), (text,))
    original = subtitles.generate([unit], [[Word(text, 0.1, 0.3, 1)]])

    def box_width(ass: str) -> int:
        event = events(subtitles.configure_edited_ass(ass, "1280x720", True, 60), "BOX")[0]
        match = re.search(r"l (\d+) (\d+) b", event.split(" b ", 1)[1])
        assert match is not None
        return int(match[1])

    base_width = box_width(original)
    outlined = original.replace(r"\pos(80,90)", r"\pos(80,90)\bord11\shad3")
    fitted = outlined.replace(r"\shad3", r"\shad3\fs25\fsp3")
    assert box_width(outlined) - base_width == 8
    assert box_width(fitted) < base_width


def _mutate_event(ass: str, style: str, transform: Any) -> str:
    event = events(ass, style)[0]
    fields = event[9:].lstrip().split(",", 9)
    transform(fields)
    return ass.replace(event, "Dialogue: " + ",".join(fields), 1)


def _box_rectangle(event: str) -> tuple[int, int, int, int]:
    pos = re.search(r"\\pos\((\d+),(\d+)\)", event)
    drawing = event.split(" b ", 1)[1]
    match = re.search(r"l (\d+) (\d+) b", drawing)
    assert pos is not None and match is not None
    x, y = int(pos[1]), int(pos[2])
    width = int(match[1])
    # 다음 수평 변의 y는 높이이고, 곡선 제어점에서 읽는다.
    nums = [int(value) for value in re.findall(r"\d+", drawing)]
    height = max(nums[1::2])
    return x, y, x + width, y + height


def test_edited_rows_group_by_jp_with_small_time_and_position_changes() -> None:
    units, aligned = sample()
    ass = subtitles.generate(units, aligned)

    def pron(fields: list[str]) -> None:
        fields[1], fields[2] = "0:00:01.03", "0:00:04.65"
        fields[9] = fields[9].replace(r"\pos(80,162)", r"\pos(83.5,160.25)")

    def trans(fields: list[str]) -> None:
        fields[1], fields[2] = "0:00:01.06", "0:00:04.62"
        fields[9] = fields[9].replace(r"\pos(80,212)", r"\pos(76.5,214.0)")

    ass = _mutate_event(ass, "PRON", pron)
    ass = _mutate_event(ass, "TRANS", trans)
    result = subtitles.configure_edited_ass(ass, "1280x720", True, 60)
    boxes = events(result, "BOX")
    assert len(boxes) == 2
    assert boxes[0].split(",")[1:3] == ["0:00:01.00", "0:00:04.65"]
    x1, y1, x2, y2 = _box_rectangle(boxes[0])
    a1, b1, a2, b2 = _box_rectangle(boxes[1])
    assert x1 <= 76.5 - 20 and x2 > 83.5 and y2 > 214
    assert x2 <= a1 or a2 <= x1 or y2 <= b1 or b2 <= y1


def test_overlapping_edited_blocks_are_preserved_and_warned() -> None:
    units, aligned = sample()
    ass = subtitles.generate(units, aligned)
    jp = events(ass, "JP")[0]
    fields = jp[9:].lstrip().split(",", 9)
    fields[9] = fields[9].replace(r"\pos(80,90)", r"\pos(84,105)")
    ass += "Dialogue: " + ",".join(fields) + "\n"
    overlaps: list[int] = []
    result = subtitles.configure_edited_ass(
        ass, "1280x720", True, 60, on_overlapping=overlaps.append
    )
    assert len(events(result, "BOX")) == 3 and overlaps == [1]


def test_six_edited_blocks_do_not_merge_through_overlapping_margins(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    text = "A" * 20
    units = [
        LyricUnit(text, (i + 1,), (i,), "B" * 20, "C" * 20, (1,) * len(text), (text,))
        for i in range(6)
    ]
    alignment = [[Word(text, 1 + i * 2.5, 4 + i * 2.5, 1)] for i in range(6)]
    content = subtitles.generate(units, alignment)
    expected = [event.split(",")[1:3] for event in events(content, "JP")]
    for style, old_y in (("JP", 400), ("PRON", 472), ("TRANS", 522)):
        event = events(content, style)[1]
        moved = event.replace(rf"\pos(1200,{old_y})", rf"\pos(1200,{old_y - 110})")
        assert moved != event
        content = content.replace(event, moved, 1)
    overlap: list[int] = []
    result = subtitles.configure_edited_ass(
        content, "1280x720", True, 60, on_overlapping=overlap.append
    )
    boxes = events(result, "BOX")
    assert len(boxes) == 6 and [event.split(",")[1:3] for event in boxes] == expected
    assert overlap and overlap[0] >= 1

    ass, sound = tmp_path / "edit.ass", tmp_path / "sound.wav"
    ass.write_text(content, encoding="utf-8")
    sound.write_bytes(b"synthetic")
    monkeypatch.setattr(video, "render_with_installed_tool", lambda *_args, **_kwargs: None)
    invocation = CliRunner().invoke(
        cli.app,
        [
            "video",
            "--ass",
            str(ass),
            "--audio",
            str(sound),
            "-o",
            str(tmp_path / "out.mp4"),
            "--box",
        ],
    )
    assert invocation.exit_code == 0 and invocation.output.count("자막 박스") == 1
    assert "겹쳐" in invocation.output


def test_other_ass_styles_are_ignored_even_when_box_is_explicit() -> None:
    units, aligned = sample()
    content = subtitles.generate(units, aligned)
    extra = "Dialogue: 0,0:00:01.00,0:00:04.00,CREDITS,,0,0,0,,TITLE"
    content += extra + "\n"
    skipped: list[int] = []
    result = subtitles.configure_edited_ass(
        content, "1280x720", True, 60, on_skipped=skipped.append
    )
    assert len(events(result, "BOX")) == 2 and not skipped
    assert len(events(result, "CREDITS")) == 1
    only_title = (
        "\n".join(
            line
            for line in content.splitlines()
            if not line.startswith("Dialogue:") or ",CREDITS," in line
        )
        + "\n"
    )
    assert subtitles.configure_edited_ass(only_title, "1280x720", True, 60) == only_title

    bad_size = _mutate_event(
        content,
        "JP",
        lambda fields: fields.__setitem__(9, fields[9].replace(r"\pos(80,90)", r"\pos(80,90)\fs0")),
    )
    skipped.clear()
    configured = subtitles.configure_edited_ass(
        bad_size, "1280x720", True, 60, on_skipped=skipped.append
    )
    assert len(events(configured, "BOX")) == 1 and skipped == [3]


@pytest.mark.parametrize(
    "broken", ["missing-pos", "bad-anchor", "missing-jp-pos", "negative", "negative-y"]
)
def test_implicit_box_skips_only_unreadable_block_and_explicit_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, broken: str
) -> None:
    units, aligned = sample()
    content = subtitles.generate(units, aligned)
    if broken == "missing-pos":
        content = content.replace(r"\pos(80,162)", "", 1)
    elif broken == "bad-anchor":
        content = _mutate_event(
            content,
            "PRON",
            lambda fields: fields.__setitem__(9, fields[9].replace(r"\an7", r"\an5")),
        )
    elif broken == "missing-jp-pos":
        content = content.replace(r"\pos(80,90)", "", 1)
    elif broken == "negative":
        content = content.replace(r"\pos(80,162)", r"\pos(-.5,162.5)", 1)
    else:
        content = content.replace(r"\pos(80,162)", r"\pos(80.5,-.5)", 1)
    ass, sound, background = tmp_path / "edit.ass", tmp_path / "sound.wav", tmp_path / "image.png"
    ass.write_text(content, encoding="utf-8")
    sound.write_bytes(b"synthetic")
    background.write_bytes(b"synthetic")
    seen: list[str] = []

    def render(
        path: Path, _sound: Path, _output: Path, _root: Path, *_args: object, **_kwargs: object
    ) -> None:
        seen.append(path.read_text(encoding="utf-8"))

    monkeypatch.setattr(video, "render_with_installed_tool", render)
    args = [
        "video",
        "--ass",
        str(ass),
        "--audio",
        str(sound),
        "-o",
        str(tmp_path / "out.mp4"),
        "--background",
        str(background),
    ]
    implicit = CliRunner().invoke(cli.app, args)
    assert implicit.exit_code == 0 and "자막 3줄" in implicit.output
    assert len(events(seen[-1], "BOX")) == 1
    explicit = CliRunner().invoke(cli.app, [*args, "--box"])
    assert explicit.exit_code == 2 and len(seen) == 1 and "자막의 위치" in explicit.output


def test_positive_fractional_positions_are_read_and_clipped() -> None:
    units, aligned = sample()
    content = subtitles.generate(units, aligned)
    content = content.replace(r"\pos(80,90)", r"\pos(+8.5,90.25)", 1)
    content = content.replace(r"\pos(80,162)", r"\pos(+0.5,162.75)", 1)
    content = content.replace(r"\pos(80,212)", r"\pos(.5,212.5)", 1)
    rendered = subtitles.configure_edited_ass(content, "1280x720", True, 60)
    boxes = events(rendered, "BOX")
    assert len(boxes) == 2 and _box_rectangle(boxes[0])[0] == 0


def test_missing_playres_compatibility_opacity_warning_and_box_font(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    units, aligned = sample()
    monkeypatch.setattr(
        typefaces, "fonts", lambda: ("Synthetic JP", "Synthetic BOX", "Synthetic KR")
    )
    content = subtitles.generate(units, aligned)
    without = re.sub(r"(?m)^PlayRes[XY]:.*\n", "", content)
    ass, sound, image = (tmp_path / name for name in ("edit.ass", "sound.wav", "image.png"))
    ass.write_text(without, encoding="utf-8")
    sound.write_bytes(b"synthetic")
    image.write_bytes(b"synthetic")
    seen: list[str] = []

    def render(
        path: Path, _sound: Path, _out: Path, _root: Path, *_args: object, **_kwargs: object
    ) -> None:
        seen.append(path.read_text(encoding="utf-8"))

    monkeypatch.setattr(video, "render_with_installed_tool", render)
    args = ["video", "--ass", str(ass), "--audio", str(sound), "-o", str(tmp_path / "out.mp4")]
    result = CliRunner().invoke(cli.app, args)
    assert result.exit_code == 0 and seen[-1] == without
    result = CliRunner().invoke(cli.app, [*args, "--resolution", "1920x1080"])
    assert result.exit_code == 2 and "해상도" in result.output
    result = CliRunner().invoke(cli.app, [*args, "--background", str(image)])
    assert result.exit_code == 0 and "박스를 생략" in result.output and seen[-1] == without
    result = CliRunner().invoke(cli.app, [*args, "--background", str(image), "--box"])
    assert result.exit_code == 2 and "해상도" in result.output
    result = CliRunner().invoke(cli.app, [*args, "--box-opacity", "50"])
    assert result.exit_code == 0 and "--box-opacity는 적용되지 않습니다" in result.output
    result = CliRunner().invoke(
        cli.app, [*args, "--no-box", "--box-opacity", "50", "--background", str(image)]
    )
    assert result.exit_code == 0 and "--box-opacity는 적용되지 않습니다" in result.output
    normal = subtitles.configure_edited_ass(content, "1280x720", True, 60)
    assert "Style: BOX,Synthetic BOX," in normal
    for missing in ("X", "Y"):
        partial = re.sub(rf"(?m)^PlayRes{missing}:.*\n", "", content)
        ass.write_text(partial, encoding="utf-8")
        result = CliRunner().invoke(cli.app, args)
        assert result.exit_code == 0 and seen[-1] == partial
        result = CliRunner().invoke(cli.app, [*args, "--resolution", "1920x1080"])
        assert result.exit_code == 2 and "해상도" in result.output
        result = CliRunner().invoke(cli.app, [*args, "--background", str(image)])
        assert result.exit_code == 0 and "박스를 생략" in result.output and seen[-1] == partial
        result = CliRunner().invoke(cli.app, [*args, "--background", str(image), "--box"])
        assert result.exit_code == 2 and "해상도" in result.output


def test_halfwidth_factors_use_halfwidth_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(fonts, "candidates", lambda: [])
    kana = chr(0xFF76)
    assert box_width_factor(kana * 5, "JP") == pytest.approx(5 * 0.37)
    assert box_width_factor(chr(0xE9), "JP") == box_width_factor("e", "JP")
    for char in (chr(0x2026), chr(0x266A), chr(0x2606), chr(0x203B), chr(0x0416)):
        assert box_width_factor(char, "JP") == pytest.approx(0.725)


def test_box_width_uses_font_advances_outside_macos(monkeypatch: pytest.MonkeyPatch) -> None:
    faces: list[str] = []

    def advances(key: str) -> tuple[int, dict[int, int]]:
        faces.append(key)
        return 1000, {ord("A"): 500, ord(" "): 250, 0x6F22: 1000}

    monkeypatch.setattr(fonts, "advances", advances)
    monkeypatch.setattr(sys, "platform", "win32")
    assert box_width_factor("A A" + chr(0x6F22), "JP") == pytest.approx(2.25)
    # 글꼴에 없는 글자는 표의 값으로 잰다.
    assert box_width_factor("W", "PRON") == pytest.approx(0.75)
    assert box_width_factor("W", "TRANS") == pytest.approx(0.71)
    assert faces == ["jp", "kr-bold", "kr"]
    monkeypatch.setattr(sys, "platform", "darwin")
    assert box_width_factor("A", "JP") == pytest.approx(0.6)
    assert faces == ["jp", "kr-bold", "kr"]


def test_edited_line_breaks_and_scale_change_box_geometry() -> None:
    text = "A" * 8
    unit = LyricUnit(text, (1,), (0,), None, None, (1,) * len(text), (text,))
    original = subtitles.generate([unit], [[Word(text, 0.1, 0.5, 1)]])

    def bounds(ass: str) -> tuple[int, int, int, int]:
        return _box_rectangle(
            events(subtitles.configure_edited_ass(ass, "1280x720", True, 60), "BOX")[0]
        )

    base = bounds(original)
    multiline = _mutate_event(
        original, "JP", lambda fields: fields.__setitem__(9, fields[9] + r"\N" + "A" * 4)
    )
    split = bounds(multiline)
    assert split[2] == base[2] and split[3] > base[3] + 50
    scaled = original.replace(r"\pos(80,90)", r"\pos(80,90)\fscx150\fscy150", 1)
    scaled_bounds = bounds(scaled)
    assert scaled_bounds[2] > base[2] + 100 and scaled_bounds[3] > base[3] + 25
    small = original.replace(r"\pos(80,90)", r"\pos(80,90)\fscx50\fscy50", 1)
    assert bounds(small)[2] < base[2] and bounds(small)[3] < base[3]
    fields = original.split("Style: JP,", 1)[1].splitlines()[0].split(",")
    fields[10], fields[11] = "160", "140"
    style_line = "Style: JP," + original.split("Style: JP,", 1)[1].splitlines()[0]
    style_scaled = original.replace(style_line, "Style: JP," + ",".join(fields), 1)
    assert bounds(style_scaled)[2] > base[2] + 120 and bounds(style_scaled)[3] > base[3] + 20


def test_real_edited_multiline_scaled_text_stays_inside_box(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    if REAL_FFMPEG_OVERRIDE is not None:
        monkeypatch.setenv("THEBOOTH_FFMPEG", REAL_FFMPEG_OVERRIDE)
    try:
        ffmpeg = tools.ffmpeg_path(REAL_MODELS_ROOT)
    except models.ModelNotInstalledError:
        pytest.skip("ffmpeg 미설치 — manifest 도구 또는 THEBOOTH_FFMPEG 필요")
    text = "A" * 8
    unit = LyricUnit(text, (1,), (0,), None, None, (1,) * len(text), (text,))
    ass = subtitles.generate([unit], [[Word(text, 0.1, 0.4, 1)]])
    ass = _mutate_event(
        ass,
        "JP",
        lambda fields: fields.__setitem__(
            9, fields[9].replace(r"\pos(80,90)", r"\pos(80,90)\fscx150\fscy140") + r"\N" + "B" * 5
        ),
    )
    full = subtitles.configure_edited_ass(ass, "1280x720", True, 60)
    box_only = (
        "\n".join(
            line
            for line in full.splitlines()
            if not line.startswith("Dialogue:") or ",BOX," in line
        )
        + "\n"
    )
    frames: list[np.ndarray[Any, Any]] = []
    for script in (box_only, full):
        (tmp_path / "test.ass").write_text(script, encoding="utf-8")
        result = subprocess.run(
            [
                str(ffmpeg),
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=0x808080:s=1280x720:r=30:d=1",
                "-vf",
                "ass=test.ass",
                "-ss",
                "0.5",
                "-frames:v",
                "1",
                "-pix_fmt",
                "rgb24",
                "-f",
                "rawvideo",
                "-",
            ],
            cwd=tmp_path,
            capture_output=True,
            check=True,
        )
        frames.append(
            np.frombuffer(result.stdout, dtype=np.uint8).reshape(720, 1280, 3).astype(int)
        )
    background, foreground = frames
    box_pixels = np.max(np.abs(background - 128), axis=2) > 10
    glyph_pixels = np.max(np.abs(foreground - background), axis=2) > 10
    assert glyph_pixels.any() and not np.any(glyph_pixels & ~box_pixels)
