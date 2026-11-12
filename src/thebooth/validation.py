"""사용자에게 표시할 옵션 값을 한 줄로 제한한다."""


def option_value(value: str) -> str:
    return " ".join(value[:40].splitlines())
