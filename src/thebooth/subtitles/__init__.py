"""가사 자막(ASS) 만들기와, 사람이 고친 ASS에 박스 설정 입히기."""

from __future__ import annotations

from thebooth.subtitle_look import SubtitleExtras, SubtitleLook
from thebooth.subtitles.compose import generate, generate_with_warnings
from thebooth.subtitles.edited import configure_edited_ass, has_box_events
from thebooth.subtitles.files import write
from thebooth.subtitles.typefaces import Faces, Metrics

__all__ = [
    "Faces",
    "Metrics",
    "SubtitleExtras",
    "SubtitleLook",
    "configure_edited_ass",
    "generate",
    "generate_with_warnings",
    "has_box_events",
    "write",
]
