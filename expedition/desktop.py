"""Launch only the bundled desktop runtime, with an explicitly selected data store."""

import json
import os
from pathlib import Path
import subprocess
import sys
import time


class DesktopUnavailable(ValueError):
    """The optional Electron runtime has not been installed."""


def launch(data_directory, root=None, *, hermes_home=None):
    root = Path(root) if root else Path(__file__).resolve().parent.parent
    runtime = root / "desktop"
    executable = runtime / "node_modules" / "electron" / "dist" / ("electron.exe" if os.name == "nt" else "electron")
    if os.name == "nt" and (runtime / "runtime" / "electron.exe").is_file():
        executable = runtime / "runtime" / "electron.exe"
    elif sys.platform == "darwin":
        executable = runtime / "node_modules" / "electron" / "dist" / "Electron.app" / "Contents" / "MacOS" / "Electron"
    if not executable.is_file():
        raise DesktopUnavailable(f"Desktop runtime is not installed. Run npm ci in {runtime}, then retry. The browser playground works without Electron.")
    data_directory = Path(data_directory).resolve()
    data_directory.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ)
    env.pop("ELECTRON_RUN_AS_NODE", None)
    if hermes_home is not None:
        env["HERMES_HOME"] = str(Path(hermes_home).resolve())
        env["HERMES_PYTHON"] = sys.executable
    options = {"creationflags": subprocess.CREATE_NO_WINDOW | subprocess.DETACHED_PROCESS} if os.name == "nt" else {"start_new_session": True}
    process = subprocess.Popen([str(executable), str(runtime), "--data-dir", str(data_directory), "--python", sys.executable],
                               cwd=root, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **options)
    readiness = data_directory / "desktop-ready.json"
    for _ in range(40):
        try:
            info = json.loads(readiness.read_text(encoding="utf-8"))
            if info.get("pid") == process.pid:
                return {"status": "started", "pid": process.pid}
        except (OSError, ValueError, KeyError):
            pass
        if process.poll() is not None:
            if process.returncode == 0:
                return {"status": "existing_instance", "message": "An instance for this profile is already running."}
            raise ValueError("The desktop runtime exited during startup. Run it from the desktop directory to see the startup error.")
        time.sleep(.2)
    return {"status": "starting", "pid": process.pid, "message": "Launch requested; desktop readiness has not been confirmed yet."}
