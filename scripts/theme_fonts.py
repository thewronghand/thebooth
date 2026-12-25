"""TUI·RPG 테마의 가사 글꼴을 `src/thebooth/theme_fonts/`에 다시 만든다.

앱 화면이 쓰는 npm 패키지의 파일을 그대로 쓰므로 `app`에서 `pnpm install`을 먼저 한다.

    uv run python scripts/theme_fonts.py

- D2Coding: woff를 풀어 libass가 읽는 TTF로 담는다(글자는 바꾸지 않는다).
- Booth Dot: Neo둥근모(한글·영문)에 DotGothic16(가나·한자)을 더한 한 벌. libass는 글꼴마다 줄 높이로
  크기를 정해 두 글꼴을 따로 쓰면 도트 크기가 달라진다. Neo둥근모는 고친 글꼴에 원래 이름을 쓰지
  못하게 하므로(OFL의 Reserved Font Name) 이름을 새로 붙인다.
"""

from __future__ import annotations

import shutil
import tempfile
from pathlib import Path

from fontTools.merge import Merger  # type: ignore[import-untyped]
from fontTools.subset import Options, Subsetter  # type: ignore[import-untyped]
from fontTools.ttLib import TTFont  # type: ignore[import-untyped]
from fontTools.ttLib.scaleUpem import scale_upem  # type: ignore[import-untyped]

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "src" / "thebooth" / "theme_fonts"
PACKAGES = ROOT / "app" / "node_modules"
D2CODING = PACKAGES / "@fontsource" / "d2coding" / "files"
NEODGM = PACKAGES / "@kfonts" / "neodgm" / "src" / "neodgm.ttf"
DOTGOTHIC = PACKAGES / "@fontsource" / "dotgothic16" / "files"
UNITS = 1024  # Neo둥근모의 em. 도트 한 칸이 64다.
# 둘 다 가진 문장 부호는 일본어 줄에서 자리가 맞는 DotGothic16의 것을 쓴다.
JAPANESE = {*range(0x3000, 0x3100), *range(0x3400, 0xA000), *range(0xFF00, 0xFFF0)}


def subset(font: TTFont, codes: set[int]) -> TTFont:
    """폭 표와 다르게 놓이지 않게 커닝·합자 같은 배치 규칙은 뺀다."""
    options = Options()
    options.layout_features = []
    options.drop_tables += ["GSUB", "GPOS", "GDEF", "vhea", "vmtx", "VORG", "DSIG", "BASE"]
    options.hinting = False
    options.notdef_outline = True
    subsetter = Subsetter(options)
    subsetter.populate(unicodes=codes)
    subsetter.subset(font)
    return font


def booth_dot(work: Path) -> TTFont:
    korean = TTFont(str(NEODGM))
    base = set(korean.getBestCmap())
    used: set[int] = set()
    parts: list[str] = []
    slices = sorted(DOTGOTHIC.glob("dotgothic16-*-400-normal.woff"))
    japanese = DOTGOTHIC / "dotgothic16-japanese-400-normal.woff"
    for path in [japanese, *(item for item in slices if item != japanese)]:
        font = TTFont(str(path))
        codes = {code for code in font.getBestCmap() if code in JAPANESE or code not in base} - used
        if not codes:
            continue
        used |= codes
        font.flavor = None
        scale_upem(subset(font, codes), UNITS)
        parts.append(str(work / f"{len(parts)}.ttf"))
        font.save(parts[-1])
    first = str(work / "korean.ttf")
    subset(korean, base - used).save(first)
    merged: TTFont = Merger().merge([first, *parts])
    source = TTFont(str(NEODGM))
    for table, names in {
        "hhea": ("ascent", "descent", "lineGap"),
        "OS/2": (
            *("sTypoAscender", "sTypoDescender", "sTypoLineGap", "usWinAscent", "usWinDescent"),
            *("usWeightClass", "fsSelection"),
        ),
        "head": ("macStyle", "created", "modified"),
    }.items():
        for name in names:
            setattr(merged[table], name, getattr(source[table], name))
    records = merged["name"]
    records.names = []
    for identifier, value in {
        0: "Copyright (c) 2017-2021, Eunbin Jeong (Dalgona.) <project-neodgm@dalgona.dev>. "
        "Copyright 2020 The DotGothic16 Project Authors "
        "(https://github.com/fontworks-fonts/DotGothic16/)",
        1: "Booth Dot",
        2: "Regular",
        3: "Booth Dot 1.0",
        4: "Booth Dot",
        5: "Version 1.0",
        6: "BoothDot-Regular",
        13: "This Font Software is licensed under the SIL Open Font License, Version 1.1.",
        14: "https://openfontlicense.org",
    }.items():
        records.setName(value, identifier, 3, 1, 0x409)
    return merged


def main() -> None:
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for name, weight in (("D2Coding.ttf", 400), ("D2Coding-Bold.ttf", 700)):
        font = TTFont(
            str(D2CODING / f"d2coding-korean-{weight}-normal.woff"), recalcTimestamp=False
        )
        font.flavor = None
        font.save(str(OUTPUT / name))
    with tempfile.TemporaryDirectory() as work:
        font = booth_dot(Path(work))
        font.recalcTimestamp = False
        font.save(str(OUTPUT / "BoothDot.ttf"))
    for package in ("d2coding", "neodgm", "dotgothic16"):
        shutil.copyfile(
            ROOT / "app" / "licenses" / package / "LICENSE", OUTPUT / f"LICENSE-{package}"
        )


if __name__ == "__main__":
    main()
