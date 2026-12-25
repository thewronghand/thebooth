from pathlib import Path

import pytest
from typer.testing import CliRunner

from tests.test_pipeline import _song
from thebooth import cli, keys, pipeline

SHIFT = keys.GENDER_SHIFT_SEMITONES


@pytest.mark.parametrize(
    ("gender", "steps", "expected"),
    [
        (None, -2, -2),
        ("m2f", 0, SHIFT),
        ("f2m", 0, -SHIFT),
        ("m2f", -1, SHIFT - 1),
        ("f2m", 2, -SHIFT + 2),
        ("m2f", 12 - SHIFT, 12),  # 경계 포함
        ("f2m", -12 + SHIFT, -12),
    ],
)
def test_total_semitones(gender: keys.GenderSwitch | None, steps: int, expected: int) -> None:
    assert keys.total_semitones(gender, steps) == expected


@pytest.mark.parametrize(("gender", "steps"), [("m2f", 13 - SHIFT), ("f2m", -13 + SHIFT)])
def test_total_semitones_rejects_over_12(gender: keys.GenderSwitch, steps: int) -> None:
    with pytest.raises(ValueError, match="±12"):
        keys.total_semitones(gender, steps)


def test_describe() -> None:
    assert keys.describe(None, -2) == "키 -2반음"
    assert keys.describe("m2f", -1) == f"남→여 +{SHIFT}, 키 -1 → {SHIFT - 1:+d}반음"
    assert keys.describe("f2m", 0) == f"여→남 -{SHIFT}, 키 +0 → {-SHIFT:+d}반음"


def _capture_make(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> list[int]:
    seen: list[int] = []

    def fake_make(
        _input: Path, output: Path, semitones: int, *_args: object, **_kw: object
    ) -> pipeline.MakeResult:
        seen.append(semitones)
        return pipeline.MakeResult(output, None, True, None)

    monkeypatch.setattr(pipeline, "make", fake_make)
    return seen


def test_cli_gender_adds_to_key(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    seen = _capture_make(monkeypatch, tmp_path)
    args = ["make", str(_song(tmp_path)), "-o", str(tmp_path / "x.mp3")]
    result = CliRunner().invoke(cli.app, [*args, "--gender", "m2f", "-k", "-1"])
    assert result.exit_code == 0, result.output
    assert seen == [SHIFT - 1]
    assert f"남→여 +{SHIFT}, 키 -1 → {SHIFT - 1:+d}반음" in result.output
    CliRunner().invoke(cli.app, [*args, "--gender", "f2m"])
    CliRunner().invoke(cli.app, [*args, "-k", "3"])
    assert seen == [SHIFT - 1, -SHIFT, 3]


@pytest.mark.parametrize("extra", [["--gender", "m2f", "-k", "8"], ["--gender", "x"]])
def test_cli_gender_rejects_before_processing(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, extra: list[str]
) -> None:
    seen = _capture_make(monkeypatch, tmp_path)
    result = CliRunner().invoke(
        cli.app, ["make", str(_song(tmp_path)), "-o", str(tmp_path / "x.mp3"), *extra]
    )
    assert result.exit_code == 2
    assert seen == []  # 분리 전에 막는다
