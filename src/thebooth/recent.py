"""시작 화면의 최근 프로젝트 목록."""

from __future__ import annotations

import json
from contextlib import suppress
from datetime import UTC, datetime
from pathlib import Path
from typing import TypedDict

from pydantic import TypeAdapter, ValidationError

from thebooth import atomic_file

LIMIT = 30


class RecentProject(TypedDict):
    path: str
    title: str
    artist: str | None
    opened_at: str


class ListedProject(RecentProject):
    exists: bool


_ITEM = TypeAdapter(RecentProject)


def load(path: Path) -> list[RecentProject]:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError):
        return []
    if not isinstance(raw, list):
        return []
    items: list[RecentProject] = []
    for item in raw:
        with suppress(ValidationError):
            items.append(_ITEM.validate_python(item))
    return items[:LIMIT]


def entries(path: Path) -> list[ListedProject]:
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
