"""CLI와 작업 대기열이 공유하는 진행 및 취소 인터페이스."""

import sys
from pathlib import Path
from typing import Protocol, TextIO


class JobCancelled(Exception):
    """사용자가 작업을 취소했다. 완료된 출력 경로를 보존한다."""

    def __init__(self, partial: dict[str, Path] | None = None) -> None:
        super().__init__()
        self.partial = partial


class Progress(Protocol):
    def stage(self, name: str, total: int | None = None) -> None: ...

    def advance(self, done: int) -> None: ...

    def message(self, text: str) -> None: ...

    def check_cancelled(self) -> None: ...


class NullProgress:
    def stage(self, name: str, total: int | None = None) -> None:
        pass

    def advance(self, done: int) -> None:
        pass

    def message(self, text: str) -> None:
        pass

    def check_cancelled(self) -> None:
        pass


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
