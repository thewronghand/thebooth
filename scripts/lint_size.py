"""src/thebooth의 파일·함수 크기와 매개변수 수가 한도를 넘지 않는지 검사한다.

이미 한도를 넘은 곳은 size-caps.json에 지금 크기를 상한으로 적어 둔다. 상한은 낮추기만 한다.
"""

import ast
import json
import sys
from collections.abc import Iterator
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "src" / "thebooth"
CAPS = Path(__file__).with_name("size-caps.json")

LIMITS = {"file": 500, "function": 80, "params": 8}
WHY = {
    "file": "파일 줄 수. 한 파일이 여러 일을 맡고 있다. 함께 바뀌는 함수·클래스끼리 모듈로 옮긴다.",
    "function": "함수 줄 수. 한 함수에 여러 단계가 섞여 있다. 단계마다 이름을 붙여 함수로 뺀다.",
    "params": "매개변수 수. 늘 함께 넘기는 값은 frozen dataclass 하나로 묶어 넘긴다.",
}

type Function = ast.FunctionDef | ast.AsyncFunctionDef


def functions(node: ast.AST, prefix: str = "") -> Iterator[tuple[str, Function]]:
    for child in ast.iter_child_nodes(node):
        if isinstance(child, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
            name = f"{prefix}{child.name}"
            if not isinstance(child, ast.ClassDef):
                yield name, child
            yield from functions(child, f"{name}.")
        else:
            yield from functions(child, prefix)


def measure(name: str, text: str) -> dict[str, int]:
    """한도를 넘은 것만 '종류 위치' → 크기로 돌려준다."""
    sizes = {f"file {name}": len(text.splitlines())}
    for function, node in functions(ast.parse(text)):
        args = node.args
        count = len(args.posonlyargs) + len(args.args) + len(args.kwonlyargs)
        lines = (node.end_lineno or node.lineno) - node.lineno + 1
        for kind, size in (("function", lines), ("params", count)):
            key = f"{kind} {name}:{function}"
            sizes[key] = max(size, sizes.get(key, 0))
    return {key: size for key, size in sizes.items() if size > LIMITS[key.split()[0]]}


def compare(over: dict[str, int], caps: dict[str, int]) -> list[str]:
    problems = []
    for key, size in sorted(over.items()):
        kind = key.split()[0]
        cap = caps.get(key, LIMITS[kind])
        if size > cap:
            problems.append(f"{key}: {size} (한도 {cap}). {WHY[kind]}")
    for key, cap in sorted(caps.items()):
        if over.get(key, 0) < cap:
            problems.append(
                f"{key}: 상한 {cap}보다 작아졌다. "
                "`python scripts/lint_size.py --lower`로 상한을 낮춘다."
            )
    return problems


def lower(over: dict[str, int], caps: dict[str, int]) -> dict[str, int]:
    return {key: min(cap, over[key]) for key, cap in caps.items() if key in over}


def main() -> int:
    over: dict[str, int] = {}
    for path in sorted(SOURCE.rglob("*.py")):
        name = path.relative_to(SOURCE).as_posix()
        over |= measure(name, path.read_text(encoding="utf-8"))
    caps: dict[str, int] = json.loads(CAPS.read_text(encoding="utf-8"))
    if "--lower" in sys.argv[1:]:
        caps = lower(over, caps)
        CAPS.write_text(json.dumps(caps, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    problems = compare(over, caps)
    if problems:
        print("\n".join(problems), file=sys.stderr)
        print("상한을 올리거나 새로 넣지 않는다. 코드를 나눈다.", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
