"""ComfyUI API client: uploads, queueing, websocket progress and result download."""
from __future__ import annotations

import asyncio
import copy
import json
import logging
import random
import re
import time
import uuid
from collections.abc import Awaitable, Callable
from typing import Any, TypeVar

import httpx
import websockets

from .language import t
from . import config

log = logging.getLogger(__name__)

Workflow = dict[str, Any]
Progress = Callable[[float, str], None]  # fraction from 0 to 1, message
Result = TypeVar("Result")

TOKEN = re.compile(r"\{\{\s*([a-z_]+)\s*\}\}")
PERSON, GARMENT, OUTFIT = "person_image", "garment_image", "outfit_image"
KNOWN_TOKENS = {PERSON, GARMENT, OUTFIT, "cloth_type", "garment_description", "outfit_description", "prompt", "seed"}

_PERSON_TITLE = re.compile(r"person|model|human|avatar|people|target|body", re.I)
_GARMENT_TITLE = re.compile(r"garment|cloth|outfit|dress|refer|apparel", re.I)


class ComfyError(RuntimeError):
    """Any ComfyUI problem, worded for the person using the app."""


class ComfyGone(ComfyError):
    """ComfyUI doesn't answer: it was never started, or it closed or crashed."""


# --- Workflow templates -------------------------------------------------------


def tokens_in(workflow: Workflow) -> set[str]:
    return set(TOKEN.findall(json.dumps(workflow)))


def prepare_custom_workflow(raw: Any) -> Workflow:
    """Validate an uploaded API workflow and connect its image inputs to this app's placeholders."""
    if not isinstance(raw, dict):
        raise ComfyError(t("That file isn't a ComfyUI workflow."))
    if "nodes" in raw and "links" in raw:
        raise ComfyError(
            t("This is a workflow saved for the ComfyUI editor. In ComfyUI choose Export (API) and upload that file.")
        )
    if isinstance(raw.get("prompt"), dict):
        raw = raw["prompt"]
    workflow = {k: v for k, v in copy.deepcopy(raw).items() if isinstance(v, dict) and "class_type" in v}
    if not workflow:
        raise ComfyError(t("No ComfyUI nodes were found in that file."))

    unknown = tokens_in(workflow) - KNOWN_TOKENS
    if unknown:
        raise ComfyError(t("Unknown placeholders in the workflow: {names}.", names=', '.join(sorted(unknown))))

    for node in workflow.values():
        if node["class_type"] != "LoadImage" or TOKEN.search(str(node.get("inputs", {}).get("image", ""))):
            continue
        title = str((node.get("_meta") or {}).get("title", ""))
        if _GARMENT_TITLE.search(title):
            node["inputs"]["image"] = f"{{{{{GARMENT}}}}}"
        elif _PERSON_TITLE.search(title):
            node["inputs"]["image"] = f"{{{{{PERSON}}}}}"

    found = tokens_in(workflow)
    if PERSON not in found or not found & {GARMENT, OUTFIT}:
        raise ComfyError(
            t("The app can't tell which images to replace. In ComfyUI, title one Load Image node 'Person' and the other 'Garment', then export the workflow again.")
        )
    return workflow


def fill(workflow: Workflow, values: dict[str, Any]) -> Workflow:
    """Replace {{placeholders}}. A value that is only a placeholder keeps its type, such as an integer seed."""

    def convert(value: Any) -> Any:
        if isinstance(value, str):
            whole = TOKEN.fullmatch(value.strip())
            if whole:
                return values[whole.group(1)]
            return TOKEN.sub(lambda m: str(values[m.group(1)]), value)
        if isinstance(value, list):
            return [convert(v) for v in value]
        if isinstance(value, dict):
            return {k: convert(v) for k, v in value.items()}
        return value

    filled = convert(copy.deepcopy(workflow))
    if "seed" not in tokens_in(workflow):
        # Without a new seed ComfyUI returns its cached image and reports no output.
        for node in filled.values():
            for name in ("seed", "noise_seed"):
                if isinstance(node.get("inputs", {}).get(name), int):
                    node["inputs"][name] = values["seed"]
    return filled


def new_seed() -> int:
    return random.randint(1, 999_999)  # the Leffa node rejects anything above 1,000,000


# --- Client -------------------------------------------------------------------


class ComfyClient:
    def __init__(
        self, client: httpx.AsyncClient, base_url: str, restart: Callable[[], Awaitable[object]] | None = None
    ) -> None:
        self._client = client
        self._base = base_url.rstrip("/")
        self._restart = restart  # opens ComfyUI again if it closes during a job

    async def _request(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        kwargs.setdefault("timeout", 20)
        try:
            return await self._client.request(method, f"{self._base}{path}", **kwargs)
        except httpx.HTTPError as exc:
            raise ComfyGone(t("ComfyUI isn't reachable at {address}. Start it, then try again.", address=self._base)) from exc

    async def _through_a_crash(self, work: Callable[[], Awaitable[Result]]) -> Result:
        """Do this once more if ComfyUI closed halfway. What was uploaded is still there, because it's kept on disk."""
        try:
            return await work()
        except ComfyGone:
            if self._restart is None:
                raise
            log.warning("ComfyUI closed during a job, so it is started again")
            await self._restart()
        try:
            return await work()
        except ComfyGone as exc:
            raise ComfyError(t("ComfyUI closed twice while working on this. Try again later. Restarting the computer can help.")) from exc

    async def ping(self) -> dict[str, Any]:
        started = time.perf_counter()
        response = await self._request("GET", "/system_stats", timeout=config.patience(self._base))
        latency = round((time.perf_counter() - started) * 1000)
        try:
            body = response.json()
            system, devices = body["system"], body.get("devices") or []
        except (ValueError, KeyError) as exc:
            raise ComfyError(t("Something answered at {address}, but it isn't ComfyUI.", address=self._base)) from exc
        device = devices[0] if devices else {}
        return {
            "latencyMs": latency,
            "version": system.get("comfyui_version") or "",
            "device": re.sub(r"^cuda:\d+\s*|\s*:.*$", "", device.get("name", "")),
            "vramTotalGb": round(device.get("vram_total", 0) / 1024**3, 1),
            "vramFreeGb": round(device.get("vram_free", 0) / 1024**3, 1),
        }

    async def missing_nodes(self, workflow: Workflow) -> list[str]:
        available = await self.nodes()
        return sorted({n["class_type"] for n in workflow.values()} - set(available)) if available is not None else []

    async def nodes(self) -> dict[str, Any] | None:
        """Every node ComfyUI has loaded, with its inputs and the model files it can see. None if it won't say."""
        response = await self._request("GET", "/object_info", timeout=60)
        return None if response.is_error else response.json()

    async def upload(self, data: bytes, name: str) -> str:
        return await self._through_a_crash(lambda: self._upload(data, name))

    async def _upload(self, data: bytes, name: str) -> str:
        response = await self._request(
            "POST",
            "/upload/image",
            files={"image": (name, data, "image/png")},
            data={"overwrite": "true", "type": "input", "subfolder": "wardrobe"},
            timeout=60,
        )
        if response.is_error:
            raise ComfyError(t("ComfyUI refused the image upload (HTTP {status_code}).", status_code=response.status_code))
        body = response.json()
        return f"{body['subfolder']}/{body['name']}" if body.get("subfolder") else body["name"]

    async def _queue(self, workflow: Workflow, client_id: str) -> str:
        response = await self._request("POST", "/prompt", json={"prompt": workflow, "client_id": client_id})
        if response.is_error:
            raise ComfyError(self._prompt_error(response, workflow))
        return response.json()["prompt_id"]

    @staticmethod
    def _prompt_error(response: httpx.Response, workflow: Workflow) -> str:
        try:
            body = response.json()
        except ValueError:
            return t("ComfyUI refused the workflow (HTTP {status_code}).", status_code=response.status_code)
        for node_id, info in (body.get("node_errors") or {}).items():
            kind = info.get("class_type") or workflow.get(node_id, {}).get("class_type", node_id)
            for error in info.get("errors") or []:
                detail = error.get("details") or error.get("message") or ""
                return t("ComfyUI refused the workflow at {kind}: {text}", kind=kind, text=detail[:240])
        error = body.get("error")
        message = error.get("message") if isinstance(error, dict) else error
        return t("ComfyUI refused the workflow: {text}", text=message or t("unknown reason"))

    async def _history(self, prompt_id: str) -> dict[str, Any] | None:
        response = await self._request("GET", f"/history/{prompt_id}")
        return response.json().get(prompt_id) if response.is_success else None

    async def release_memory(self) -> None:
        try:
            await self._request("POST", "/free", json={"unload_models": True, "free_memory": True})
        except ComfyError:
            pass  # ComfyUI was closed, which freed the memory too

    async def cancel(self, prompt_id: str) -> None:
        """Stop only our own prompt, never other work in the queue."""
        try:
            await self._request("POST", "/queue", json={"delete": [prompt_id]})
            queue = (await self._request("GET", "/queue")).json()
            if any(entry[1] == prompt_id for entry in queue.get("queue_running") or []):
                await self._request("POST", "/interrupt", json={"prompt_id": prompt_id})
        except (ComfyError, ValueError, IndexError):
            log.info("Could not cancel ComfyUI prompt %s", prompt_id)

    async def _watch(self, prompt_id: str, socket: Any, workflow: Workflow, progress: Progress) -> None:
        """Follow websocket messages until the prompt ends."""
        done: set[str] = set()
        total = max(1, len(workflow))
        while True:
            try:
                raw = await asyncio.wait_for(socket.recv(), 10)
            except TimeoutError:
                if await self._history(prompt_id):  # finished before we were listening
                    return
                continue
            if isinstance(raw, bytes):  # live preview frame
                continue
            message = json.loads(raw)
            data = message.get("data") or {}
            if data.get("prompt_id") not in (None, prompt_id):
                continue
            kind = message.get("type")
            if kind == "execution_cached":
                done.update(data.get("nodes") or [])
            elif kind == "executing" and data.get("prompt_id") == prompt_id:
                node = data.get("node")
                if node is None:
                    return
                name = workflow.get(node, {}).get("class_type", "")
                progress(len(done) / total, t("Loading models") if "load" in name.lower() else t("Rendering"))
                done.add(node)
            elif kind == "progress" and data.get("prompt_id") == prompt_id and data.get("max"):
                step, steps = data["value"], data["max"]
                progress((len(done) - 1 + step / steps) / total, t("Rendering, step {step} of {steps}", step=step, steps=steps))
            elif kind == "execution_error":
                raise ComfyError(self._execution_error(data))
            elif kind == "execution_interrupted":
                raise ComfyError(t("The render was stopped in ComfyUI."))
            elif kind == "execution_success":
                return

    @staticmethod
    def _execution_error(data: dict[str, Any]) -> str:
        text = str(data.get("exception_message") or "unknown error").strip()
        if "out of memory" in text.lower() or "allocation on device" in text.lower():
            return t("The graphics card ran out of memory. Close games or other AI apps and try again.")
        return t("ComfyUI failed at {node}: {text}", node=data.get("node_type", "?"), text=text[:240])

    async def run(self, workflow: Workflow, progress: Progress, timeout: float = 1200) -> bytes:
        """Queue a filled workflow, wait for it and return the image."""
        return await self._through_a_crash(lambda: self._run(workflow, progress, timeout))

    async def _run(self, workflow: Workflow, progress: Progress, timeout: float) -> bytes:
        client_id = uuid.uuid4().hex
        ws_url = re.sub(r"^http", "ws", self._base) + f"/ws?clientId={client_id}"
        prompt_id: str | None = None
        finished = False
        try:
            async with asyncio.timeout(timeout):
                try:
                    async with websockets.connect(ws_url, max_size=None, open_timeout=10) as socket:
                        prompt_id = await self._queue(workflow, client_id)
                        progress(0, t("Waiting for ComfyUI"))
                        await self._watch(prompt_id, socket, workflow, progress)
                except (OSError, websockets.WebSocketException) as exc:
                    if prompt_id is None:
                        raise ComfyGone(t("ComfyUI isn't reachable at {address}. Start it, then try again.", address=self._base)) from exc
                    log.info("ComfyUI websocket closed (%s); polling instead", exc)
                history = await self._history(prompt_id)
                while not history:
                    await asyncio.sleep(1)
                    history = await self._history(prompt_id)
            finished = True
        except TimeoutError as exc:
            raise ComfyError(t("The render took more than 20 minutes and was stopped.")) from exc
        finally:
            if prompt_id and not finished:
                await asyncio.shield(self.cancel(prompt_id))
        return await self._download(history, workflow)

    async def _download(self, history: dict[str, Any], workflow: Workflow) -> bytes:
        status = history.get("status") or {}
        if status.get("status_str") == "error":
            for name, data in status.get("messages") or []:
                if name == "execution_error":
                    raise ComfyError(self._execution_error(data))
            raise ComfyError(t("The render failed in ComfyUI. Its console window has the details."))
        images = [
            (image.get("type") != "output", workflow.get(node, {}).get("class_type") != "SaveImage", image)
            for node, output in (history.get("outputs") or {}).items()
            for image in output.get("images") or []
        ]
        if not images:
            raise ComfyError(t("The workflow finished without an image. Add a Save Image node and export it again."))
        image = min(images, key=lambda entry: entry[:2])[2]
        response = await self._request(
            "GET",
            "/view",
            params={
                "filename": image["filename"],
                "subfolder": image.get("subfolder", ""),
                "type": image.get("type", "output"),
            },
            timeout=60,
        )
        if response.is_error:
            raise ComfyError(t("The finished image couldn't be downloaded from ComfyUI."))
        return response.content
