"""One-click ComfyUI setup: finds or installs it, then adds what the built-in workflows need."""
from __future__ import annotations

import asyncio
import hashlib
import logging
import shutil
import subprocess
import threading
import time
import zipfile
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx

from .language import again, later, t, together
from . import config, settings_store
from .comfy_process import WINDOWS, ComfyProcess, Install, find_install, install_at, is_local, remember
from .comfyui_client import ComfyClient, ComfyError
from .settings_store import Settings

log = logging.getLogger(__name__)

MIN_VRAM_GB = 8
GB = 1024**3


@dataclass(frozen=True)
class Download:
    name: str
    url: str
    size: int
    sha256: str | None = None  # None only for a source archive pinned to a commit


@dataclass(frozen=True)
class Model:
    getting: str  # what is said while it downloads
    folders: tuple[str, ...]  # where ComfyUI looks; the first one is where it is saved
    file: Download


# Fixed versions, so everyone gets the set this app was tested with.
_RELEASE = "https://github.com/Comfy-Org/ComfyUI/releases/download/v0.50.0/"
PORTABLE = Download(
    "ComfyUI_windows_portable_nvidia.7z",
    _RELEASE + "ComfyUI_windows_portable_nvidia.7z",
    1_970_315_900,
    "ee186ed7678eba4ce4afde6c1d4c0ff8eff708043fa7bf926c2bdb28e7b59f1d",
)
PORTABLE_OLD_DRIVER = Download(
    "ComfyUI_windows_portable_nvidia_cu126.7z",
    _RELEASE + "ComfyUI_windows_portable_nvidia_cu126.7z",
    1_861_634_192,
    "13708eed38230bd4da56f689d46dea0e9308dcf487381baff997553f46b5d309",
)
CUDA_13_DRIVER = 580
PORTABLE_UNPACKED = 7 * GB
UNPACKER = Download(
    "7zr.exe",
    "https://github.com/ip7z/7zip/releases/download/26.06/7zr.exe",
    600_064,
    "e80db2dad715a6c5adabe292d31ed54e11f4e9b99ca349827b50573b175891bc",
)
GGUF_COMMIT = "6ea2651e7df66d7585f6ffee804b20e92fb38b8a"
GGUF_NODE = Download("ComfyUI-GGUF.zip", f"https://codeload.github.com/city96/ComfyUI-GGUF/zip/{GGUF_COMMIT}", 60_000)
GGUF_PACKAGES = ("gguf>=0.13.0", "sentencepiece", "protobuf")

_HF = "https://huggingface.co/"
MODELS = (
    Model(
        later("Downloading the image model"),
        ("unet", "diffusion_models"),
        Download(
            "Qwen-Image-Edit-2509-Q4_K_M.gguf",
            _HF + "QuantStack/Qwen-Image-Edit-2509-GGUF/resolve/main/Qwen-Image-Edit-2509-Q4_K_M.gguf",
            13_065_746_976,
            "08f27cdf3e760edef5136ab0afdb9d3ed7a2799bd730b8d5cd9ecb291d808425",
        ),
    ),
    Model(
        later("Downloading the text model"),
        ("text_encoders", "clip"),
        Download(
            "qwen_2.5_vl_7b_fp8_scaled.safetensors",
            _HF + "Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors",
            9_384_670_680,
            "cb5636d852a0ea6a9075ab1bef496c0db7aef13c02350571e388aea959c5c0b4",
        ),
    ),
    Model(
        later("Downloading the speed-up add-on"),
        ("loras",),
        Download(
            "Qwen-Image-Edit-2509-Lightning-4steps-V1.0-bf16.safetensors",
            _HF + "lightx2v/Qwen-Image-Lightning/resolve/main/Qwen-Image-Edit-2509/"
            "Qwen-Image-Edit-2509-Lightning-4steps-V1.0-bf16.safetensors",
            849_608_296,
            "2a32ce938ec71db2b49a817b4844ae86995569518dea56ee0ddc209cbe8e1377",
        ),
    ),
    Model(
        later("Downloading the image decoder"),
        ("vae",),
        Download(
            "qwen_image_vae.safetensors",
            _HF + "Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/vae/qwen_image_vae.safetensors",
            253_806_246,
            "a70580f0213e67967ee9c95f05bb400e8fb08307e017a924bf3441223e023d1f",
        ),
    ),
)


class SetupStopped(Exception):
    pass


# --- Looking at this PC -------------------------------------------------------


@dataclass(frozen=True)
class Gpu:
    name: str
    vram_gb: float
    driver: int


def nvidia_gpu() -> Gpu | None:
    """The NVIDIA card with the most memory."""
    try:
        output = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,memory.total,driver_version", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=15, check=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).stdout
        cards = [[part.strip() for part in line.split(",")] for line in output.strip().splitlines()]
        found = [Gpu(name, round(float(memory) / 1024, 1), int(driver.split(".")[0])) for name, memory, driver in cards]
    except (OSError, subprocess.SubprocessError, ValueError):
        return None
    return max(found, key=lambda gpu: gpu.vram_gb, default=None)


def has_model(install: Install, model: Model) -> bool:
    paths = (install.base / "models" / folder / model.file.name for folder in model.folders)
    return any(path.is_file() and path.stat().st_size == model.file.size for path in paths)


def has_gguf_node(install: Install) -> bool:
    nodes = install.base / "custom_nodes"
    return nodes.is_dir() and any(
        p.name.lower().startswith("comfyui-gguf") and (p / "nodes.py").is_file() for p in nodes.iterdir()
    )


def _choices(nodes: dict[str, Any]) -> set[str]:
    """Every file name that a running ComfyUI offers, including extra model folders the user added."""
    names: set[str] = set()
    for node in ("UnetLoaderGGUF", "CLIPLoader", "VAELoader", "LoraLoaderModelOnly"):
        for spec in ((nodes.get(node) or {}).get("input") or {}).get("required", {}).values():
            if not isinstance(spec, list) or not spec:
                continue
            options = spec[0] if isinstance(spec[0], list) else (spec[1].get("options") if len(spec) > 1 else None)
            names.update(o for o in options or [] if isinstance(o, str))
    return names


@dataclass
class Survey:
    """What is here and what is missing."""

    running: bool
    install: Install | None
    node_loaded: bool
    needs_node: bool
    missing: list[Model]
    gpu: Gpu | None
    problem: str | None = None
    files: list[Download] = field(default_factory=list)

    @property
    def ready(self) -> bool:
        loaded = self.node_loaded if self.running else self.install is not None and not self.needs_node
        return loaded and not self.missing

    @property
    def download_bytes(self) -> int:
        return sum(f.size for f in self.files)

    @property
    def disk_bytes(self) -> int:
        return self.download_bytes + (0 if self.running or self.install else PORTABLE_UNPACKED)


async def survey(client: httpx.AsyncClient, settings: Settings) -> Survey:
    comfy = ComfyClient(client, settings.comfyUiUrl)
    nodes: dict[str, Any] = {}
    try:
        await comfy.ping()
        running = True
        nodes = await comfy.nodes() or {}
    except ComfyError:
        running = False
    local = is_local(settings.comfyUiUrl)
    install = await asyncio.to_thread(find_install, settings)
    offered = _choices(nodes)
    node_loaded = "UnetLoaderGGUF" in nodes
    result = Survey(
        running=running,
        install=install,
        node_loaded=node_loaded,
        needs_node=not node_loaded and not (install and has_gguf_node(install)),
        missing=[m for m in MODELS if m.file.name not in offered and not (install and has_model(install, m))],
        gpu=await asyncio.to_thread(nvidia_gpu) if local else None,
    )
    if result.ready:
        return result
    if install is None and not running:
        old = result.gpu is not None and result.gpu.driver < CUDA_13_DRIVER
        result.files += [UNPACKER, PORTABLE_OLD_DRIVER if old else PORTABLE]
    if result.needs_node:
        result.files.append(GGUF_NODE)
    result.files += [m.file for m in result.missing]

    if not local:
        result.problem = t("ComfyUI at {comfyUiUrl} is on another computer, so it has to be set up there.", comfyUiUrl=settings.comfyUiUrl)
    elif running and install is None:
        result.problem = t("ComfyUI is running, but its folder couldn't be found. Close it and check again.")
    elif config.MAC:
        result.problem = t("Realistic try-on and smoothing don't work on a Mac yet. The collage preview does.")
    elif install is None and not WINDOWS:
        result.problem = t("Automatic installation works on Windows only. Install ComfyUI yourself, then check again.")
    elif result.gpu is None:
        result.problem = t("This needs an NVIDIA graphics card, and none was found. The collage preview works without one.")
    elif result.gpu.vram_gb < MIN_VRAM_GB - 0.5:
        result.problem = (
            t("This needs a graphics card with at least {MIN_VRAM_GB} GB of memory. The {name} has {vram_gb} GB.", MIN_VRAM_GB=MIN_VRAM_GB, name=result.gpu.name, vram_gb=f"{result.gpu.vram_gb:g}")
        )
    else:
        free = shutil.disk_usage(install.base if install else config.ROOT_DIR).free
        if free < result.disk_bytes + 2 * GB:
            result.problem = (
                t("There isn't enough disk space. This needs {needed} GB, and {free} GB is free.", needed=f"{(result.disk_bytes + 2 * GB) / 1000000000.0:.0f}", free=f"{free / 1000000000.0:.0f}")
            )
    return result


# --- Downloading --------------------------------------------------------------


def _hash_file(path: Path, digest: Any, stop: threading.Event) -> None:
    with path.open("rb") as file:
        while block := file.read(8 * 1024 * 1024):
            if stop.is_set():
                raise SetupStopped
            digest.update(block)


def download(file: Download, target: Path, progress: Callable[[int], None], stop: threading.Event) -> None:
    """Fetch and verify one file. An interrupted download carries on where it left off."""
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_name(target.name + ".part")
    failures = 0
    while True:
        done = part.stat().st_size if part.exists() else 0
        if file.sha256 and done > file.size:
            part.unlink()
            done = 0
        try:
            if not file.sha256 or done < file.size:
                _fetch(file, part, done if file.sha256 else 0, progress, stop)
            break
        except (httpx.HTTPError, OSError) as exc:
            if isinstance(exc, OSError) and shutil.disk_usage(part.parent).free < 50 * 1024 * 1024:
                raise ComfyError(t("The disk is full. Free some space, then continue the setup.")) from exc
            # Only give up after several failures in a row without any new data.
            failures = 0 if part.exists() and part.stat().st_size > done else failures + 1
            if failures >= 5:
                raise ComfyError(t("{name} couldn't be downloaded. Check your connection, then continue the setup.", name=file.name)) from exc
            log.info("Download of %s interrupted: %s", file.name, exc)
            if stop.wait(2 + 3 * failures):
                raise SetupStopped from exc
    if file.sha256:
        digest = hashlib.sha256()
        _hash_file(part, digest, stop)
        if digest.hexdigest() != file.sha256:
            part.unlink()
            raise ComfyError(t("{name} arrived damaged and was removed. Continue the setup to download it again.", name=file.name))
    part.replace(target)


def _fetch(file: Download, part: Path, done: int, progress: Callable[[int], None], stop: threading.Event) -> None:
    headers = {"Range": f"bytes={done}-"} if done else {}
    limits = httpx.Timeout(60, connect=20)
    with httpx.Client(follow_redirects=True, timeout=limits) as client, client.stream("GET", file.url, headers=headers) as reply:
        reply.raise_for_status()
        resumed = reply.status_code == 206
        received = done if resumed else 0
        with part.open("ab" if resumed else "wb") as output:
            for block in reply.iter_bytes(1024 * 1024):
                if stop.is_set():
                    raise SetupStopped
                output.write(block)
                received += len(block)
                progress(received)
    if file.sha256 and received < file.size:
        raise httpx.ReadError("the connection closed early")


def _run(command: list[str], failure: str, stop: threading.Event) -> None:
    """Run a helper program, keeping its output for the error message."""
    with config.SETUP_LOG.open("ab") as output:
        process = subprocess.Popen(
            command, stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        while process.poll() is None:
            if stop.wait(0.3):
                process.kill()
                process.wait()
                raise SetupStopped
    if process.returncode:
        raise ComfyError(together(failure, t("{log} has the details.", log=config.SETUP_LOG)))


def unpack_portable(archive: Path, unpacker: Path, stop: threading.Event) -> Install:
    unfinished = config.COMFYUI_DIR / "unpacking"
    shutil.rmtree(unfinished, ignore_errors=True)
    _run([str(unpacker), "x", str(archive), f"-o{unfinished}", "-y"], t("ComfyUI couldn't be unpacked."), stop)
    final = config.COMFYUI_DIR / "ComfyUI_windows_portable"
    folder = unfinished / "ComfyUI_windows_portable"
    for attempt in range(10):
        try:
            folder.rename(final)
            break
        except PermissionError:  # virus scanners hold new files open for a moment
            if attempt == 9:
                raise
            time.sleep(2)
    install = install_at(final)
    if install is None:
        raise ComfyError(t("The ComfyUI download doesn't have the expected files."))
    shutil.rmtree(unfinished, ignore_errors=True)
    archive.unlink(missing_ok=True)
    unpacker.unlink(missing_ok=True)
    return install


def add_gguf_node(install: Install, archive: Path, stop: threading.Event) -> None:
    nodes = install.base / "custom_nodes"
    nodes.mkdir(parents=True, exist_ok=True)
    unfinished = config.COMFYUI_DIR / "node"
    shutil.rmtree(unfinished, ignore_errors=True)
    with zipfile.ZipFile(archive) as bundle:
        bundle.extractall(unfinished)
    _run(
        [str(install.python), "-s", "-m", "pip", "install", "--disable-pip-version-check", "--no-cache-dir", *GGUF_PACKAGES],
        t("The GGUF add-on's packages couldn't be installed."),
        stop,
    )
    shutil.move(next(p for p in unfinished.iterdir() if p.is_dir()), nodes / "ComfyUI-GGUF")
    shutil.rmtree(unfinished, ignore_errors=True)
    archive.unlink(missing_ok=True)


# --- The job ------------------------------------------------------------------


class ComfySetup:
    def __init__(self, client: httpx.AsyncClient, process: ComfyProcess) -> None:
        self._client = client
        self._process = process
        self._task: asyncio.Task[None] | None = None
        self._stop = threading.Event()
        self._message = ""
        self._paused = False
        self._error: str | None = None
        self._finished: dict[str, int] = {}  # bytes received for each file
        self._total = 0
        self.on_ready: Callable[[], Awaitable[None]] | None = None

    @property
    def running(self) -> bool:
        return self._task is not None and not self._task.done()

    async def public(self) -> dict[str, Any]:
        job = {
            "running": self.running,
            "message": again(self._message),
            "paused": self._paused,
            "error": again(self._error),
            "doneBytes": sum(self._finished.values()),
            "totalBytes": self._total,
        }
        if self.running:  # looking around again on every poll would slow the work down
            return {"job": job, "ready": False, "comfyRunning": False, "needsInstall": False, "downloadBytes": 0,
                    "diskBytes": 0, "location": "", "device": "", "problem": None}
        settings = settings_store.load()
        found = await survey(self._client, settings)
        return {
            "job": job,
            "ready": found.ready,
            "comfyRunning": found.running,
            "needsInstall": found.install is None and not found.running,
            "downloadBytes": found.download_bytes,
            "diskBytes": found.disk_bytes if found.files else 0,
            "location": str(found.install.main.parent) if found.install else "",
            "device": f"{found.gpu.name}, {found.gpu.vram_gb:g} GB" if found.gpu else "",
            "problem": again(found.problem),
        }

    async def start(self) -> None:
        if self.running:
            return
        found = await survey(self._client, settings_store.load())
        if found.problem:
            raise ComfyError(found.problem)
        if self.running:  # pressed on two devices at once
            return
        self._stop = threading.Event()
        self._error, self._message, self._paused = None, t("Getting ready"), False
        self._finished, self._total = {}, found.download_bytes
        self._task = asyncio.create_task(self._work(found, self._stop))

    async def stop(self) -> None:
        """Pause. Finished files and partial downloads are kept."""
        self._stop.set()
        if self._task:
            await asyncio.gather(self._task, return_exceptions=True)

    async def _work(self, found: Survey, stop: threading.Event) -> None:
        try:
            await self._install(found, stop)
            self._message = t("Ready")
            if self.on_ready:
                await self.on_ready()
        except SetupStopped:
            self._message, self._paused = t("Paused"), True
        except ComfyError as exc:
            self._error = str(exc)
        except Exception:
            log.exception("ComfyUI setup failed")
            self._error = t("The setup stopped unexpectedly. The server window has the details.")

    async def _get(self, file: Download, target: Path, message: str, stop: threading.Event) -> Path:
        self._message = message

        def progress(received: int) -> None:
            self._finished[file.name] = min(received, file.size)
            if received >= file.size and file.size > 100_000_000:
                self._message = t("Checking the download")

        if not (file.sha256 and target.is_file() and target.stat().st_size == file.size):
            await asyncio.to_thread(download, file, target, progress, stop)
        self._finished[file.name] = file.size
        return target

    async def _install(self, found: Survey, stop: threading.Event) -> None:
        install, added_node = found.install, False
        config.COMFYUI_DIR.mkdir(parents=True, exist_ok=True)
        config.SETUP_LOG.write_bytes(b"")
        if install is None:
            unpacker, archive = found.files[0], found.files[1]
            tool = await self._get(unpacker, config.COMFYUI_DIR / unpacker.name, t("Downloading ComfyUI"), stop)
            bundle = await self._get(archive, config.COMFYUI_DIR / archive.name, t("Downloading ComfyUI"), stop)
            self._message = t("Unpacking ComfyUI")
            install = await asyncio.to_thread(unpack_portable, bundle, tool, stop)
        remember(install)
        if found.needs_node:
            bundle = await self._get(GGUF_NODE, config.COMFYUI_DIR / GGUF_NODE.name, t("Downloading the GGUF add-on"), stop)
            self._message = t("Installing the GGUF add-on")
            await asyncio.to_thread(add_gguf_node, install, bundle, stop)
            added_node = True
        for model in found.missing:
            target = install.base / "models" / model.folders[0] / model.file.name
            await self._get(model.file, target, t(model.getting), stop)

        settings = settings_store.load()
        if settings.vtonMode == "mock":  # any other choice, or an uploaded workflow, is the person's own
            settings_store.save({"vtonMode": "custom_workflow"})
        self._message = t("Starting ComfyUI")
        if found.running and (added_node or not found.node_loaded):
            if not self._process.started_here:
                raise ComfyError(
                    t("Everything is installed. Close the ComfyUI window once so it can load the new add-on. From then on, this app starts ComfyUI by itself.")
                )
            await asyncio.to_thread(self._process.stop)
        await self._process.ensure(settings)
        self._message = t("Checking that everything works")
        check = await survey(self._client, settings)
        if not check.node_loaded or check.missing:
            what = ", ".join(m.file.name for m in check.missing) or t("the GGUF add-on")
            raise ComfyError(t("ComfyUI started, but it can't load {what}. {COMFYUI_LOG} has the details.", what=what, COMFYUI_LOG=config.COMFYUI_LOG))
