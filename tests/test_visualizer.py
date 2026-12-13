"""영상 아래 비주얼라이저(프레임마다 그리는 레이어)를 직접 만든 음표로 검증한다."""

import errno
import json
import math
import subprocess
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest

from tests.conftest import REAL_FFMPEG_OVERRIDE, REAL_MODELS_ROOT
from tests.test_editor_batch import _aligner_factory
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import make_library, make_song, options, renderer, song_client
from tests.test_subtitle_extras import _box_vertical_bounds, _events, _position
from tests.test_timing_editor import _long_song
from thebooth import library, lyrics, models, pipeline, subtitles, tools, video
from thebooth.align import Word
from thebooth.audio import SAMPLE_RATE
from thebooth.melody import Note
from thebooth.progress import JobCancelled
from thebooth.tone import DARK, LIGHT, Shade, Tone
from thebooth.video_options import Resolution, scale
from thebooth.visualizer import frames
from thebooth.visualizer.bars import Bars
from thebooth.visualizer.common import (
    SQUARE,
    SQUARE_STYLES,
    WIDE_STYLES,
    WIDE_TOP,
    Box,
    Scene,
    SquareStyle,
    WideStyle,
    held,
    slots,
    wide_box,
)
from thebooth.visualizer.draw import Look
from thebooth.visualizer.frames import FPS, Layer, Overlay
from thebooth.visualizer.graph import Graph
from thebooth.visualizer.levels import vocal_levels
from thebooth.visualizer.palette import PANEL
from thebooth.visualizer.radar import Radar
from thebooth.visualizer.rhythm import Rhythm
from thebooth.visualizer.trail import Trail

RESOLUTIONS: list[Resolution] = ["1280x720", "1920x1080"]
PAIRS: list[tuple[SquareStyle | None, WideStyle | None]] = [
    *((square, None) for square in SQUARE_STYLES),
    *((None, wide) for wide in WIDE_STYLES),
    ("graph", "rhythm"),
    ("trail", "bars"),
    ("radar", "heat"),
]


def _melody(count: int = 24, start: float = 1.0) -> list[Note]:
    pattern = [60, 62, 64, 65, 67, 65, 64, 62, 60, 67, 72, 71, 69, 67]
    return [
        Note(start + i * 0.5, start + i * 0.5 + 0.4, pattern[i % len(pattern)])
        for i in range(count)
    ]


LEVELS = tuple(0.5 + 0.5 * math.sin(i / 3) for i in range(20 * 30))


def _frames(overlay: Overlay, moments: list[float]) -> dict[float, np.ndarray]:
    """`moments`초의 레이어 프레임(높이, 폭, RGBA)."""
    layer = overlay.layer()
    width, height = layer.size
    wanted = {round(moment * FPS): moment for moment in moments}
    found: dict[float, np.ndarray] = {}
    stream = frames.frames(layer, overlay.painters(), max(moments))
    for index, frame in enumerate(stream):
        if index in wanted:
            found[wanted[index]] = np.frombuffer(frame, np.uint8).reshape(height, width, 4)
    return found


def _region(layer: Layer, box: Box) -> tuple[slice, slice]:
    """720p 기준 사각형을 레이어 픽셀 범위로."""
    left, top, right, bottom = (
        round((value - layer.box[index % 2]) * layer.factor) for index, value in enumerate(box)
    )
    return slice(top, bottom), slice(left, right)


def _boxes(scene: Scene) -> list[Box]:
    return ([SQUARE] if scene.square else []) + (
        [wide_box(scene.square is not None)] if scene.wide else []
    )


def test_old_pitch_bars_setting_becomes_radar_and_bars() -> None:
    assert slots(None, None, None) == (None, None)
    assert slots(None, None, True) == ("radar", "bars")
    assert slots("graph", None, True) == ("graph", "bars")
    assert slots("off", "heat", True) == (None, "heat")
    assert slots("trail", "off", None) == ("trail", None)


def test_same_notes_make_the_same_frames() -> None:
    overlay = Overlay(Scene(_melody(), "graph", "heat", LEVELS), "1280x720", DARK, 60)
    moments = [2.0, 5.5, 9.0]
    first, second = _frames(overlay, moments), _frames(overlay, moments)
    for moment in moments:
        assert np.array_equal(first[moment], second[moment])
    assert not np.array_equal(first[2.0], first[5.5])


@pytest.mark.parametrize(("square", "wide"), PAIRS)
def test_every_style_draws_only_inside_its_slot(
    square: SquareStyle | None, wide: WideStyle | None
) -> None:
    scene = Scene(_melody(), square, wide, LEVELS)
    for resolution in RESOLUTIONS:
        overlay = Overlay(scene, resolution, DARK, 60)
        layer = overlay.layer()
        frame = _frames(overlay, [4.2])[4.2]
        inside = np.zeros(frame.shape[:2], bool)
        for box in _boxes(scene):
            rows, columns = _region(layer, box)
            inside[rows, columns] = True
            # 바탕 위에 무언가가 그려져 있다(바탕 한 가지 색만 있지 않다).
            assert len(np.unique(frame[rows, columns].reshape(-1, 4), axis=0)) > 8
        assert inside.any()
        assert not frame[~inside][:, 3].any()


def test_the_layer_covers_only_the_slots_in_use() -> None:
    notes = _melody(4)
    assert Overlay(Scene(notes, "radar"), "1280x720", DARK, 60).layer().box == SQUARE
    alone = Overlay(Scene(notes, None, "bars"), "1280x720", DARK, 60).layer()
    assert alone.box == (40.0, WIDE_TOP, 1240.0, 708.0)
    both = Overlay(Scene(notes, "graph", "bars"), "1920x1080", DARK, 60).layer()
    assert both.box == (40.0, 448.0, 1240.0, 708.0)
    assert both.size == (1800, 390) and both.offset == (60, 672)
    assert wide_box(True)[0] == SQUARE[2] + 16


@pytest.mark.parametrize(("opacity", "alpha"), [(10, 217), (60, 217), (85, 217), (95, 242)])
def test_panel_is_at_least_85_percent_opaque(opacity: int, alpha: int) -> None:
    tones: tuple[tuple[Shade, Tone], ...] = ((DARK, "dark"), (LIGHT, "light"))
    for shade, tone in tones:
        overlay = Overlay(Scene(_melody(), None, "rhythm"), "1280x720", shade, opacity)
        frame = _frames(overlay, [4.0])[4.0]
        # 칸 왼쪽 위 안쪽(소실선·글자가 없는 곳)
        pixel = frame[3, 3]
        assert pixel[3] == pytest.approx(alpha, abs=1)
        assert bytes(pixel[:3]).hex().upper() == PANEL[tone][1:]


def test_slots_hide_during_long_breaks_and_fade_in() -> None:
    notes = [Note(10, 11, 60), Note(11.5, 12, 62), Note(40, 41, 64)]
    overlay = Overlay(Scene(notes, "trail", "heat"), "1280x720", DARK, 60)
    found = _frames(overlay, [0.5, 8.6, 8.65, 11.5, 25.0, 41.0])
    assert not found[0.5][..., 3].any()
    assert not found[25.0][..., 3].any()
    assert 0 < found[8.6][3, 3, 3] < found[8.65][3, 3, 3] < 217
    assert found[11.5][..., 3].any() and found[41.0][..., 3].any()


def test_transpose_changes_only_the_labels(monkeypatch: pytest.MonkeyPatch) -> None:
    drawn: list[str] = []
    real_text = Look.text

    def record(
        self: Look, canvas: Any, at: Any, size: float, paints: Any, body: str, *a: Any, **k: Any
    ) -> None:
        drawn.append(body)

    notes = _melody()
    octave = [Note(n.start, n.end, n.midi + 12) for n in notes]
    pairs: list[tuple[SquareStyle, WideStyle]] = [
        ("radar", "bars"),
        ("graph", "rhythm"),
        ("trail", "heat"),
    ]
    for square, wide in pairs:
        plain = Overlay(Scene(notes, square, wide, LEVELS), "1280x720", DARK, 60)
        moved = Overlay(Scene(octave, square, wide, LEVELS), "1280x720", DARK, 60)
        assert not np.array_equal(_frames(plain, [4.2])[4.2], _frames(moved, [4.2])[4.2])
        monkeypatch.setattr(Look, "text", record)
        drawn.clear()
        without = _frames(plain, [4.2])[4.2]
        labels = list(drawn)
        drawn.clear()
        assert np.array_equal(without, _frames(moved, [4.2])[4.2])
        assert labels != drawn
        monkeypatch.setattr(Look, "text", real_text)


def test_graph_grows_nodes_and_links_as_new_notes_are_sung() -> None:
    notes = _melody(30)
    graph = Graph(Scene(notes, "graph"), SQUARE, Look(DARK))
    counts: list[tuple[int, int]] = []
    for index in range(round(17 * FPS)):
        graph.advance(index / FPS)
        if index % FPS == 0:
            counts.append((len(graph.sim.nodes), len(graph.sim.links)))
    assert counts[0] == (0, 0)
    assert counts == sorted(counts)
    assert counts[-1][0] == len({note.midi for note in notes})
    points = graph._screen(17.0)
    cx, cy = graph.center
    assert all(math.hypot(x - cx, y - cy) <= 110.01 for x, y in points.values())


def test_held_keeps_the_previous_note_through_a_rest_up_to_linger() -> None:
    notes = [Note(1.0, 1.5, 60), Note(2.5, 3.0, 64), Note(6.0, 6.5, 67), Note(6.6, 7.0, 69)]
    assert [(entry.start, entry.end) for entry in held(notes)] == [
        (1.0, 1.5),
        (2.5, 3.0),
        (6.0, 6.6),
        (6.6, 7.0),
    ]
    assert [(entry.start, entry.end) for entry in held(notes, 2.0)] == [
        (1.0, 2.5),
        (2.5, 5.0),
        (6.0, 6.6),
        (6.6, 9.0),
    ]


def test_only_single_note_styles_keep_the_previous_note_through_a_rest() -> None:
    notes = [Note(1.0, 1.5, 60), Note(2.5, 3.0, 64)]
    look = Look(DARK)
    lingering = [
        Radar(Scene(notes, "radar"), SQUARE, look),
        Graph(Scene(notes, "graph"), SQUARE, look),
        Trail(Scene(notes, "trail"), SQUARE, look),
    ]
    blank = [
        Bars(Scene(notes, None, "bars"), wide_box(False), look),
        Rhythm(Scene(notes, None, "rhythm"), wide_box(False), look),
    ]
    for painter in lingering:
        assert painter.timeline.position(2.0) == 0
        assert painter.timeline.position(4.9) == 1
        assert painter.timeline.position(5.0) is None
    for painter in blank:
        assert painter.timeline.position(2.0) is None
        assert painter.timeline.position(3.2) is None


def test_single_note_styles_stay_on_screen_while_the_last_note_lingers() -> None:
    notes = [Note(1.0, 1.5, 60), Note(2.5, 3.0, 64)]
    look = Look(DARK)
    for painter in (
        Radar(Scene(notes, "radar"), SQUARE, look),
        Graph(Scene(notes, "graph"), SQUARE, look),
        Trail(Scene(notes, "trail"), SQUARE, look),
    ):
        assert painter.timeline.position(4.9) == 1
        assert painter.spans[-1][1] == pytest.approx(5.0)


def test_shade_switches_the_panel_colour_smoothly() -> None:
    shade = Shade(((0.0, "dark"), (5.0, "light")))
    overlay = Overlay(Scene([Note(1, 9, 60)], "radar"), "1280x720", shade, 60)
    found = _frames(overlay, [3.0, 5.0, 7.0])
    dark, middle, light = (found[moment][3, 3, :3].astype(int) for moment in (3.0, 5.0, 7.0))
    assert bytes(dark.astype(np.uint8)).hex().upper() == PANEL["dark"][1:]
    assert bytes(light.astype(np.uint8)).hex().upper() == PANEL["light"][1:]
    assert all(low < value < high for low, value, high in zip(dark, middle, light, strict=True))


def test_nothing_changes_the_lyrics_without_notes_or_slots() -> None:
    unit = lyrics.LyricUnit("가나", (1,), (0,), "발음", "번역", (1, 1), ("가나",), ())
    alignment = [[Word("가나", 2, 3, 1)]]
    plain = subtitles.generate([unit], alignment, box=True)
    for scene in (None, Scene([], "graph", "bars"), Scene([Note(2, 3, 60)])):
        assert subtitles.generate([unit], alignment, box=True, visualizer=scene) == plain
    drawn = subtitles.generate([unit], alignment, box=True, visualizer=Scene(_melody(), "graph"))
    assert "VIZ" not in drawn and "\\p4" not in drawn


@pytest.mark.parametrize("resolution", RESOLUTIONS)
def test_lyrics_and_countdown_stay_clear_of_the_slots(resolution: Resolution) -> None:
    texts = ["가나", "다라" * 10, "마바", "사아" * 10]
    starts = [6.0, 20.0, 34.0, 48.0]
    units = [
        lyrics.LyricUnit(text, (i + 1,), (i,), "발음", "번역", (1,) * len(text), (text,), ())
        for i, text in enumerate(texts)
    ]
    alignment = [
        [Word(text, start, start + 2, 1)] for text, start in zip(texts, starts, strict=True)
    ]
    notes = [Note(start, start + 2, 60 + index) for index, start in enumerate(starts)]
    factor = scale(resolution)

    def left(event: str) -> float:
        return float(event.split("\\pos(", 1)[1].split(",", 1)[0])

    def generate(square: Any) -> str:
        scene = Scene(notes, square, "bars")
        return subtitles.generate(
            units, alignment, resolution=resolution, box=True, countdown=5, visualizer=scene
        )

    ass = generate("graph")
    boxes = _events(ass, "BOX")
    assert len(boxes) == 4
    assert all(_box_vertical_bounds(event)[1] <= WIDE_TOP * factor for event in boxes)
    # 오른쪽 아래 줄은 네모난 칸과 겹치지 않을 만큼 줄여 쓴다.
    assert all(left(event) >= SQUARE[2] * factor for event in boxes[1::2])
    wide = _events(generate(None), "BOX")[1::2]
    assert all(left(alone) < left(beside) for alone, beside in zip(wide, boxes[1::2], strict=True))
    for event in _events(ass, "COUNTDOWN"):
        anchor, _, y = _position(event)
        assert (y if anchor in (1, 3) else y + 60 * factor) <= WIDE_TOP * factor


def test_vocal_levels_are_loudness_from_zero_to_one() -> None:
    rate = SAMPLE_RATE
    t = np.arange(rate * 3) / rate
    wave = np.sin(2 * np.pi * 220 * t).astype(np.float32)
    wave[:rate] = 0
    wave[rate : 2 * rate] *= 0.05
    levels = vocal_levels(np.stack([wave, wave]))
    assert len(levels) == 60
    assert max(levels[:20]) == 0
    assert 0 < levels[30] < levels[50] == pytest.approx(1)
    assert vocal_levels(np.zeros((2, 100), dtype=np.float32)) == ()


def test_radar_meter_follows_the_vocal_level() -> None:
    notes = [Note(1, 6, 60)]
    quiet = tuple(0.1 for _ in range(200))
    loud = tuple(1.0 for _ in range(200))
    lit: list[int] = []
    for levels in (quiet, loud):
        overlay = Overlay(Scene(notes, "radar", None, levels), "1280x720", DARK, 60)
        frame = _frames(overlay, [3.0])[3.0]
        column = frame[:, round(SQUARE[2] - SQUARE[0] - 22)]
        lit.append(int(np.count_nonzero(column[:, 2] > 200)))
    assert lit[0] < lit[1]


class FakeEncode:
    """ffmpeg 없이 레이어 영상 파일만 만든다."""

    def __init__(self) -> None:
        self.calls: list[tuple[Overlay, str]] = []
        self.ends: list[float | None] = []
        self.ratios: list[float | None] = []

    def __call__(
        self, overlay: Overlay, out: Path, ffmpeg: Path, codec: str, **values: Any
    ) -> Layer:
        self.calls.append((overlay, codec))
        self.ends.append(values.get("end"))
        self.ratios.append(values.get("pixel_ratio"))
        out.write_bytes(b"layer")
        return overlay.layer()


def _command(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, **values: Any) -> list[str]:
    from tests.fake_ffmpeg import FakeProcess

    sound = tmp_path / "sound.wav"
    _wav(sound)
    calls: list[list[str]] = []

    def popen(args: list[str], **kwargs: Any) -> FakeProcess:
        calls.append(args)
        assert (Path(kwargs["cwd"]) / video.OVERLAY_FILE).read_bytes() == b"layer"
        return FakeProcess(args, stderr=kwargs["stderr"])

    monkeypatch.setattr(frames, "encode", FakeEncode())
    monkeypatch.setattr(subprocess, "Popen", popen)
    overlay = Overlay(Scene(_melody(), "graph", "bars"), "1920x1080", DARK, 60)
    video.render(
        values.pop("ass", None),
        sound,
        tmp_path / "out.mp4",
        tmp_path / "ffmpeg",
        overlay=overlay,
        resolution="1920x1080",
        **values,
    )
    return calls[0]


def _wav(path: Path) -> None:
    from pedalboard.io import AudioFile

    with AudioFile(str(path), "w", SAMPLE_RATE, 1) as wav:
        wav.write(np.zeros((1, SAMPLE_RATE), dtype=np.float32))


def test_export_puts_the_layer_between_the_background_and_the_lyrics(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    ass = tmp_path / "a.ass"
    ass.write_text("[Script Info]\n", encoding="utf-8")
    blend = "[base];[base][2:v]overlay=x=60:y=672:eof_action=pass"
    solid = _command(monkeypatch, tmp_path, ass=ass)
    inputs = [solid[i + 1] for i, part in enumerate(solid) if part == "-i"]
    assert inputs[2] == video.OVERLAY_FILE
    graph = solid[solid.index("-filter_complex") + 1]
    assert graph == f"[0:v]null{blend},ass=subtitle.ass[v]"
    assert solid[solid.index("-map") + 1] == "[v]" and "1:a" in solid
    plain = _command(monkeypatch, tmp_path)
    assert plain[plain.index("-filter_complex") + 1] == f"[0:v]null{blend}[v]"
    image = tmp_path / "bg.png"
    image.write_bytes(b"png")
    monkeypatch.setattr(video, "validate_background", lambda _path: None)
    still = _command(monkeypatch, tmp_path, ass=ass, background=image)
    graph = still[still.index("-filter_complex") + 1]
    assert graph.startswith("[0:v]scale=") and graph.endswith(f"{blend},ass=subtitle.ass[v]")
    source = tmp_path / "source.mp4"
    source.write_bytes(b"mp4")
    clip = _command(monkeypatch, tmp_path, ass=ass, source_video=source)
    graph = clip[clip.index("-filter_complex") + 1]
    assert graph.startswith("[0:V:0]fps=30") and graph.endswith(f"{blend},ass=subtitle.ass[v]")


def _real_ffmpeg() -> Path:
    if REAL_FFMPEG_OVERRIDE:
        return Path(REAL_FFMPEG_OVERRIDE)
    try:
        return tools.ffmpeg_path(REAL_MODELS_ROOT)
    except models.ModelNotInstalledError:
        pytest.skip("ffmpeg 미설치 — manifest 도구 또는 THEBOOTH_FFMPEG 필요")


def test_real_render_draws_lyrics_above_the_visualizer(tmp_path: Path) -> None:
    ffmpeg = _real_ffmpeg()
    sound = tmp_path / "sound.wav"
    _wav(sound)
    # 칸 바탕 한가운데를 덮는 흰 사각형(가사 대신)
    ass = tmp_path / "a.ass"
    ass.write_text(
        "[Script Info]\nScriptType: v4.00+\nPlayResX: 1280\nPlayResY: 720\n\n"
        "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, "
        "OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, "
        "Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, "
        "MarginV, Encoding\n"
        "Style: S,Arial,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,"
        "1,0,0,7,0,0,0,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, "
        "MarginR, MarginV, Effect, Text\n"
        "Dialogue: 0,0:00:00.00,0:00:01.00,S,,0,0,0,,{\\pos(700,640)\\p1}m 0 0 l 40 0 40 40 0 40\n",
        encoding="utf-8",
    )
    overlay = Overlay(Scene([Note(0, 1, 60)], None, "rhythm"), "1280x720", DARK, 100)
    output = tmp_path / "out.mp4"
    video.render(ass, sound, output, ffmpeg, overlay=overlay)
    raw = subprocess.run(
        [
            str(ffmpeg),
            "-v",
            "error",
            "-ss",
            "0.5",
            "-i",
            str(output),
            "-frames:v",
            "1",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-",
        ],
        capture_output=True,
        check=True,
    ).stdout
    frame = np.frombuffer(raw, np.uint8).reshape(720, 1280, 3).astype(int)
    assert (frame[660, 720] > 235).all()  # 가사(흰 사각형)가 위에 있다
    panel = frame[606, 50]
    assert (abs(panel - [0x0B, 0x0F, 0x18]) <= 6).all()  # 칸 바탕(불투명 100%)
    assert (abs(frame[300, 640] - [0x10, 0x14, 0x18]) <= 6).all()  # 칸 밖은 원래 배경


def test_export_hands_the_transposed_layer_to_the_renderer(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    seen: list[tuple[Path | None, Overlay | None]] = []
    real = pipeline.render_video

    def render_video(
        ass: Path | None, *args: Any, overlay: Overlay | None = None, **values: Any
    ) -> None:
        seen.append((ass, overlay))
        real(ass, *args, overlay=overlay, **values)

    monkeypatch.setattr(pipeline, "render_video", render_video)
    settings = options(
        tmp_path,
        formats=["mp4"],
        lyrics=False,
        square_view="radar",
        wide_view="heat",
        box_opacity=90,
        variants=[{"key": 2}],
    )
    prepared = lib.prepare_export(song.id, settings, video_renderer=renderer)
    result = lib.export(song.id, settings, prepared, video_renderer=_write_video)
    ((ass, overlay),) = seen
    assert ass is None and "ass" not in result.variants[0]["paths"]
    assert overlay is not None
    assert (overlay.scene.square, overlay.scene.wide) == ("radar", "heat")
    assert overlay.opacity == 90 and overlay.scene.levels
    saved = lib._saved_notes(lib.read(song.id))
    assert saved is not None
    assert [note.midi for note in overlay.scene.notes] == [note.midi + 2 for note in saved]


def _write_video(ass: Path | None, sound: Path, output: Path) -> None:
    output.write_bytes(b"video")


def test_notes_changed_after_preparing_stop_the_export(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    settings = options(tmp_path, formats=["mp4"], lyrics=False, wide_view="rhythm")
    prepared = lib.prepare_export(song.id, settings, video_renderer=renderer)
    (lib.folder(song.id) / "notes.json").unlink()
    with pytest.raises(ValueError, match="notes.json"):
        lib.export(song.id, settings, prepared, video_renderer=renderer)
    assert not list(tmp_path.glob("*.mp4"))


@pytest.fixture
def made(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[tuple[Any, str, FakeEncode]]:
    encode = FakeEncode()
    monkeypatch.setattr(frames, "encode", encode)
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: tmp_path / "ffmpeg")
    with song_client(
        tmp_path,
        separator_factory=FakeSeparator().factory,
        pitch_factory=FakePitch().factory,
        aligner_factory=_aligner_factory,
        video_renderer=lambda ass, sound, output: output.write_bytes(b"video"),
    ) as client:
        created = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_long_song(tmp_path))}
        ).json()
        base = f"/songs/{created['id']}"
        wait_for(client, client.post(f"{base}/make", headers=HEADERS).json()["job_id"], "done")
        yield client, base, encode


def test_preview_layer_is_made_once_and_reused(made: tuple[Any, str, FakeEncode]) -> None:
    client, base, encode = made
    body = {
        "resolution": "1280x720",
        "box_opacity": 60,
        "square_view": "graph",
        "wide_view": "bars",
    }

    def ask(**values: object) -> Any:
        return client.post(f"{base}/preview/visualizer", headers=HEADERS, json={**body, **values})

    started = ask()
    assert started.status_code == 202
    key = started.json()["key"]
    assert started.json()["box"] == [40.0, 448.0, 1240.0, 708.0]
    wait_for(client, started.json()["job_id"], "done")
    ready = ask()
    assert ready.status_code == 200
    assert ready.json() == {"key": key, "box": started.json()["box"], "ready": True}
    assert len(encode.calls) == 1 and encode.calls[0][1] == "webm"
    # 마지막 음표 뒤(곡 끝)까지 만들어 재생이 영상 끝을 넘지 않게 한다.
    assert encode.ends == [pytest.approx(20.0, abs=0.01)]
    # 미리보기는 레이어를 절반 해상도로 그린다(편집기는 박스 좌표로 크기를 맞춘다).
    assert encode.ratios == [0.5]
    served = client.get(f"{base}/preview/visualizer/{key}", headers=HEADERS)
    assert served.status_code == 200 and served.content == b"layer"
    assert served.headers["content-type"] == "video/webm"
    # 미디어 요소는 인증 헤더를 못 붙이므로 주소의 토큰으로 받는다.
    token = HEADERS["Authorization"].split(" ", 1)[1]
    media = client.get(f"{base}/preview/visualizer/{key}?token={token}")
    assert media.status_code == 200 and media.content == b"layer"
    assert client.get(f"{base}/preview/visualizer/{key}").status_code == 401
    moved = ask(semitones=2)
    assert moved.status_code == 202 and moved.json()["key"] != key
    assert ask(square_view="off", wide_view="off").json() == {"key": None}
    assert client.get(f"{base}/preview/visualizer/{'0' * 32}", headers=HEADERS).status_code == 404
    assert client.get(f"{base}/preview/visualizer/..%2Fsong", headers=HEADERS).status_code == 404


def test_scene_gives_the_app_what_it_needs_to_draw_live(made: tuple[Any, str, FakeEncode]) -> None:
    client, base, encode = made
    radar = client.get(f"{base}/visualizer?square_view=radar&wide_view=off", headers=HEADERS)
    assert radar.status_code == 200
    scene = radar.json()
    notes = client.get(f"{base}/notes", headers=HEADERS).json()["notes"]
    assert scene["notes"] == notes and notes
    assert set(scene) == {"notes", "levels", "level_rate", "shade", "boxes"}
    assert scene["level_rate"] == 20 and scene["levels"]
    assert all(0.0 <= level <= 1.0 for level in scene["levels"])
    assert scene["shade"] == [[0.0, "dark"]]
    assert scene["boxes"] == {
        "square": [40.0, 448.0, 300.0, 708.0],
        "wide": [316.0, 598.0, 1240.0, 708.0],
    }
    light = client.get(f"{base}/visualizer?wide_view=bars&box_tone=light", headers=HEADERS).json()
    assert light["levels"] == [] and light["shade"] == [[0.0, "light"]]
    assert light["boxes"]["wide"] == [40.0, 598.0, 1240.0, 708.0]
    assert client.get(f"{base}/visualizer?square_view=bars", headers=HEADERS).status_code == 400
    assert client.get(f"{base}/visualizer").status_code == 401
    assert encode.calls == []


def test_scene_needs_made_notes(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        created = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()
        answer = client.get(f"/songs/{created['id']}/visualizer", headers=HEADERS)
        assert answer.status_code == 400
        assert "음표" in answer.json()["error"]


def test_preview_layer_follows_the_old_pitch_bars_setting(
    made: tuple[Any, str, FakeEncode],
) -> None:
    client, base, _ = made
    body = {"resolution": "1920x1080", "box_opacity": 60}
    old = client.post(
        f"{base}/preview/visualizer", headers=HEADERS, json={**body, "pitch_bars": True}
    )
    new = client.post(
        f"{base}/preview/visualizer",
        headers=HEADERS,
        json={**body, "square_view": "radar", "wide_view": "bars"},
    )
    assert old.json()["key"] == new.json()["key"]
    wait_for(client, old.json()["job_id"], "done")


def test_setting_round_trip_keeps_old_songs_unchanged(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        created = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()
        assert not {"pitch_bars", "square_view", "wide_view"} & created["export_defaults"].keys()
        url = f"/songs/{created['id']}"
        path = tmp_path / "songs" / created["id"] / "song.json"
        stored = json.loads(path.read_text(encoding="utf-8"))["export_defaults"]
        assert not {"pitch_bars", "square_view", "wide_view"} & stored.keys()
        for square, wide in (("graph", "off"), ("off", "rhythm")):
            body = {"export_defaults": {"square_view": square, "wide_view": wide}}
            changed = client.patch(url, headers=HEADERS, json=body).json()["export_defaults"]
            assert (changed["square_view"], changed["wide_view"]) == (square, wide)
        bad = client.patch(url, headers=HEADERS, json={"export_defaults": {"wide_view": "graph"}})
        assert bad.status_code == 400


def test_preview_key_follows_the_app_and_skia_versions(
    made: tuple[Any, str, FakeEncode], monkeypatch: pytest.MonkeyPatch
) -> None:
    client, base, _ = made
    body = {"resolution": "1280x720", "box_opacity": 60, "wide_view": "bars"}

    def key() -> str:
        answer = client.post(f"{base}/preview/visualizer", headers=HEADERS, json=body).json()
        return str(answer["key"])

    first = key()
    monkeypatch.setattr(library, "_skia_version", lambda: "999.0")
    second = key()
    monkeypatch.setattr(library, "_package_version", lambda: "9.9.9")
    assert len({first, second, key()}) == 3


class SlowEncode:
    """취소될 때까지 그리다가, 취소를 알아챈 뒤에도 잠깐 더 걸려 끝나는 인코더."""

    def __init__(self) -> None:
        self.started = threading.Event()

    def __call__(
        self, overlay: Overlay, out: Path, ffmpeg: Path, codec: str, **values: Any
    ) -> Layer:
        progress = values["progress"]
        self.started.set()
        while True:
            try:
                progress.check_cancelled()
            except JobCancelled:
                time.sleep(0.3)
                raise
            time.sleep(0.01)


@pytest.mark.parametrize("action", ["delete", "export"])
def test_deleting_or_exporting_stops_the_preview_job_first(
    made: tuple[Any, str, FakeEncode], monkeypatch: pytest.MonkeyPatch, tmp_path: Path, action: str
) -> None:
    client, base, _ = made
    slow = SlowEncode()
    monkeypatch.setattr(frames, "encode", slow)
    body = {"resolution": "1280x720", "box_opacity": 60, "wide_view": "heat"}
    job_id = client.post(f"{base}/preview/visualizer", headers=HEADERS, json=body).json()["job_id"]
    assert slow.started.wait(5)
    if action == "delete":
        assert client.delete(base, headers=HEADERS).status_code == 200
        # 지우기 전에 끝나 있다(Windows에서 열린 파일이 지우기를 막지 않게).
        assert client.get(f"/jobs/{job_id}", headers=HEADERS).json()["status"] == "cancelled"
    else:
        settings = {"formats": ["mp3"], "variants": [{"key": 0}], "output_dir": str(tmp_path)}
        exported = client.post(f"{base}/export", headers=HEADERS, json=settings)
        assert exported.status_code == 202
        wait_for(client, job_id, "cancelled")
        wait_for(client, exported.json()["job_id"], "done")


class EndedEarly:
    """ffmpeg가 먼저 끝나 파이프 쓰기가 실패하는 프로세스."""

    def __init__(self, error: OSError, *, exits: bool = True) -> None:
        self.error = error
        self.exits = exits
        self.stdin = self

    def write(self, _frame: bytes) -> None:
        raise self.error

    def close(self) -> None:
        pass

    def wait(self, timeout: float | None = None) -> int:
        if not self.exits:
            raise subprocess.TimeoutExpired("ffmpeg", timeout or 0)
        return 1


@pytest.mark.parametrize(
    ("error", "exits", "stops"),
    [
        (BrokenPipeError(errno.EPIPE, "broken"), True, True),
        # 외부 제약: Windows는 끝난 프로세스의 파이프에 쓰면 EINVAL을 낸다.
        (OSError(errno.EINVAL, "invalid"), True, True),
        (OSError(errno.EINVAL, "invalid"), False, False),
        (OSError(errno.EIO, "io"), True, False),
    ],
)
def test_a_pipe_closed_by_ffmpeg_falls_through_to_its_error_output(
    error: OSError, exits: bool, stops: bool
) -> None:
    process = cast("subprocess.Popen[bytes]", EndedEarly(error, exits=exits))
    feed = frames._feed
    if stops:
        feed(process, iter([b"frame"]))
    else:
        with pytest.raises(OSError):
            feed(process, iter([b"frame"]))
