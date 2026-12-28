"""Starts a small stand-in for ComfyUI as a real program, and lets it crash during a job."""
from __future__ import annotations

import asyncio
import socket
import sys
from pathlib import Path
from typing import Any

import httpx
import pytest
from conftest import photo

from app import comfy_process, config, settings_store
from app.comfy_process import ComfyProcess, Install
from app.comfyui_client import ComfyError
from app.settings_store import Settings

STAND_IN = """
import os, sys
from pathlib import Path
import uvicorn
from fastapi import FastAPI, WebSocket
from fastapi.responses import Response

here = Path(__file__).parent
app = FastAPI()
starts = here / "starts"
starts.write_text(starts.read_text() + "x" if starts.exists() else "x")
crashes = int((here / "crashes").read_text())

@app.get("/system_stats")
def stats(): return {"system": {"comfyui_version": "test"}, "devices": []}

@app.websocket("/ws")
async def ws(socket: WebSocket):
    await socket.accept()
    try:
        await socket.receive_text()
    except Exception:
        pass

@app.post("/prompt")
async def prompt():
    if len(starts.read_text()) <= crashes:
        os._exit(3)
    return {"prompt_id": "p1"}

@app.get("/history/{prompt_id}")
def history(prompt_id: str):
    return {prompt_id: {"status": {}, "outputs": {"1": {"images": [{"filename": "x.png"}]}}}}

@app.get("/view")
def view(): return Response((here / "x.jpg").read_bytes())

uvicorn.run(app, host="127.0.0.1", port=int(sys.argv[sys.argv.index("--port") + 1]), log_level="error")
"""


@pytest.fixture
def stand_in(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Path, Settings]:
    (tmp_path / "main.py").write_text(STAND_IN)
    (tmp_path / "x.jpg").write_bytes(photo())
    install = Install(tmp_path / "main.py", Path(sys.executable), tmp_path)
    monkeypatch.setattr(comfy_process, "find_install", lambda _settings: install)
    monkeypatch.setattr("app.comfyui_client.ComfyClient._watch", _hears_nothing)
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    return tmp_path, Settings(comfyUiUrl=f"http://127.0.0.1:{port}")


async def _hears_nothing(*_: Any) -> None:
    """The picture is ready at once, so there is nothing to follow."""


def draw(settings: Settings) -> tuple[bytes, list[str]]:
    async def go() -> tuple[bytes, list[str]]:
        said: list[str] = []
        async with httpx.AsyncClient() as client:
            process = ComfyProcess(client)
            try:
                comfy = await process.ensure(settings, said.append)
                return await comfy.run({"1": {"class_type": "SaveImage", "inputs": {}}}, lambda *_: None), said
            finally:
                process.stop()

    return asyncio.run(go())


def test_comfyui_is_opened_when_it_isnt_running(stand_in: tuple[Path, Settings]) -> None:
    folder, settings = stand_in
    (folder / "crashes").write_text("0")
    assert draw(settings) == (photo(), ["Starting ComfyUI"])


def test_a_job_carries_on_after_comfyui_crashes(stand_in: tuple[Path, Settings]) -> None:
    folder, settings = stand_in
    (folder / "crashes").write_text("1")
    assert draw(settings) == (photo(), ["Starting ComfyUI", "Starting ComfyUI"])
    assert (folder / "starts").read_text() == "xx"
    assert config.COMFYUI_LOG.with_suffix(".old.log").exists()


def test_it_gives_up_after_the_second_crash(stand_in: tuple[Path, Settings]) -> None:
    folder, settings = stand_in
    (folder / "crashes").write_text("9")
    with pytest.raises(ComfyError, match="closed twice"):
        draw(settings)
    assert (folder / "starts").read_text() == "xx"


def test_a_stopped_job_doesnt_leave_a_second_copy(stand_in: tuple[Path, Settings]) -> None:
    folder, settings = stand_in
    (folder / "crashes").write_text("0")

    async def go() -> None:
        async with httpx.AsyncClient() as client:
            process = ComfyProcess(client)
            try:
                first = asyncio.create_task(process.ensure(settings))
                while not process.started_here:
                    await asyncio.sleep(0.01)
                first.cancel()
                await asyncio.gather(first, return_exceptions=True)
                await process.ensure(settings)
            finally:
                process.stop()

    asyncio.run(go())
    assert (folder / "starts").read_text() == "x"


def test_one_that_was_opened_by_hand_is_remembered(stand_in: tuple[Path, Settings]) -> None:
    folder, settings = stand_in
    (folder / "crashes").write_text("0")
    settings_store.save({"comfyUiMain": ""})

    async def go() -> None:
        async with httpx.AsyncClient() as client:
            by_hand, process = ComfyProcess(client), ComfyProcess(client)
            try:
                await by_hand.ensure(settings)
                port = int(settings.comfyUiUrl.rsplit(":", 1)[1])
                found = await asyncio.to_thread(comfy_process._running_install, port)
                assert found and found.main == (folder / "main.py").resolve()
                await process.ensure(settings)
                assert not process.started_here
            finally:
                by_hand.stop()

    asyncio.run(go())
    assert settings_store.load().comfyUiMain == str(folder / "main.py")
