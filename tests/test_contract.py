"""앱과 약속한 응답 모양: 빠진 경로, 낡은 앱 타입, 어긋난 응답을 잡는다."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi import FastAPI
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from scripts import api_types
from tests.contract_check import mismatches, problem
from tests.test_server import HEADERS, TOKEN
from tests.test_song_library import lyric_file, song_client
from thebooth import server
from thebooth.server import contract

HEALTH = {"ok": True, "version": "1.0.0"}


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
