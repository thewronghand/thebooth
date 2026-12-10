"""가사 박스와 음정 계기판의 바탕 색을 직접 만든 밝기와 배경으로 검증한다."""

import re
import subprocess
from pathlib import Path

import pytest

from tests.conftest import REAL_FFMPEG_OVERRIDE, REAL_MODELS_ROOT
from tests.test_editor_mixer_round2 import setup_video_song
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS
from tests.test_song_library import make_library, make_song, options, renderer, song_client
from tests.test_subtitle_extras import _events, _span
from thebooth import library, lyrics, models, subtitles, tone, tools
from thebooth.align import Word
from thebooth.melody import Note
from thebooth.tone import DARK, LIGHT, Shade

DIM, BRIGHT = 0.2, 0.8


def _levels(*runs: tuple[float, float]) -> tuple[float, ...]:
    return tuple(
        level for seconds, level in runs for _ in range(round(seconds * tone.SAMPLES_PER_SECOND))
    )


def _lyrics() -> tuple[list[lyrics.LyricUnit], list[list[Word]]]:
    unit = lyrics.LyricUnit("가나", (1,), (0,), "발음", "번역", (1, 1), ("가나",), ())
    return [unit], [[Word("가나", 10, 14, 1)]]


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
    plain = subtitles.generate(units, alignment, box=True)
    assert subtitles.generate(units, alignment, box=True, shade=DARK) == plain
    assert r"\1c" not in plain


def test_light_box_darkens_the_text_inside_it_only() -> None:
    units, alignment = _lyrics()
    boxed = subtitles.generate(units, alignment, box=True, box_opacity=80, shade=LIGHT)
    assert r"\1c&HF9F5F3&\1a&H33&" in _events(boxed, "BOX")[0]
    assert r"\2c&H33251F&" in _events(boxed, "JP")[0]
    assert r"\3c&HFFFFFF&" in _events(boxed, "TRANS")[0]
    # 박스가 없으면 가사는 배경 위에 바로 놓이므로 흰 글자와 검은 외곽선을 지킨다.
    assert subtitles.generate(units, alignment, shade=LIGHT) == subtitles.generate(units, alignment)


def test_box_text_and_panel_change_together() -> None:
    units, alignment = _lyrics()
    shade = Shade(((0.0, "light"), (12.0, "dark")))
    ass = subtitles.generate(units, alignment, box=True, bar_notes=[Note(10, 14, 60)], shade=shade)
    for style in ("BOX", "JP", "PRON", "TRANS", "BARPANEL", "BAR", "BARNOW", "BARTEXT"):
        shown = [event for event in _events(ass, style) if _span(event)[0] < 12 < _span(event)[1]]
        assert shown, style
        for event in shown:
            match = re.search(r"\\t\((-?\d+),(-?\d+),", event)
            assert match is not None, style
            middle = (int(match[1]) + int(match[2])) / 2000
            assert _span(event)[0] + middle == pytest.approx(12, abs=0.01)


@pytest.mark.parametrize(("opacity", "alpha"), [(10, "E6"), (60, "66"), (100, "00")])
def test_panel_uses_the_box_opacity(opacity: int, alpha: str) -> None:
    for shade, value in ((DARK, "180F0B"), (LIGHT, "F2ECE9")):
        ass = subtitles.generate(
            [], [], box_opacity=opacity, bar_notes=[Note(0, 1, 60)], shade=shade
        )
        assert rf"\1c&H{value}&\1a&H{alpha}&" in _events(ass, "BARPANEL")[0]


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


def test_automatic_tone_is_the_same_in_preview_and_export(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    setup_video_song(tmp_path, song.id, monkeypatch)
    measured: list[tuple[str, bool]] = []

    def background_levels(path: Path, _ffmpeg: Path, *, still: bool) -> tuple[float, ...]:
        # 재는 동안 곡을 잠그면 편집이 멈춘다.
        assert not lib.lock._is_owned()  # type: ignore[attr-defined]
        measured.append((path.name, still))
        return _levels((30, BRIGHT))

    monkeypatch.setattr(library, "background_levels", background_levels)

    def preview(choice: tone.ToneChoice, background: library.video_options.Background) -> str:
        return lib.preview_subtitles(
            song.id,
            "1280x720",
            True,
            60,
            [],
            pitch_bars=True,
            box_tone=choice,
            background=background,
        )[0]

    assert preview("auto", "source") == preview("dark", "source")
    assert preview("auto", "solid") == preview("light", "solid") != preview("dark", "solid")
    assert measured == [("source.mp4", False)]
    for background, expected in (("source", DARK), ("solid", LIGHT)):
        settings = options(
            tmp_path,
            formats=["mp4"],
            lyrics=False,
            pitch_bars=True,
            box_tone="auto",
            background=background,
        )
        prepared = lib.prepare_export(song.id, settings, video_renderer=renderer)
        assert prepared.shade == expected
    assert len(measured) == 2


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
