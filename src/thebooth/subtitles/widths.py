"""글자 폭 어림과 글꼴 크기 맞추기."""

from __future__ import annotations

import sys
import unicodedata

from thebooth.subtitles.typefaces import Faces, Metrics


def width_factor(text: str) -> float:
    return sum(
        0.3 if c.isspace() else 1.0 if unicodedata.east_asian_width(c) in ("W", "F") else 0.55
        for c in text
    )


# macOS libass에서 Hiragino Sans와 Apple SD Gothic Neo를 45~81px로 실측했다.
# libass의 크기는 줄 높이 기준이라 글꼴마다 비율이 달라진다. 그래서 macOS가 아니면
# 이 표 대신 글꼴 파일의 진행폭을 쓰고(_box_advances), 글꼴을 못 읽을 때만 이 표를 쓴다.
_BOX_ASCII_GROUPS = {
    "JP": {
        0.19: "'",
        0.21: ",.:;il",
        0.23: "I",
        0.24: "j",
        0.26: "!",
        0.29: "*",
        0.3: "()",
        0.31: '"[]',
        0.32: "-|",
        0.33: "t",
        0.36: "_`",
        0.37: "fr",
        0.39: "/",
        0.4: "<>",
        0.41: "z",
        0.44: "^",
        0.45: "s",
        0.46: "J~",
        0.47: "?c",
        0.48: "FLaevxy",
        0.5: "+=ko",
        0.51: "Ehnu",
        0.52: "Zg",
        0.53: "$0123456789PSTbdpq",
        0.54: "#",
        0.56: "B",
        0.57: "RY",
        0.59: "CGKV",
        0.6: "AD",
        0.61: "HN",
        0.62: "OQUX",
        0.64: "&w",
        0.69: "@",
        0.7: "%",
        0.73: "M",
        0.76: "m",
        0.78: "W",
    },
    "PRON": {
        0.18: "'",
        0.21: ",.",
        0.22: "ijl",
        0.23: "!:;",
        0.24: "I|",
        0.28: "(",
        0.29: ")f",
        0.3: "/[]_",
        0.31: "-1rt",
        0.32: '"*',
        0.36: "?",
        0.37: "Js",
        0.39: "^c",
        0.4: "z",
        0.41: "<>",
        0.42: "+`a",
        0.43: "$57",
        0.44: "#=Lekvxy",
        0.45: "23FSg",
        0.47: "Zhnou",
        0.48: "69ETbdpq",
        0.49: "4C",
        0.5: "8PY",
        0.51: "B",
        0.52: "R",
        0.53: "K",
        0.54: "0AVX~",
        0.55: "&G",
        0.57: "DU",
        0.58: "HN",
        0.59: "OQ",
        0.64: "w",
        0.7: "Mm",
        0.73: "%",
        0.75: "@W",
    },
    "TRANS": {
        0.17: "'",
        0.19: ",.ijl",
        0.21: "!I",
        0.23: "|",
        0.24: ":;",
        0.26: ")",
        0.27: "(f",
        0.28: '"/_',
        0.29: "[]rt",
        0.3: "1",
        0.31: "*",
        0.34: "s",
        0.35: "J",
        0.36: "-",
        0.37: "?z",
        0.38: "^c",
        0.4: "akxy",
        0.41: "57ev",
        0.42: "$LS`g",
        0.43: "#F",
        0.44: "3=hnou~",
        0.45: "+2TZbdpq",
        0.46: "469EPY",
        0.48: "8<>CR",
        0.49: "BK",
        0.5: "AVX",
        0.52: "&0",
        0.53: "G",
        0.54: "DU",
        0.56: "HN",
        0.57: "OQ",
        0.61: "w",
        0.67: "Mm",
        0.69: "%",
        0.71: "W",
        0.73: "@",
    },
}
_BOX_ASCII_WIDTH = {
    style: {char: width for width, chars in groups.items() for char in chars}
    for style, groups in _BOX_ASCII_GROUPS.items()
}


_BOX_FACES = {"JP": "jp", "PRON": "kr-bold", "TRANS": "kr"}


def _box_advances(style: str, faces: Faces | None = None) -> Metrics | None:
    if faces is not None:
        return faces.advances(_BOX_FACES.get(style, "jp"))
    if sys.platform == "darwin":
        return None
    from thebooth import fonts as font_files

    metrics = font_files.advances(_BOX_FACES.get(style, "jp"))
    return metrics if metrics is not None and metrics[0] > 0 else None


def box_width_factor(
    text: str, style: str, faces: Faces | None = None, own: Metrics | None = None
) -> float:
    """`own`은 이 줄이 테마 글꼴을 쓸 때 그 글꼴의 폭이다."""
    total = 0.0
    widths = _BOX_ASCII_WIDTH.get(style, _BOX_ASCII_WIDTH["JP"])
    metrics = own if own is not None else _box_advances(style, faces)
    for char in text:
        if unicodedata.category(char) in ("Mn", "Me", "Cf"):
            continue
        elif metrics is not None and ord(char) in metrics[1]:
            total += metrics[1][ord(char)] / metrics[0]
        elif char.isspace():
            total += 0.24 if style == "JP" else 0.22
        elif char in widths:
            total += widths[char]
        elif 0xFF61 <= ord(char) <= 0xFF9F:
            total += 0.37  # 반각 가나는 전각 폭의 절반에 약간의 여유를 둔다.
        else:
            normalized = unicodedata.normalize("NFD", char)
            base = next((item for item in normalized if not unicodedata.combining(item)), "")
            if base in widths:
                total += widths[base]
            elif unicodedata.east_asian_width(char) in ("H", "Na"):
                total += 0.55
            else:
                total += 0.725
    return total


MAX_WIDTH = 1120.0


def fit_font(
    text: str,
    size: float,
    spacing: float,
    limit: float = MAX_WIDTH,
    own: Metrics | None = None,
) -> tuple[float | None, bool]:
    """720p 폭(`limit`)에서 글꼴 크기를 정한 뒤 해상도에 비례시킨다."""
    factor = width_factor(text) if own is None else box_width_factor(text, "JP", own=own)
    gaps = max(len(text) - 1, 0) * spacing
    if factor * size + gaps <= limit:
        return None, False
    fitted = max(size * 0.6, int((limit - gaps) / factor * 10) / 10)
    return fitted, factor * fitted + gaps > limit


def fit_card(text: str, size: float, own: Metrics | None = None) -> tuple[float | None, bool]:
    if own is not None:
        width = max(box_width_factor(text, "JP", own=own), 1.0)
        fitted = min(size, 1080 / width)
        return (fitted if fitted < size else None), width * size * 0.6 > 1080
    # 카드에는 최소 크기를 두지 않는다. 글자당 1em으로 폭을 넉넉히 잡는다.
    width = max(float(len(text)), width_factor(text), 1.0)
    fitted = min(size, 1080 / width)
    return (fitted if fitted < size else None), width * size * 0.6 > 1080


def jp_widths(
    text: str, size: float, faces: Faces | None = None, own: Metrics | None = None
) -> list[float]:
    from thebooth import fonts as font_files

    metrics: Metrics | None = own
    if metrics is None:
        metrics = font_files.jp_advances() if faces is None else faces.advances("jp")
    # 진행폭과 같은 단위인 libass 면 높이로 나눠 ASS 글자 크기에 맞춘다.
    return [
        size * metrics[1][ord(char)] / metrics[0]
        if metrics is not None and metrics[0] > 0 and ord(char) in metrics[1]
        else size * width_factor(char)
        for char in text
    ]


# 줄에서 앵커의 자리(왼쪽 끝에서 잰 비율)
ANCHOR_SHARE = {7: 0.0, 8: 0.5, 9: 1.0}


def ruby_positions(
    text: str,
    groups: tuple[tuple[int, int, str], ...],
    size: float,
    x: float,
    anchor: int,
    faces: Faces | None = None,
    own: Metrics | None = None,
    spacing: float = 1.0,
) -> list[float]:
    widths = jp_widths(text, size, faces, own)
    # libass는 마지막 글자의 진행폭에도 Spacing을 더한 폭으로 앵커를 잡는다.
    # https://github.com/libass/libass/blob/0.17.5/libass/ass_render.c#L820-L834
    # https://github.com/libass/libass/blob/0.17.5/libass/ass_render.c#L2020-L2044
    total = sum(widths) + len(text) * spacing
    left = x - total * ANCHOR_SHARE[anchor]
    return [
        left
        + sum(widths[:start])
        + start * spacing
        + (sum(widths[start:end]) + (end - start) * spacing) / 2
        for start, end, _ in groups
    ]
