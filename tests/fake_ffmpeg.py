"""테스트에서 ffmpeg 하위 프로세스의 스트림과 종료를 흉내 낸다."""

import io
from pathlib import Path
from typing import TextIO


class FakeProcess:
    def __init__(
        self,
        command: list[str],
        *,
        stderr: TextIO,
        progress: str = "",
        error: str = "",
        returncode: int | None = 0,
    ) -> None:
        self.stdout = io.StringIO(progress)
        self.returncode = returncode
        self.terminated = False
        self.killed = False
        stderr.write(error)
        stderr.flush()
        Path(command[-1]).write_bytes(b"fake video")

    def poll(self) -> int | None:
        return self.returncode

    def terminate(self) -> None:
        self.terminated = True
        self.returncode = -15

    def kill(self) -> None:
        self.killed = True
        self.returncode = -9

    def wait(self, timeout: float | None = None) -> int:
        assert self.returncode is not None
        return self.returncode
