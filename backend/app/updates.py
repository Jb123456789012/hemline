"""New versions: finds them on the app's own Releases page, fetches the new app files and hands them to the Windows or Mac app.

Only for the installed app. The Windows program (windows/Tray.cs and Setup.cs) or the Mac one (mac/App.swift and
Installer.swift) puts the files in place and stays the same itself. It says how far it is in a small file, because this server is restarted along
the way. When a new version can't do without a newer Windows program, people are asked to get the setup file again.
"""
from __future__ import annotations

import asyncio
import hashlib
import logging
import os
import re
import shutil
import subprocess
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx

from .language import later, t
from . import config, share

log = logging.getLogger(__name__)

PROJECT = "Jb123456789012/hemline"
# Another address only for trying an update out, see docs/developers.md.
RELEASES = os.environ.get("HEMLINE_RELEASES", f"https://api.github.com/repos/{PROJECT}/releases/latest")
FILE = f"Hemline-update-{'mac-' if config.MAC else ''}{os.environ.get('HEMLINE_EDITION', '1')}.zip"
SETUP_FILE = "Hemline.dmg" if config.MAC else "Hemline-Setup.exe"
# The newest version may not be out for the Mac yet, so its file has a place of its own.
SETUP_ADDRESS = f"https://github.com/{PROJECT}/releases/{'download/mac-download' if config.MAC else 'latest/download'}/{SETUP_FILE}"
FOLDER = config.ROOT_DIR / "update"
PACKAGE = FOLDER / "app.zip"
NOTE = config.ROOT_DIR / "update.txt"  # written by the Windows program: how far it is, or what went wrong

LOOK_AGAIN = 6 * 3600
AFTER_A_FAILURE = 1800
AT_LEAST = 30  # seconds between two looks, also when someone presses the button
STARTS_WITHIN = 120
IS_SILENT_AFTER = 60
OFFLINE = later("Hemline couldn't check for updates. Check that the computer is connected to the internet, then try again.")
STOPPED = later("The update didn't finish. Hemline still works as before. Try again.")
# What the Windows and Mac programs write in their note. They only know English, so it is translated when it is read.
STEPS = tuple(map(later, (
    "Downloading what the app runs on", "Downloading the part that cuts clothes out of photos", "Unpacking",
    "Checking that everything works", "Starting the new version", "Setting up the photo tools",
)))


@dataclass(frozen=True)
class Release:
    version: str
    changes: list[str]
    url: str = ""  # empty when it needs the setup file
    size: int = 0
    sha256: str = ""


@dataclass
class State:
    phase: str = "none"  # none, downloading, installing or failed
    progress: float = 0
    message: str = ""


class UpdateError(Exception):
    """A message for the person who pressed the button."""


def _number(version: str) -> tuple[int, ...]:
    return tuple(int(part) for part in re.findall(r"\d+", version))


def is_newer(version: str, than: str) -> bool:
    return _number(version) > _number(than)


def read_release(data: dict[str, Any]) -> Release | None:
    """None when there's nothing in it for this app."""
    version = data["tag_name"].lstrip("v")
    changes = [line[2:].strip() for line in (data.get("body") or "").splitlines() if line.startswith("- ")]
    assets = {asset["name"]: asset for asset in data.get("assets", [])}
    package = assets.get(FILE)
    if package and re.fullmatch(r"sha256:[0-9a-f]{64}", package.get("digest") or ""):
        return Release(version, changes, package["browser_download_url"], package["size"], package["digest"].removeprefix("sha256:"))
    return Release(version, changes) if SETUP_FILE in assets else None


def program() -> Path | None:
    """The installed Windows app. None when the app runs from its source, which is updated in other ways."""
    installed = os.environ.get("HEMLINE_SETUP")
    return Path(installed) if installed and Path(installed).is_file() else None


def remover() -> str | None:
    """How this copy is taken off the computer: by its own window, or by hand with a program from before it had one."""
    if program() is None:
        return None
    return "window" if os.environ.get("HEMLINE_REMOVER") else "byHand"


@dataclass
class Updates:
    http: httpx.AsyncClient
    state: State = field(default_factory=State)
    _found: Release | None = None
    _looked: float = 0
    _next: float = 0
    _launched: float = 0
    _task: asyncio.Task[None] | None = None
    _lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    def tidy_up(self) -> None:
        """The files of an update that is done."""
        shutil.rmtree(FOLDER, ignore_errors=True)

    async def newest(self, now: bool = False) -> Release | None:
        """The newer version, if there is one. Asks GitHub a few times a day, or `now`."""
        async with self._lock:
            clock = time.monotonic()
            if clock >= self._next or (now and clock - self._looked >= AT_LEAST):
                self._looked, self._next = clock, clock + AFTER_A_FAILURE
                try:
                    answer = await self.http.get(RELEASES, timeout=10, follow_redirects=True, headers={"Accept": "application/vnd.github+json", "User-Agent": "Hemline"})
                    self._found = read_release(answer.raise_for_status().json()) if answer.status_code != 404 else None  # nothing released yet
                    self._next = clock + LOOK_AGAIN
                except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
                    log.info("No answer about new versions: %s", exc)
                    if now:
                        raise UpdateError(t(OFFLINE)) from exc
        found = self._found
        return found if found and is_newer(found.version, share.version()) else None

    def current(self) -> State:
        """How far an update is. The part that the Windows program does is read from its note."""
        if self.state.phase == "downloading":
            return self.state
        try:
            first, _, message = NOTE.read_text("utf-8-sig").partition("\n")
            silent = time.time() - NOTE.stat().st_mtime
        except OSError:
            if self.state.phase == "installing" and time.monotonic() - self._launched > STARTS_WITHIN:
                self.state = State("failed", message=t(STOPPED))
            return self.state
        if first.strip() == "failed":
            return State("failed", message=t(message.strip()))
        if silent > IS_SILENT_AFTER:
            return State("failed", message=t(STOPPED))
        try:
            return State("installing", 0.1 + 0.9 * float(first), t(message.strip()))
        except ValueError:  # caught while it was being written
            return State("installing", self.state.progress, self.state.message)

    async def start(self) -> None:
        installed = program()
        if installed is None:
            raise UpdateError(t("This copy of Hemline runs from its source, so it can't update itself."))
        if self.current().phase in ("downloading", "installing"):
            return
        release = await self.newest(now=True)
        if release is None:
            raise UpdateError(t("You already have the newest version."))
        if not release.url:
            raise UpdateError(t("This version needs the setup file. Download it on the computer, open it and drag Hemline to Applications.") if config.MAC else t("This version needs the setup file. Download it on the computer and open it."))
        NOTE.unlink(missing_ok=True)
        self.state = State("downloading", message=t("Downloading the new version"))
        self._task = asyncio.create_task(self._run(release, installed))

    async def stop(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()

    async def _run(self, release: Release, installed: Path) -> None:
        try:
            await self._fetch(release)
            self.state = State("installing", 0.1, t("Getting ready"))
            self._launched = time.monotonic()
            # Tells the running Windows program, which outlives this server, that the files are there.
            await asyncio.to_thread(subprocess.Popen, [str(installed), "--update"])
        except UpdateError as exc:
            self.state = State("failed", message=str(exc))
        except (httpx.HTTPError, OSError) as exc:
            log.warning("The update failed: %s", exc)
            self.state = State("failed", message=t("The download stopped. Check that the computer is connected to the internet, then try again."))

    async def _fetch(self, release: Release) -> None:
        FOLDER.mkdir(parents=True, exist_ok=True)
        part, seen, checksum = PACKAGE.with_suffix(".part"), 0, hashlib.sha256()
        async with self.http.stream("GET", release.url, timeout=30, follow_redirects=True) as answer:
            answer.raise_for_status()
            with part.open("wb") as file:
                async for block in answer.aiter_bytes(1 << 17):
                    file.write(block)
                    checksum.update(block)
                    seen += len(block)
                    self.state = State("downloading", 0.1 * min(1, seen / max(1, release.size)), self.state.message)
                    if seen > release.size:
                        break
        if seen != release.size or checksum.hexdigest() != release.sha256:
            part.unlink()
            raise UpdateError(t("The download was incomplete. Try again."))
        part.replace(PACKAGE)
