"""저장 위치. 개발·CLI·앱이 같은 폴더를 공유하도록 platformdirs 기준으로 하나만 둔다."""

import os
from pathlib import Path

from platformdirs import user_cache_path, user_data_path, user_log_path

APP_NAME = "thebooth"


def data_dir() -> Path:
    """사용자 데이터 폴더 (macOS: ~/Library/Application Support/thebooth)."""
    return user_data_path(APP_NAME, appauthor=False)


def models_dir() -> Path:
    return data_dir() / "models"


def songs_dir() -> Path:
    """캐시와 별도로 보존하는 사용자 곡 보관함."""
    return data_dir() / "songs"


def cache_dir() -> Path:
    """분리 결과 캐시 (macOS: ~/Library/Caches/thebooth). 지워도 다시 만들 수 있는 것만 둔다."""
    return user_cache_path(APP_NAME, appauthor=False)


def align_log_dir() -> Path:
    """데이터 폴더를 XDG로 격리한 실행은 기록도 같은 격리 영역에 둔다."""
    override = os.environ.get("XDG_DATA_HOME", "")
    if override and Path(override).is_absolute():
        return data_dir() / "Logs" / "align"
    return user_log_path(APP_NAME, appauthor=False) / "align"


def log_dir() -> Path:
    """기록 파일 폴더. 정렬 기록 폴더(Logs/align)의 상위 Logs를 같이 쓴다."""
    return align_log_dir().parent
