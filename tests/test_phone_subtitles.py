"""폰용 자막 글꼴. PC 자막은 폰용 글꼴을 들이기 전과 한 글자도 다르지 않아야 한다."""

from __future__ import annotations

import hashlib
import sys
from typing import Any

import pytest

from tests.flat_options import subtitle_look
from thebooth import fonts, phone_fonts, subtitles
from thebooth.align import Word
from thebooth.lyrics import LyricUnit
from thebooth.melody import Note
from thebooth.subtitles.widths import ruby_positions
from thebooth.visualizer.common import Scene


def unit(
    text: str,
    number: int,
    pronunciation: str | None = None,
    translation: str | None = None,
    ruby: tuple[tuple[int, int, str], ...] = (),
) -> LyricUnit:
    weights = tuple(0 if char.isspace() else 1 for char in text)
    return LyricUnit(
        text, (number,), (number - 1,), pronunciation, translation, weights, (text,), ruby
    )


UNITS = [
    unit(
        "夜明けの窓辺に", 1, "요아케노 마도베니", "새벽 창가에", ((0, 2, "よあ"), (4, 6, "まどべ"))
    ),
    unit("Blue 電車 が走る", 2, "블루 덴샤가 하시루", "Blue 전차가 달린다", ((5, 7, "でんしゃ"),)),
    unit("종이배를 띄워 둔 오후", 3, None, "A paper boat, 3pm"),
    unit(
        "とても長い長い影が坂道の向こうまで伸びていく午後", 4, "토테모 나가이 나가이", "긴 그림자"
    ),
]


def aligned() -> list[Any]:
    result = []
    for index, item in enumerate(UNITS):
        start = 6.0 + index * 4.0
        step = 3.0 / len(item.text)
        result.append(
            [
                Word(char, start + at * step, start + (at + 1) * step, 1.0)
                for at, char in enumerate(item.text)
                if not char.isspace()
            ]
        )
    return result


CASES: dict[str, dict[str, Any]] = {
    "plain": {},
    "box": {"box": True},
    "full": {
        "box": True,
        "ruby": True,
        "title": "종이배",
        "artist": "Sample Band",
        "title_card": 4.0,
        "countdown": 3.0,
    },
    "1080p": {
        "resolution": "1920x1080",
        "box": True,
        "ruby": True,
        "title": "紙の舟",
        "title_card": 3.0,
    },
}
SCENES = {"full": Scene([Note(6.0, 7.0, 60)], "radar", "bars", ())}


@pytest.fixture(params=["darwin", "win32"])
def system(request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch) -> str:
    """시스템 글꼴 파일에 기대지 않게 이름과 폭을 고정한 PC."""

    def advances(key: str) -> tuple[int, dict[int, int]]:
        return 1300, {code: 500 + code % 400 + len(key) for code in range(0x20, 0xD7A4)}

    monkeypatch.setattr(sys, "platform", request.param)
    monkeypatch.setattr(fonts, "advances", advances)
    monkeypatch.setattr(fonts, "jp_advances", lambda: advances("jp"))
    return str(request.param)


PC_DIGESTS = {
    "darwin-plain": "5ab8f819d5775a570a35ae59d1f3739dcb78728dd257e7ec35c407b02eb960a7",
    "darwin-box": "207edef60dc130f757c53591f451fd165f4e02e4ee233f372a6946973b1faa86",
    "darwin-full": "80cc7a38ca4a513120e2812fbaacac6bed88107c1193895e41f0821a2c05ff63",
    "darwin-1080p": "27e7c12e6ce9d9dceea843b352ed4b272ce50a905cdc505b25b4fb0ba8ab3217",
    "win32-plain": "d381758224f2573df070995c4a8cb8b2bee915a92104aab89a6dadf0123c9782",
    "win32-box": "aa81f7afe1df7dbd9c87535d9e258c77aab304a2c84b2dea7db5db7449666206",
    "win32-full": "b5364f990b47e33af3bc1d2b83d5857f6c7500510207f6aa7e93895a199b4d79",
    "win32-1080p": "e3ad5aec28d740e6f1c3220435c505cc7ae37d39b32b04870adac7d947f907ed",
}


@pytest.mark.parametrize("case", list(CASES))
def test_pc_subtitles_without_the_outline_stay_byte_identical(system: str, case: str) -> None:
    ass, _ = subtitles.generate_with_warnings(
        UNITS,
        aligned(),
        subtitle_look(**CASES[case], outlines_off=("lyrics",)),
        visualizer=SCENES.get(case),
    )
    digest = hashlib.sha256(ass.encode("utf-8")).hexdigest()
    assert digest == PC_DIGESTS[f"{system}-{case}"]


SYSTEM_FONTS = ("Hiragino", "Apple SD Gothic", "Yu Gothic", "Malgun", "Menlo", "Consolas")


@pytest.mark.parametrize("case", list(CASES))
def test_phone_subtitles_name_only_public_fonts_and_do_not_depend_on_the_pc(
    system: str, case: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    ass, _ = subtitles.generate_with_warnings(
        UNITS,
        aligned(),
        subtitle_look(**CASES[case]),
        visualizer=SCENES.get(case),
        faces=phone_fonts.faces(),
    )
    families = {line.split(",")[1] for line in ass.splitlines() if line.startswith("Style: ")}
    assert families == {"Noto Sans CJK JP", "Noto Sans CJK KR"}
    assert not any(name in ass for name in SYSTEM_FONTS)
    monkeypatch.setattr(sys, "platform", "linux")
    monkeypatch.setattr(fonts, "advances", lambda _key: None)
    monkeypatch.setattr(fonts, "jp_advances", lambda: None)
    again, _ = subtitles.generate_with_warnings(
        UNITS,
        aligned(),
        subtitle_look(**CASES[case]),
        visualizer=SCENES.get(case),
        faces=phone_fonts.faces(),
    )
    assert again == ass


def test_phone_widths_come_from_the_pinned_fonts() -> None:
    height, widths = phone_fonts.advances("jp")
    assert height == 1448
    assert (widths[ord("夜")], widths[ord("あ")], widths[ord("가")]) == (1000, 1000, 920)
    assert widths[ord("A")] != phone_fonts.advances("kr")[1][ord("A")]
    assert phone_fonts.advances("kr-bold") == phone_fonts.advances("jp")
    # 앞 글자들의 폭과 글자 사이 1px을 더한 자리의 가운데에 루비가 온다.
    (center,) = ruby_positions("夜明け", ((1, 2, "あ"),), 54, 80, 7, phone_fonts.faces())
    advance = 54 * 1000 / 1448
    assert center == pytest.approx(80 + advance + 1 + (advance + 1) / 2)


def test_required_fonts_list_only_what_the_screen_uses() -> None:
    every = phone_fonts.required(subtitles=True, visualizer=True)
    assert [(face["key"], face["family"], face["version"]) for face in every] == [
        ("jp", "Noto Sans CJK JP", "2.004"),
        ("kr", "Noto Sans CJK KR", "2.004"),
        ("kr-bold", "Noto Sans CJK KR", "2.004"),
        ("mono", "DejaVu Sans Mono", "2.37"),
        ("mono-bold", "DejaVu Sans Mono", "2.37"),
    ]
    assert all(len(face["sha256"]) == 64 for face in every)
    assert phone_fonts.required(subtitles=False, visualizer=False) == []
