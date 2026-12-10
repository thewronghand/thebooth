"""편집기 음절 줄의 음정 막대가 읽는 보컬 음표 API. 가짜 분리기·추출기와 임시 폴더만 쓴다."""

import json
from pathlib import Path

import pytest

from tests.test_pipeline import _song
from tests.test_server import HEADERS
from tests.test_song_library import song_client
from tests.test_timing_editor import prepared


def test_notes_api_returns_saved_notes(tmp_path: Path) -> None:
    lib, song_id, *_ = prepared(tmp_path)
    saved = json.loads((lib.folder(song_id) / "notes.json").read_text(encoding="utf-8"))["notes"]
    assert saved and saved[0][2] == 57
    with song_client(tmp_path) as client:
        response = client.get(f"/songs/{song_id}/notes", headers=HEADERS)
        assert response.status_code == 200
        assert response.json() == {"notes": saved}
        assert client.get("/songs/20990101-abcdef/notes", headers=HEADERS).status_code == 404


def test_notes_api_refuses_song_before_make(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        response = client.get(f"/songs/{song_id}/notes", headers=HEADERS)
        assert response.status_code == 400
        assert "음표 결과가 없습니다" in response.json()["error"]


@pytest.mark.parametrize("broken", ["{", '{"extractor_key": "옛 키", "notes": []}'])
def test_notes_api_refuses_unreadable_notes(tmp_path: Path, broken: str) -> None:
    lib, song_id, *_ = prepared(tmp_path)
    (lib.folder(song_id) / "notes.json").write_text(broken, encoding="utf-8")
    with song_client(tmp_path) as client:
        response = client.get(f"/songs/{song_id}/notes", headers=HEADERS)
        assert response.status_code == 400
        assert "음표 결과가 없습니다" in response.json()["error"]


def test_notes_api_refuses_notes_of_other_extractor(tmp_path: Path) -> None:
    lib, song_id, *_ = prepared(tmp_path)
    record = lib.folder(song_id) / "song.json"
    raw = json.loads(record.read_text(encoding="utf-8"))
    raw["make_settings"]["pitch_extractor"] = "rmvpe"
    record.write_text(json.dumps(raw), encoding="utf-8")
    with song_client(tmp_path) as client:
        response = client.get(f"/songs/{song_id}/notes", headers=HEADERS)
        assert response.status_code == 400
        assert "먼저 만들기" in response.json()["error"]
