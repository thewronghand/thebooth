import os
import stat
import subprocess
from pathlib import Path
from typing import Any

import pytest

from tests.fake_ffmpeg import FakeProcess
from thebooth import lyrics, subtitles, video
from thebooth.align import Word


@pytest.mark.skipif(os.name == "nt", reason="Windows에서는 POSIX umask 권한이 적용되지 않음")
def test_new_ass_and_mp4_honor_umask(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    lyric_path = tmp_path / "lyrics.txt"
    lyric_path.write_text("あ", encoding="utf-8")
    units = lyrics.load(lyric_path)[1]
    ass, movie = tmp_path / "out.ass", tmp_path / "out.mp4"

    def popen(args: list[str], **kwargs: Any) -> FakeProcess:
        return FakeProcess(args, stderr=kwargs["stderr"])

    monkeypatch.setattr(subprocess, "Popen", popen)
    monkeypatch.setattr(video, "_audio_duration", lambda _audio, **_kwargs: 1.0)
    original_umask = os.umask(0o027)
    try:
        subtitles.write(ass, units, [[Word("あ", 1, 2, 1)]])
        video.render(ass, tmp_path / "mr.mp3", movie, tmp_path / "ffmpeg")
    finally:
        os.umask(original_umask)
    assert stat.S_IMODE(ass.stat().st_mode) == 0o640
    assert stat.S_IMODE(movie.stat().st_mode) == 0o640
