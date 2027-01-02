"""프로젝트 파일(.booth) 저장·열기와 음원 없는 작업 공간."""

import json
import os
import shutil
import threading
import time
from pathlib import Path
from typing import Any

import pytest

from tests.test_guide_pipeline import FakePitch
from tests.test_lyrics_pipeline import FakeAligner
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import lyric_file, make_library, make_song, song_client
from thebooth import library, project, recent
from thebooth.project import legacy, workspace
from thebooth.project.file import build_payload, digest_of
from thebooth.song import PROJECT_ID_RE, UNTITLED, NoSource, ResultKeys
from thebooth.timing_batch import TimingUpdate


def test_empty_workspace_then_add_source(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(None)
    assert song.source is None and song.title == UNTITLED
    assert song.make_settings.lyrics_lang == "ko"
    assert song.project is not None and PROJECT_ID_RE.fullmatch(song.project.id)
    assert lib.status(song) == {"separation": "none", "notes": "none", "alignment": "none"}
    detail = lib.detail(song)
    assert detail["source"] is None and detail["preview_video"] is None
    assert [item["id"] for item in lib.list()] == [song.id]
    with pytest.raises(NoSource, match="음원을 먼저"):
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
    assert song.results == ResultKeys(separation=None, notes=None, alignment=None)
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
    assert song.project is not None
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


def test_saving_the_same_lyrics_and_timing_again_stays_clean(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    text = "星ほしが\n호시가\n\n空そらへ\n소라에"
    lib.save_editor(song.id, text, "ja", [[2], [2]], ruby=True)
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    updates: list[TimingUpdate] = [
        {
            "index": row["index"],
            "span": [row["show"], row["hide"]],
            "chars": [[char["start"], char["end"]] for char in row["chars"]],
        }
        for row in lib.timing_blocks(song.id)
    ]
    lib.save_timing_blocks(song.id, updates)
    timing_path = lib.folder(song.id) / "char_timing.json"
    saved = timing_path.read_text(encoding="utf-8")
    assert '"span"' in saved and '"chars"' in saved
    song = project.save(lib, song.id, tmp_path / "곡.booth")

    lib.save_editor(song.id, text, "ja", [[2], [2]], ruby=True)
    assert timing_path.read_text(encoding="utf-8") == saved
    assert project.state(lib, lib.read(song.id))["dirty"] is False
    lib.save_timing_blocks(song.id, updates[:1])
    assert timing_path.read_text(encoding="utf-8") == saved
    assert project.state(lib, lib.read(song.id))["dirty"] is False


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
    source = project.read(path).source
    assert source is not None and source.path == str(out / "옛 곡 원곡.wav")
    assert project.state(lib, lib.read(song.id))["dirty"] is False
    # 이미 프로젝트 파일에 연결된 곡은 다시 꺼내지 않는다(새 링크로 기존 .booth와 갈라지지 않게).
    before = sorted(item.name for item in out.iterdir())
    linked = lib.read(song.id).project
    with pytest.raises(ValueError, match="이미 프로젝트 파일로 옮긴 곡"):
        project.export_legacy(lib, song.id, out)
    assert sorted(item.name for item in out.iterdir()) == before
    assert lib.read(song.id).project == linked


def _legacy_song(tmp_path: Path) -> str:
    """프로젝트 링크·원곡 위치가 없는 예전 보관함 곡을 만든다."""
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "옛 곡")
    folder = lib.folder(song.id)
    raw = json.loads((folder / "song.json").read_text(encoding="utf-8"))
    raw.pop("project")
    raw["source"].pop("origin_path")
    (folder / "song.json").write_text(json.dumps(raw), encoding="utf-8")
    return song.id


def _assert_still_legacy(client: Any, tmp_path: Path, song_id: str, out: Path) -> None:
    legacy = client.get("/projects/legacy", headers=HEADERS).json()
    assert [item["id"] for item in legacy] == [song_id]
    song = make_library(tmp_path).read(song_id)
    assert song.project is None
    assert song.source is not None and song.source.origin_path is None
    assert sorted(path.name for path in out.iterdir()) == []


def _migrate(client: Any, song_id: str, out: Path) -> Any:
    return client.post(
        "/projects/migrate", headers=HEADERS, json={"song_id": song_id, "directory": str(out)}
    )


def test_legacy_list_response_shape(tmp_path: Path) -> None:
    """렌더러 LegacySong 타입(job: null, unreadable: false, artist 키)과 실제 응답을 맞춘다."""
    song_id = _legacy_song(tmp_path)
    with song_client(tmp_path) as client:
        [item] = client.get("/projects/legacy", headers=HEADERS).json()
    assert item["id"] == song_id
    assert "job" in item and item["job"] is None
    assert "artist" in item
    assert item["unreadable"] is False
    assert item["project"] is None


def test_migrate_copy_failure_keeps_legacy(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    song_id = _legacy_song(tmp_path)
    out = tmp_path / "out"
    out.mkdir()

    def broken(source: Any, target: Any, *_args: Any) -> None:
        target.write(b"partial")
        raise OSError("복사 실패")

    with song_client(tmp_path) as client:
        monkeypatch.setattr(shutil, "copyfileobj", broken)
        assert _migrate(client, song_id, out).status_code == 400
        _assert_still_legacy(client, tmp_path, song_id, out)
        monkeypatch.undo()
        # 다시 옮기면 번호 없는 이름으로 들어간다(고아 사본이 없다).
        response = _migrate(client, song_id, out)
        assert response.status_code == 200 and response.json()["path"] == str(out / "옛 곡.booth")
        assert sorted(path.name for path in out.iterdir()) == ["옛 곡 원곡.wav", "옛 곡.booth"]
        assert client.get("/projects/legacy", headers=HEADERS).json() == []


def test_migrate_changed_source_keeps_legacy(tmp_path: Path) -> None:
    song_id = _legacy_song(tmp_path)
    out = tmp_path / "out"
    out.mkdir()
    lib = make_library(tmp_path)
    (lib.folder(song_id) / "source.wav").write_bytes(b"changed")
    with song_client(tmp_path) as client:
        response = _migrate(client, song_id, out)
        assert response.status_code == 400 and "변경" in response.json()["error"]
        _assert_still_legacy(client, tmp_path, song_id, out)


@pytest.mark.skipif(os.name == "nt" or os.geteuid() == 0, reason="POSIX 권한 검사")
def test_migrate_without_permission_keeps_legacy(tmp_path: Path) -> None:
    song_id = _legacy_song(tmp_path)
    out = tmp_path / "out"
    out.mkdir()
    out.chmod(0o555)
    try:
        with song_client(tmp_path) as client:
            assert _migrate(client, song_id, out).status_code == 400
            _assert_still_legacy(client, tmp_path, song_id, out)
    finally:
        out.chmod(0o755)


def test_migrate_save_failure_keeps_legacy(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    song_id = _legacy_song(tmp_path)
    out = tmp_path / "out"
    out.mkdir()
    original = library.Library.save

    def broken(self: library.Library, song: library.Song) -> None:
        # .booth를 쓴 뒤 곡 기록에 저장 위치를 남기는 마지막 단계에서 실패한다.
        if song.project is not None and song.project.path is not None:
            raise OSError("기록 실패")
        original(self, song)

    with song_client(tmp_path) as client:
        monkeypatch.setattr(library.Library, "save", broken)
        assert _migrate(client, song_id, out).status_code == 400
        monkeypatch.undo()
        _assert_still_legacy(client, tmp_path, song_id, out)


def test_migrate_booth_write_failure_keeps_existing_files(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    song_id = _legacy_song(tmp_path)
    out = tmp_path / "out"
    out.mkdir()
    (out / "다른 파일.txt").write_text("그대로", encoding="utf-8")

    def broken(path: Path, value: str) -> None:
        raise OSError("쓰기 실패")

    with song_client(tmp_path) as client:
        monkeypatch.setattr(legacy, "write_text", broken)
        assert _migrate(client, song_id, out).status_code == 400
        monkeypatch.undo()
        assert sorted(path.name for path in out.iterdir()) == ["다른 파일.txt"]
        assert (out / "다른 파일.txt").read_text(encoding="utf-8") == "그대로"
        (out / "다른 파일.txt").unlink()
        _assert_still_legacy(client, tmp_path, song_id, out)


def test_migrate_rejects_linked_song(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # 처음부터 연결된 곡(새로 만들어 저장한 곡)은 옮기기 대상이 아니다.
    lib = make_library(tmp_path)
    linked = lib.create(_song(tmp_path), "연결된 곡")
    booth = tmp_path / "연결된 곡.booth"
    project.save(lib, linked.id, booth)
    saved = lib.read(linked.id).project
    out = tmp_path / "out"
    out.mkdir()
    copies: list[Any] = []
    original = shutil.copyfileobj
    with song_client(tmp_path) as client:
        # 처음 읽을 때 바로 거부해 원곡 복사도 하지 않는다.
        monkeypatch.setattr(shutil, "copyfileobj", lambda *args: copies.append(args))
        response = _migrate(client, linked.id, out)
        monkeypatch.undo()
        assert response.status_code == 400
        assert response.json()["error"] == "이미 프로젝트 파일로 옮긴 곡입니다."
        assert copies == []
        assert sorted(path.name for path in out.iterdir()) == []
        assert make_library(tmp_path).read(linked.id).project == saved

        # 원곡을 복사하는 사이 편집기 저장 등으로 연결되면 마지막 재확인에서 거부하고 사본을 지운다.
        song_id = _legacy_song(tmp_path)

        def copy_then_link(source: Any, target: Any, *args: Any) -> Any:
            result = original(source, target, *args)
            project.save(make_library(tmp_path), song_id, tmp_path / "편집기 저장.booth")
            return result

        monkeypatch.setattr(shutil, "copyfileobj", copy_then_link)
        response = _migrate(client, song_id, out)
        monkeypatch.undo()
        assert response.status_code == 400
        assert response.json()["error"] == "이미 프로젝트 파일로 옮긴 곡입니다."
        assert sorted(path.name for path in out.iterdir()) == []
        link = make_library(tmp_path).read(song_id).project
        assert link is not None and link.path == str(tmp_path / "편집기 저장.booth")


def test_migrate_succeeds_even_if_recent_bookkeeping_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    song_id = _legacy_song(tmp_path)
    out = tmp_path / "out"
    out.mkdir()

    def broken(*args: Any, **kwargs: Any) -> None:
        raise RuntimeError("최근 목록 실패")

    monkeypatch.setattr(recent, "touch", broken)
    with song_client(tmp_path) as client:
        response = _migrate(client, song_id, out)
        assert response.status_code == 200
        assert response.json() == {"path": str(out / "옛 곡.booth")}
        assert client.get("/projects/legacy", headers=HEADERS).json() == []


@pytest.mark.parametrize("stage", ["payload", "write"])
def test_save_failure_keeps_legacy_song(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, stage: str
) -> None:
    song_id = _legacy_song(tmp_path)
    target = tmp_path / "저장.booth"

    def broken_payload(*args: Any, **kwargs: Any) -> Any:
        raise ValueError("프로젝트에 담기에는 너무 큰 파일입니다: notes.json")

    def broken_write(path: Path, value: str) -> None:
        raise OSError("쓰기 실패")

    with song_client(tmp_path) as client:
        if stage == "payload":
            monkeypatch.setattr(workspace, "build_payload", broken_payload)
        else:
            monkeypatch.setattr(workspace, "write_text", broken_write)
        response = client.post(
            "/projects/save", headers=HEADERS, json={"song_id": song_id, "path": str(target)}
        )
        monkeypatch.undo()
        assert response.status_code == 400
        assert not target.exists()
        legacy = client.get("/projects/legacy", headers=HEADERS).json()
        assert [item["id"] for item in legacy] == [song_id]
        assert make_library(tmp_path).read(song_id).project is None


def test_save_failure_keeps_existing_link(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    first = tmp_path / "곡.booth"
    project.save(lib, song.id, first)
    linked = lib.read(song.id).project

    def broken_write(path: Path, value: str) -> None:
        raise OSError("쓰기 실패")

    monkeypatch.setattr(workspace, "write_text", broken_write)
    for path in (first, tmp_path / "다른 이름.booth"):
        with pytest.raises(OSError):
            project.save(lib, song.id, path)
        assert lib.read(song.id).project == linked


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


def _edit_file(path: Path, **changes: Any) -> None:
    """다른 곳에서 고친 것처럼 프로젝트 파일 내용을 바꾼다."""
    data = json.loads(path.read_text(encoding="utf-8"))
    data.update(changes)
    if "title" in changes:
        data["song"]["title"] = changes["title"]
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def test_reopen_does_not_overwrite_unsaved_workspace(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "원래 제목")
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)
    lib.update(song.id, title="저장 안 한 제목")
    _edit_file(target, title="파일에서 고친 제목")

    with pytest.raises(project.WorkspaceDirty) as caught:
        project.open_file(lib, target)
    assert caught.value.song_id == song.id and not caught.value.other_source
    assert lib.read(song.id).title == "저장 안 한 제목"

    result = project.open_file(lib, target, on_conflict="keep_workspace")
    assert result.song_id == song.id and result.recovered and not result.restored
    kept = lib.read(song.id)
    assert kept.title == "저장 안 한 제목"
    assert project.state(lib, kept)["dirty"] is True
    # 다시 열어도 작업 공간은 그대로
    again = project.open_file(lib, target)
    assert again.recovered and lib.read(song.id).title == "저장 안 한 제목"


def test_reopen_conflict_use_file_overwrites(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "원래 제목")
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)
    lib.update(song.id, title="저장 안 한 제목")
    _edit_file(target, title="파일에서 고친 제목")

    result = project.open_file(lib, target, on_conflict="use_file")
    assert result.song_id == song.id and result.restored
    used = lib.read(song.id)
    assert used.title == "파일에서 고친 제목"
    assert project.state(lib, used)["dirty"] is False


def test_reopen_clean_workspace_takes_newer_file(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "원래 제목")
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)
    _edit_file(target, title="파일에서 고친 제목")
    result = project.open_file(lib, target)
    assert result.song_id == song.id and result.restored
    assert lib.read(song.id).title == "파일에서 고친 제목"


def test_reopen_same_content_is_not_conflict(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "원래 제목")
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)
    lib.update(song.id, title="같은 제목")
    _edit_file(target, title="같은 제목")
    result = project.open_file(lib, target)
    assert result.song_id == song.id and not result.recovered and not result.restored
    assert project.state(lib, lib.read(song.id))["dirty"] is False


def _saved_with_style(tmp_path: Path, style: str) -> tuple[library.Library, library.Song, Path]:
    """그림체를 곡마다 저장하던 버전이 저장한 곡과 프로젝트 파일."""
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    song.export_defaults = library.ExportSettings(
        formats=["mp3"], variants=[library.Variant(key=0)], output_dir=tmp_path
    )
    lib.save(song)
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)
    payload = json.loads(target.read_text(encoding="utf-8"))
    payload["song"]["export_defaults"]["visualizer_style"] = style
    target.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    record = lib.folder(song.id) / "song.json"
    stored = json.loads(record.read_text(encoding="utf-8"))
    stored["export_defaults"]["visualizer_style"] = style
    stored["project"]["saved_digest"] = digest_of(payload)
    record.write_text(json.dumps(stored), encoding="utf-8")
    return lib, lib.read(song.id), target


@pytest.mark.parametrize("style", ["smooth", "dots"])
def test_project_that_kept_a_visualizer_style_is_still_saved(tmp_path: Path, style: str) -> None:
    lib, song, target = _saved_with_style(tmp_path, style)
    assert project.state(lib, song)["dirty"] is False
    opened = lib.read(project.open_file(lib, target).song_id)
    assert opened.id == song.id and project.state(lib, opened)["dirty"] is False
    assert isinstance(opened.export_defaults, library.ExportSettings)
    project.save(lib, song.id, target)
    assert "visualizer_style" not in target.read_text(encoding="utf-8")

    edited = lib.read(song.id)
    edited.title = "고친 제목"
    lib.save(edited)
    assert project.state(lib, lib.read(song.id))["dirty"] is True


def test_project_that_kept_a_visualizer_style_takes_a_newer_file(tmp_path: Path) -> None:
    lib, song, target = _saved_with_style(tmp_path, "dots")
    _edit_file(target, title="다른 곳에서 고친 제목")
    assert project.open_file(lib, target).restored
    assert lib.read(song.id).title == "다른 곳에서 고친 제목"


def test_project_that_kept_a_visualizer_style_guards_unsaved_edits(tmp_path: Path) -> None:
    lib, song, target = _saved_with_style(tmp_path, "dots")
    song.title = "저장하지 않은 제목"
    lib.save(song)
    assert project.state(lib, lib.read(song.id))["dirty"] is True
    _edit_file(target, title="다른 곳에서 고친 제목")
    with pytest.raises(project.WorkspaceDirty):
        project.open_file(lib, target)


def test_project_that_kept_a_visualizer_style_reopens_with_unsaved_edits(tmp_path: Path) -> None:
    lib, song, target = _saved_with_style(tmp_path, "dots")
    song.title = "저장하지 않은 제목"
    lib.save(song)
    result = project.open_file(lib, target)
    assert result.song_id == song.id and result.recovered
    assert lib.read(song.id).title == "저장하지 않은 제목"


def test_reopen_after_relink_keeps_unsaved_edits(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    source = _song_copy(tmp_path, "원곡.wav")
    song = lib.create(source, "곡")
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)
    _edit_file(target, project_id="c" * 32)
    moved = tmp_path / "moved"
    moved.mkdir()
    source = source.rename(moved / "원곡.wav")
    restored = project.open_file(lib, target, relink=source)
    # 원곡 위치만 달라졌으면 저장 기준은 파일 내용
    link = lib.read(restored.song_id).project
    assert link is not None and link.saved_digest is not None

    lib.update(restored.song_id, title="저장 안 한 제목")
    result = project.open_file(lib, target)
    assert result.song_id == restored.song_id and result.recovered
    assert lib.read(restored.song_id).title == "저장 안 한 제목"


def test_other_source_workspace_stays_linked_when_restore_fails(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path))
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)
    data = json.loads(target.read_text(encoding="utf-8"))
    project_id = data["project_id"]
    _edit_file(
        target,
        source={**data["source"], "sha256": "a" * 64, "path": str(tmp_path / "없음.wav")},
    )
    # 옆 경로의 같은 크기 파일을 찾지만 해시가 달라 복원에 실패한다
    with pytest.raises(ValueError, match="다른 파일"):
        project.open_file(lib, target)
    link = lib.read(song.id).project
    assert link is not None and link.id == project_id


def _other_source_conflict(tmp_path: Path) -> tuple[library.Library, str, Path, str]:
    """작업 공간에 저장 안 한 변경이 있는데, 파일은 다른 곳에서 원곡을 바꿔 저장된 상태."""
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "원래 제목")
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)
    lib.update(song.id, title="저장 안 한 제목")
    other = _song_copy(tmp_path, "다른 원곡.wav")
    with other.open("ab") as handle:
        handle.write(b"\0" * 16)
    scratch = tmp_path / "임시.booth"
    project.save(lib, lib.create(other).id, scratch)
    changed = json.loads(scratch.read_text(encoding="utf-8"))
    project_id = json.loads(target.read_text(encoding="utf-8"))["project_id"]
    _edit_file(target, source=changed["source"])
    return lib, song.id, target, project_id


@pytest.mark.parametrize("choice", [None, "keep_workspace", "use_file"])
def test_reopen_other_source_does_not_drop_unsaved_workspace(
    tmp_path: Path, choice: project.OnConflict | None
) -> None:
    lib, song_id, target, project_id = _other_source_conflict(tmp_path)
    if choice is None:
        with pytest.raises(project.WorkspaceDirty) as caught:
            project.open_file(lib, target)
        assert caught.value.song_id == song_id and caught.value.other_source
        link = lib.read(song_id).project
        assert link is not None and link.id == project_id
    elif choice == "keep_workspace":
        kept = project.open_file(lib, target, on_conflict=choice)
        assert kept.song_id == song_id and kept.recovered
        assert lib.read(song_id).title == "저장 안 한 제목"
    else:
        used = project.open_file(lib, target, on_conflict=choice)
        assert used.restored and used.song_id != song_id
        restored = lib.read(used.song_id).source
        file_source = json.loads(target.read_text(encoding="utf-8"))["source"]
        assert restored is not None and restored.sha256 == file_source["sha256"]
        old = lib.read(song_id)
        assert old.title == "저장 안 한 제목"  # 작업 공간 파일은 지우지 않는다
        assert old.project is not None and old.project.id != project_id


def test_open_guard_blocks_overwrite(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "원래 제목")
    target = tmp_path / "곡.booth"
    project.save(lib, song.id, target)
    _edit_file(target, title="파일에서 고친 제목")
    seen: list[str] = []

    def busy(song_id: str) -> None:
        seen.append(song_id)
        raise ValueError("작업 중")

    with pytest.raises(ValueError, match="작업 중"):
        project.open_file(lib, target, guard=busy)
    assert seen == [song.id] and lib.read(song.id).title == "원래 제목"


def test_state_digest_is_cached_and_tracks_changes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    background = tmp_path / "bg.png"
    background.write_bytes(_png())
    song = lib.set_background(song.id, background)
    song = project.save(lib, song.id, tmp_path / "곡.booth")
    calls: list[str] = []
    real = build_payload

    def counted(*args: Any, **kwargs: Any) -> dict[str, Any]:
        calls.append("payload")
        return real(*args, **kwargs)

    monkeypatch.setattr(workspace, "build_payload", counted)
    assert project.state(lib, song)["dirty"] is False
    assert len(calls) == 1
    calls.clear()
    # 그대로면 다시 읽지 않는다
    assert project.state(lib, lib.read(song.id))["dirty"] is False
    assert calls == []

    # 가사 파일이 바뀌면 다시 계산해 저장 안 된 상태가 된다
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    assert project.state(lib, lib.read(song.id))["dirty"] is True
    assert calls == ["payload"]

    # 배경 바이트가 바뀌어도(sha로 비교) 저장 안 된 상태가 된다
    song = project.save(lib, song.id, tmp_path / "곡.booth")
    assert project.state(lib, song)["dirty"] is False
    assert song.background is not None
    image = lib.folder(song.id) / song.background.filename
    image.write_bytes(_png() + b"\0")
    assert project.state(lib, lib.read(song.id))["dirty"] is True


def test_saved_file_digest_matches_workspace_digest(tmp_path: Path) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "곡")
    background = tmp_path / "bg.png"
    background.write_bytes(_png())
    lib.set_background(song.id, background)
    target = tmp_path / "곡.booth"
    song = project.save(lib, song.id, target)
    assert song.project is not None
    file_digest = digest_of(project.read(target).model_dump(mode="json"))
    assert file_digest == song.project.saved_digest == workspace.workspace_digests(lib, song)[0]


def test_set_source_cleanup_failure_keeps_record(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    lib = make_library(tmp_path)
    song = lib.create(_song(tmp_path), "제목")
    lib.set_lyrics(song.id, lyric_file(tmp_path), None, "ja")
    make_song(lib, song.id, FakeSeparator(), FakePitch(), FakeAligner())
    folder = lib.folder(song.id)
    real = shutil.rmtree

    def failing(path: Any, *args: Any, **kwargs: Any) -> None:
        if Path(path) == folder / "stems":
            raise OSError("사용 중")
        real(path, *args, **kwargs)

    monkeypatch.setattr(shutil, "rmtree", failing)
    replacement = _song_copy(tmp_path, "다른 곡.wav")
    song = lib.set_source(song.id, replacement)
    current = lib.read(song.id)
    assert current.source is not None and current.source.origin_path == str(replacement)
    assert current.results == ResultKeys(separation=None, notes=None, alignment=None)
    assert (folder / "source.wav").read_bytes() == replacement.read_bytes()
    assert (folder / "stems").is_dir()  # 정리 실패로 남음
    assert not (folder / "notes.json").exists() and not (folder / "alignment.json").exists()
    assert lib.status(current) == {"separation": "none", "notes": "none", "alignment": "none"}


def test_sweep_source_temp(tmp_path: Path) -> None:
    root = tmp_path / "songs"
    song = root / "20261113-abcdef"
    old, new = song / ".source-old", song / ".source-new"
    for path in (old, new):
        path.mkdir(parents=True)
    audio_temp = song / ".source-audio-x.wav"
    audio_temp.write_bytes(b"x")
    now = time.time()
    for path in (old, audio_temp):
        os.utime(path, (now - 3600, now - 3600))
    assert library.sweep_source_temp(root, 600, now=now) == 1
    assert not old.exists() and new.exists() and audio_temp.exists()

    os.utime(new, (now - 3600, now - 3600))
    with song_client(tmp_path):
        pass
    assert not new.exists()


def test_server_recent_failure_does_not_fail_save_or_open(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(*args: Any, **kwargs: Any) -> None:
        raise OSError("디스크 가득")

    monkeypatch.setattr(recent, "touch", broken)
    with song_client(tmp_path) as client:
        song_id = client.post("/songs", headers=HEADERS, json={}).json()["id"]
        target = tmp_path / "곡.booth"
        saved = client.post(
            "/projects/save", headers=HEADERS, json={"song_id": song_id, "path": str(target)}
        )
        assert saved.status_code == 200 and target.is_file()
        opened = client.post("/projects/open", headers=HEADERS, json={"path": str(target)})
        assert opened.status_code == 200 and opened.json()["song"]["id"] == song_id


def test_server_open_workspace_dirty_and_choice(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        target = tmp_path / "곡.booth"
        client.post(
            "/projects/save", headers=HEADERS, json={"song_id": song_id, "path": str(target)}
        )
        client.patch(f"/songs/{song_id}", headers=HEADERS, json={"title": "저장 안 한 제목"})
        _edit_file(target, title="파일 제목")
        response = client.post("/projects/open", headers=HEADERS, json={"path": str(target)})
        assert response.status_code == 409
        body = response.json()
        assert body["code"] == "workspace_dirty" and body["song_id"] == song_id
        assert body["other_source"] is False
        assert (
            client.post(
                "/projects/open",
                headers=HEADERS,
                json={"path": str(target), "on_conflict": "bad"},
            ).status_code
            == 400
        )
        used = client.post(
            "/projects/open",
            headers=HEADERS,
            json={"path": str(target), "on_conflict": "use_file"},
        )
        assert used.status_code == 200 and used.json()["song"]["title"] == "파일 제목"


def test_server_open_blocked_by_active_job(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    entered, release = threading.Event(), threading.Event()
    real = library.Library.make

    def slow(self: library.Library, *args: Any, **kwargs: Any) -> Any:
        entered.set()
        assert release.wait(5)
        return real(self, *args, **kwargs)

    monkeypatch.setattr(library.Library, "make", slow)
    with song_client(
        tmp_path, separator_factory=FakeSeparator().factory, pitch_factory=FakePitch().factory
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        target = tmp_path / "곡.booth"
        client.post(
            "/projects/save", headers=HEADERS, json={"song_id": song_id, "path": str(target)}
        )
        _edit_file(target, title="파일 제목")
        job = client.post(f"/songs/{song_id}/make", headers=HEADERS).json()["job_id"]
        try:
            assert entered.wait(5)
            response = client.post("/projects/open", headers=HEADERS, json={"path": str(target)})
            assert response.status_code == 409 and "작업" in response.json()["error"]
        finally:
            release.set()
        wait_for(client, job, "done")


def _png() -> bytes:
    import base64

    return base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
    )


@pytest.mark.parametrize("name", ["원곡.mp4", "원곡.mov", "원곡.wav"])
def test_server_open_defers_video_source_without_ffmpeg(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, name: str
) -> None:
    with song_client(tmp_path) as client:
        made = _song_copy(tmp_path, "만들 때.wav")
        song_id = client.post("/songs", headers=HEADERS, json={"source_path": str(made)}).json()[
            "id"
        ]
        target = tmp_path / "곡.booth"
        client.post(
            "/projects/save", headers=HEADERS, json={"song_id": song_id, "path": str(target)}
        )
        source = tmp_path / name
        made.rename(source)
        data = json.loads(target.read_text(encoding="utf-8"))
        data["project_id"] = "d" * 32
        data["source"].update(original_name=name, path=str(source))
        target.write_text(json.dumps(data), encoding="utf-8")
        monkeypatch.setenv("THEBOOTH_FFMPEG", str(tmp_path / "missing"))

        def songs() -> list[str]:
            return sorted(path.name for path in (tmp_path / "songs").iterdir())

        before = songs()
        request = {"path": str(target), "defer_video": True}
        response = client.post("/projects/open", headers=HEADERS, json=request)
        if name.endswith(".wav"):
            assert response.status_code == 200
            return
        assert response.status_code == 409
        assert response.json()["code"] == "video_deferred" and response.json()["name"] == name
        assert songs() == before
        # 기다리지 않는 쪽은 지금 동작 그대로다
        plain = client.post("/projects/open", headers=HEADERS, json={"path": str(target)})
        assert plain.status_code == (200 if name.endswith(".mp4") else 400)
