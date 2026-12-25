"""폰 앱의 가사 색 표(`app/src/renderer/src/phone/subtitleColors.ts`)를 견줄 시험 자료.

색이나 자막 모양을 바꾸면 `uv run python -m tests.subtitle_theme_fixture`로 다시 만든다.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from tests.flat_options import subtitle_look
from tests.test_phone_subtitles import UNITS, aligned
from thebooth import lyric_theme, phone_fonts, subtitles
from thebooth.tone import Shade

FIXTURE = Path(__file__).resolve().parents[1] / "app" / "tests" / "fixtures" / "subtitleThemes.json"


def build() -> dict[str, Any]:
    ass = subtitles.generate_with_warnings(
        UNITS,
        aligned(),
        subtitle_look(
            box=True,
            ruby=True,
            title="종이배 놀이 #FFFFFF",
            artist="Sample Band",
            title_card=3,
            countdown=3,
            shade=Shade(((0.0, "dark"), (8.0, "light"))),
        ),
        faces=phone_fonts.faces(),
    )[0]
    return {
        "colors": {
            theme: {"text": text, "edge": edge}
            for theme, (text, edge) in lyric_theme.COLORS.items()
        },
        "subtitles": {theme: lyric_theme.recolor(ass, theme) for theme in lyric_theme.COLORS},
    }


if __name__ == "__main__":
    FIXTURE.write_text(
        json.dumps(build(), ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n"
    )
