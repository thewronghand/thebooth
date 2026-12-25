"""사이드카 프로세스 실행."""

from __future__ import annotations

import json
import os
import socket
import sys

import uvicorn

from thebooth.server.app import create_app, package_version
from thebooth.server.auth import allowed_origins, valid_token
from thebooth.server.parent_watch import watch_parent


def serve(port: int = 0) -> None:
    token = os.environ.get("THEBOOTH_TOKEN")
    if not valid_token(token):
        raise ValueError("THEBOOTH_TOKEN은 32자 이상이어야 합니다.")
    assert token is not None
    origins = allowed_origins(os.environ.get("THEBOOTH_ALLOWED_ORIGINS", ""))
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        if os.name == "nt":
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)  # type: ignore[attr-defined]
        sock.bind(("127.0.0.1", port))
        sock.listen(128)
        actual_port = sock.getsockname()[1]
        holder: list[uvicorn.Server] = []
        app = create_app(
            token, origins=origins, shutdown=lambda: setattr(holder[0], "should_exit", True)
        )

        class ReadyServer(uvicorn.Server):
            async def shutdown(self, sockets: list[socket.socket] | None = None) -> None:
                app.state.jobs.request_shutdown()
                app.state.frames.stop()
                await super().shutdown(sockets=sockets)

            async def startup(self, sockets: list[socket.socket] | None = None) -> None:
                await super().startup(sockets=sockets)
                if not self.should_exit:
                    print(
                        json.dumps(
                            {"event": "ready", "port": actual_port, "version": package_version()}
                        ),
                        flush=True,
                    )
                    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
                    sys.stdout = sys.stderr

        server = ReadyServer(
            uvicorn.Config(app, host="127.0.0.1", port=actual_port, access_log=False)
        )
        holder.append(server)

        def parent_closed() -> None:
            app.state.jobs.request_shutdown()
            app.state.frames.stop()
            server.should_exit = True

        watch_parent(parent_closed)
        server.run(sockets=[sock])
    finally:
        sock.close()
