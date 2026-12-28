"""CLI와 작업 대기열이 공유하는 진행 및 취소 인터페이스."""

import sys
from pathlib import Path
from typing import Protocol, TextIO


class JobCancelled(Exception):
    """사용자가 작업을 취소했다."""


class Progress(Protocol):
    def stage(self, name: str, total: int | None = None) -> None: ...

    def advance(self, done: int) -> None: ...

    def message(self, text: str) -> None: ...

    def saved(self, name: str, path: Path) -> None:
        """출력 파일 하나를 완성했다. 뒤에 실패하거나 취소해도 남는 파일이다."""

    def check_cancelled(self) -> None: ...


class NullProgress:
    def stage(self, name: str, total: int | None = None) -> None:
        pass

    def advance(self, done: int) -> None:
        pass

    def message(self, text: str) -> None:
        pass

    def saved(self, name: str, path: Path) -> None:
        pass

    def check_cancelled(self) -> None:
        pass


class SpanProgress:
    """안쪽 진행을 바깥 진행의 한 구간(`start`부터 `span`만큼)으로 옮긴다.

    안쪽 단계 이름·문구는 숨기고(바깥 문구를 지킨다) 취소는 전달한다.
    안쪽 단계가 다시 시작해도 바깥 진행은 뒤로 가지 않는다.
    """

    def __init__(self, outer: Progress, start: int, span: int) -> None:
        self.outer = outer
        self.start = start
        self.span = span
        self.total: int | None = None
        self.reached = 0

    def stage(self, name: str, total: int | None = None) -> None:
        self.total = total if total is not None and total > 0 else None

    def advance(self, done: int) -> None:
        if self.total is None:
            return
        part = self.span * min(max(done, 0), self.total) // self.total
        if part <= self.reached:
            return
        self.reached = part
        self.outer.advance(self.start + part)

    def message(self, text: str) -> None:
        pass

    def saved(self, name: str, path: Path) -> None:
        self.outer.saved(name, path)

    def check_cancelled(self) -> None:
        self.outer.check_cancelled()


class ConsoleProgress(NullProgress):
    def __init__(self, stream: TextIO | None = None) -> None:
        self.stream = stream if stream is not None else sys.stderr
        self.name = ""
        self.total: int | None = None
        self.last_percent = -1

    def stage(self, name: str, total: int | None = None) -> None:
        self.name, self.total, self.last_percent = name, total, -1
        if name == "separate" and total is None:
            self.message("보컬 분리 중...")

    def advance(self, done: int) -> None:
        if self.total is None or self.total <= 0:
            return
        percent = min(done * 100 // self.total, 100)
        if percent == self.last_percent:
            return
        self.last_percent = percent
        if self.name == "separate":
            print(
                f"\r  분리 {done}/{self.total} 구간",
                end="\n" if percent == 100 else "",
                file=self.stream,
                flush=True,
            )
        elif self.name == "download":
            print(
                f"\r  {percent:3d}% {done / 1_000_000:.1f}MB/{self.total / 1_000_000:.1f}MB",
                end="\n" if percent == 100 else "",
                file=self.stream,
                flush=True,
            )

    def message(self, text: str) -> None:
        print(text, file=self.stream, flush=True)
