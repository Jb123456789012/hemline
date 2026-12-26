"""Runs the client against a small fake ComfyUI that speaks its HTTP and websocket API."""
from __future__ import annotations

import asyncio
import io
import json
import socket
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest
import uvicorn
from conftest import photo
from fastapi import FastAPI, Request, UploadFile, WebSocket
from fastapi.responses import JSONResponse, Response
from PIL import Image

from app import config
from app.comfy_process import ComfyProcess
from app.comfyui_client import ComfyClient, ComfyError, fill, prepare_custom_workflow, tokens_in
from app.settings_store import Settings
from app.tryon import Garment, TryOnManager


class FakeComfy:
    def __init__(self) -> None:
        self.prompts: list[dict[str, Any]] = []
        self.uploads: list[str] = []
        self.fail = False
        self.nodes: set[str] = set()
        self.sockets: dict[str, WebSocket] = {}
        self.app = FastAPI()
        self.app.get("/system_stats")(lambda: {"system": {"comfyui_version": "test"}, "devices": []})
        self.app.get("/object_info")(lambda: {n: {} for n in self.nodes})
        self.app.post("/upload/image")(self.upload)
        self.app.post("/prompt")(self.prompt)
        self.app.get("/history/{prompt_id}")(self.history)
        self.app.get("/view")(lambda: Response(photo("red"), media_type="image/png"))
        self.app.websocket("/ws")(self.ws)

    async def upload(self, image: UploadFile) -> dict[str, str]:
        Image.open(io.BytesIO(await image.read())).verify()
        self.uploads.append(image.filename or "")
        return {"name": image.filename or "", "subfolder": "wardrobe", "type": "input"}

    async def ws(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self.sockets[websocket.query_params["clientId"]] = websocket
        await asyncio.sleep(5)

    async def prompt(self, request: Request) -> Any:
        body = await request.json()
        if self.fail:
            errors = {"1": {"class_type": "Loader", "errors": [{"details": "model not in list"}]}}
            return JSONResponse({"error": {"message": "bad"}, "node_errors": errors}, 400)
        self.prompts.append(body["prompt"])
        prompt_id = f"p{len(self.prompts)}"

        async def play() -> None:
            ws = self.sockets[body["client_id"]]
            for message in (
                {"type": "executing", "data": {"node": "1", "prompt_id": prompt_id}},
                {"type": "progress", "data": {"value": 1, "max": 2, "prompt_id": prompt_id}},
                {"type": "executing", "data": {"node": None, "prompt_id": prompt_id}},
            ):
                await ws.send_text(json.dumps(message))

        asyncio.get_running_loop().create_task(play())
        return {"prompt_id": prompt_id}

    async def history(self, prompt_id: str) -> dict[str, Any]:
        image = {"filename": "x.png", "subfolder": "", "type": "output"}
        return {prompt_id: {"status": {"status_str": "success"}, "outputs": {"7": {"images": [image]}}}}


@pytest.fixture
def comfy() -> Iterator[tuple[FakeComfy, str]]:
    fake = FakeComfy()
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(fake.app, host="127.0.0.1", port=port, log_level="error"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.02)
    yield fake, f"http://127.0.0.1:{port}"
    server.should_exit = True
    thread.join(timeout=10)


@pytest.fixture
def garments(tmp_path: Path) -> list[Garment]:
    path = tmp_path / "cutout.png"
    Image.new("RGBA", (200, 260), "teal").save(path)
    return [
        Garment("outerwear", path, "navy coat", "upper"),
        Garment("top", path, "white tee", "upper"),
        Garment("bottom", path, "blue jeans", "lower"),
        Garment("shoes", path, "brown boots", "upper"),
    ]


def run_job(url: str, mode: str, garments: list[Garment], avatar: Path) -> Any:
    async def go() -> Any:
        async with httpx.AsyncClient() as client:
            manager = TryOnManager(client, ComfyProcess(client))
            settings = Settings(comfyUiUrl=url, vtonMode=mode, lmStudioUrl="http://127.0.0.1:9/v1")
            job = manager.start(settings, 1, garments, avatar)
            assert job.task
            await job.task
            return job

    return asyncio.run(go())


@pytest.fixture
def avatar(tmp_path: Path) -> Path:
    path = tmp_path / "me.jpg"
    path.write_bytes(photo("gray", (600, 900)))
    return path


def test_catvton_dresses_one_garment_at_a_time(comfy: Any, garments: list[Garment], avatar: Path) -> None:
    fake, url = comfy
    workflow = json.loads((config.WORKFLOWS_DIR / "catvton_api.json").read_text())
    fake.nodes = {n["class_type"] for n in workflow.values()}
    job = run_job(url, "catvton", garments, avatar)
    assert job.status == "done", job.message
    assert [p["4"]["inputs"]["cloth_type"] for p in fake.prompts] == ["lower", "upper", "upper"]
    assert "brown boots" in job.note
    assert isinstance(fake.prompts[0]["6"]["inputs"]["seed"], int)
    assert len(fake.uploads) == 6


def test_missing_nodes_are_named(comfy: Any, garments: list[Garment], avatar: Path) -> None:
    job = run_job(comfy[1], "leffa", garments, avatar)
    assert job.status == "failed" and "CXH_Leffa_Viton_Run" in job.message


def test_refused_workflow_reports_the_node(comfy: Any) -> None:
    fake, url = comfy
    fake.fail = True

    async def go() -> None:
        async with httpx.AsyncClient() as client:
            await ComfyClient(client, url).run({"1": {"class_type": "Loader", "inputs": {}}}, lambda *_: None)

    with pytest.raises(ComfyError, match="Loader: model not in list"):
        asyncio.run(go())


def test_unreachable_comfyui_fails_cleanly(garments: list[Garment], avatar: Path) -> None:
    job = run_job("http://127.0.0.1:9", "catvton", garments, avatar)
    assert job.status == "failed" and "Set up ComfyUI" in job.message
    job = run_job("http://no-such-computer.invalid:8188", "catvton", garments, avatar)
    assert job.status == "failed" and "isn't reachable" in job.message


def test_custom_workflow_is_connected_by_node_title() -> None:
    raw = {
        "1": {"class_type": "LoadImage", "_meta": {"title": "My Person"}, "inputs": {"image": "a.png"}},
        "2": {"class_type": "LoadImage", "_meta": {"title": "Garment"}, "inputs": {"image": "b.png"}},
        "3": {"class_type": "KSampler", "inputs": {"seed": 5}},
    }
    workflow = prepare_custom_workflow(raw)
    assert tokens_in(workflow) == {"person_image", "garment_image"}
    filled = fill(workflow, {"person_image": "p", "garment_image": "g", "seed": 42})
    assert filled["3"]["inputs"]["seed"] == 42 and filled["1"]["inputs"]["image"] == "p"


@pytest.mark.parametrize("raw", [[], {"nodes": [], "links": []}, {"1": {"class_type": "LoadImage", "inputs": {"image": "a"}}}])
def test_unusable_workflows_are_refused(raw: Any) -> None:
    with pytest.raises(ComfyError):
        prepare_custom_workflow(raw)


@pytest.mark.parametrize("name", ["catvton", "leffa", "qwen_image_edit", "dress"])
def test_bundled_workflows_are_valid(name: str) -> None:
    workflow = json.loads((config.WORKFLOWS_DIR / f"{name}_api.json").read_text(encoding="utf-8"))
    prepare_custom_workflow(workflow)
    for node in workflow.values():
        for value in node["inputs"].values():
            if isinstance(value, list):
                assert value[0] in workflow
