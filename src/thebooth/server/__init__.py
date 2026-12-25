"""Electron이 사용하는 127.0.0.1 전용 HTTP 사이드카."""

from __future__ import annotations

from thebooth.server.app import create_app, package_version
from thebooth.server.auth import allowed_origins
from thebooth.server.parent_watch import _detach_stdin, _watch_parent, watch_parent
from thebooth.server.responses import playback_response as _playback_response
from thebooth.server.routes.projects import SAVED_BUT_UNREADABLE
from thebooth.server.runner import serve
from thebooth.server.state import Roots

__all__ = [
    "SAVED_BUT_UNREADABLE",
    "Roots",
    "_detach_stdin",
    "_playback_response",
    "_watch_parent",
    "allowed_origins",
    "create_app",
    "package_version",
    "serve",
    "watch_parent",
]
