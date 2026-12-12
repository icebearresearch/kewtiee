"""Run bounded Hermes requests and track research progress."""
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import threading
import time
from uuid import uuid4

from .store import text_value


LIMIT = 180
RUNNING = {"connecting", "searching", "reading", "writing"}
ERRORS = {"unavailable", "searchFailed", "readFailed", "modelFailed", "invalidPostcard", "timeout"}


def hermes_python():
    if os.environ.get("HERMES_PYTHON"):
        return os.environ["HERMES_PYTHON"]
    if importlib.util.find_spec("hermes_cli"):
        return sys.executable
    root = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "hermes" if os.name == "nt" else Path.home() / ".hermes"
    path = root / "hermes-agent" / "venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    return str(path) if path.is_file() else sys.executable


def stop_worker(process):
    if process.poll() is not None:
        return
    # The managed Hermes interpreter can relaunch the worker as a child.
    try:
        if os.name == "nt":
            command = Path(os.environ["SystemRoot"]) / "System32" / "taskkill.exe"
            subprocess.run([str(command), "/PID", str(process.pid), "/T", "/F"],
                           creationflags=subprocess.CREATE_NO_WINDOW, timeout=4,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            os.killpg(process.pid, signal.SIGKILL)
    except (OSError, subprocess.TimeoutExpired):
        pass
    if process.poll() is None:
        process.kill()
    process.wait()


def _send_screen(pipe, screen):
    # A worker can exit during bootstrap or be cancelled before reading.
    try:
        with pipe:
            pipe.write(screen.encode("ascii"))
    except OSError:
        pass


def run_hermes(brief, progress):
    # Never put the topic, page content or credentials on the command line.
    worker = Path(__file__).with_name("hermes_worker.py").resolve()
    with tempfile.TemporaryDirectory(prefix="kewtiee-") as temp:
        folder = Path(temp)
        brief = brief.copy()
        screen = brief.pop("screen", None)
        if screen:
            brief["screen_attached"] = True
        (folder / "brief.json").write_text(json.dumps(brief), encoding="utf-8")
        env = {**os.environ, "PYTHONUTF8": "1"}
        if brief.get("mode") == "chat":
            env["HERMES_DISABLE_LAZY_INSTALLS"] = "1"
            # Keep the pet out of the invoking shell's live conversation.
            for name in ("HERMES_SESSION_ID", "HERMES_SESSION_KEY", "HERMES_SESSION_SOURCE",
                         "HERMES_GATEWAY_SESSION", "HERMES_KANBAN_TASK"):
                env.pop(name, None)
        process = subprocess.Popen([hermes_python(), str(worker), str(folder)], cwd=temp,
                                   env=env,
                                   start_new_session=os.name != "nt",
                                   creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                                   stdin=subprocess.PIPE if screen else subprocess.DEVNULL,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            if screen:
                # Keep images off disk and cancellation responsive during startup.
                threading.Thread(target=_send_screen, args=(process.stdin, screen), daemon=True).start()
            while process.poll() is None:
                phase = folder / "phase"
                progress(phase.read_text() if phase.exists() else "connecting")
                time.sleep(.5)
            if process.returncode or not (folder / "result.json").exists():
                return {"error": "unavailable"}
            return json.loads((folder / "result.json").read_text(encoding="utf-8"))
        finally:
            stop_worker(process)


class Research:
    def __init__(self, store, researcher=None):
        self.store = store
        self.run = researcher or run_hermes
        self.stop = threading.Event()

    def status(self, trip):
        if not trip:
            return None
        with self.store.connection() as db:
            job = db.execute("SELECT * FROM research WHERE trip_id=?", (trip["id"],)).fetchone()
        if not job:
            return "ready"
        if job["phase"] in RUNNING and time.time() - job["started"] >= LIMIT:
            return "timeout"
        return job["phase"]

    def explore(self, topic, language="en", expected_revision=None):
        prepared = self.store.prepare(topic, language, expected_revision)
        return self.resume(prepared["trip"]["id"])

    def resume(self, trip_id):
        trip_id = text_value(trip_id, "Trip ID", 32, 32)
        attempt = uuid4().hex
        # The desktop overlay and the plugin may serve the same profile.
        with self.store.connection(write=True) as db:
            trip = self.store.trip(db.execute(
                "SELECT * FROM trips WHERE id=? AND status='prepared'", (trip_id,)).fetchone())
            if not trip:
                raise ValueError("No pending trip.")
            job = db.execute("SELECT * FROM research WHERE trip_id=?", (trip_id,)).fetchone()
            if job and job["phase"] in RUNNING and time.time() - job["started"] < LIMIT:
                return {"trip_id": trip_id, "research": job["phase"]}
            db.execute("INSERT OR REPLACE INTO research VALUES (?,?,?,?)",
                       (trip_id, attempt, "connecting", time.time()))
        threading.Thread(target=self._work, args=(trip, attempt), daemon=True, name="kewtiee-research").start()
        return {"trip_id": trip_id, "research": "connecting"}

    def _work(self, trip, attempt):
        deadline = time.monotonic() + LIMIT
        key = (trip["id"], attempt)

        def set_phase(phase):
            with self.store.connection(write=True) as db:
                db.execute("UPDATE research SET phase=? WHERE trip_id=? AND attempt=?", (phase, *key))

        def progress(phase):
            if self.stop.is_set() or time.monotonic() >= deadline:
                raise TimeoutError
            with self.store.connection() as db:
                job = db.execute("SELECT phase FROM research WHERE trip_id=? AND attempt=?", key).fetchone()
            if not job:
                raise InterruptedError
            if phase in RUNNING and job["phase"] != phase:
                set_phase(phase)

        try:
            progress("connecting")
            result = self.run(self.store.brief(trip), progress)
            progress("writing")
            if "error" in result:
                set_phase(result["error"] if result["error"] in ERRORS else "unavailable")
                return
            self.store.save_postcard(trip["id"], attempt=attempt, **{
                k: result[k] for k in ("title", "body", "discovery", "sources")})
        except InterruptedError:
            return
        except TimeoutError:
            set_phase("timeout")
        except (KeyError, TypeError, ValueError):
            set_phase("invalidPostcard")
        except Exception:
            # Provider diagnostics may contain credentials. Only publish known states.
            set_phase("unavailable")
