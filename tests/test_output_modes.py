import os
import stat
import subprocess
from pathlib import Path

import pytest

from thebooth import lyrics, subtitles, video
from thebooth.align import Word


@pytest.mark.skipif(os.name == "nt", reason="Windows에서는 POSIX umask 권한이 적용되지 않음")
def test_new_ass_and_mp4_honor_umask(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    lyric_path = tmp_path / "lyrics.txt"
    lyric_path.write_text("あ", encoding="utf-8")
    units = lyrics.load(lyric_path)[1]
    ass, movie = tmp_path / "out.ass", tmp_path / "out.mp4"

    def run(args: list[str], **_kwargs: object) -> subprocess.CompletedProcess[str]:
        Path(args[-1]).write_bytes(b"fake video")
        return subprocess.CompletedProcess(args, 0, "", "")

    monkeypatch.setattr(subprocess, "run", run)
    original_umask = os.umask(0o027)
    try:
        subtitles.write(ass, units, [[Word("あ", 1, 2, 1)]])
        video.render(ass, tmp_path / "mr.mp3", movie, tmp_path / "ffmpeg")
    finally:
        os.umask(original_umask)
    assert stat.S_IMODE(ass.stat().st_mode) == 0o640
    assert stat.S_IMODE(movie.stat().st_mode) == 0o640
