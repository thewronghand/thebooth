"""폰용 연습 파일(`.boothplay`) 저장."""

from __future__ import annotations

import hashlib
import json
import wave
import zipfile
from pathlib import Path
from typing import Any, get_args

import numpy as np
import pytest

from tests import practice_fixture
from tests.test_export_progress import Recorder, _rising
from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_song_library import lyric_file, make_library, make_song, options
from tests.test_video_source import run
from tests.test_visualizer import _real_ffmpeg
from thebooth import (
    export_files,
    library,
    models,
    playback,
    practice_file,
    preview_video,
    song_background,
    tools,
)
from thebooth.export_files import ExportWorkFailed
from thebooth.export_plan import KEY_UNITS
from thebooth.progress import JobCancelled, Progress
from thebooth.song import PROJECT_ID_RE, ProjectLink
from thebooth.song_export import Drawing
from thebooth.song_preview import SceneChoice
from thebooth.visualizer.common import CraftStyle, VisualizerStyle


@pytest.fixture
def fake_encoder(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    tool = tmp_path / "ffmpeg"
    tool.write_bytes(b"tool")
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: tool)

    def encode(
        wav: Path, gain: float, output: Path, _ffmpeg: Path, progress: Progress
    ) -> practice_file.Track:
        progress.stage("render", 2)
        progress.advance(1)
        output.write_bytes(b"sound:" + wav.read_bytes()[-2000:])
        with wave.open(str(wav), "rb") as stream:
            return practice_file.Track(output, gain, stream.getnframes())

    monkeypatch.setattr(practice_file, "encode", encode)


def made(tmp_path: Path, *, source: Path | None = None) -> tuple[library.Library, library.Song]:
    lib = make_library(tmp_path)
    song = lib.create(source or _song(tmp_path))
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    return lib, lib.read(song.id)


def save(
    lib: library.Library, song: library.Song, settings: library.ExportSettings, **values: Any
) -> library.ExportResult:
    return lib.export(song.id, settings, lib.prepare_export(song.id, settings), **values)


def opened(path: Path) -> tuple[dict[str, Any], dict[str, bytes]]:
    with zipfile.ZipFile(path) as bundle:
        files = {name: bundle.read(name) for name in bundle.namelist()}
    return json.loads(files.pop("manifest.json")), files


def out(tmp_path: Path) -> Path:
    folder = tmp_path / "out"
    folder.mkdir(exist_ok=True)
    return folder


@pytest.mark.parametrize(
    ("style", "written"),
    [("smooth", "smooth"), ("dots", "dots"), ("rpg", "dots"), ("akira", "smooth")],
)
def test_the_file_holds_everything_the_practice_screen_gets(
    tmp_path: Path, fake_encoder: None, style: VisualizerStyle, written: str
) -> None:
    lib, song = made(tmp_path)
    settings = options(
        out(tmp_path),
        formats=["boothplay"],
        variants=[{"key": -2, "gender": "m2f"}, {"key": 1}],
        guide=True,
        guide_level_db=-9.5,
        square_view="radar",
        wide_view="bars",
        box=True,
        box_opacity=40,
        box_tone="light",
        title_card={"seconds": 3},
    )
    progress = Recorder()
    result = save(lib, song, settings, drawing=Drawing(visualizer_style=style), progress=progress)
    (item,) = result.variants
    path = item["paths"]["boothplay"]
    assert item["label"] == "폰용 연습 파일" and path.name == "song.boothplay"
    assert progress.files == {"export_1_boothplay": path}
    assert [entry.name for entry in out(tmp_path).iterdir()] == ["song.boothplay"]

    manifest, files = opened(path)
    assert (manifest["format"], manifest["version"]) == ("thebooth-practice", 1)
    assert (manifest["title"], manifest["artist"], manifest["duration"]) == ("song", None, 2.0)
    assert manifest["practice"] == {"semitones": 3, "guide": True, "guide_level_db": -9.5}
    assert manifest["audio"]["frames"] == 88200 and manifest["audio"]["priming"] == 1024
    assert manifest["files"] == {
        name: {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()}
        for name, data in files.items()
    }
    shown = lib.visualizer_scene(
        song.id,
        SceneChoice(square_view="radar", wide_view="bars", box_tone="light", background="solid"),
    )
    scene = json.loads(json.dumps(shown))
    assert json.loads(files["notes.json"]) == scene["notes"] != []
    drawn = json.loads(files["visualizer.json"])
    assert drawn == {key: scene[key] for key in ("levels", "level_rate", "shade", "boxes")}
    screen = manifest["screen"]
    assert screen["visualizer"] == {
        "square": "radar",
        "wide": "bars",
        "style": written,
        "opacity": 40,
        "file": "visualizer.json",
    }
    assert screen["background"] == {"kind": "solid"} and screen["resolution"] == "1280x720"
    ass = files[screen["subtitles"]].decode()
    assert "Noto Sans CJK JP" in ass and "Style: BOX" in ass and "Style: CARD" in ass
    # 폰은 폰에서 고른 테마로 보이므로 만들 때의 테마와 상관없이 글꼴이 다른 테마를 다 담는다.
    # 디더는 도트가 기본이라 칸 테두리 굵기가 기본 자막과 달라 함께 담는다.
    assert r"\fn" not in ass
    themes = {theme: files[name].decode() for theme, name in screen["theme_subtitles"].items()}
    assert set(themes) == {"dots", "rpg", "dither"}
    assert r"\fnD2Coding" in themes["dots"] and r"\fnBooth Dot" in themes["rpg"]
    with zipfile.ZipFile(path) as bundle:
        for name in screen["theme_subtitles"].values():
            assert bundle.getinfo(name).compress_type == zipfile.ZIP_STORED
    assert [face["key"] for face in manifest["fonts"]] == [
        *("jp", "kr", "kr-bold", "mono", "mono-bold")
    ]


def test_a_theme_chosen_for_the_song_goes_to_the_phone(tmp_path: Path, fake_encoder: None) -> None:
    lib, song = made(tmp_path)

    def screen(**chosen: object) -> dict[str, Any]:
        settings = options(out(tmp_path), formats=["boothplay"], **chosen)
        manifest, _ = opened(save(lib, song, settings).variants[0]["paths"]["boothplay"])
        shown: dict[str, Any] = manifest["screen"]
        return shown

    assert not {"theme", "dots"} & set(screen())
    chosen = screen(screen_theme="rpg", screen_dots=False)
    assert (chosen["theme"], chosen["dots"]) == ("rpg", False)
    assert "new_theme" not in chosen
    # 도트를 정하면 디더도 기본 자막과 색만 다르다.
    assert set(chosen["theme_subtitles"]) == {"dots", "rpg"}


@pytest.mark.parametrize("theme", get_args(CraftStyle))
def test_a_theme_released_phones_do_not_know_is_written_beside_the_old_one(
    tmp_path: Path, fake_encoder: None, theme: str
) -> None:
    """0.16.0까지의 폰 앱은 모르는 `theme`이 적힌 파일을 열지 않는다."""
    lib, song = made(tmp_path)
    settings = options(out(tmp_path), formats=["boothplay"], screen_theme=theme)
    manifest, _ = opened(save(lib, song, settings).variants[0]["paths"]["boothplay"])
    assert (manifest["screen"]["theme"], manifest["screen"]["new_theme"]) == ("default", theme)


@pytest.mark.parametrize(("dots", "line"), [(None, 2), (True, 4), (False, 2)])
def test_the_chosen_dots_set_the_frame_in_the_exported_subtitles(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    fake_encoder: None,
    dots: bool | None,
    line: int,
) -> None:
    monkeypatch.setattr(song_background, "validate_image_content", lambda *_args: None)
    lib, song = made(tmp_path)
    lib.set_background(song.id, _image(tmp_path))
    screen = {"layout": "sheet", "background": "image"}
    settings = options(out(tmp_path), formats=["boothplay"], screen_dots=dots, **screen)
    manifest, files = opened(
        save(lib, lib.read(song.id), settings).variants[0]["paths"]["boothplay"]
    )
    drawn = files[manifest["screen"]["subtitles"]].decode()
    assert f"m 0 0 l 1784 0 1784 {line} 0 {line}" in drawn


def test_sound_is_the_practice_screen_wav_and_its_gain(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, fake_encoder: None
) -> None:
    lib, song = made(tmp_path)
    loud = 1.75
    track = playback.track
    monkeypatch.setattr(playback, "track", lambda *a: (track(*a)[0], loud))
    result = save(lib, song, options(out(tmp_path), formats=["boothplay"]))
    manifest, files = opened(result.variants[0]["paths"]["boothplay"])
    for kind in ("mr", "vocals"):
        wav, _ = track(lib, song, kind, "stems")
        assert manifest["audio"][kind] == {"file": f"audio/{kind}.m4a", "gain": loud}
        assert files[f"audio/{kind}.m4a"] == b"sound:" + wav.read_bytes()[-2000:]


def test_no_path_of_this_computer_and_no_source_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, fake_encoder: None
) -> None:
    monkeypatch.setattr(song_background, "validate_image_content", lambda *_args: None)
    lib, song = made(tmp_path)
    lib.set_background(song.id, _image(tmp_path))
    result = save(lib, lib.read(song.id), options(out(tmp_path), formats=["boothplay"]))
    manifest, files = opened(result.variants[0]["paths"]["boothplay"])
    assert manifest["screen"]["background"] == {"kind": "image", "file": "background.png"}
    assert set(files) == {
        *("audio/mr.m4a", "audio/vocals.m4a", "background.png", "notes.json", "subtitles.ass"),
        *("subtitles-dots.ass", "subtitles-rpg.ass", "portrait-visualizer.json"),
        *("portrait-smooth.ass", "portrait-dots.ass", "portrait-rpg.ass"),
        *("subtitles-dither.ass", "portrait-dither.ass"),
    }
    text = json.dumps(manifest, ensure_ascii=False) + "".join(
        data.decode() for name, data in files.items() if name.endswith((".json", ".ass"))
    )
    for private in (str(tmp_path), str(Path.home()), song.id, "song.wav", "source.wav"):
        assert private not in text
    original = lib.folder(song.id) / "source.wav"
    assert original.read_bytes() not in files.values()


def _image(tmp_path: Path, *extra: tuple[bytes, bytes]) -> Path:
    path = tmp_path / "배경.png"
    path.write_bytes(practice_fixture.png(*extra))
    return path


def test_the_background_picture_loses_its_place_and_camera(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, fake_encoder: None
) -> None:
    monkeypatch.setattr(song_background, "validate_image_content", lambda *_args: None)
    lib, song = made(tmp_path)
    lib.set_background(song.id, _image(tmp_path, (b"tEXt", b"GPS\x0037.5665")))
    result = save(lib, lib.read(song.id), options(out(tmp_path), formats=["boothplay"]))
    _, files = opened(result.variants[0]["paths"]["boothplay"])
    assert files["background.png"] == practice_fixture.png()


def test_saving_again_keeps_the_project_id_and_does_not_overwrite(
    tmp_path: Path, fake_encoder: None
) -> None:
    lib, song = made(tmp_path)
    settings = options(out(tmp_path), formats=["boothplay"])
    first = save(lib, song, settings).variants[0]["paths"]["boothplay"]
    before = first.read_bytes()
    again = save(lib, lib.read(song.id), settings).variants[0]["paths"]["boothplay"]
    assert again.name == "song (2).boothplay" and first.read_bytes() == before
    ids = {opened(path)[0]["project_id"] for path in (first, again)}
    assert len(ids) == 1 and PROJECT_ID_RE.fullmatch(ids.pop())

    linked = lib.read(song.id)
    linked.project = ProjectLink(id="c" * 32)
    lib.save(linked)
    third = save(lib, lib.read(song.id), settings).variants[0]["paths"]["boothplay"]
    assert opened(third)[0]["project_id"] == "c" * 32


def test_it_is_made_once_next_to_the_files_made_per_key(tmp_path: Path, fake_encoder: None) -> None:
    lib, song = made(tmp_path)
    progress = Recorder()
    settings = options(
        out(tmp_path), formats=["mp3", "boothplay"], variants=[{"key": 0}, {"key": 1}]
    )
    result = save(lib, song, settings, progress=progress)
    assert [list(item["paths"]) for item in result.variants] == [["mp3"], ["mp3"], ["boothplay"]]
    assert progress.stages == [("export", 3 * KEY_UNITS)]
    assert progress.advances == sorted(progress.advances)
    assert progress.advances[-1] == 3 * KEY_UNITS


def test_the_saved_choice_is_remembered(tmp_path: Path, fake_encoder: None) -> None:
    lib, song = made(tmp_path)
    save(lib, song, options(out(tmp_path), formats=["boothplay"]))
    saved = lib.read(song.id).export_defaults
    assert isinstance(saved, library.ExportSettings) and saved.formats == ["boothplay"]


@pytest.mark.parametrize("broken", ["cancel", "write", "publish"])
def test_nothing_is_left_when_it_stops_halfway(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, fake_encoder: None, broken: str
) -> None:
    lib, song = made(tmp_path)
    progress = Recorder()
    settings = options(out(tmp_path), formats=["mp3", "boothplay"])
    write, publish = practice_file.write, export_files._publish_into

    def stop(*_args: Any) -> None:
        if broken == "cancel":
            progress.cancel = True
            progress.check_cancelled()
        raise ValueError("중간에 멈춤")

    def half_written(output: Path, *rest: Any) -> None:
        write(output, *rest)
        stop()

    def half_published(source: Any, target: Path, reporter: Progress) -> None:
        if target.suffix != ".boothplay":
            return publish(source, target, reporter)

        class Source:
            def read(self, size: int) -> bytes:
                if source.tell():
                    stop()
                return bytes(source.read(100))

        publish(Source(), target, reporter)  # type: ignore[arg-type]

    if broken == "write":
        monkeypatch.setattr(practice_file, "write", half_written)
    else:
        monkeypatch.setattr(export_files, "_publish_into", half_published)
    with pytest.raises(JobCancelled if broken == "cancel" else ValueError):
        save(lib, song, settings, progress=progress)
    assert [path.suffix for path in out(tmp_path).iterdir()] == [".mp3"]
    assert list((tmp_path / "cache" / "exports").iterdir()) == []
    assert list(progress.files) == ["export_1_mp3"]


def test_a_song_without_lyrics_or_ffmpeg(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    with pytest.raises(ValueError, match="폰용 연습 파일은 가사를 추가하고"):
        lib.prepare_export(song.id, options(out(tmp_path), formats=["boothplay"]))
    with pytest.raises(models.ModelNotInstalledError, match="ffmpeg"):
        lib.prepare_export(song.id, options(out(tmp_path), formats=["boothplay"], lyrics=False))


def test_a_missing_preview_video_is_made_while_saving(tmp_path: Path) -> None:
    ffmpeg = _real_ffmpeg()
    lib = make_library(tmp_path)
    source = tmp_path / "clip.mp4"
    run(
        ffmpeg,
        *("-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=2"),
        *("-f", "lavfi", "-i", "sine=frequency=440:duration=2"),
        *("-c:v", "libx264", "-c:a", "aac", "-shortest", str(source)),
    )
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(tools, "ffmpeg_path", lambda _root: ffmpeg)
        song = lib.create(source)
        make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
        preview = lib.folder(song.id) / "preview" / "video.mp4"
        preview.unlink(missing_ok=True)
        settings = options(out(tmp_path), formats=["boothplay"], lyrics=False)
        cancelled = Recorder()
        create = preview_video.create

        def cancel_midway(lib_: Any, song_: Any, reporter: Progress) -> None:
            cancelled.cancel = True
            create(lib_, song_, reporter)

        patch.setattr(preview_video, "create", cancel_midway)
        with pytest.raises(JobCancelled):
            save(lib, lib.read(song.id), settings, progress=cancelled)
        assert list(out(tmp_path).iterdir()) == [] and not preview.exists()

        def disk_error(*_args: Any) -> None:
            raise PermissionError(13, "Permission denied", str(preview))

        patch.setattr(preview_video, "create", disk_error)
        with pytest.raises(ExportWorkFailed) as failed:
            save(lib, lib.read(song.id), settings)
        assert str(tmp_path) not in str(failed.value)

        patch.setattr(preview_video, "create", create)
        progress = Recorder()
        result = save(lib, lib.read(song.id), settings, progress=progress)
        assert _rising(progress.advances) and progress.advances[-1] == KEY_UNITS
        assert any(0 < value <= 700 for value in progress.advances)
        manifest, files = opened(result.variants[0]["paths"]["boothplay"])
        assert manifest["screen"]["background"] == {"kind": "video", "file": "background.mp4"}
        assert manifest["screen"]["subtitles"] is None
        assert files["background.mp4"] == preview.read_bytes()


def test_real_aac_keeps_the_length_and_start(tmp_path: Path) -> None:
    ffmpeg = _real_ffmpeg()
    frames = 44100 * 2 + 137
    samples = np.random.default_rng(3).normal(0, 0.2, (frames, 2))
    wav = tmp_path / "in.wav"
    with wave.open(str(wav), "wb") as stream:
        stream.setnchannels(2)
        stream.setsampwidth(2)
        stream.setframerate(44100)
        stream.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
    track = practice_file.encode(wav, 1.5, tmp_path / "out.m4a", ffmpeg, Recorder())
    assert (track.gain, track.frames) == (1.5, frames)
    decoded = tmp_path / "decoded.wav"
    run(ffmpeg, "-i", str(track.file), str(decoded))
    with wave.open(str(decoded), "rb") as stream:
        assert stream.getnframes() == frames
        back = np.frombuffer(stream.readframes(frames), "<i2").reshape(-1, 2) / 32767
    first = samples[2000:40000, 0]
    scores = [float(first @ back[2000 + lag : 40000 + lag, 0]) for lag in range(-1100, 1101)]
    assert int(np.argmax(scores)) - 1100 == 0


@pytest.mark.parametrize(
    ("fixture", "chosen"),
    [
        (practice_fixture.FIXTURE, {}),
        (practice_fixture.PORTRAIT_FIXTURE, {"portrait": True}),
        (practice_fixture.MEDIA_FIXTURE, {"portrait": True, "media": True}),
    ],
)
def test_the_app_reader_fixture_is_what_this_writer_makes(
    tmp_path: Path, fixture: Path, chosen: dict[str, bool]
) -> None:
    path = tmp_path / "now.boothplay"
    practice_fixture.build(path, tmp_path, **chosen)
    assert opened(path) == opened(fixture)


def test_sound_settings_do_not_change_the_practice_sound(
    tmp_path: Path, fake_encoder: None
) -> None:
    lib, song = made(tmp_path)
    stems = lib.folder(song.id) / "stems"
    np.save(stems / "accompaniment.npy", np.load(stems / "accompaniment.npy") * 0.25)
    sounds = []
    for chosen in (
        {},
        {"tracks": ["vocals"]},
        {"tracks": ["mr", "vocals"]},
        {"mr_method": "subtract", "save_vocals": True},
    ):
        settings = options(out(tmp_path), formats=["boothplay"], **chosen)
        (item,) = save(lib, song, settings).variants
        _manifest, files = opened(item["paths"]["boothplay"])
        sounds.append({name: data for name, data in files.items() if data.startswith(b"sound:")})
    assert len(sounds[0]) >= 2
    assert all(sound == sounds[0] for sound in sounds)
