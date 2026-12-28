"""여러 응답이 함께 쓰는 모양."""

from __future__ import annotations

from typing import Literal, TypedDict

# 응답에는 있지만 앱이 쓰지 않아 앱 타입에서 빼는 필드
UNUSED = "앱에서 쓰지 않음"


type Gender = Literal["m2f", "f2m"] | None
type MrMethod = Literal["stems", "subtract"]
type StageStatus = Literal["none", "ready", "stale"]
type VocalNote = tuple[float, float, float]


class Variant(TypedDict):
    key: int
    gender: Gender


class SongStatus(TypedDict):
    separation: StageStatus
    notes: StageStatus
    alignment: StageStatus


class Ok(TypedDict):
    ok: Literal[True]
