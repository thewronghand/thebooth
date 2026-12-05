"""프로젝트 파일(.booth) 저장·열기와 음원 없는 작업 공간."""

import json
from pathlib import Path
from typing import Any

import pytest

from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS
from tests.test_song_library import lyric_file, make_library, make_song, song_client
from thebooth import library, project, recent


def test_empty_workspace_then_add_source(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(None)
    assert song.source is None and song.title == library.UNTITLED
    assert song.project is not None and library.PROJECT_ID_RE.fullmatch(song.project.id)
    assert lib.status(song) == {"separation": "none", "notes": "none", "alignment": "none"}
    detail = lib.detail(song)
    assert detail["source"] is None and detail["preview_video"] is None
    assert [item["id"] for item in lib.list()] == [song.id]
    with pytest.raises(library.NoSource, match="음원을 먼저"):
        lib.prepare_make(song.id)

    source = _song(tmp_path).rename(tmp_path / "My Song.wav")
    song = lib.set_source(song.id, source)
    assert song.title == "My Song"
    assert song.source is not None and song.source.origin_path == str(source)
    assert (lib.folder(song.id) / "source.wav").read_bytes() == source.read_bytes()


def test_replace_source_clears_results_but_keeps_lyrics(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "제목")
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    folder = lib.folder(song.id)
    assert (folder / "stems").is_dir()

    replacement = _song_copy(tmp_path, "다른 곡.wav")
    song = lib.set_source(song.id, replacement)
    assert song.title == "제목"  # 사용자가 정한 제목은 그대로
    assert song.results == library.ResultKeys(separation=None, notes=None, alignment=None)
    assert not (folder / "stems").exists() and not (folder / "notes.json").exists()
    assert (folder / "lyrics" / "lyrics.txt").is_file() and song.has_lyrics


def _song_copy(tmp_path: Path, name: str) -> Path:
    folder = tmp_path / "copies"
    folder.mkdir(exist_ok=True)
    return _song(folder).rename(folder / name)


def test_set_source_guard_blocks_swap(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(None)

    def busy() -> None:
        raise ValueError("작업 중")

    with pytest.raises(ValueError, match="작업 중"):
        lib.set_source(song.id, _song(tmp_path), guard=busy)
    assert lib.read(song.id).source is None
    assert not [p for p in lib.folder(song.id).iterdir() if p.name.startswith(".source-")]


def test_save_marks_clean_and_edits_mark_dirty(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    assert project.state(lib, song)["dirty"] is True
    target = tmp_path / "곡.booth"
    song = project.save(lib, song.id, target)
    assert project.state(lib, song) == {"id": song.project.id, "path": str(target), "dirty": False}
    data = json.loads(target.read_text(encoding="utf-8"))
    assert data["format"] == "thebooth-project" and data["version"] == 1
    assert data["source"]["path"] == str(tmp_path / "song.wav")
    assert "id" not in data["song"] and "source" not in data["song"]

    song = lib.update(song.id, title="바뀐 제목")
    assert project.state(lib, song)["dirty"] is True
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    song = project.save(lib, song.id, target)
    assert project.state(lib, song)["dirty"] is False
    assert json.loads(target.read_text(encoding="utf-8"))["files"]["lyrics/lyrics.txt"]


def test_save_rejects_bad_paths(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(None)
    with pytest.raises(ValueError, match="확장자"):
        project.save(lib, song.id, tmp_path / "a.json")
    with pytest.raises(ValueError, match="폴더"):
        project.save(lib, song.id, tmp_path / "없는 폴더" / "a.booth")


def test_save_as_creates_new_project(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(None)
    first = project.save(lib, song.id, tmp_path / "a.booth")
    second = project.save(lib, song.id, tmp_path / "b.booth")
    assert first.project and second.project and first.project.id != second.project.id
    assert project.read(tmp_path / "a.booth").project_id == first.project.id


def test_open_reuses_workspace_and_reports_recovery(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)
    result = project.open_file(lib, target)
    assert result.song_id == song.id and not result.recovered and not result.restored

    lib.update(song.id, title="저장 안 한 제목")
    result = project.open_file(lib, target)
    assert result.song_id == song.id and result.recovered
    assert lib.read(song.id).title == "저장 안 한 제목"


def test_open_restores_workspace_and_reuses_stems(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    sep = FakeSeparator()
    make_song(lib, song.id, sep, FakePitch(), FakeAligner())
    background = tmp_path / "bg.png"
    background.write_bytes(_png())
    lib.set_background(song.id, background)
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)
    # 다른 PC로 옮긴 것처럼 이 파일과 작업 공간을 끊는다
    copy_path = tmp_path / "사본.booth"
    data = json.loads(target.read_text(encoding="utf-8"))
    data["project_id"] = "f" * 32
    copy_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")

    result = project.open_file(lib, copy_path)
    assert result.restored and result.song_id != song.id
    restored = lib.read(result.song_id)
    assert restored.title == "곡" and restored.has_lyrics
    assert restored.background is not None
    folder = lib.folder(restored.id)
    assert (folder / restored.background.filename).read_bytes() == _png()
    # 같은 원곡·같은 설정이라 분리·음표·정렬이 그대로 준비됨
    assert lib.status(restored) == {"separation": "ready", "notes": "ready", "alignment": "ready"}
    assert project.state(lib, restored)["dirty"] is False


def test_open_missing_source_then_relink(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    source = _song_copy(tmp_path, "원곡.wav")
    song = lib.create(source)
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)
    data = json.loads(target.read_text(encoding="utf-8"))
    data["project_id"] = "e" * 32
    target.write_text(json.dumps(data), encoding="utf-8")
    moved = tmp_path / "moved"
    moved.mkdir()
    source = source.rename(moved / "이름 바꿈.wav")

    with pytest.raises(project.SourceMissing) as caught:
        project.open_file(lib, target)
    assert caught.value.ref.original_name == "원곡.wav"
    wrong = tmp_path / "wrong.wav"
    wrong.write_bytes(b"RIFF")
    with pytest.raises(ValueError, match="다른 파일"):
        project.open_file(lib, target, relink=wrong)
    result = project.open_file(lib, target, relink=source)
    song = lib.read(result.song_id)
    assert song.source is not None and song.source.origin_path == str(source)
    # 원곡 위치가 바뀌었으니 저장해야 파일에 반영된다
    assert project.state(lib, song)["dirty"] is True


def test_open_rejects_newer_and_invalid_files(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    path = tmp_path / "a.booth"
    path.write_text(json.dumps({"format": "thebooth-project", "version": 99}), encoding="utf-8")
    with pytest.raises(ValueError, match="새로운 버전"):
        project.open_file(lib, path)
    path.write_text("{}", encoding="utf-8")
    with pytest.raises(ValueError, match="올바른 프로젝트"):
        project.open_file(lib, path)
    path.write_text("not json", encoding="utf-8")
    with pytest.raises(ValueError, match="읽을 수 없"):
        project.open_file(lib, path)


def test_export_legacy_song(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "옛 곡")
    folder = lib.folder(song.id)
    raw = json.loads((folder / "song.json").read_text(encoding="utf-8"))
    raw.pop("project")
    raw["source"].pop("origin_path")
    (folder / "song.json").write_text(json.dumps(raw), encoding="utf-8")
    assert lib.read(song.id).project is None

    out = tmp_path / "out"
    out.mkdir()
    path = project.export_legacy(lib, song.id, out)
    assert path == out / "옛 곡.booth"
    assert (out / "옛 곡 원곡.wav").read_bytes() == (folder / "source.wav").read_bytes()
    assert project.read(path).source.path == str(out / "옛 곡 원곡.wav")
    assert project.state(lib, lib.read(song.id))["dirty"] is False
    assert project.export_legacy(lib, song.id, out) == out / "옛 곡 (2).booth"


def test_recent_list(tmp_path: Path) -> None:
    store = tmp_path / "recent.json"
    recent.touch(store, tmp_path / "a.booth", "A", None)
    recent.touch(store, tmp_path / "b.booth", "B", "가수")
    recent.touch(store, tmp_path / "a.booth", "A2", None)
    items = recent.entries(store)
    assert [item["title"] for item in items] == ["A2", "B"]
    assert items[0]["exists"] is False
    recent.remove(store, str(tmp_path / "b.booth"))
    assert [item["title"] for item in recent.load(store)] == ["A2"]


def test_server_project_flow(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        created = client.post("/songs", headers=HEADERS, json={}).json()
        assert created["source"] is None and created["project_state"]["dirty"] is True
        song_id = created["id"]
        assert client.get(f"/songs/{song_id}/waveform", headers=HEADERS).status_code in (400, 404)

        response = client.put(
            f"/songs/{song_id}/source", headers=HEADERS, json={"path": str(_song(tmp_path))}
        )
        assert response.status_code == 200 and response.json()["source"]["filename"] == "source.wav"

        target = tmp_path / "곡.booth"
        saved = client.post(
            "/projects/save", headers=HEADERS, json={"song_id": song_id, "path": str(target)}
        ).json()
        assert saved["project_state"] == {
            "id": saved["project"]["id"],
            "path": str(target),
            "dirty": False,
        }
        opened = client.post("/projects/open", headers=HEADERS, json={"path": str(target)}).json()
        assert opened["song"]["id"] == song_id and opened["recovered"] is False
        recent_items: list[dict[str, Any]] = client.get("/projects/recent", headers=HEADERS).json()
        assert recent_items[0]["path"] == str(target) and recent_items[0]["exists"]

        missing = client.post(
            "/projects/open", headers=HEADERS, json={"path": str(tmp_path / "없음.booth")}
        )
        assert missing.status_code == 400
        assert client.get("/projects/legacy", headers=HEADERS).json() == []


def test_server_open_reports_missing_source(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        source = _song_copy(tmp_path, "원곡.wav")
        song_id = client.post("/songs", headers=HEADERS, json={"source_path": str(source)}).json()[
            "id"
        ]
        target = tmp_path / "곡.booth"
        client.post(
            "/projects/save", headers=HEADERS, json={"song_id": song_id, "path": str(target)}
        )
        data = json.loads(target.read_text(encoding="utf-8"))
        data["project_id"] = "d" * 32
        target.write_text(json.dumps(data), encoding="utf-8")
        source.unlink()
        response = client.post("/projects/open", headers=HEADERS, json={"path": str(target)})
        assert response.status_code == 409
        body = response.json()
        assert body["code"] == "source_missing" and body["source"]["original_name"] == "원곡.wav"


def _png() -> bytes:
    import base64

    return base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
    )
