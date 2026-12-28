"""처리 엔진 상태, 모델, 글꼴, 폴더 응답."""

from __future__ import annotations

from typing import Literal, NotRequired, TypedDict

from thebooth.visualizer.common import VisualizerStyle


class Health(TypedDict):
    ok: bool
    version: str


class ModelDetails(TypedDict):
    keeps: str
    fits: str
    speed: str | None


class Model(TypedDict):
    id: str
    arch: str
    purpose: str
    description: str
    details: ModelDetails | None
    license: str
    license_name: str | None
    license_url: str | None
    size: int
    installed: bool
    supported: bool


class DeletedModel(TypedDict):
    deleted: int


class Font(TypedDict):
    key: str
    family: str
    style: NotRequired[VisualizerStyle]


class Fonts(TypedDict):
    default_font: str
    fonts: list[Font]


class FolderProbe(TypedDict):
    ok: Literal[True]
    executable: str
