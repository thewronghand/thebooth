"""크기 검사 스크립트: 한도, 상한, 상한 낮추기."""

from scripts import lint_size


def _function(lines: int, params: str = "") -> str:
    return f"def f({params}):\n" + "    x = 1\n" * (lines - 1)


def test_only_sizes_over_the_limit_are_reported() -> None:
    limit = lint_size.LIMITS["function"]
    assert lint_size.measure("a.py", _function(limit)) == {}
    assert lint_size.measure("a.py", _function(limit + 1)) == {"function a.py:f": limit + 1}


def test_methods_and_params_are_named_by_their_path() -> None:
    params = ", ".join(f"p{i}" for i in range(lint_size.LIMITS["params"] + 1))
    text = f"class A:\n    def f({params}):\n        pass\n"
    assert lint_size.measure("a.py", text) == {"params a.py:A.f": lint_size.LIMITS["params"] + 1}


def test_growth_past_the_cap_fails_and_shrinking_asks_to_lower_it() -> None:
    key = "function a.py:f"
    assert lint_size.compare({key: 100}, {key: 100}) == []
    assert "101 (한도 100)" in lint_size.compare({key: 101}, {key: 100})[0]
    assert "--lower" in lint_size.compare({key: 99}, {key: 100})[0]
    assert "--lower" in lint_size.compare({}, {key: 100})[0]
    assert len(lint_size.compare({key: 100}, {})) == 1


def test_lowering_never_raises_or_adds_a_cap() -> None:
    caps = {"file a.py": 600, "file b.py": 600, "file c.py": 600}
    over = {"file a.py": 550, "file b.py": 700, "file new.py": 900}
    assert lint_size.lower(over, caps) == {"file a.py": 550, "file b.py": 600}
