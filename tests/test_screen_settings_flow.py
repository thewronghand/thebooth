"""화면 설정의 부분 저장과 옛 곡 형식을 검증한다."""

import json
from pathlib import Path

import pytest

from tests.test_pipeline import _song
from tests.test_server import HEADERS
from tests.test_song_library import song_client


def test_screen_settings_patch_preserves_old_defaults_and_reads_without_writing(
    tmp_path: Path,
) -> None:
    with song_client(tmp_path) as client:
        created = client.post("/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))})
        song_id = created.json()["id"]
        url = f"/songs/{song_id}"
        path = tmp_path / "songs" / song_id / "song.json"
        old = json.loads(path.read_text(encoding="utf-8"))
        old.pop("export_defaults", None)
        path.write_text(json.dumps(old, ensure_ascii=False), encoding="utf-8")
        before = path.read_bytes()
        before_mtime = path.stat().st_mtime_ns
        assert client.get(url, headers=HEADERS).json()["export_defaults"] is None
        assert path.read_bytes() == before
        empty = client.patch(url, headers=HEADERS, json={"export_defaults": {}})
        assert empty.status_code == 200 and empty.json()["export_defaults"] is None
        assert path.read_bytes() == before and path.stat().st_mtime_ns == before_mtime
        changed = client.patch(
            url,
            headers=HEADERS,
            json={"export_defaults": {"resolution": "1920x1080", "box_opacity": 75}},
        )
        assert changed.status_code == 200
        defaults = changed.json()["export_defaults"]
        assert defaults == {
            "resolution": "1920x1080",
            "background": None,
            "box": None,
            "box_opacity": 75,
            "ruby": None,
            "title_card": None,
            "countdown": None,
            "guide_level_db": -6,
            "guide": False,
            "variants": None,
        }
        assert client.get(url, headers=HEADERS).json()["export_defaults"] == defaults
        changed = client.patch(url, headers=HEADERS, json={"export_defaults": {"box": True}})
        assert changed.json()["export_defaults"] == {**defaults, "box": True}
        before = path.read_bytes()
        assert client.patch(
            url, headers=HEADERS, json={"export_defaults": {"box_opacity": 101}}
        ).status_code in (400, 422)
        assert path.read_bytes() == before
        assert (
            client.put(f"{url}/timing/0", headers=HEADERS, json={"chars": [[0, 1]]}).status_code
            == 404
        )
        assert client.delete(f"{url}/timing/0", headers=HEADERS).status_code == 404


def test_screen_patch_keeps_existing_export_options(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        url = f"/songs/{song_id}"
        path = tmp_path / "songs" / song_id / "song.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        settings = {
            "formats": ["mp4", "mp3"],
            "variants": [{"key": 2, "gender": None}],
            "guide": True,
            "guide_level_db": -7,
            "mr_method": "subtract",
            "save_vocals": True,
            "output_dir": str(tmp_path),
            "resolution": "1280x720",
            "background": None,
            "box": None,
            "box_opacity": 60,
            "lyrics": False,
        }
        data["export_defaults"] = settings
        path.write_text(json.dumps(data), encoding="utf-8")
        result = client.patch(
            url, headers=HEADERS, json={"export_defaults": {"resolution": "1920x1080", "box": True}}
        )
        assert result.status_code == 200
        assert result.json()["export_defaults"] == {
            **settings,
            "resolution": "1920x1080",
            "box": True,
            "file_name": None,
            "ruby": None,
            "title_card": None,
            "countdown": None,
        }
        before = path.read_bytes()
        before_mtime = path.stat().st_mtime_ns
        assert client.patch(url, headers=HEADERS, json={"export_defaults": {}}).status_code == 200
        assert path.read_bytes() == before and path.stat().st_mtime_ns == before_mtime


@pytest.mark.parametrize("full", [False, True])
def test_deleting_image_clears_image_choice_and_preserves_other_settings(
    tmp_path: Path, full: bool
) -> None:
    with song_client(tmp_path) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        url = f"/songs/{song_id}"
        folder = tmp_path / "songs" / song_id
        path = folder / "song.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        data["background"] = {"filename": "background.png", "original_name": "사진.png"}
        defaults: dict[str, object] = {
            "background": "image",
            "resolution": "1920x1080",
            "box": True,
        }
        if full:
            defaults.update(
                {
                    "formats": ["mp3"],
                    "variants": [{"key": 2, "gender": None}],
                    "guide": True,
                    "output_dir": str(tmp_path),
                }
            )
        data["export_defaults"] = defaults
        path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        (folder / "background.png").write_bytes(b"image")
        response = client.delete(f"{url}/background", headers=HEADERS)
        assert response.status_code == 200
        assert response.json()["background"] is None
        result = response.json()["export_defaults"]
        assert result["background"] is None and result["box_opacity"] == 60
        assert all(result[key] == value for key, value in defaults.items() if key != "background")
        assert not (folder / "background.png").exists()
        assert client.get(url, headers=HEADERS).json()["export_defaults"]["background"] is None
