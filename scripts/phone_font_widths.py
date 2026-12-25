"""폰용 글꼴에서 자막 배치에 쓸 폭 표를 뽑아 `src/thebooth/phone_fonts.json`을 다시 쓴다.

글꼴 파일은 레포에 넣지 않는다. `phone_fonts.json`의 `source`에서 받아 한 폴더에 두고 실행한다.

    uv run python scripts/phone_font_widths.py <글꼴 폴더>
"""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

from fontTools.ttLib import TTFont  # type: ignore[import-untyped]

from thebooth.fonts import _libass_height

RECORD = Path(__file__).resolve().parents[1] / "src" / "thebooth" / "phone_fonts.json"


def runs(font: TTFont) -> list[int]:
    """(앞 묶음 끝에서 떨어진 거리, 글자 수, 진행폭)을 이어 붙인 목록."""
    metrics = font["hmtx"].metrics
    widths = {code: int(metrics[glyph][0]) for code, glyph in font.getBestCmap().items()}
    result: list[int] = []
    reached = 0
    for code in sorted(widths):
        if result and code == reached and result[-1] == widths[code]:
            result[-2] += 1
        else:
            result += [code - reached, 1, widths[code]]
        reached = code + 1
    return result


def main(folder: Path) -> None:
    record = json.loads(RECORD.read_text(encoding="utf-8"))
    widths: dict[str, dict[str, object]] = {}
    for face in record["fonts"]:
        path = folder / face["file"]
        if hashlib.sha256(path.read_bytes()).hexdigest() != face["sha256"]:
            raise SystemExit(f"{path.name}의 sha256이 기록과 다릅니다.")
        if "widths" not in face:
            continue
        with TTFont(str(path), lazy=True) as font:
            table: dict[str, object] = {"height": _libass_height(font), "runs": runs(font)}
        if widths.setdefault(face["widths"], table) != table:
            raise SystemExit(f"{path.name}의 폭이 같은 표를 쓰는 글꼴과 다릅니다.")
    record["widths"] = widths
    lines = [f"    {json.dumps(face, ensure_ascii=False)}" for face in record["fonts"]]
    tables = [f"    {json.dumps(name)}: {json.dumps(table)}" for name, table in widths.items()]
    RECORD.write_text(
        '{\n  "fonts": [\n'
        + ",\n".join(lines)
        + '\n  ],\n  "widths": {\n'
        + ",\n".join(tables)
        + "\n  }\n}\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main(Path(sys.argv[1]))
