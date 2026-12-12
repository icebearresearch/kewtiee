"""Install kewtiee into an explicitly selected Hermes profile."""

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys


FILES = ("plugin.yaml", "__init__.py", "README.md", "LICENSE")
DIRECTORIES = ("expedition", "static", "desktop")


def package_files(source):
    paths = [Path(name) for name in FILES]
    for directory in DIRECTORIES:
        for current, folders, files in os.walk(source / directory):
            folders[:] = [name for name in folders if name not in ("node_modules", "__pycache__", "runtime")]
            paths.extend((Path(current) / name).relative_to(source) for name in files if not name.endswith(".pyc"))
    return sorted(paths)


def manifest_name(source):
    match = re.search(r"^name: ([a-z][a-z0-9-]{1,63})$", (source / "plugin.yaml").read_text(encoding="utf-8"), re.MULTILINE)
    if not match:
        raise ValueError("Set an unquoted lowercase plugin identifier on the name line in plugin.yaml.")
    return match.group(1)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", required=True, type=Path, help="Exact Hermes profile directory")
    parser.add_argument("--desktop", action="store_true", help="Install the pinned Electron runtime with npm")
    parser.add_argument("--upgrade", action="store_true", help="Back up a previous installation before replacing it")
    args = parser.parse_args()
    try:
        import hermes_cli  # noqa: F401
    except ImportError as exc:
        raise SystemExit("Use the Python interpreter from your Hermes environment to install the plugin.") from exc
    source = Path(__file__).resolve().parent
    identifier = manifest_name(source)
    content = json.loads((source / "static" / "content.json").read_text(encoding="utf-8"))
    if not content.get("brand", {}).get("name", "").strip():
        raise SystemExit("Missing brand.name in static/content.json.")
    paths = package_files(source)
    if any(not (source / path).is_file() for path in paths) or not (source / "static" / "pet.html").is_file():
        raise SystemExit("The plugin package is incomplete.")
    home = args.home.resolve()
    destination = home / "plugins" / identifier
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm") if args.desktop else None
    if args.desktop and not npm:
        raise SystemExit("Install Node.js with npm for desktop mode, or omit --desktop for the browser preview.")
    if destination.is_symlink():
        raise SystemExit("The installation destination must not be a symbolic link.")
    changed = destination.exists() and any(not (destination / path).is_file() or (destination / path).read_bytes() != (source / path).read_bytes() for path in paths)
    if changed and not args.upgrade:
        raise SystemExit("An existing installation differs. Stop Hermes and use --upgrade to back it up before replacing files.")
    if changed:
        backup = home / "plugin-backups" / identifier / datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        shutil.copytree(destination, backup)
        print(f"Previous plugin backed up to {backup}")
    for path in paths:
        target = destination / path
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source / path, target)
    environment = dict(os.environ, HERMES_HOME=str(home), PYTHONUTF8="1")
    if args.desktop:
        subprocess.run([npm, "ci", "--no-audit", "--no-fund"], cwd=destination / "desktop", check=True)
    subprocess.run([sys.executable, "-m", "hermes_cli.main", "plugins", "enable", identifier], env=environment, check=True)
    print(f"Installed kewtiee: {destination}")
    print("Restart Hermes, then enter /kewtiee to meet Yuki.")


if __name__ == "__main__":
    main()
