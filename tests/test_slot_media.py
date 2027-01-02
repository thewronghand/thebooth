"""세로 화면의 칸에 비주얼라이저 대신 넣는 사진과 영상."""

from __future__ import annotations

import json
import re
import subprocess
import threading
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.practice_fixture import png
from tests.test_image_metadata import SECRETS, assert_clean, tiff
from tests.test_pipeline import _song
from tests.test_portrait_screen import _file
from tests.test_practice_file import fake_encoder, out
from tests.test_screen_layout import pictured
from tests.test_server import HEADERS, TOKEN
from tests.test_song_library import make_library, options, renderer, song_client
from tests.test_video_source import run
from tests.test_visualizer import _real_ffmpeg
from thebooth import library, project, song_slot_media, tools
from thebooth.export_settings import PortraitSettings
from thebooth.portrait import portrait_slots
from thebooth.prepared_job import SLOT_FILE_CHANGED, SLOT_FILE_MISSING
from thebooth.project import workspace
from thebooth.project.file import digest_of
from thebooth.screen_layout import DUO, DUO_PLAIN, OUTLINE_AREAS, MediaSlot
from thebooth.server.state import ServerState
from thebooth.song_export import Drawing
from thebooth.subtitle_look import SubtitleLook
from thebooth.subtitles.frame import frame_events
from thebooth.video_command import CLIP_FPS, CLIP_SECONDS, CLIP_SHORT_SIDE
from thebooth.video_options import validate_image_signature

__all__ = ["fake_encoder", "pictured"]

Pictured = tuple[library.Library, library.Song]
SCREEN = {"resolution": "1280x720", "box": True, "box_opacity": 60, "draft": []}


@pytest.fixture(autouse=True)
def unchecked_pictures(request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch) -> None:
    if "ffmpeg" not in request.fixturenames:
        monkeypatch.setattr(
            song_slot_media,
            "validate_image_content",
            lambda staged, _ffmpeg: validate_image_signature(staged),
        )


@pytest.fixture
def ffmpeg(monkeypatch: pytest.MonkeyPatch) -> Path:
    tool = _real_ffmpeg()
    monkeypatch.setattr(tools, "ffmpeg_path", lambda _root: tool)
    return tool


@pytest.fixture
def fake_clip(monkeypatch: pytest.MonkeyPatch) -> None:
    def stage(source: Path, staged: Path, _ffmpeg: Path | None) -> None:
        staged.write_bytes(b"clip:" + source.read_bytes())

    monkeypatch.setattr(song_slot_media, "_stage_video", stage)


def photo(tmp_path: Path, name: str = "내 사진.PNG", note: bytes = b"") -> Path:
    path = tmp_path / name
    path.write_bytes(png((b"tEXt", b"Comment\0" + note)) if note else png())
    return path


def clip(tmp_path: Path, name: str = "휴가.MOV", data: bytes = b"video") -> Path:
    path = tmp_path / name
    path.write_bytes(data)
    return path


def put(lib: library.Library, song_id: str, slot: MediaSlot, source: Path) -> library.Song:
    with song_slot_media.prepare(lib, slot, source) as prepared, lib.lock:
        return song_slot_media.install(lib, song_id, prepared)


def stored(lib: library.Library, song_id: str) -> set[str]:
    return {path.name for path in lib.folder(song_id).glob("slot-*")}


def test_a_song_without_slot_files_is_saved_as_before(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    record = lib.folder(song.id) / "song.json"
    before, digest = record.read_bytes(), workspace.workspace_digests(lib, song)
    assert b"slot_media" not in before
    put(lib, song.id, "third", photo(tmp_path))
    assert b"slot_media" in record.read_bytes()
    changed = lib.read(song.id)
    assert workspace.workspace_digests(lib, changed)[0] != digest[0]
    cleared = song_slot_media.delete(lib, song.id, "third")
    assert record.read_bytes() == before
    assert workspace.workspace_digests(lib, cleared) == digest


def test_files_are_put_in_replaced_and_taken_out_over_the_api(
    tmp_path: Path, fake_clip: None
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    base = f"/songs/{song.id}"
    with song_client(tmp_path) as client:

        def send(slot: str, source: Path | str) -> Any:
            body = {"path": str(source)}
            return client.put(f"{base}/slots/{slot}", headers=HEADERS, json=body)

        answer = send("third", photo(tmp_path))
        assert answer.status_code == 200, answer.text
        first = answer.json()["slot_media"]["third"]
        assert (first["original_name"], first["kind"]) == ("내 사진.PNG", "image")
        shown = client.get(f"{base}/preview/slots/third?token={TOKEN}&v=1")
        assert shown.content == png() and shown.headers["cache-control"] == "private, no-store"

        answer = send("third", clip(tmp_path))
        second = answer.json()["slot_media"]["third"]
        assert (second["original_name"], second["kind"]) == ("휴가.MOV", "video")
        assert second["filename"].endswith(".mp4") and stored(lib, song.id) == {second["filename"]}
        shown = client.get(f"{base}/preview/slots/third", headers=HEADERS)
        assert shown.content == b"clip:video" and shown.headers["content-type"] == "video/mp4"
        piece = client.get(f"{base}/preview/slots/third", headers={**HEADERS, "Range": "bytes=0-3"})
        assert (piece.status_code, piece.content) == (206, b"clip")

        # 같은 파일을 다시 넣어도 그대로 남는다.
        assert send("third", clip(tmp_path)).json()["slot_media"]["third"] == second
        assert stored(lib, song.id) == {second["filename"]}

        for wrong in (tmp_path / "없음.png", clip(tmp_path, "a.bmp"), "relative.png"):
            answer = send("third", wrong)
            assert answer.status_code == 400 and answer.json()["error"]
        fake = clip(tmp_path, "가짜.png", b"not a picture")
        assert "사진 파일을 읽을 수 없습니다" in send("third", fake).json()["error"]
        assert send("lyrics", photo(tmp_path)).status_code == 400
        assert lib.read(song.id).slot_media["third"].filename == second["filename"]
        assert stored(lib, song.id) == {second["filename"]}

        assert send("closeup", photo(tmp_path)).status_code == 200
        answer = client.delete(f"{base}/slots/third", headers=HEADERS)
        assert set(answer.json()["slot_media"]) == {"closeup"}
        assert len(stored(lib, song.id)) == 1
        assert client.get(f"{base}/preview/slots/third", headers=HEADERS).status_code == 404
        assert client.get(f"{base}/preview/slots/closeup").status_code == 401
    assert not list(lib.root.glob(".slot-*"))


def test_a_failed_save_keeps_the_file_that_was_there(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    before = put(lib, song.id, "square", photo(tmp_path))

    def fail(_song: object) -> None:
        raise OSError("디스크 없음")

    with monkeypatch.context() as patch:
        patch.setattr(lib, "save", fail)
        with pytest.raises(OSError):
            put(lib, song.id, "square", photo(tmp_path, "다른.png", b"other"))
        with pytest.raises(OSError):
            song_slot_media.delete(lib, song.id, "square")
    after = lib.read(song.id)
    assert after.slot_media == before.slot_media
    assert stored(lib, song.id) == {after.slot_media["square"].filename}


def test_a_video_needs_ffmpeg(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    with pytest.raises(ValueError, match="FFmpeg|ffmpeg"):
        put(lib, song.id, "wide", clip(tmp_path))
    assert lib.read(song.id).slot_media == {} and not stored(lib, song.id)


def test_the_library_is_free_while_a_video_is_converted_and_a_new_job_stops_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    converting, finish = threading.Event(), threading.Event()
    busy: list[object | None] = [None]

    def slow(_source: Path, staged: Path, _ffmpeg: Path | None) -> None:
        staged.write_bytes(b"clip")
        converting.set()
        assert finish.wait(10)

    monkeypatch.setattr(song_slot_media, "_stage_video", slow)
    monkeypatch.setattr(ServerState, "editing_job", lambda _self, _id: busy[0])
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    url = f"/songs/{song.id}/slots/wide"
    body = {"path": str(clip(tmp_path))}
    with song_client(tmp_path) as client, ThreadPoolExecutor(1) as pool:

        def send(client: TestClient) -> Any:
            return client.put(url, headers=HEADERS, json=body)

        pending = pool.submit(send, client)
        try:
            assert converting.wait(5)
            assert client.get(f"/songs/{song.id}", headers=HEADERS).status_code == 200
            busy[0] = object()
        finally:
            finish.set()
        assert pending.result(5).status_code == 409
        converting.clear()
        assert send(client).status_code == 409 and not converting.is_set()
        assert client.delete(url, headers=HEADERS).status_code == 409
    assert lib.read(song.id).slot_media == {} and not stored(lib, song.id)


@pytest.mark.parametrize(
    "filename",
    [
        "../slot-third-0123456789abcdef.png",
        "slot-second-0123456789abcdef.png",
        "slot-third-0123456789abcdef.gif",
        "slot-third-0123456789abcdef.mp4",
        "song.json",
    ],
)
def test_wrong_records_are_refused(tmp_path: Path, filename: str) -> None:
    lib = make_library(tmp_path)
    song = put(lib, lib.create(_song(tmp_path)).id, "third", photo(tmp_path))
    record = lib.folder(song.id) / "song.json"
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)

    def broken(path: Path, change: dict[str, Any]) -> None:
        data = json.loads(path.read_text(encoding="utf-8"))
        data["slot_media"] = change
        path.write_text(json.dumps(data), encoding="utf-8")

    media = {"filename": filename, "original_name": "a.png", "kind": "image"}
    broken(target, {"third": {**media, "data": ""}})
    with pytest.raises(ValueError):
        project.read(target)
    broken(record, {"third": media})
    with pytest.raises(library.UnreadableSong):
        lib.read(song.id)


def test_the_project_file_carries_the_slot_files(tmp_path: Path, fake_clip: None) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    target = tmp_path / "곡.booth"
    plain = project.save(lib, song.id, target)
    data = json.loads(target.read_text(encoding="utf-8"))
    assert "slot_media" not in data and data["version"] == 1
    assert plain.project is not None
    assert digest_of(project.read(target).model_dump(mode="json")) == plain.project.saved_digest

    put(lib, song.id, "third", photo(tmp_path))
    put(lib, song.id, "wide", clip(tmp_path))
    assert project.state(lib, lib.read(song.id))["dirty"] is True
    saved = project.save(lib, song.id, target)
    assert project.state(lib, saved)["dirty"] is False
    data = json.loads(target.read_text(encoding="utf-8"))
    assert data["version"] == 3 and set(data["slot_media"]) == {"third", "wide"}

    # 다른 PC에서 여는 것처럼 작업 공간과의 연결을 끊는다.
    data["project_id"] = "f" * 32
    target.write_text(json.dumps(data), encoding="utf-8")
    opened = project.open_file(lib, target)
    assert opened.restored and opened.song_id != song.id
    restored = lib.read(opened.song_id)
    assert restored.slot_media == saved.slot_media
    for media in saved.slot_media.values():
        copy = lib.folder(restored.id) / media.filename
        assert copy.read_bytes() == (lib.folder(song.id) / media.filename).read_bytes()
    assert project.state(lib, restored)["dirty"] is False

    # 파일이 바뀌면 저장 안 된 상태가 되고, 저장한 것으로 되돌리면 남은 파일을 정리한다.
    put(lib, restored.id, "square", photo(tmp_path, "다른.png", b"other"))
    song_slot_media.delete(lib, restored.id, "third")
    assert project.state(lib, lib.read(restored.id))["dirty"] is True
    data["song"]["title"] = "다른 곳에서 고침"
    target.write_text(json.dumps(data), encoding="utf-8")
    project.open_file(lib, target, on_conflict="use_file")
    again = lib.read(restored.id)
    assert again.slot_media == saved.slot_media
    assert stored(lib, restored.id) == {media.filename for media in saved.slot_media.values()}


def test_a_failed_reopen_keeps_the_files_the_song_still_names(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    put(lib, song.id, "third", photo(tmp_path))
    target = tmp_path / "곡.booth"
    saved = project.save(lib, song.id, target)
    data = json.loads(target.read_text(encoding="utf-8"))
    del data["slot_media"]
    target.write_text(json.dumps(data), encoding="utf-8")

    def fail(_song: object) -> None:
        raise OSError("디스크 없음")

    with monkeypatch.context() as patch:
        patch.setattr(lib, "save", fail)
        with pytest.raises(OSError):
            project.open_file(lib, target)
    assert lib.read(song.id).slot_media == saved.slot_media
    assert stored(lib, song.id) == {saved.slot_media["third"].filename}
    project.open_file(lib, target)
    assert lib.read(song.id).slot_media == {} and not stored(lib, song.id)


def test_a_photo_the_project_cannot_hold_is_refused_at_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    source = photo(tmp_path)
    monkeypatch.setattr(song_slot_media, "MAX_IMAGE_BYTES", source.stat().st_size - 1)
    with pytest.raises(ValueError, match="32MB"):
        put(lib, song.id, "third", source)
    assert lib.read(song.id).slot_media == {} and not stored(lib, song.id)
    monkeypatch.setattr(song_slot_media, "MAX_IMAGE_BYTES", source.stat().st_size)
    put(lib, song.id, "third", source)


def test_a_file_too_large_for_the_project_is_refused(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    put(lib, song.id, "third", photo(tmp_path))
    monkeypatch.setattr("thebooth.project.file.MAX_BACKGROUND", 10)
    with pytest.raises(ValueError, match="칸에 넣은 파일이 너무 커서.*내 사진"):
        project.save(lib, song.id, tmp_path / "곡.booth")


def test_filled_slots_are_not_drawn() -> None:
    saved = PortraitSettings(layout="duo", wide_view="heat", third_view="spectrum")
    chosen = portrait_slots(saved, DUO, ("wide", "square", "third", "closeup"))
    assert (chosen.square, chosen.wide, chosen.third) == (None, None, None)
    assert (chosen.second, chosen.fourth, chosen.fifth) == ("graph", "wave", "score")
    assert not chosen.needs_levels


def test_the_phone_file_carries_only_the_files_it_shows(
    tmp_path: Path, fake_encoder: None, fake_clip: None, pictured: Pictured
) -> None:
    lib, song = pictured
    chosen = {
        "portrait": {
            "layout": "duo",
            "third_view": "wave",
            "third_source": "mr",
            "fifth_view": "off",
        }
    }
    before, plain, _ = _file(tmp_path, lib, song, background="image", **chosen)
    private = tmp_path / "찍은 곳.png"
    private.write_bytes(png((b"eXIf", tiff(">", 6)), (b"tEXt", SECRETS[2])))
    put(lib, song.id, "third", private)
    put(lib, song.id, "wide", clip(tmp_path))
    put(lib, song.id, "closeup", photo(tmp_path))
    put(lib, song.id, "sixth", photo(tmp_path))
    manifest, files, path = _file(tmp_path, lib, song, background="image", **chosen)
    assert manifest["version"] == before["version"] == 1
    upright = manifest["screen"]["portrait"]
    assert upright["media"] == {
        "wide": {"kind": "video", "file": "portrait-wide.mp4"},
        "third": {"kind": "image", "file": "portrait-third.png"},
        "closeup": {"kind": "image", "file": "portrait-closeup.png"},
    }
    assert DUO.split is not None and DUO.split.closeup is not None
    assert upright["layout"]["media"] == {
        "wide": list(DUO.wide),
        "third": list(DUO.split.small[0]),
        "closeup": list(DUO.split.closeup.box),
    }
    with zipfile.ZipFile(path) as bundle:
        for item in upright["media"].values():
            assert bundle.getinfo(item["file"]).compress_type == zipfile.ZIP_STORED
    assert files["portrait-wide.mp4"] == b"clip:video"
    assert_clean(files["portrait-third.png"])
    drawn = upright["visualizer"]
    assert (drawn["wide"], drawn["third"], drawn["square"]) == ("off", "off", "radar")
    # 셋째 칸만 반주 소리를 쟀다.
    assert set(json.loads(plain["portrait-visualizer.json"])["sound"]) == {"both", "mr"}
    assert set(json.loads(files["portrait-visualizer.json"])["sound"]) == {"both"}
    # 가로 화면은 그대로다.
    assert {k: v for k, v in manifest["screen"].items() if k != "portrait"} == {
        k: v for k, v in before["screen"].items() if k != "portrait"
    }

    # 단색 배경에는 둘째 그림 칸이 없다.
    manifest, files, _ = _file(tmp_path, lib, song, background="solid", **chosen)
    upright = manifest["screen"]["portrait"]
    assert set(upright["media"]) == set(upright["layout"]["media"]) == {"wide", "third"}
    assert upright["layout"]["media"]["third"] == list(DUO_PLAIN.split.small[0])  # type: ignore[union-attr]
    assert set(lib.read(song.id).slot_media) == {"third", "wide", "closeup", "sixth"}


@pytest.mark.parametrize("change", ["replaced", "removed", "touched"])
def test_the_export_stops_when_a_slot_file_changes(
    tmp_path: Path, fake_encoder: None, pictured: Pictured, change: str
) -> None:
    lib, song = pictured
    song = put(lib, song.id, "third", photo(tmp_path))
    settings = options(out(tmp_path), formats=["boothplay"], background="image")
    prepared = lib.prepare_export(song.id, settings)
    if change == "replaced":
        put(lib, song.id, "third", photo(tmp_path, "다른.png", b"other"))
    elif change == "removed":
        song_slot_media.delete(lib, song.id, "third")
    else:
        path = lib.folder(song.id) / song.slot_media["third"].filename
        path.write_bytes(path.read_bytes())
    message = SLOT_FILE_CHANGED if change == "touched" else SLOT_FILE_MISSING
    with pytest.raises(ValueError, match=message):
        lib.export(song.id, settings, prepared)


def test_the_video_ignores_the_slot_files(tmp_path: Path, pictured: Pictured) -> None:
    lib, song = pictured

    def exported(name: str) -> tuple[str, object]:
        target = tmp_path / name
        target.mkdir()
        settings = options(
            target, formats=["mp4"], background="image", layout="tall", square_view="radar"
        )
        prepared = lib.prepare_export(song.id, settings)
        result = lib.export(song.id, settings, prepared, Drawing(video_renderer=renderer))
        ass = result.variants[0]["paths"]["ass"].read_text(encoding="utf-8")
        return ass, (prepared.files, prepared.visualizer, prepared.layout, prepared.slot_files)

    before = exported("before")
    put(lib, song.id, "square", photo(tmp_path))
    assert exported("after") == before


def test_the_preview_places_the_files_and_draws_their_outlines(
    tmp_path: Path, pictured: Pictured
) -> None:
    lib, song = pictured
    url = f"/songs/{song.id}/preview/subtitles"
    with song_client(tmp_path) as client:

        def shown(**values: object) -> dict[str, Any]:
            body = {**SCREEN, "background": "image", "layout": "duo", **values}
            answer = client.post(url, headers=HEADERS, json=body)
            assert answer.status_code == 200, answer.text
            result: dict[str, Any] = answer.json()
            return result

        plain = shown()
        assert "media" not in plain["layout"]
        filled = shown(media_slots=["third", "closeup", "sixth"])
        assert set(filled["layout"]["media"]) == {"third", "closeup"}
        assert filled["areas"] == plain["areas"]
        off = shown(media_slots=["third", "closeup", "sixth"], outlines_off=["third"])
        assert off["ass"] == plain["ass"] != filled["ass"]
        # 가로 화면에는 넣지 않는다.
        flat = shown(layout="tall")
        assert shown(layout="tall", media_slots=["square"]) == flat


def _outlines(look: SubtitleLook) -> int:
    return sum(event.count("m ") for event in frame_events(look) if "&HC4A08E&" in event)


def test_a_filled_slot_gets_one_outline() -> None:
    base = SubtitleLook(layout=DUO, duration=10.0)
    filled = SubtitleLook(layout=DUO, duration=10.0, media_slots=("wide", "third", "closeup"))
    every = SubtitleLook(
        layout=DUO, duration=10.0, media_slots=("wide",), outlines_off=OUTLINE_AREAS
    )
    assert _outlines(filled) - _outlines(base) == (_outlines(base) // 3) * 2
    assert _outlines(every) == 0


def _facts(ffmpeg: Path, path: Path) -> str:
    seen = subprocess.run(
        [str(ffmpeg), "-hide_banner", "-i", str(path), "-map", "0:v", "-f", "null", "-"],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        check=True,
    )
    return seen.stderr.decode("utf-8", "replace")


def _converted(tmp_path: Path, ffmpeg: Path, *made_with: str, name: str) -> tuple[Path, str]:
    source = tmp_path / name
    run(ffmpeg, *made_with, str(source))
    lib = make_library(tmp_path)
    song = put(lib, lib.create(_song(tmp_path)).id, "square", source)
    path = lib.folder(song.id) / song.slot_media["square"].filename
    return path, _facts(ffmpeg, path)


def _length(facts: str) -> float:
    found = re.search(r"Duration: (\d+):(\d+):([\d.]+)", facts)
    assert found is not None
    return int(found[1]) * 3600 + int(found[2]) * 60 + float(found[3])


def test_a_long_noisy_phone_video_becomes_a_short_silent_clip(tmp_path: Path, ffmpeg: Path) -> None:
    flat = tmp_path / "flat.mp4"
    run(
        ffmpeg,
        *("-f", "lavfi", "-i", "testsrc2=s=640x362:r=50:d=70,noise=alls=70:allf=t"),
        *("-f", "lavfi", "-i", "sine=d=70", "-shortest"),
        *("-c:v", "libx264", "-preset", "ultrafast", "-crf", "20", "-c:a", "aac", str(flat)),
    )
    path, facts = _converted(
        tmp_path,
        ffmpeg,
        *("-display_rotation", "90", "-i", str(flat), "-c", "copy"),
        *("-metadata", "location=+37.5+127.0/", "-metadata", "title=SecretTrip"),
        name="phone.mov",
    )
    # 폰을 세워 찍은 영상은 돌린 모양으로 남고, 작은 영상은 키우지 않는다.
    assert "h264" in facts and "yuv420p" in facts and " 362x640" in facts
    assert "Audio:" not in facts and "SecretTrip" not in facts and "+37.5" not in facts
    assert "rotation" not in facts
    assert _length(facts) == pytest.approx(CLIP_SECONDS, abs=0.1)
    fps = re.search(r"([\d.]+) fps", facts)
    assert fps is not None and float(fps[1]) <= CLIP_FPS
    data = path.read_bytes()
    assert len(data) <= 20_000_000 and data.index(b"moov") < data.index(b"mdat")


@pytest.mark.parametrize(
    ("size", "expected"), [("1921x1081", "1278x720"), ("1080x1921", "720x1280"), ("333x201", "")]
)
def test_the_short_side_of_a_clip_is_at_most_720(
    tmp_path: Path, ffmpeg: Path, size: str, expected: str
) -> None:
    source = ("-f", "lavfi", "-i", f"testsrc2=s={size}:r=12:d=1", "-pix_fmt", "yuv444p")
    _, facts = _converted(tmp_path, ffmpeg, *source, "-c:v", "libx264", name="a.mkv")
    found = re.search(r"Video: h264.*?, (\d+)x(\d+)", facts)
    assert found is not None
    width, height = int(found[1]), int(found[2])
    wide, tall = (int(value) for value in size.split("x"))
    assert width % 2 == height % 2 == 0 and min(width, height) <= CLIP_SHORT_SIDE
    assert width / height == pytest.approx(wide / tall, rel=0.02)
    assert not expected or min(width, height) == 720
    assert "12 fps" in facts


def test_an_hdr_video_becomes_a_plain_one(tmp_path: Path, ffmpeg: Path) -> None:
    source = ("-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=1")
    colours = "setparams=color_trc=arib-std-b67:color_primaries=bt2020:colorspace=bt2020nc"
    _, facts = _converted(
        tmp_path,
        ffmpeg,
        *(*source, "-vf", f"format=yuv420p10le,{colours}", "-c:v", "libx265"),
        *("-x265-params", "log-level=error"),
        name="hdr.mov",
    )
    assert "yuv420p(tv, bt709" in facts and "arib" not in facts


def test_a_broken_video_is_refused(tmp_path: Path, ffmpeg: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    for name in ("a.mp4", "a.mov"):
        with pytest.raises(ValueError, match="영상"):
            put(lib, song.id, "wide", clip(tmp_path, name, b"not a video"))
    sound = tmp_path / "sound.mp4"
    run(ffmpeg, "-f", "lavfi", "-i", "sine=d=1", str(sound))
    with pytest.raises(ValueError, match="영상"):
        put(lib, song.id, "wide", sound)
    assert not stored(lib, song.id) and not list(lib.root.glob(".slot-*"))
    broken = clip(tmp_path, "깨진.png", png()[:60])
    with pytest.raises(ValueError, match="사진 파일"):
        put(lib, song.id, "wide", broken)
