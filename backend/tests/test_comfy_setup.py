"""The one-click setup, against a pretend file server that can drop connections."""
from __future__ import annotations

import asyncio
import hashlib
import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest

from app import comfy_process, comfy_setup, settings_store
from app.comfy_process import ComfyProcess, Install, install_at
from app.comfy_setup import ComfySetup, Download, Gpu, Model, SetupStopped, download
from app.comfyui_client import ComfyClient, ComfyError

CONTENT = bytes(range(256)) * 20_000  # 5 MB


class FileServer:
    def __init__(self) -> None:
        self.ranges: list[str | None] = []
        self.drop_first = False

    def answer(self, request: httpx.Request) -> httpx.Response:
        wanted = request.headers.get("Range")
        self.ranges.append(wanted)
        body = CONTENT[int(wanted[6:-1]) if wanted else 0 :]
        drop = self.drop_first and len(self.ranges) == 1

        def stream() -> Iterator[bytes]:
            for start in range(0, len(body), 500_000):
                if drop and start >= 3_000_000:
                    raise httpx.ReadError("connection reset")
                yield body[start : start + 500_000]

        return httpx.Response(206 if wanted else 200, content=stream())


@pytest.fixture
def server(monkeypatch: pytest.MonkeyPatch) -> FileServer:
    fake, real = FileServer(), httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **options: real(transport=httpx.MockTransport(fake.answer), **options))
    return fake


def remote(name: str = "model.bin", content: bytes = CONTENT) -> Download:
    return Download(name, f"https://files.test/{name}", len(CONTENT), hashlib.sha256(content).hexdigest())


def test_dropped_download_resumes(server: FileServer, tmp_path: Path) -> None:
    server.drop_first = True
    seen: list[int] = []
    download(remote(), tmp_path / "model.bin", seen.append, threading.Event())
    assert (tmp_path / "model.bin").read_bytes() == CONTENT
    assert server.ranges[0] is None and server.ranges[1] and seen == sorted(seen)
    assert not list(tmp_path.glob("*.part"))


def test_damaged_download_is_never_installed(server: FileServer, tmp_path: Path) -> None:
    with pytest.raises(ComfyError, match="damaged"):
        download(remote(content=b"something else"), tmp_path / "model.bin", lambda _n: None, threading.Event())
    assert not list(tmp_path.iterdir())


def test_paused_download_keeps_its_progress(server: FileServer, tmp_path: Path) -> None:
    stop = threading.Event()
    with pytest.raises(SetupStopped):
        download(remote(), tmp_path / "model.bin", lambda _n: stop.set(), stop)
    assert 0 < (tmp_path / "model.bin.part").stat().st_size < len(CONTENT)
    download(remote(), tmp_path / "model.bin", lambda _n: None, threading.Event())
    assert (tmp_path / "model.bin").read_bytes() == CONTENT


def portable(folder: Path) -> Install:
    for name in ("ComfyUI/main.py", "ComfyUI/comfy/sd.py", "python_embeded/python.exe"):
        (folder / name).parent.mkdir(parents=True, exist_ok=True)
        (folder / name).touch()
    found = install_at(folder)
    assert found is not None
    return found


def test_only_a_real_comfyui_is_recognized(tmp_path: Path) -> None:
    (tmp_path / "other").mkdir()
    (tmp_path / "other" / "main.py").touch()
    assert install_at(tmp_path / "other") is None
    found = portable(tmp_path / "ComfyUI")
    assert found.embedded and found.base == tmp_path / "ComfyUI" / "ComfyUI"


def test_setup_adds_only_what_is_missing(server: FileServer, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(comfy_setup.config, "MAC", False)
    install = portable(tmp_path / "ComfyUI")
    (install.base / "custom_nodes" / "ComfyUI-GGUF").mkdir(parents=True)
    (install.base / "custom_nodes" / "ComfyUI-GGUF" / "nodes.py").touch()
    here, missing = remote("here.gguf"), remote("missing.vae")
    (install.base / "models" / "diffusion_models").mkdir(parents=True)
    (install.base / "models" / "diffusion_models" / "here.gguf").write_bytes(CONTENT)
    monkeypatch.setattr(comfy_setup, "MODELS", (Model("A", ("unet", "diffusion_models"), here), Model("B", ("vae",), missing)))
    monkeypatch.setattr(comfy_setup, "nvidia_gpu", lambda: Gpu("Test", 16, 600))
    for module in (comfy_process, comfy_setup):
        monkeypatch.setattr(module, "find_install", lambda _settings: install)

    started: list[bool] = []

    async def ping(_self: ComfyClient) -> dict[str, Any]:
        if not started:
            raise ComfyError("off")
        return {}

    async def nodes(_self: ComfyClient) -> dict[str, Any]:
        return {"UnetLoaderGGUF": {}}

    async def start(*_: Any) -> None:
        started.append(True)

    monkeypatch.setattr(ComfyClient, "ping", ping)
    monkeypatch.setattr(ComfyClient, "nodes", nodes)
    monkeypatch.setattr(ComfyProcess, "_start", start)

    async def scenario() -> tuple[dict[str, Any], dict[str, Any]]:
        async with httpx.AsyncClient() as client:
            setup = ComfySetup(client, ComfyProcess(client))
            before = await setup.public()
            await setup.start()
            while setup.running:
                await asyncio.sleep(0.02)
            return before, await setup.public()

    before, after = asyncio.run(scenario())
    assert not before["ready"] and before["downloadBytes"] == len(CONTENT) and before["problem"] is None
    assert after["ready"] and after["job"]["error"] is None and started == [True]
    assert (install.base / "models" / "vae" / "missing.vae").read_bytes() == CONTENT
    saved = settings_store.load()
    assert saved.vtonMode == "custom_workflow" and saved.comfyUiMain == str(install.main)
    assert "comfyUiMain" not in settings_store.to_public(saved).model_dump(by_alias=True)


@pytest.mark.parametrize(("gpu", "expected"), [(None, "NVIDIA"), (Gpu("Small", 6, 600), "at least 8 GB")])
def test_unsuitable_pc_is_told_before_downloading(
    client: Any, monkeypatch: pytest.MonkeyPatch, gpu: Gpu | None, expected: str
) -> None:
    monkeypatch.setattr(comfy_setup.config, "MAC", False)
    monkeypatch.setattr(comfy_setup, "WINDOWS", True)
    monkeypatch.setattr(comfy_setup, "nvidia_gpu", lambda: gpu)
    assert expected in client.get("/api/comfyui/setup").json()["problem"]
    assert client.post("/api/comfyui/setup").status_code == 409


def test_a_mac_is_told_that_try_on_comes_later(client: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(comfy_setup.config, "MAC", True)
    assert "Mac" in client.get("/api/comfyui/setup").json()["problem"]
    assert client.post("/api/comfyui/setup").status_code == 409


def test_program_path_cannot_be_set_from_the_network(client: Any) -> None:
    assert client.patch("/api/settings", json={"comfyUiPython": "C:/bad.exe"}).status_code == 422
