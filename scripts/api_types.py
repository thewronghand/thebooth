"""`thebooth.server.contract`로 앱의 응답 타입(apiTypes.ts)을 만든다.

`uv run python scripts/api_types.py`로 다시 쓴다. 파일이 낡으면 `tests/test_contract.py`가 실패한다.
"""

from __future__ import annotations

import sys
from collections.abc import Callable
from pathlib import Path
from types import NoneType, UnionType, get_original_bases
from typing import (
    Annotated,
    Literal,
    NotRequired,
    TypeAliasType,
    Union,
    get_args,
    get_origin,
    get_type_hints,
    is_typeddict,
)

from thebooth.server import contract
from thebooth.server.contract.common import UNUSED

TARGET = Path(__file__).resolve().parent.parent / "app/src/renderer/src/lib/apiTypes.ts"
PRIMITIVES = {str: "string", int: "number", float: "number", bool: "boolean", NoneType: "null"}
UNIONS = (Literal, Union, UnionType)
LINE_LENGTH = 160


class Writer:
    def __init__(self) -> None:
        self.found: dict[str, str] = {}
        self.hints: dict[str, object] = {}

    def text(self, hint: object) -> str:
        """Python 타입 하나를 TypeScript로 적는다. 이름 있는 타입은 선언을 모아 두고 이름만 쓴다."""
        if isinstance(hint, type) and hint in PRIMITIVES:
            return PRIMITIVES[hint]
        if isinstance(hint, TypeAliasType):
            return self._named(hint, lambda: f"= {self.text(hint.__value__)}")
        if isinstance(hint, type) and is_typeddict(hint):
            return self._named(hint, lambda: self._fields(hint))
        return self._generic(get_origin(hint), get_args(hint), hint)

    def _generic(self, origin: object, args: tuple[object, ...], hint: object) -> str:
        if origin is Literal:
            return " | ".join(_literal(value) for value in args)
        if origin in UNIONS:
            return " | ".join(self.text(item) for item in args)
        if origin is list:
            item = self.text(args[0])
            return f"({item})[]" if get_origin(args[0]) in UNIONS else f"{item}[]"
        if origin is tuple and Ellipsis not in args:
            return f"[{', '.join(self.text(item) for item in args)}]"
        if origin is dict and args[0] is str:
            return f"Record<string, {self.text(args[1])}>"
        if origin is dict and isinstance(args[0], TypeAliasType):
            return f"Partial<Record<{self.text(args[0])}, {self.text(args[1])}>>"
        raise TypeError(f"앱 타입으로 바꿀 수 없습니다: {hint}")

    def _named(self, hint: type | TypeAliasType, body: Callable[[], str]) -> str:
        name = str(hint.__name__)
        if self.hints.setdefault(name, hint) is not hint:
            raise TypeError(f"이름이 같은 타입이 둘입니다: {name}")
        if name not in self.found:
            self.found[name] = ""  # 자기 자신을 가리키는 타입에서 멈춘다
            self.found[name] = body()
        return name

    def _fields(self, hint: type) -> str:
        bases = [base for base in get_original_bases(hint) if is_typeddict(base)]
        inherited = {name for base in bases for name in get_type_hints(base)}
        fields = []
        for name, field in get_type_hints(hint, include_extras=True).items():
            if name in inherited:
                continue
            wrappers = []
            while get_origin(field) in (Annotated, NotRequired):
                wrappers += [get_origin(field), *getattr(field, "__metadata__", ())]
                field = get_args(field)[0]
            if UNUSED not in wrappers:
                mark = "?" if NotRequired in wrappers else ""
                fields.append(f"{name}{mark}: {self.text(field)}")
        extends = f"extends {', '.join(self.text(base) for base in bases)} " if bases else ""
        line = f"{extends}{{ {'; '.join(fields)} }}"
        if len(line) + len(hint.__name__) <= LINE_LENGTH:
            return line
        return extends + "{\n" + "".join(f"  {field}\n" for field in fields) + "}"


def _literal(value: object) -> str:
    return str(value).lower() if isinstance(value, bool) else f"'{value}'"


def render() -> str:
    writer = Writer()
    rows = [f"  '{key}': {writer.text(hint)}\n" for key, hint in contract.RESPONSES.items()]
    declared = [
        f"export type {name} {body}\n"
        if body.startswith("=")
        else f"export interface {name} {body}\n"
        for name, body in sorted(writer.found.items())
    ]
    return "".join([*declared, "export interface Responses {\n" + "".join(rows) + "}\n"])


if __name__ == "__main__":
    TARGET.write_text(render(), encoding="utf-8", newline="\n")
    print(f"썼습니다: {TARGET}", file=sys.stderr)
