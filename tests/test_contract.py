"""앱과 약속한 응답 모양: 빠진 경로, 낡은 앱 타입, 어긋난 응답을 잡는다."""

from __future__ import annotations

import json
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from scripts import api_types
from tests.contract_check import mismatches, problem
from tests.test_guide_pipeline import FakePitch
from tests.test_pipeline import FakeSeparator
from tests.test_server import HEADERS, TOKEN, wait_for
from tests.test_song_library import lyric_file, make_library, options, song_client
from tests.test_timing_editor import _long_song
from thebooth import align, audio, server, timing
from thebooth.server import contract

HEALTH = {"ok": True, "version": "1.0.0"}


def _crowded_aligner() -> tuple[align.Aligner, str]:
    def run(_vocals: audio.Audio, lines: list[str], _language: str) -> align.Alignment:
        times = [(0.0, 1.0), (4.0, 5.0), (13.0, 14.0), (16.0, 17.0)]
        return [
            [align.Word(text, start, end, 0.9)]
            for text, (start, end) in zip(lines, times, strict=True)
        ]

    return run, "fake"


@contextmanager
def _edited(path: Path) -> Iterator[dict[str, Any]]:
    """저장된 JSON을 고쳐 다시 쓴다."""
    data = json.loads(path.read_text(encoding="utf-8"))
    yield data
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def _app(tmp_path: Path) -> FastAPI:
    roots = server.Roots(models=tmp_path / "models", cache=tmp_path / "cache")
    return server.create_app(TOKEN, roots=roots)


def test_every_route_has_a_contract(tmp_path: Path) -> None:
    app = _app(tmp_path)
    routes = {
        f"{method} {route.path}"
        for route in app.routes
        if isinstance(route, APIRoute)
        for method in route.methods or ()
    }
    assert routes == set(contract.RESPONSES) | contract.FILES


def test_app_types_are_up_to_date() -> None:
    assert api_types.TARGET.read_text(encoding="utf-8") == api_types.render(), (
        "contract가 바뀌었습니다. `uv run python scripts/api_types.py`로 앱 타입을 다시 만드세요."
    )


def test_renamed_missing_and_retyped_fields_are_reported() -> None:
    assert problem("GET /health", json.dumps(HEALTH)) is None
    assert "extra" in str(problem("GET /health", json.dumps({**HEALTH, "extra": 1})))
    assert "version" in str(problem("GET /health", json.dumps({"ok": True})))
    assert "version" in str(problem("GET /health", json.dumps({**HEALTH, "version": 1})))
    assert "GET /new" in str(problem("GET /new", "{}"))


def test_responses_seen_by_a_client_are_checked(tmp_path: Path) -> None:
    app = _app(tmp_path)

    @app.get("/unknown")
    def unknown() -> dict[str, int]:
        return {"value": 1}

    with TestClient(app) as client:
        assert client.get("/health", headers=HEADERS).status_code == 200
        assert mismatches == []
        assert client.get("/unknown", headers=HEADERS).status_code == 200
    assert len(mismatches) == 1
    mismatches.clear()


def test_removing_lyrics_and_recent_projects_answers_as_promised(tmp_path: Path) -> None:
    with song_client(tmp_path) as client:
        song = client.post("/songs", headers=HEADERS, json={}).json()
        path = f"/songs/{song['id']}/lyrics"
        lyric = {"lyrics_path": str(lyric_file(tmp_path)), "lyrics_lang": "ja"}
        assert client.put(path, headers=HEADERS, json=lyric).json()["has_lyrics"] is True
        assert client.delete(path, headers=HEADERS).json()["has_lyrics"] is False
        saved = {"song_id": song["id"], "path": str(tmp_path / "곡.booth")}
        assert client.post("/projects/save", headers=HEADERS, json=saved).status_code == 200
        body = {"path": str(tmp_path / "다른 곡.booth")}
        kept = client.post("/projects/recent/remove", headers=HEADERS, json=body).json()
        assert [item["path"] for item in kept] == [saved["path"]]


def test_rarely_sent_fields_answer_as_promised(tmp_path: Path) -> None:
    fakes = {
        "separator_factory": FakeSeparator().factory,
        "pitch_factory": FakePitch().factory,
        "aligner_factory": _crowded_aligner,
    }
    with song_client(tmp_path, **fakes) as client:
        source = {"source_path": str(_long_song(tmp_path))}
        song_id = client.post("/songs", headers=HEADERS, json=source).json()["id"]
        base, folder = f"/songs/{song_id}", make_library(tmp_path).folder(song_id)
        lyric = {
            "text": "가\n나\n다\n라",
            "language": "ko",
            "ruby": False,
            "format": "lines",
            "blocks": [{"ruby": []}] * 4,
        }
        assert client.put(f"{base}/lyrics/editor", headers=HEADERS, json=lyric).status_code == 200
        wait_for(client, client.post(f"{base}/make", headers=HEADERS).json()["job_id"], "done")

        moved = {"blocks": [{"index": 2, "chars": [[13.0, 14.0]]}]}
        assert client.put(f"{base}/timing", headers=HEADERS, json=moved).status_code == 200
        with _edited(folder / "alignment.json") as aligned:
            aligned["report"].update(
                result="partial",
                failed_blocks=[4],
                suspects=[{"block": 2, "reason": "silence"}],
            )
        with _edited(folder / "song.json") as song:
            chosen = options(tmp_path, output_dir_picked=True, file_name="연습", pitch_bars=True)
            song["export_defaults"] = chosen.model_dump(mode="json")

        body = client.get(base, headers=HEADERS).json()
        assert body["alignment_issues"]["suspects"] == [{"block": 2, "reason": "silence"}]
        sent = body["export_defaults"]
        assert (sent["output_dir_picked"], sent["pitch_bars"]) == (True, True)

        with _edited(folder / "char_timing.json") as saved:
            saved["blocks"][timing.text_key("다")][0].update(span=[0.2, 0.5], chars=[[0.2, 0.5]])
        blocks = client.get(f"{base}/timing", headers=HEADERS).json()["blocks"]
        assert [block["issue"] for block in blocks] == [None, "suspect", None, "failed"]
        assert "공간이 부족합니다" in blocks[0]["save_issue"]
