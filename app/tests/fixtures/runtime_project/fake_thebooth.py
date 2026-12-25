"""테스트용 작은 사이드카: ready, HTTP와 stdin EOF 종료만 구현한다."""

import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from socketserver import TCPServer
from urllib.parse import parse_qs, urlparse

VERSION = "fixture-1"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, _format, *_args):
        pass

    def respond(self, status, body=b"", content_type="application/json"):
        self.send_response(status)
        origin = self.headers.get("Origin")
        if origin == os.environ.get("THEBOOTH_ALLOWED_ORIGINS"):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.respond(204)

    def do_GET(self):
        url = urlparse(self.path)
        token = os.environ["THEBOOTH_TOKEN"]
        if self.headers.get("Authorization") != f"Bearer {token}" and parse_qs(url.query).get(
            "token"
        ) != [token]:
            self.respond(401)
        elif url.path == "/health":
            self.respond(200, json.dumps({"ok": True, "version": VERSION}).encode())
        elif url.path == "/models":
            self.respond(200, b"[]")
        elif url.path == "/jobs/test/events":
            self.respond(200, b"event: done\ndata: {}\n\n", "text/event-stream")
        else:
            self.respond(404)

    def do_POST(self):
        if (
            self.path == "/shutdown"
            and self.headers.get("Authorization") == f"Bearer {os.environ['THEBOOTH_TOKEN']}"
        ):
            self.respond(200, b"{}")
            threading.Thread(target=self.server.shutdown, daemon=True).start()
        else:
            self.respond(401)


class Server(ThreadingHTTPServer):
    def server_bind(self):
        # HTTPServer는 여기서 127.0.0.1의 이름을 DNS로 찾아, 조회가 느린 기기에서 시작이 늦어진다.
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]


def main():
    server = Server(("127.0.0.1", 0), Handler)
    print(
        json.dumps({"event": "ready", "port": server.server_port, "version": VERSION}), flush=True
    )

    def watch_stdin():
        while os.read(0, 4096):
            pass
        server.shutdown()

    threading.Thread(target=watch_stdin, daemon=True).start()
    server.serve_forever()
    server.server_close()
