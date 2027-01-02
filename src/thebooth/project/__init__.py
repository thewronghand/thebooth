"""프로젝트 파일(.booth)과 작업 공간 사이의 저장·열기.

프로젝트 파일에는 사용자가 만든 것(제목·설정·가사·타이밍 수정·배경)과 원곡 위치만 담는다.
분리 음원 같은 무거운 결과는 작업 공간(Library의 곡 폴더)에 두고, 원곡 해시가 같으면 다시 쓴다.
"""

from thebooth.project.file import SUFFIX, ProjectFile, check_path, read
from thebooth.project.legacy import export_legacy
from thebooth.project.opening import (
    OnConflict,
    OpenResult,
    SourceMissing,
    VideoDeferred,
    WorkspaceDirty,
    open_file,
)
from thebooth.project.workspace import save, state

__all__ = [
    "SUFFIX",
    "OnConflict",
    "OpenResult",
    "ProjectFile",
    "SourceMissing",
    "VideoDeferred",
    "WorkspaceDirty",
    "check_path",
    "export_legacy",
    "open_file",
    "read",
    "save",
    "state",
]
