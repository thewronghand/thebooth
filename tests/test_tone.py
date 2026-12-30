"""가사 박스와 음정 계기판의 바탕 색을 직접 만든 밝기와 배경으로 검증한다."""

import os
import re
import shutil
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path

import pytest

from tests.conftest import REAL_FFMPEG_OVERRIDE, REAL_MODELS_ROOT
from tests.flat_options import subtitle_look
from tests.test_editor_mixer_round2 import setup_video_song
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS
from tests.test_song_library import (
    lyric_file,
    make_library,
    make_song,
    options,
    renderer,
    song_client,
)
from tests.test_subtitle_extras import _events, _span
from thebooth import (
    cache,
    export_prepare,
    library,
    lyrics,
    models,
    song_shade,
    song_status,
    song_timing,
    subtitles,
    tone,
    tools,
)
from thebooth import song as song_models
from thebooth.align import Word
from thebooth.song_export import Drawing
from thebooth.song_preview import PreviewScreen
from thebooth.song_shade import choose_shade
from thebooth.subtitles.colors import TEXT_COLORS, text_color
from thebooth.tone import DARK, LIGHT, Shade, ToneChoice
from thebooth.video_options import Background

DIM, BRIGHT = 0.2, 0.8


def _levels(*runs: tuple[float, float]) -> tuple[float, ...]:
    return tuple(
        level for seconds, level in runs for _ in range(round(seconds * tone.SAMPLES_PER_SECOND))
    )


def _lyrics() -> tuple[list[lyrics.LyricUnit], list[list[Word]]]:
    unit = lyrics.LyricUnit("가나", (1,), (0,), "발음", "번역", (1, 1), ("가나",), ())
    return [unit], [[Word("가나", 10, 14, 1)]]


def _ruby_lyrics() -> tuple[list[lyrics.LyricUnit], list[list[Word]]]:
    (unit,), alignment = _lyrics()
    return [replace(unit, ruby=((0, 2, "かな"),))], alignment


def test_the_box_takes_the_opposite_tone_of_the_background() -> None:
    assert tone.follow(_levels((30, DIM))) == LIGHT
    assert tone.follow(_levels((30, BRIGHT))) == DARK
    assert tone.follow((DIM,)) == LIGHT
    assert tone.follow((BRIGHT,)) == DARK


def test_long_scenes_change_the_tone_near_the_cut() -> None:
    changes = tone.follow(_levels((20, DIM), (20, BRIGHT), (20, DIM))).changes
    assert [value for _, value in changes] == ["light", "dark", "light"]
    assert [at for at, _ in changes] == pytest.approx([0, 20, 40], abs=1)


@pytest.mark.parametrize(
    "runs",
    [
        ((20, DIM), (3, BRIGHT), (20, DIM)),
        ((3, BRIGHT), (40, DIM)),
        ((40, DIM), (3, BRIGHT)),
        ((10, DIM), *[(1, BRIGHT), (1, DIM)] * 10),
        ((10, DIM), (20, 0.5), (10, DIM)),
    ],
)
def test_short_flashes_and_middle_brightness_do_not_flicker(
    runs: tuple[tuple[float, float], ...],
) -> None:
    assert tone.follow(_levels(*runs)) == LIGHT


def test_changes_are_never_closer_than_the_hold_time() -> None:
    runs = [(seconds, level) for seconds in (4, 7, 5, 9, 3, 12) for level in (DIM, BRIGHT)]
    times = [at for at, _ in tone.follow(_levels(*runs)).changes]
    assert len(times) > 2
    assert min(b - a for a, b in zip(times, times[1:], strict=False)) >= tone.HOLD_SECONDS


def test_tags_start_with_the_tone_at_the_event_and_change_while_it_is_shown() -> None:
    shade = Shade(((0.0, "light"), (12.0, "dark"), (30.0, "light")))

    def tags(start: float, end: float) -> str:
        return shade.tags(start, end, lambda value: value, seconds=0.8)

    assert tags(0, 11) == "light"
    assert tags(10, 14) == r"light\t(1600,2400,dark)"
    assert tags(13, 20) == "dark"
    assert tags(31, 40) == "light"
    assert tags(10, 40) == r"light\t(1600,2400,dark)\t(19600,20400,light)"
    # 바뀌는 도중에 나타난 이벤트도 다른 이벤트와 같은 시각에 바뀌기를 마친다.
    assert tags(12, 14) == r"light\t(-400,400,dark)"


def test_dark_is_the_default_and_keeps_old_lyric_colors() -> None:
    units, alignment = _lyrics()
    plain = subtitles.generate(units, alignment, subtitle_look(box=True, outlines_off=("lyrics",)))
    dark = subtitle_look(box=True, shade=DARK, outlines_off=("lyrics",))
    assert subtitles.generate(units, alignment, dark) == plain
    assert r"\1c" not in plain


def test_dark_text_colors_are_the_same_as_the_styles() -> None:
    units, alignment = _ruby_lyrics()
    ass = subtitles.generate(units, alignment, subtitle_look(box=True, ruby=True))
    for style in TEXT_COLORS:
        line = next(line for line in ass.splitlines() if line.startswith(f"Style: {style},"))
        fields = line.split(",")[3:7]
        tags = text_color(style, "dark")
        for channel, value in enumerate(fields, 1):
            assert rf"\{channel}c&H{value[4:]}&\{channel}a&H{value[2:4]}&" in tags, style


def test_light_box_darkens_the_text_inside_it_only() -> None:
    units, alignment = _lyrics()
    boxed = subtitles.generate(
        units, alignment, subtitle_look(box=True, box_opacity=80, shade=LIGHT)
    )
    assert r"\1c&HF9F5F3&\1a&H33&" in _events(boxed, "BOX")[0]
    assert r"\2c&H33251F&" in _events(boxed, "JP")[0]
    assert r"\3c&HFFFFFF&" in _events(boxed, "TRANS")[0]
    ruby = subtitles.generate(*_ruby_lyrics(), subtitle_look(box=True, ruby=True, shade=LIGHT))
    assert r"\2c&H33251F&" in _events(ruby, "RUBY")[0]
    # 박스가 없으면 가사는 배경 위에 바로 놓이므로 흰 글자와 검은 외곽선을 지킨다.
    assert subtitles.generate(units, alignment, subtitle_look(shade=LIGHT)) == subtitles.generate(
        units, alignment
    )


def test_box_and_text_change_together() -> None:
    units, alignment = _lyrics()
    shade = Shade(((0.0, "light"), (12.0, "dark")))
    ass = subtitles.generate(units, alignment, subtitle_look(box=True, shade=shade))
    for style in ("BOX", "JP", "PRON", "TRANS"):
        shown = [event for event in _events(ass, style) if _span(event)[0] < 12 < _span(event)[1]]
        assert shown, style
        for event in shown:
            match = re.search(r"\\t\((-?\d+),(-?\d+),", event)
            assert match is not None, style
            middle = (int(match[1]) + int(match[2])) / 2000
            assert _span(event)[0] + middle == pytest.approx(12, abs=0.01)


def test_setting_round_trip_keeps_old_songs_unchanged(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        created = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()
        assert "box_tone" not in created["export_defaults"]
        url = f"/songs/{created['id']}"
        for value in ("light", "auto", "dark"):
            client.patch(url, headers=HEADERS, json={"export_defaults": {"box_tone": value}})
            assert client.get(url, headers=HEADERS).json()["export_defaults"]["box_tone"] == value
        rejected = client.patch(
            url, headers=HEADERS, json={"export_defaults": {"box_tone": "gray"}}
        )
        assert rejected.status_code in (400, 422)


@pytest.fixture
def video_song(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[library.Library, str]:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ko")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    _, alignment = song_timing.timing_alignment(lib, lib.read(song.id))
    setup_video_song(tmp_path, song.id, monkeypatch)
    ffmpeg = tmp_path / "ffmpeg"
    ffmpeg.write_bytes(b"ffmpeg")
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: ffmpeg)
    monkeypatch.setattr(tools, "check_ass", lambda _ffmpeg: None)
    folder = lib.folder(song.id)
    (folder / "background.png").write_bytes(b"image")
    song = lib.read(song.id)
    song.results.alignment = key = song_status.result_keys(lib, song)[2]
    assert key is not None
    file_shas = ("lyrics_file_sha", "lyrics_extra_sha")
    content_key = {name: value for name, value in key.items() if name not in file_shas}
    cache.save_alignment_file(folder / "alignment.json", content_key, alignment)
    song.background = song_models.Background(filename="background.png", original_name="a.png")
    lib.save(song)
    monkeypatch.setattr(export_prepare, "validate_background", lambda _path: None)
    return lib, song.id


def _measure(monkeypatch: pytest.MonkeyPatch, lib: library.Library, level: float) -> list[str]:
    measured: list[str] = []

    def background_levels(path: Path, _ffmpeg: Path, *, still: bool) -> tuple[float, ...]:
        # 재는 동안 곡을 잠그면 편집이 멈춘다.
        assert not lib.lock._is_owned()  # type: ignore[attr-defined]
        assert still is (path.suffix == ".png")
        measured.append(path.name)
        return (level,) if still else _levels((30, level))

    monkeypatch.setattr(song_shade, "background_levels", background_levels)
    return measured


@pytest.mark.parametrize(
    ("background", "level", "expected", "measured"),
    [
        ("source", BRIGHT, "dark", ["source.mp4"]),
        ("source", DIM, "light", ["source.mp4"]),
        ("image", BRIGHT, "dark", ["background.png"]),
        ("image", DIM, "light", ["background.png"]),
        ("solid", BRIGHT, "light", []),
    ],
)
def test_automatic_tone_is_the_same_in_preview_and_export(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    video_song: tuple[library.Library, str],
    background: Background,
    level: float,
    expected: ToneChoice,
    measured: list[str],
) -> None:
    lib, song_id = video_song
    calls = _measure(monkeypatch, lib, level)

    def preview(choice: ToneChoice) -> str:
        return lib.preview_subtitles(
            song_id,
            PreviewScreen(
                "1280x720", True, 60, pitch_bars=True, box_tone=choice, background=background
            ),
            [],
        )[0]

    automatic = preview("auto")
    assert automatic == preview(expected)
    assert preview("light") != preview("dark")
    settings = options(
        tmp_path,
        formats=["mp4"],
        pitch_bars=True,
        box=True,
        box_tone="auto",
        background=background,
    )
    prepared = lib.prepare_export(song_id, settings)
    result = lib.export(song_id, settings, prepared, Drawing(video_renderer=renderer))
    assert result.variants[0]["paths"]["ass"].read_text(encoding="utf-8") == automatic
    # 미리보기에서 잰 값을 내보내기에서 다시 쓴다.
    assert calls == measured


@pytest.mark.parametrize(
    ("values", "box", "bars"),
    [
        ({"box": True, "pitch_bars": False}, True, False),
        ({"box": False, "pitch_bars": True}, False, True),
        # 정하지 않으면 단색이 아닌 배경에서 박스를 켠다.
        ({"pitch_bars": False}, True, False),
    ],
)
def test_tone_applies_to_whichever_is_drawn(
    tmp_path: Path,
    video_song: tuple[library.Library, str],
    values: dict[str, bool],
    box: bool,
    bars: bool,
) -> None:
    lib, song_id = video_song

    def preview(choice: ToneChoice) -> str:
        return lib.preview_subtitles(
            song_id,
            PreviewScreen(
                "1280x720", box, 60, pitch_bars=bars, box_tone=choice, background="source"
            ),
            [],
        )[0]

    settings = options(tmp_path, formats=["mp4"], box_tone="light", background="source", **values)
    prepared = lib.prepare_export(song_id, settings)
    # 비주얼라이저 칸은 따로 그려 겹치므로 같은 바탕을 레이어에 넘긴다.
    assert prepared.shade == LIGHT
    result = lib.export(song_id, settings, prepared, Drawing(video_renderer=renderer))
    exported = result.variants[0]["paths"]["ass"].read_text(encoding="utf-8")
    assert exported == preview("light")
    assert (exported != preview("dark")) is box


def test_tone_applies_to_bars_without_lyrics(
    tmp_path: Path, video_song: tuple[library.Library, str]
) -> None:
    lib, song_id = video_song
    settings = options(
        tmp_path,
        formats=["mp4"],
        lyrics=False,
        box=True,
        pitch_bars=True,
        box_tone="light",
        background="source",
    )
    assert lib.prepare_export(song_id, settings).shade == LIGHT


def test_brightness_is_measured_once_until_the_background_changes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, video_song: tuple[library.Library, str]
) -> None:
    lib, song_id = video_song
    calls = _measure(monkeypatch, lib, BRIGHT)
    ffmpeg = tmp_path / "ffmpeg"
    source = lib.folder(song_id) / "source.mp4"
    record = lib.folder(song_id) / "preview" / "source.mp4.brightness.json"

    def measure() -> int:
        before = len(calls)
        assert choose_shade("auto", source, ffmpeg) == DARK
        return len(calls) - before

    assert [measure(), measure()] == [1, 0]
    for broken in ("{", "[]", '{"identity": [], "levels": [0.1]}', '{"levels": ["a"]}'):
        record.write_text(broken, encoding="utf-8")
        assert [measure(), measure()] == [1, 0]
    source.write_bytes(source.read_bytes() + b"0")
    assert [measure(), measure()] == [1, 0]
    # 크기가 같은 다른 영상으로 바뀌어도 다시 잰다.
    stat = source.stat()
    os.utime(source, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))
    assert [measure(), measure()] == [1, 0]
    monkeypatch.setattr(song_shade, "BRIGHTNESS_VERSION", tone.BRIGHTNESS_VERSION + 1)
    assert [measure(), measure()] == [1, 0]


def test_simultaneous_requests_measure_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, video_song: tuple[library.Library, str]
) -> None:
    lib, song_id = video_song
    calls: list[Path] = []

    def background_levels(path: Path, _ffmpeg: Path, *, still: bool) -> tuple[float, ...]:
        calls.append(path)
        time.sleep(0.1)
        return _levels((30, BRIGHT))

    monkeypatch.setattr(song_shade, "background_levels", background_levels)
    source = lib.folder(song_id) / "source.mp4"
    with ThreadPoolExecutor(4) as pool:
        shades = [pool.submit(choose_shade, "auto", source, tmp_path / "ffmpeg") for _ in range(4)]
    assert [shade.result() for shade in shades] == [DARK] * 4
    assert len(calls) == 1


def test_interrupted_measurement_is_not_kept(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, video_song: tuple[library.Library, str]
) -> None:
    lib, song_id = video_song
    source = lib.folder(song_id) / "source.mp4"
    frames = bytes(tone.GRID_WIDTH * tone.GRID_HEIGHT * 40)

    def run(code: int) -> None:
        monkeypatch.setattr(
            subprocess,
            "run",
            lambda command, **_: subprocess.CompletedProcess(command, code, frames),
        )

    for code in (-9, 255):
        run(code)
        with pytest.raises(ValueError, match="영상"):
            choose_shade("auto", source, tmp_path / "ffmpeg")
    run(0)
    assert choose_shade("auto", source, tmp_path / "ffmpeg") == LIGHT


def test_measuring_a_deleted_song_does_not_bring_its_folder_back(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, video_song: tuple[library.Library, str]
) -> None:
    lib, song_id = video_song
    folder = lib.folder(song_id)

    def background_levels(_path: Path, _ffmpeg: Path, *, still: bool) -> tuple[float, ...]:
        shutil.rmtree(folder)
        return _levels((30, BRIGHT))

    monkeypatch.setattr(song_shade, "background_levels", background_levels)
    assert choose_shade("auto", folder / "source.mp4", tmp_path / "ffmpeg") == DARK
    assert not folder.exists()


def test_brightness_is_not_measured_when_nothing_uses_the_tone(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, video_song: tuple[library.Library, str]
) -> None:
    lib, song_id = video_song
    calls = _measure(monkeypatch, lib, BRIGHT)
    screen = PreviewScreen("1280x720", False, 60, box_tone="auto", background="source")
    lib.preview_subtitles(song_id, screen, [])
    for values in ({"box": False}, {"box": True, "lyrics": False}):
        settings = options(
            tmp_path, formats=["mp4"], box_tone="auto", background="source", **values
        )
        lib.prepare_export(song_id, settings)
    assert calls == []


def test_real_ffmpeg_measures_the_visible_part(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    if REAL_FFMPEG_OVERRIDE is not None:
        monkeypatch.setenv("THEBOOTH_FFMPEG", REAL_FFMPEG_OVERRIDE)
    try:
        ffmpeg = tools.ffmpeg_path(REAL_MODELS_ROOT)
    except models.ModelNotInstalledError:
        pytest.skip("ffmpeg 미설치 — manifest 도구 또는 THEBOOTH_FFMPEG 필요")

    def make(name: str, *args: str) -> Path:
        path = tmp_path / name
        command = [str(ffmpeg), "-v", "error", *args, str(path)]
        subprocess.run(command, check=True, capture_output=True)
        return path

    # 정사각형 배경은 위아래가 잘린다. 잘리는 부분만 흰색인 이미지는 어두운 배경이다.
    bands = "color=white:s=160x160,drawbox=y=35:h=90:c=black:t=fill"
    image = make("bands%02d.png", "-f", "lavfi", "-i", bands, "-frames:v", "1", "-update", "1")
    (level,) = tone.background_levels(image, ffmpeg, still=True)
    assert level < 0.05
    scenes = "color=black:s=160x90:d=10:r=10[a];color=white:s=160x90:d=10:r=10[b];[a][b]concat"
    video = make("scenes.mp4", "-filter_complex", scenes, "-pix_fmt", "yuv420p")
    levels = tone.background_levels(video, ffmpeg, still=False)
    assert len(levels) == pytest.approx(20 * tone.SAMPLES_PER_SECOND, abs=1)
    changes = tone.follow(levels).changes
    assert [value for _, value in changes] == ["light", "dark"]
    assert changes[1][0] == pytest.approx(10, abs=0.5)
    broken = tmp_path / "broken.mp4"
    broken.write_bytes(b"not a video")
    with pytest.raises(ValueError):
        tone.background_levels(broken, ffmpeg, still=False)
