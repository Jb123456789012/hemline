"""A copy of the app for someone else: the setup program where there is one, or else the source files as a zip.

Only the files named here go into the zip, so clothes, photos, keys and settings can never end up in it. The setup
program is made from the same folders, by windows/build.ps1.
"""
from __future__ import annotations

import io
import json
import os
import zipfile
from collections.abc import Iterator
from pathlib import Path

from . import config
from .config import BACKEND_DIR

APP_DIR = BACKEND_DIR.parent  # where the code is, whatever folder the data is kept in
NAME = "Hemline"
_FILES = (
    "install.bat", "start.bat", "reset-password.bat", "README.md", ".env.example", "package.json", "backend/requirements.txt", "backend/constraints.txt", "backend/windows-runtime.txt",
    "frontend/package.json", "frontend/package-lock.json", "frontend/next.config.ts", "frontend/tsconfig.json",
)
_FOLDERS = ("scripts", "windows", "mac", "docs", "backend/app", "backend/workflows", "frontend/src", "frontend/public")


def version() -> str:
    """The version of the files on this PC, which is newer than the running app until that is restarted."""
    try:
        return str(json.loads((APP_DIR / "frontend/src/lib/releases.json").read_text("utf-8"))[0]["version"])
    except (OSError, ValueError, LookupError):
        return ""


def setup_file() -> Path | None:
    """The setup program, if this PC has the one for this version. The installed app is a copy of it."""
    if config.MAC:
        return None  # the page gives the address to download it from instead
    if installed := os.environ.get("HEMLINE_SETUP"):
        path = Path(installed)
        return path if path.is_file() else None
    path = APP_DIR / "dist" / "Hemline-Setup.exe"
    try:
        same = path.with_suffix(".version").read_text("utf-8").strip() == version()
    except OSError:
        return None
    return path if same and path.is_file() else None


def _contents() -> Iterator[Path]:
    for name in _FILES:
        yield APP_DIR / name
    for folder in _FOLDERS:
        for path in sorted((APP_DIR / folder).rglob("*")):
            hidden = any(part.startswith(".") or part == "__pycache__" for part in path.relative_to(APP_DIR).parts)
            if path.is_file() and not hidden:
                yield path


def create() -> bytes:
    """The app as a zip with one folder in it. It is a few megabytes, so it fits in memory."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in _contents():
            archive.write(path, f"{NAME}/{path.relative_to(APP_DIR).as_posix()}")
    return buffer.getvalue()
