"""가로 화면의 트래커 뒤에 까는 파일과 색: 저장, 미리보기, 내보내기 준비, 연습 파일."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import pytest

from tests.test_pipeline import _song
from tests.test_portrait_screen import _file
from tests.test_practice_file import fake_encoder, out
from tests.test_screen_layout import pictured
from tests.test_server import HEADERS
from tests.test_slot_media import Pictured, clip, fake_clip, photo, stored, unchecked_pictures
from tests.test_song_library import make_library, options, renderer, song_client
from tests.test_tracker_backdrop import MEASURED, measured
from thebooth import library, project, song_slot_media
from thebooth.export_settings import ExportSettings, ScreenSettings
from thebooth.prepared_job import SLOT_FILE_CHANGED, SLOT_FILE_MISSING
from thebooth.project import workspace
from thebooth.screen_layout import FULL, MediaSlot
from thebooth.slot_media import MediaScreen
from thebooth.song_export import Drawing

__all__ = ["fake_clip", "fake_encoder", "measured", "pictured", "unchecked_pictures"]

COLLAGE: dict[str, Any] = {
    "background": "image",
    "layout": "collage",
    "square_view": "tracker",
    "second_view": "graph",
    "third_view": "tracker",
    "fourth_view": "ring",
}


def lay(
    lib: library.Library,
    song_id: str,
    slot: MediaSlot,
    source: Path,
    screen: MediaScreen = "landscape",
) -> library.Song:
    with song_slot_media.prepare(lib, slot, source, screen) as prepared, lib.lock:
        return song_slot_media.install(lib, song_id, prepared)


def test_a_song_without_landscape_files_is_saved_as_before(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    record = lib.folder(song.id) / "song.json"
    before, digest = record.read_bytes(), workspace.workspace_digests(lib, song)
    assert b"landscape_media" not in before and b"tracker_colors" not in before
    changed = lay(lib, song.id, "third", photo(tmp_path))
    assert b"landscape_media" in record.read_bytes() and changed.slot_media == {}
    assert workspace.workspace_digests(lib, changed)[0] != digest[0]
    cleared = song_slot_media.delete(lib, song.id, "third", "landscape")
    assert record.read_bytes() == before and not stored(lib, song.id)
    assert workspace.workspace_digests(lib, cleared) == digest


def test_colors_are_left_out_until_chosen() -> None:
    plain = ScreenSettings().model_dump()
    nothing: list[Any] = [None, {}]
    for empty in nothing:
        assert ScreenSettings.model_validate({"tracker_colors": empty}).model_dump() == plain
    chosen = {"tracker_colors": {"square": "auto", "fifth": "pink"}}
    assert ScreenSettings.model_validate(chosen).model_dump() == {**plain, **chosen}
    for wrong in ({"third": "cyan"}, {"wide": "blue"}, {"sixth": "blue"}):
        for settings in (ScreenSettings, ExportSettings):
            body = {"formats": ["mp4"], "variants": [{"key": 0}], "output_dir": "/x"}
            with pytest.raises(ValueError):
                settings.model_validate({**body, "tracker_colors": wrong})


def test_the_two_screens_share_a_file_without_losing_it(tmp_path: Path, fake_clip: None) -> None:
    lib = make_library(tmp_path)
    song_id = lib.create(_song(tmp_path)).id
    records = lib.folder(song_id) / "preview"
    name = lay(lib, song_id, "third", clip(tmp_path), "portrait").slot_media["third"].filename
    assert lay(lib, song_id, "third", clip(tmp_path)).landscape_media["third"].filename == name
    kept = records / f"{name}.1000.colors.json"
    records.mkdir(exist_ok=True)
    for one, other in (("portrait", "landscape"), ("landscape", "portrait")):
        kept.write_text("{}", encoding="utf-8")
        song_slot_media.delete(lib, song_id, "third", one)  # type: ignore[arg-type]
        assert stored(lib, song_id) == {name} and kept.exists()
        lay(lib, song_id, "third", photo(tmp_path), one)  # type: ignore[arg-type]
        assert name in stored(lib, song_id) and len(stored(lib, song_id)) == 2 and kept.exists()
        lay(lib, song_id, "third", clip(tmp_path), one)  # type: ignore[arg-type]
        assert stored(lib, song_id) == {name}, other
    song_slot_media.delete(lib, song_id, "third")
    song_slot_media.delete(lib, song_id, "third", "landscape")
    assert not stored(lib, song_id) and not kept.exists()


def test_files_are_put_in_and_shown_over_the_api(tmp_path: Path, fake_clip: None) -> None:
    lib = make_library(tmp_path)
    base = f"/songs/{lib.create(_song(tmp_path)).id}"
    wide = {"screen": "landscape"}
    with song_client(tmp_path) as client:

        def send(slot: str, source: Path, **params: str) -> Any:
            url, body = f"{base}/slots/{slot}", {"path": str(source)}
            return client.put(url, headers=HEADERS, json=body, params=params)

        assert client.get(base, headers=HEADERS).json()["landscape_media"] == {}
        upright = send("third", photo(tmp_path)).json()["slot_media"]["third"]["filename"]
        answer = send("third", clip(tmp_path), **wide)
        assert answer.status_code == 200, answer.text
        song = answer.json()
        assert song["slot_media"]["third"]["filename"] == upright
        laid = song["landscape_media"]["third"]
        assert (laid["kind"], laid["original_name"]) == ("video", "휴가.MOV")
        shown = client.get(
            f"{base}/preview/slots/third", headers=HEADERS, params={"file": laid["filename"]}
        )
        assert shown.content == b"clip:video"
        for slot in ("sixth", "wide", "closeup"):
            assert send(slot, photo(tmp_path), **wide).status_code == 400
        assert send("third", photo(tmp_path), screen="both").status_code == 400
        answer = client.delete(f"{base}/slots/third", headers=HEADERS, params=wide)
        assert answer.json()["landscape_media"] == {}
        assert answer.json()["slot_media"]["third"]["filename"] == upright


def test_a_booth_file_carries_the_landscape_files(tmp_path: Path, fake_clip: None) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    target = tmp_path / "곡.booth"
    lay(lib, song.id, "third", clip(tmp_path), "portrait")
    lay(lib, song.id, "third", clip(tmp_path))
    lay(lib, song.id, "square", photo(tmp_path))
    assert project.state(lib, lib.read(song.id))["dirty"] is True
    saved = project.save(lib, song.id, target)
    assert project.state(lib, saved)["dirty"] is False
    data = json.loads(target.read_text(encoding="utf-8"))
    assert data["version"] == 3 and set(data["landscape_media"]) == {"third", "square"}

    data["project_id"] = "f" * 32
    target.write_text(json.dumps(data), encoding="utf-8")
    opened = project.open_file(lib, target)
    restored = lib.read(opened.song_id)
    assert restored.landscape_media == saved.landscape_media
    assert restored.slot_media == saved.slot_media
    assert stored(lib, restored.id) == stored(lib, song.id)
    assert project.state(lib, restored)["dirty"] is False

    song_slot_media.delete(lib, restored.id, "square", "landscape")
    assert project.state(lib, lib.read(restored.id))["dirty"] is True
    data["song"]["title"] = "다른 곳에서 고침"
    target.write_text(json.dumps(data), encoding="utf-8")
    project.open_file(lib, target, on_conflict="use_file")
    assert lib.read(restored.id).landscape_media == saved.landscape_media
    assert stored(lib, restored.id) == stored(lib, song.id)


def test_only_landscape_colors_also_need_the_new_version(tmp_path: Path) -> None:
    """옛 앱은 모르는 색을 지우고 저장하므로 열지 못하게 한다."""
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    target = tmp_path / "곡.booth"
    with song_client(tmp_path) as client:
        body = {"export_defaults": {"square_view": "tracker", "tracker_colors": {"square": "blue"}}}
        answer = client.patch(f"/songs/{song.id}", headers=HEADERS, json=body).json()
        assert answer["export_defaults"]["tracker_colors"] == {"square": "blue"}
        project.save(lib, song.id, target)
        assert json.loads(target.read_text(encoding="utf-8"))["version"] == 3
        body = {"export_defaults": {"tracker_colors": None}}  # type: ignore[dict-item]
        answer = client.patch(f"/songs/{song.id}", headers=HEADERS, json=body).json()
        assert "tracker_colors" not in answer["export_defaults"]


def test_the_landscape_preview_measures_only_tracker_slots(
    tmp_path: Path, pictured: Pictured, fake_clip: None, measured: list[str]
) -> None:
    lib, song = pictured
    lay(lib, song.id, "third", clip(tmp_path), "portrait")
    with song_client(tmp_path) as client:

        def scene(**more: str) -> dict[str, Any]:
            params = {**COLLAGE, **more}
            answer = client.get(f"/songs/{song.id}/visualizer", headers=HEADERS, params=params)
            assert answer.status_code == 200, answer.text
            return dict(answer.json())

        plain = scene()
        assert "backdrops" not in plain and measured == []
        square = lay(lib, song.id, "square", photo(tmp_path)).landscape_media["square"].filename
        lay(lib, song.id, "fourth", photo(tmp_path))
        assert scene() == {**plain, "backdrops": {"square": MEASURED}} and measured == [square]
        assert "backdrops" not in scene(square_view="radar")
        # 레이아웃이 없는 「전체 배경」의 네모 칸도 같은 파일을 쓴다.
        whole = {"square_view": "tracker"}
        answer = client.get(f"/songs/{song.id}/visualizer", headers=HEADERS, params=whole).json()
        assert answer["backdrops"] == {"square": MEASURED}
        assert answer["boxes"]["square"] == list(FULL.square)
        # 세로 화면은 가로에 넣은 파일을 쓰지 않는다.
        assert "backdrops" not in scene(layout="duo", third_view="ring")


def test_only_files_that_are_drawn_are_needed(tmp_path: Path, pictured: Pictured) -> None:
    lib, song = pictured
    song = lay(lib, song.id, "square", photo(tmp_path))
    song = lay(lib, song.id, "fourth", photo(tmp_path))
    folder = lib.folder(song.id)
    (folder / song.landscape_media["fourth"].filename).unlink()
    colors = {"square": "auto", "third": "blue", "fourth": "red"}

    def ready(**values: Any) -> Any:
        chosen = options(out(tmp_path), **{**COLLAGE, "tracker_colors": colors, **values})
        return lib.prepare_export(song.id, chosen)

    prepared = ready(formats=["mp4"])
    assert prepared.backdrops == {"square": song.landscape_media["square"]}
    assert prepared.colors == {"square": "auto", "third": "blue"}
    (folder / song.landscape_media["square"].filename).unlink()
    for formats in (["mp4"], ["boothplay"], ["mp3", "mp4"]):
        with pytest.raises(ValueError, match=SLOT_FILE_MISSING):
            ready(formats=formats)
    assert ready(formats=["mp3"]).backdrops == {}
    assert ready(formats=["mp4"], square_view="radar").backdrops == {}


@pytest.mark.parametrize("change", ["replaced", "touched", "resized", "removed"])
def test_the_video_stops_when_a_file_changes(
    tmp_path: Path, pictured: Pictured, change: str
) -> None:
    lib, song = pictured
    song = lay(lib, song.id, "square", photo(tmp_path))
    path = lib.folder(song.id) / song.landscape_media["square"].filename
    settings = options(out(tmp_path), formats=["mp4"], **COLLAGE)
    prepared = lib.prepare_export(song.id, settings)
    if change == "replaced":
        lay(lib, song.id, "square", photo(tmp_path, "다른.png", b"other"))
    elif change == "touched":
        stat = path.stat()
        os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))
    elif change == "resized":
        path.write_bytes(path.read_bytes() + b"more")
    else:
        path.unlink()
    message = SLOT_FILE_CHANGED if change in ("touched", "resized") else SLOT_FILE_MISSING
    with pytest.raises(ValueError, match=message):
        lib.export(song.id, settings, prepared, Drawing(video_renderer=renderer))


def test_the_phone_file_carries_the_landscape_backdrops(
    tmp_path: Path, fake_encoder: None, fake_clip: None, pictured: Pictured, measured: list[str]
) -> None:
    lib, song = pictured
    before, plain, _ = _file(tmp_path, lib, song, **COLLAGE)
    assert "media" not in before["screen"]
    assert "tracker_colors" not in before["screen"]["visualizer"]
    assert "backdrops" not in json.loads(plain["visualizer.json"])

    lay(lib, song.id, "square", clip(tmp_path))
    lay(lib, song.id, "second", photo(tmp_path))
    lay(lib, song.id, "third", photo(tmp_path))
    colors = {"square": "auto", "second": "red", "third": "pink"}
    manifest, files, _ = _file(tmp_path, lib, song, **COLLAGE, tracker_colors=colors)
    screen = manifest["screen"]
    assert manifest["version"] == before["version"]
    assert screen["media"] == {
        "square": {"kind": "video", "file": "landscape-square.mp4"},
        "third": {"kind": "image", "file": "landscape-third.png"},
    }
    assert files["landscape-square.mp4"] == b"clip:video"
    assert screen["visualizer"]["tracker_colors"] == {"square": "auto", "third": "pink"}
    assert json.loads(files["visualizer.json"])["backdrops"] == {
        "square": MEASURED,
        "third": MEASURED,
    }
    assert screen["portrait"] == before["screen"]["portrait"]
