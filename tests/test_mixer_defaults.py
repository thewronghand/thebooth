"""편집기 믹서의 가이드 켜기·키를 내보내기 기본값으로 저장하는 흐름과 모델 설명을 검증한다."""

import json
import threading
from pathlib import Path
from typing import Any

import pytest

from tests.test_editor_mixer import fixtures, prepare
from tests.test_guide_pipeline import FakePitch
from tests.test_pipeline import FakeSeparator, _song
from tests.test_server import HEADERS, wait_for
from tests.test_song_library import song_client
from thebooth import audio, models


def _delayed_export(monkeypatch: pytest.MonkeyPatch) -> tuple[threading.Event, threading.Event]:
    from thebooth import library

    started, release = threading.Event(), threading.Event()
    original = library.Library.export

    def delayed(self: library.Library, *args: Any, **kwargs: Any) -> library.ExportResult:
        started.set()
        assert release.wait(5)
        return original(self, *args, **kwargs)

    monkeypatch.setattr(library.Library, "export", delayed)
    return started, release


OPTIONS = {
    "formats": ["mp3"],
    "variants": [{"key": 2}, {"key": -1}],
    "guide": True,
    "guide_level_db": -7,
}


def test_mixer_values_saved_before_export_become_defaults(tmp_path: Path) -> None:
    with fixtures(tmp_path) as client:
        song_id, _ = prepare(client, tmp_path)
        base = f"/songs/{song_id}"
        patched = client.patch(
            base,
            headers=HEADERS,
            json={"export_defaults": {"guide": True}, "mixer_key": {"key": 3, "gender": "f2m"}},
        )
        assert patched.status_code == 200
        defaults = patched.json()["export_defaults"]
        assert defaults["guide"] is True
        assert defaults["variants"] == [{"key": 3, "gender": "f2m"}]
        # 다른 화면 설정은 그대로 남는다
        assert defaults["ruby"] is True
        # 키 목록이 있으면 첫 항목만 바꾸고 뒤쪽의 같은 키는 지운다
        client.patch(
            base,
            headers=HEADERS,
            json={
                "export_defaults": {
                    "variants": [{"key": 3, "gender": "f2m"}, {"key": 1}, {"key": 4}]
                }
            },
        )
        merged = client.patch(base, headers=HEADERS, json={"mixer_key": {"key": 4}})
        assert merged.json()["export_defaults"]["variants"] == [
            {"key": 4, "gender": None},
            {"key": 1, "gender": None},
        ]
        both = client.patch(
            base,
            headers=HEADERS,
            json={"export_defaults": {"variants": [{"key": 2}]}, "mixer_key": {"key": 3}},
        )
        assert both.status_code == 400
        too_far = client.patch(
            base, headers=HEADERS, json={"mixer_key": {"key": 9, "gender": "m2f"}}
        )
        assert too_far.status_code in (400, 422)


def test_export_keeps_only_fields_changed_in_mixer_during_export(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        base = f"/songs/{song_id}"
        started, release = _delayed_export(monkeypatch)
        job = client.post(
            f"{base}/export", headers=HEADERS, json={**OPTIONS, "output_dir": str(tmp_path)}
        )
        assert job.status_code == 202
        try:
            assert started.wait(5)
            # 키와 가이드 켜기만 바꾼다(음량은 그대로). 앱의 곡 사본은 아직 옛 목록이다
            patched = client.patch(
                base,
                headers=HEADERS,
                json={"export_defaults": {"guide": False}, "mixer_key": {"key": 5}},
            )
            assert patched.status_code == 200
        finally:
            release.set()
        wait_for(client, job.json()["job_id"], "done")
        saved = json.loads((folder / "song.json").read_text(encoding="utf-8"))["export_defaults"]
        assert saved["guide"] is False
        # 믹서는 첫 키만 바꾸고 이번에 내보낸 나머지 키(-1)는 남는다
        assert saved["variants"] == [{"key": 5, "gender": None}, {"key": -1, "gender": None}]
        # 믹서에서 안 바꾼 음량은 이번 내보내기 값이다(내보내기 전 기본값 -6이 아니다)
        assert saved["guide_level_db"] == -7
        assert saved["formats"] == ["mp3"]


def test_export_level_change_during_export_keeps_exported_guide_and_keys(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with fixtures(tmp_path) as client:
        song_id, folder = prepare(client, tmp_path)
        base = f"/songs/{song_id}"
        # 내보내기 전 믹서에서 정한 값(내보내기 화면에서 다시 바뀜)
        client.patch(
            base,
            headers=HEADERS,
            json={"export_defaults": {"guide": False}, "mixer_key": {"key": 1}},
        )
        started, release = _delayed_export(monkeypatch)
        job = client.post(
            f"{base}/export", headers=HEADERS, json={**OPTIONS, "output_dir": str(tmp_path)}
        )
        try:
            assert started.wait(5)
            patched = client.patch(
                base, headers=HEADERS, json={"export_defaults": {"guide_level_db": 3}}
            )
            assert patched.status_code == 200
        finally:
            release.set()
        wait_for(client, job.json()["job_id"], "done")
        saved = json.loads((folder / "song.json").read_text(encoding="utf-8"))["export_defaults"]
        assert saved["guide_level_db"] == 3
        assert saved["guide"] is True
        assert saved["variants"] == [{"key": 2, "gender": None}, {"key": -1, "gender": None}]


def test_mixer_fields_allowed_during_work_but_other_screen_settings_are_not(
    tmp_path: Path,
) -> None:
    started, release = threading.Event(), threading.Event()
    separator = FakeSeparator()

    def slow_factory():  # type: ignore[no-untyped-def]
        inner, device = separator.factory()

        def slow(mix: audio.Audio) -> object:
            started.set()
            assert release.wait(5)
            return inner(mix)

        return slow, device

    with song_client(
        tmp_path, separator_factory=slow_factory, pitch_factory=FakePitch().factory
    ) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        url = f"/songs/{song_id}"
        job = client.post(f"{url}/make", headers=HEADERS).json()["job_id"]
        try:
            assert started.wait(5)
            mixer = {"guide": True, "guide_level_db": 1}
            ok = client.patch(
                url, headers=HEADERS, json={"export_defaults": mixer, "mixer_key": {"key": -2}}
            )
            assert ok.status_code == 200
            mixed = client.patch(
                url, headers=HEADERS, json={"export_defaults": {"guide": False, "box": True}}
            )
            assert mixed.status_code == 409
        finally:
            release.set()
        wait_for(client, job, "done")
        defaults = client.get(url, headers=HEADERS).json()["export_defaults"]
        assert defaults["guide"] is True
        assert defaults["variants"] == [{"key": -2, "gender": None}]


@pytest.mark.parametrize(
    "variants",
    [
        [{"key": 1}, {"key": 1}],
        [{"key": 12, "gender": "m2f"}],
        [],
        [{"key": value} for value in range(-6, 7)],
    ],
)
def test_invalid_mixer_variants_are_rejected_without_writing(
    tmp_path: Path, variants: list[dict[str, Any]]
) -> None:
    with song_client(tmp_path) as client:
        song_id = client.post(
            "/songs", headers=HEADERS, json={"source_path": str(_song(tmp_path))}
        ).json()["id"]
        path = tmp_path / "songs" / song_id / "song.json"
        before = path.read_bytes()
        response = client.patch(
            f"/songs/{song_id}", headers=HEADERS, json={"export_defaults": {"variants": variants}}
        )
        assert response.status_code in (400, 422)
        assert path.read_bytes() == before


def test_models_carry_user_facing_details(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        listed = {item["id"]: item for item in client.get("/models", headers=HEADERS).json()}
    for spec in models.load_manifest():
        item = listed[spec.id]
        assert item["description"] == spec.description
        if spec.purpose == "tool":
            assert item["details"] is None
            continue
        # 고를 모델은 전부 같은 틀(남기는 것·어울리는 곡)을 갖는다
        assert item["details"]["keeps"] and item["details"]["fits"]
        # 사용자에게 보이는 설명은 한국어다
        assert any("가" <= char <= "힣" for char in item["description"])
    assert listed["htdemucs"]["details"]["speed"] == "빠름"
    # 재 보지 않은 속도는 적지 않는다
    assert listed["whisper-large-v3"]["details"]["speed"] is None
