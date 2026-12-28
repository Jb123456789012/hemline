"""Finds the ComfyUI on this PC and starts it when a job needs it."""
from __future__ import annotations

import asyncio
import logging
import os
import subprocess
import sys
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

import httpx
import psutil

from .language import later, t
from . import config, settings_store
from .comfyui_client import ComfyClient, ComfyError
from .settings_store import Settings

log = logging.getLogger(__name__)

WINDOWS = sys.platform == "win32"
START_TIMEOUT = 240  # the first start after an install compiles thousands of files
NOT_SET_UP = later("ComfyUI isn't set up yet. Open Settings and press Set up ComfyUI.")


@dataclass(frozen=True)
class Install:
    main: Path  # ComfyUI's main.py
    python: Path
    base: Path  # the folder that holds models and custom_nodes

    @property
    def embedded(self) -> bool:
        return self.python.parent.name == "python_embeded"

    @property
    def exists(self) -> bool:
        return self.main.is_file() and self.python.is_file()


def is_local(url: str) -> bool:
    return urlsplit(url).hostname in ("127.0.0.1", "localhost", "::1", "0.0.0.0")


def _port(url: str) -> int:
    return urlsplit(url).port or 8188


# --- Finding an install -------------------------------------------------------


def _python_for(main: Path) -> Path | None:
    folder = main.parent
    options = [
        folder.parent / "python_embeded" / "python.exe",  # the official portable build
        *(folder / name / "Scripts" / "python.exe" for name in ("venv", ".venv")),
        *(folder / name / "bin" / "python" for name in ("venv", ".venv")),
    ]
    return next((p for p in options if p.is_file()), None)


def install_at(folder: Path) -> Install | None:
    """A ComfyUI in this folder: either the portable build or a source checkout with its own Python."""
    for main in (folder / "ComfyUI" / "main.py", folder / "main.py"):
        # Plenty of projects have a main.py; only ComfyUI has this file beside it.
        if main.is_file() and (main.parent / "comfy" / "sd.py").is_file() and (python := _python_for(main)):
            return Install(main, python, main.parent)
    return None


def _usual_places() -> Iterable[Path]:
    yield config.COMFYUI_DIR / "ComfyUI_windows_portable"
    home = Path.home()
    parents = [home, home / "Desktop", home / "Documents", home / "Downloads", config.ROOT_DIR.parent]
    parents += [Path(part.mountpoint) for part in psutil.disk_partitions() if "fixed" in part.opts or os.name != "nt"]
    for parent in parents:
        try:
            folders = sorted(p for p in parent.iterdir() if p.name.lower().startswith("comfyui") and p.is_dir())
        except OSError:
            continue
        for folder in folders:
            yield folder
            yield folder / "ComfyUI_windows_portable"


def _running_install(port: int) -> Install | None:
    """The ComfyUI that is listening on this port right now."""
    # A Mac only tells who listens on a port one program at a time, so this looks at each main.py.
    for process in psutil.process_iter(["cmdline"]):
        command = process.info["cmdline"] or []
        script = next((arg for arg in command if Path(arg).name == "main.py"), None)
        if script is None:
            continue
        try:
            if not any(c.status == psutil.CONN_LISTEN and c.laddr.port == port for c in process.net_connections("tcp")):
                continue
            folder, executable = Path(process.cwd()), Path(process.exe())
        except (psutil.Error, OSError):
            continue
        main = (folder / script).resolve()
        base = main.parent
        if "--base-directory" in command[:-1]:
            base = Path(command[command.index("--base-directory") + 1])
        found = Install(main, _python_for(main) or executable, base)
        if found.exists:
            return found
    return None


def find_install(settings: Settings) -> Install | None:
    if not is_local(settings.comfyUiUrl):
        return None
    running = _running_install(_port(settings.comfyUiUrl))
    if running:
        return running
    if settings.comfyUiMain:
        saved = Install(Path(settings.comfyUiMain), Path(settings.comfyUiPython), Path(settings.comfyUiBase))
        if saved.exists:
            return saved
    return next((found for folder in _usual_places() if (found := install_at(folder))), None)


def remember(install: Install) -> None:
    settings_store.save(
        {"comfyUiMain": str(install.main), "comfyUiPython": str(install.python), "comfyUiBase": str(install.base)}
    )


# --- Running it ---------------------------------------------------------------


class ComfyProcess:
    """Starts ComfyUI on demand and stops only the copy that it started."""

    def __init__(self, client: httpx.AsyncClient) -> None:
        self._client = client
        self._process: subprocess.Popen[bytes] | None = None
        self._lock = asyncio.Lock()

    @property
    def started_here(self) -> bool:
        return self._process is not None and self._process.poll() is None

    async def answers(self, settings: Settings) -> bool:
        try:
            await ComfyClient(self._client, settings.comfyUiUrl).ping()
        except ComfyError:
            return False
        return True

    async def available(self, settings: Settings) -> bool:
        """Running already, or something this app can start."""
        return await self.answers(settings) or await asyncio.to_thread(find_install, settings) is not None

    async def ensure(self, settings: Settings, report: Callable[[str], None] = lambda _message: None) -> ComfyClient:
        """Return a client for a ComfyUI that answers, starting it first if needed."""

        async def restart() -> None:
            await self.ensure(settings, report)

        comfy = ComfyClient(self._client, settings.comfyUiUrl, restart)
        async with self._lock:
            if await self.answers(settings):
                if not self.started_here and not settings_store.load().comfyUiMain:
                    # Someone opened it by hand. Knowing where it is, this app can open it itself next time.
                    install = await asyncio.to_thread(find_install, settings)
                    if install:
                        remember(install)
                return comfy
            if not is_local(settings.comfyUiUrl):
                await comfy.ping()  # raises with the address that didn't answer
            if self.started_here:  # the job that started it was stopped before it was ready
                report(t("Starting ComfyUI"))
                await self._until_ready(settings)
                return comfy
            install = await asyncio.to_thread(find_install, settings)
            if install is None:
                raise ComfyError(t(NOT_SET_UP))
            report(t("Starting ComfyUI"))
            await self._start(install, settings)
        return comfy

    async def _start(self, install: Install, settings: Settings) -> None:
        command = [str(install.python), "-s", str(install.main)]
        if install.embedded:
            command.append("--windows-standalone-build")
        if install.base != install.main.parent:
            command += ["--base-directory", str(install.base)]
        # Reachable from this PC only: ComfyUI has no login and can run any workflow.
        command += ["--disable-auto-launch", "--listen", "127.0.0.1", "--port", str(_port(settings.comfyUiUrl))]
        environment = {k: v for k, v in os.environ.items() if k not in ("PYTHONHOME", "PYTHONPATH", "VIRTUAL_ENV")}
        try:
            config.COMFYUI_LOG.replace(config.COMFYUI_LOG.with_suffix(".old.log"))  # if it crashed, this says why
        except OSError:
            pass  # there is none yet, or something is reading it
        with config.COMFYUI_LOG.open("wb") as output:
            self._process = subprocess.Popen(
                command,
                cwd=install.main.parent.parent if install.embedded else install.main.parent,
                env={**environment, "PYTHONUTF8": "1"},
                stdin=subprocess.DEVNULL,
                stdout=output,
                stderr=subprocess.STDOUT,
            )
        await self._until_ready(settings)

    async def _until_ready(self, settings: Settings) -> None:
        for _ in range(START_TIMEOUT):
            if not self.started_here:
                raise ComfyError(t("ComfyUI stopped while starting. The reason is at the end of {COMFYUI_LOG}.", COMFYUI_LOG=config.COMFYUI_LOG))
            if await self.answers(settings):
                return
            await asyncio.sleep(1)
        self.stop()
        raise ComfyError(t("ComfyUI took too long to start. {COMFYUI_LOG} has the details.", COMFYUI_LOG=config.COMFYUI_LOG))

    def stop(self) -> None:
        if not self.started_here or self._process is None:
            return
        try:
            family = [*psutil.Process(self._process.pid).children(recursive=True), psutil.Process(self._process.pid)]
        except psutil.Error:
            return
        for process in family:
            try:
                process.kill()
            except psutil.Error:
                pass
        psutil.wait_procs(family, timeout=10)
