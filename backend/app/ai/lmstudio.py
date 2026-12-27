"""Local model discovery and unloading for LM Studio, with Ollama support."""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field

import httpx

from .. import config

log = logging.getLogger(__name__)

_VISION_HINT = re.compile(r"vl\b|vision|llava|gemma-?[34]|pixtral|minicpm-v|moondream|qwen3\.[5-9]", re.I)


def native_root(base_url: str) -> str:
    """http://localhost:1234/v1 -> http://localhost:1234"""
    return re.sub(r"/v1/?$", "", base_url.rstrip("/"))


@dataclass
class LocalModel:
    id: str
    vision: bool
    size_bytes: int = 0
    instances: list[str] = field(default_factory=list)

    @property
    def loaded(self) -> bool:
        return bool(self.instances)


async def list_models(client: httpx.AsyncClient, base_url: str) -> list[LocalModel]:
    """Models on the server. Raises httpx.HTTPError when it can't be reached."""
    patience = config.patience(base_url)
    native = await client.get(f"{native_root(base_url)}/api/v1/models", timeout=patience)
    if native.status_code == 200 and "models" in (body := native.json()):
        return [
            LocalModel(
                id=m["key"],
                vision=bool((m.get("capabilities") or {}).get("vision")),
                size_bytes=m.get("size_bytes") or 0,
                instances=[i["id"] for i in m.get("loaded_instances") or []],
            )
            for m in body["models"]
            if m.get("type") == "llm"
        ]
    # Ollama, older LM Studio, or any other OpenAI-compatible server.
    response = await client.get(f"{base_url.rstrip('/')}/models", timeout=patience)
    response.raise_for_status()
    return [
        LocalModel(id=m["id"], vision=bool(_VISION_HINT.search(m["id"])))
        for m in response.json().get("data") or []
        if "embed" not in m["id"].lower()
    ]


def pick_model(models: list[LocalModel], override: str, needs_vision: bool) -> str | None:
    """The user's choice, else a loaded model, else the smallest one that fits the task."""
    if override:
        return override
    usable = [m for m in models if m.vision or not needs_vision]
    # Vision models can do both jobs, so preferring them avoids swapping models in VRAM.
    usable.sort(key=lambda m: (not m.loaded, not m.vision, m.size_bytes))
    return usable[0].id if usable else None


async def unload_all(client: httpx.AsyncClient, base_url: str) -> None:
    """Free VRAM before a ComfyUI render. An unreachable server has nothing to free."""
    root = native_root(base_url)
    try:
        for model in await list_models(client, base_url):
            for instance in model.instances:
                response = await client.post(
                    f"{root}/api/v1/models/unload", json={"instance_id": instance}, timeout=30
                )
                if response.is_error:
                    log.warning("LM Studio did not unload %s: HTTP %s", instance, response.status_code)
        running = await client.get(f"{root}/api/ps", timeout=5)
        if running.status_code == 200:
            for entry in running.json().get("models") or []:
                await client.post(
                    f"{root}/api/generate", json={"model": entry["name"], "keep_alive": 0}, timeout=30
                )
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        log.info("Skipped unloading local models: %s", exc)
