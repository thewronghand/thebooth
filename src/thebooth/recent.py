"""시작 화면의 최근 프로젝트 목록."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from thebooth import atomic_file

LIMIT = 30


def load(path: Path) -> list[dict[str, Any]]:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError):
        return []
    if not isinstance(raw, list):
        return []
    items: list[dict[str, Any]] = []
    for item in raw:
        if isinstance(item, dict) and isinstance(item.get("path"), str):
            items.append(item)
    return items[:LIMIT]


def entries(path: Path) -> list[dict[str, Any]]:
    """목록과 함께 파일이 아직 있는지 알려 준다."""
    return [{**item, "exists": Path(item["path"]).is_file()} for item in load(path)]


def touch(path: Path, project_path: Path, title: str, artist: str | None) -> None:
    items = [item for item in load(path) if item["path"] != str(project_path)]
    items.insert(
        0,
        {
            "path": str(project_path),
            "title": title,
            "artist": artist,
            "opened_at": datetime.now(UTC).isoformat(),
        },
    )
    atomic_file.write_text(path, json.dumps(items[:LIMIT], ensure_ascii=False, indent=2))


def remove(path: Path, project_path: str) -> None:
    items = [item for item in load(path) if item["path"] != project_path]
    atomic_file.write_text(path, json.dumps(items, ensure_ascii=False, indent=2))
