"""Loopback-only service for Yuki and her browser preview."""

import argparse
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
from pathlib import Path
import secrets
import sqlite3
import threading
from urllib.parse import urlsplit
import webbrowser

from .store import Store
from .research import Research
from .chat import MAX_SCREEN_LENGTH, PetChat
from .history import HistoryUnavailable
from . import activity
from .reminders import Reminders


STATIC = Path(__file__).resolve().parent.parent / "static"
ASSETS = {"/": "pet.html", "/content.json": "content.json", "/favicon.svg": "favicon.svg",
          "/motion.js": "motion.js", "/cels/yuki/flow.bin": "cels/yuki/flow.bin",
          "/pet": "pet.html", "/pet.js": "pet.js", "/pet.css": "pet.css", "/pet-engine.js": "pet-engine.js",
          "/chat": "chat.html", "/chat.js": "chat.js", "/chat.css": "chat.css",
          "/flight": "flight.html", "/flight.js": "flight.js",
          "/window-seat.js": "window-seat.js",
          "/reminders.js": "reminders.js", "/companion.js": "companion.js", "/activity.js": "activity.js",
          "/pet-cels.js": "pet-cels.js", "/cels.json": "cels.json"}
for action in json.loads((STATIC / "cels.json").read_text(encoding="utf-8"))["yuki"]:
    atlas = f"cels/yuki/{action}.png"
    ASSETS["/" + atlas] = atlas


class PetServer:
    def __init__(self, store, port=0, researcher=None, responder=None):
        self.store = store
        self.research = Research(store, researcher)
        self.chat = PetChat(store, self.research.stop, responder)
        reminders = Reminders(store.directory)
        sheets = json.loads((STATIC / "cels.json").read_text(encoding="utf-8"))
        sheets = {key: sheets[key] for key in store.characters}
        self.token = secrets.token_urlsafe(32)
        server = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

            def reply(self, status, payload, content_type="application/json; charset=utf-8"):
                data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if isinstance(payload, dict) else payload
                self.send_response(status)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Content-Type-Options", "nosniff")
                self.send_header("Referrer-Policy", "no-referrer")
                self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
                self.end_headers()
                self.wfile.write(data)

            def authorized(self, api=False):
                port = server.httpd.server_port
                hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
                if self.headers.get("Host") not in hosts:
                    self.reply(403, {"error": "Invalid local host."})
                    return False
                origin = self.headers.get("Origin")
                if origin and origin not in {f"http://{host}" for host in hosts}:
                    self.reply(403, {"error": "Cross-origin requests are not allowed."})
                    return False
                if api and not hmac.compare_digest(self.headers.get("Authorization", "").encode("utf-8"), f"Bearer {server.token}".encode("utf-8")):
                    self.reply(401, {"error": "Open the local link supplied by Hermes to reconnect."})
                    return False
                return True

            def do_GET(self):
                path = urlsplit(self.path).path
                if not self.authorized(api=path.startswith("/api/")):
                    return
                try:
                    if path == "/api/state":
                        state = server.store.companions()
                        state["research"] = server.research.status(state["active_trip"])
                        self.reply(200, state)
                    elif path == "/api/journal":
                        from urllib.parse import parse_qs
                        query = parse_qs(urlsplit(self.path).query)
                        self.reply(200, server.store.journal(offset=int(query.get("offset", ["0"])[0])))
                    elif path == "/api/pet/activity":
                        result = activity.snapshot(store.directory)
                        try:
                            result.update(reminders.items(due_only=True))
                        except sqlite3.Error:
                            pass
                        self.reply(200, result)
                    elif path == "/api/pet/reminders":
                        self.reply(200, reminders.items())
                    elif path == "/api/pet":
                        from urllib.parse import parse_qs
                        query = parse_qs(urlsplit(self.path).query)
                        self.reply(200, server.store.pet_profile(query.get("character_id", [""])[0]))
                    elif path == "/cels.json":
                        self.reply(200, sheets)
                    elif path.startswith("/cels/") and path.split("/")[2] not in sheets:
                        self.reply(404, {"error": "Not found."})
                    elif path in ASSETS:
                        asset = STATIC / ASSETS[path]
                        self.reply(200, asset.read_bytes(), mimetypes.guess_type(asset.name)[0] or "application/octet-stream")
                    else:
                        self.reply(404, {"error": "Not found."})
                except ValueError as exc:
                    self.reply(400, {"error": str(exc)})
                except (OSError, sqlite3.Error):
                    self.reply(503, {"error": "Local storage is unavailable. Please retry."})

            def do_POST(self):
                if not self.authorized(api=True):
                    return
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                    limit = MAX_SCREEN_LENGTH + 24576 if self.path == "/api/pet/chat" else 12288
                    if not 0 < length <= limit:
                        self.reply(413, {"error": "Request too large or empty."})
                        return
                    if self.headers.get("Content-Type", "").split(";")[0] != "application/json":
                        self.reply(415, {"error": "Use application/json."})
                        return
                    payload = json.loads(self.rfile.read(length))
                    if not isinstance(payload, dict):
                        raise ValueError("Request must be an object.")
                    routes = {"/api/prepare": server.store.prepare,
                              "/api/explore": server.research.explore,
                              "/api/resume": server.research.resume,
                              "/api/cancel": server.store.cancel,
                              "/api/pet/chat": server.chat.ask,
                              "/api/pet/chat/stop": server.chat.cancel,
                              "/api/pet/memory": server.store.pet_memory,
                              "/api/pet/memory/save": server.store.configure_memory,
                              "/api/pet/memory/clear": server.store.clear_chat,
                              "/api/pet/event": server.store.pet_event}
                    routes["/api/pet/activity/detail"] = lambda task_id: activity.detail(store.directory, task_id)
                    routes["/api/pet/reminders"] = reminders.change
                    operation = routes.get(urlsplit(self.path).path)
                    if operation is None:
                        self.reply(404, {"error": "Not found."})
                        return
                    self.reply(200, operation(**payload))
                except HistoryUnavailable:
                    self.reply(200, {"error": "chatSyncError"})
                except (ValueError, TypeError, UnicodeError) as exc:
                    self.reply(400, {"error": str(exc)})
                except (OSError, sqlite3.Error):
                    self.reply(503, {"error": "Local storage is unavailable. Please retry."})

        class LocalServer(ThreadingHTTPServer):
            def get_request(self):
                connection, address = super().get_request()
                connection.settimeout(10)
                return connection, address

        self.httpd = LocalServer(("127.0.0.1", port), Handler)
        self.httpd.daemon_threads = True
        self.thread = threading.Thread(target=self.httpd.serve_forever, name="kewtiee-server", daemon=True)

    @property
    def url(self):
        return f"http://127.0.0.1:{self.httpd.server_port}/#token={self.token}"

    def start(self):
        self.thread.start()
        return self.url

    def close(self):
        self.research.stop.set()
        if self.thread.is_alive():
            self.httpd.shutdown()
            self.thread.join(timeout=5)
        self.httpd.server_close()


def main():
    parser = argparse.ArgumentParser(description="Run Yuki's local browser preview.")
    parser.add_argument("--data-dir", type=Path, required=True, help="Use the same plugin-data/kewtiee directory as your Hermes profile")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--open", action="store_true")
    args = parser.parse_args()
    server = PetServer(Store(args.data_dir), args.port)
    server.start()
    print(server.url, flush=True)
    print("Keep this process running while using Yuki. Press Ctrl+C to stop.", flush=True)
    if args.open:
        webbrowser.open(server.url)
    try:
        server.thread.join()
    except KeyboardInterrupt:
        pass
    finally:
        server.close()


if __name__ == "__main__":
    main()
