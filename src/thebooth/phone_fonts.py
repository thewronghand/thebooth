"""폰 앱에 넣을 공개 글꼴의 기록과 그 글꼴로 자막을 놓는 데 쓰는 폭.

PC의 시스템 글꼴은 폰으로 옮길 수 없어 폰용 자막만 이 글꼴로 다시 배치한다. PC에는 글꼴 파일
없이 폭 표만 둔다(파일 셋이 약 50MB, 표는 약 60KB). 표는 `scripts/phone_font_widths.py`로 만든다.
"""

from __future__ import annotations

import json
from functools import lru_cache
from importlib import resources
from typing import TypedDict

from thebooth.subtitles import Faces, Metrics

SUBTITLE_KEYS = ("jp", "kr", "kr-bold")
VISUALIZER_KEYS = ("mono", "mono-bold")


class RequiredFont(TypedDict):
    """연습 파일이 폰에 요구하는 글꼴 하나."""

    key: str
    family: str
    weight: int
    version: str
    sha256: str


class _Font(RequiredFont):
    # `_Record.widths`의 이름
    widths: str


class _Widths(TypedDict):
    height: int
    # (건너뛸 글자 수, 이어지는 글자 수, 폭)을 이어 붙인 것
    runs: list[int]


class _Record(TypedDict):
    fonts: list[_Font]
    widths: dict[str, _Widths]


@lru_cache(maxsize=1)
def _record() -> _Record:
    source = resources.files("thebooth").joinpath("phone_fonts.json")
    record: _Record = json.loads(source.read_text(encoding="utf-8"))
    return record


def _face(key: str) -> _Font:
    return next(face for face in _record()["fonts"] if face["key"] == key)


@lru_cache(maxsize=4)
def _metrics(table: str) -> Metrics:
    runs = _record()["widths"][table]["runs"]
    widths: dict[int, int] = {}
    code = 0
    for gap, count, advance in zip(runs[::3], runs[1::3], runs[2::3], strict=True):
        code += gap
        widths.update(dict.fromkeys(range(code, code + count), advance))
        code += count
    return _record()["widths"][table]["height"], widths


def advances(key: str) -> Metrics:
    return _metrics(_face(key)["widths"])


def faces() -> Faces:
    jp, kr = _face("jp")["family"], _face("kr")["family"]
    return Faces(jp=jp, box=jp, kr=kr, advances=advances)


def required(*, subtitles: bool, visualizer: bool) -> list[RequiredFont]:
    """연습 파일이 폰에 요구하는 글꼴. 폰 앱은 이 이름·버전의 파일을 한 벌만 갖고 있는다."""
    keys = (SUBTITLE_KEYS if subtitles else ()) + (VISUALIZER_KEYS if visualizer else ())
    return [
        {
            "key": face["key"],
            "family": face["family"],
            "weight": face["weight"],
            "version": face["version"],
            "sha256": face["sha256"],
        }
        for face in map(_face, keys)
    ]
