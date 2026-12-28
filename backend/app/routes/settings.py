from __future__ import annotations

import json
import time
from typing import Any

import httpx
from fastapi import APIRouter, BackgroundTasks, HTTPException, Request, UploadFile

from ..language import t
from .. import config, settings_store, share, updates
from ..ai import lmstudio
from ..ai.router import GEMINI_BASE, OPENROUTER_BASE, ProviderError
from ..cloudflare import Cloudflare, CloudflareError
from ..comfyui_client import ComfyError, prepare_custom_workflow
from ..models import ClothingItem, UserAvatar
from ..schemas import (
    AddKeysRequest,
    CloudflareConnection,
    CloudProviderName,
    KeyTestResult,
    ProviderName,
    ProviderTestResult,
    SettingsOut,
    SettingsUpdate,
)
from ..tryon import load_workflow
from ..weather import WeatherError, search_places
from .common import Ai, Db, Flatten, PersonId, Setup, read_upload

router = APIRouter(prefix="/api", tags=["settings"])

KEY_FIELDS = {"gemini": "geminiApiKeys", "openrouter": "openrouterApiKeys"}
WORKFLOW_PRESETS = {"qwen_image_edit": config.BUILT_IN_WORKFLOW}


@router.get("/settings")
def read_settings() -> SettingsOut:
    return settings_store.to_public(settings_store.load())


@router.patch("/settings")
def update_settings(update: SettingsUpdate, flatten: Flatten, later: BackgroundTasks) -> SettingsOut:
    values = update.model_dump(by_alias=True, exclude_unset=True)
    nullable = {"weatherLat", "weatherLon"}
    values = {k: v for k, v in values.items() if v is not None or k in nullable}
    if values.get("vtonMode") == "cloudflare" and not settings_store.load().cloudflareTokens:
        raise HTTPException(409, t("Connect Cloudflare first."))
    if "providerEnabled" in values:
        values["providerEnabled"] = {**settings_store.load().providerEnabled, **values["providerEnabled"]}
    if values.get("autoFlatten"):
        later.add_task(flatten.add_waiting)
    return settings_store.to_public(settings_store.save(values))


@router.post("/settings/keys/{provider}")
def add_keys(provider: CloudProviderName, body: AddKeysRequest) -> SettingsOut:
    name = KEY_FIELDS[provider]
    current: list[str] = getattr(settings_store.load(), name)
    keys = list(dict.fromkeys([*current, *settings_store.split_values(body.keys)]))
    return settings_store.to_public(settings_store.save({name: keys}))


@router.delete("/settings/keys/{provider}/{key_id}")
def remove_key(provider: CloudProviderName, key_id: str) -> SettingsOut:
    name = KEY_FIELDS[provider]
    current: list[str] = getattr(settings_store.load(), name)
    kept = [k for k in current if settings_store.key_id(k) != key_id]
    return settings_store.to_public(settings_store.save({name: kept}))


@router.get("/status")
async def status(request: Request, session: Db, person_id: PersonId) -> dict[str, Any]:
    """What the home screen needs to decide whether to show the welcome banner."""
    settings = settings_store.load()
    enabled = settings.providerEnabled
    local_ready = False
    if enabled.get("lmstudio", True):
        try:
            models = await lmstudio.list_models(request.app.state.http, settings.lmStudioUrl)
            local_ready = lmstudio.pick_model(models, settings.lmStudioModel, needs_vision=False) is not None
        except (httpx.HTTPError, ValueError, KeyError):
            pass
    ready = {
        "gemini": enabled.get("gemini", True) and bool(settings.geminiApiKeys),
        "openrouter": enabled.get("openrouter", True)
        and bool(settings.openrouterApiKeys and settings.openrouterFreeModels),
        "lmstudio": local_ready,
    }
    return {
        "version": share.version(),
        "hasSetupFile": share.setup_file() is not None,
        "phonesOff": config.PHONES_OFF,
        "mac": config.MAC,
        "remover": updates.remover(),
        "aiReady": any(ready.values()),
        "providers": ready,
        "itemCount": session.query(ClothingItem).filter(ClothingItem.person_id == person_id, ClothingItem.gone_on == "").count(),
        "avatarCount": session.query(UserAvatar).filter(UserAvatar.person_id == person_id).count(),
        "locationSet": settings.weatherLat is not None,
        "vtonMode": settings.vtonMode,
    }


@router.post("/providers/{provider}/test")
async def test_provider(provider: ProviderName, request: Request, ai: Ai) -> ProviderTestResult:
    settings = settings_store.load()
    if provider == "lmstudio":
        return await _test_local(request.app.state.http, ai, settings)

    keys: list[str] = getattr(settings, KEY_FIELDS[provider])
    models = [settings.geminiModel] if provider == "gemini" else settings.openrouterFreeModels
    if not keys:
        return ProviderTestResult(ok=False, message=t("Add an API key first."))
    if not models:
        return ProviderTestResult(ok=False, message=t("Add at least one free model first."))

    results: list[KeyTestResult] = []
    latency: int | None = None
    active: str | None = None
    for key in keys:
        taken, model, failure = await _test_key(ai, provider, key, models)
        ok = taken is not None
        results.append(
            KeyTestResult(masked=settings_store.mask(key), ok=ok, message=f"{taken} ms" if ok else failure)
        )
        if ok and latency is None:
            latency, active = taken, model
    working = sum(r.ok for r in results)
    message = t("{working} of {all} keys working", working=working, all=len(keys)) if working else results[0].message
    return ProviderTestResult(ok=working > 0, latency_ms=latency, model=active, message=message, keys=results)


async def _test_key(ai: Ai, provider: str, key: str, models: list[str]) -> tuple[int | None, str, str]:
    """(latency, model, failure) for the first model that answers with this key."""
    failure = ""
    for model in models:
        try:
            return await ai.ping(provider, key, model), model, ""
        except ProviderError as exc:
            failure = f"{model}: {exc}"
            if exc.scope in ("key", "provider"):
                break
    return None, "", failure


async def _test_local(
    client: httpx.AsyncClient, ai: Ai, settings: settings_store.Settings
) -> ProviderTestResult:
    started = time.perf_counter()
    try:
        models = await lmstudio.list_models(client, settings.lmStudioUrl)
    except (httpx.HTTPError, ValueError, KeyError):
        return ProviderTestResult(
            ok=False, message=t("Nothing answered at {lmStudioUrl}. Start the server in LM Studio's Developer tab.", lmStudioUrl=settings.lmStudioUrl)
        )
    latency = round((time.perf_counter() - started) * 1000)
    model = lmstudio.pick_model(models, settings.lmStudioModel, needs_vision=True)
    if not model:
        return ProviderTestResult(
            ok=False, latency_ms=latency, message=t("The server is running, but it has no vision model for tagging photos.")
        )
    known = next((m for m in models if m.id == model), None)
    if known is None:
        return ProviderTestResult(ok=False, latency_ms=latency, message=t("The server doesn't have a model called {model}.", model=model))
    if not known.vision:
        return ProviderTestResult(
            ok=True, latency_ms=latency, model=model, message=t("Connected. This model can't see photos, so tagging needs another.")
        )
    if not known.loaded:
        # Loading several GB just for a test could disturb whatever is using the GPU.
        return ProviderTestResult(
            ok=True, latency_ms=latency, model=model, message=t("Connected. The model loads the first time it's needed.")
        )
    try:
        latency = await ai.ping_local(settings.lmStudioUrl, model)
    except ProviderError as exc:
        return ProviderTestResult(ok=False, latency_ms=latency, model=model, message=str(exc))
    return ProviderTestResult(ok=True, latency_ms=latency, model=model, message=t("Connected and loaded."))


@router.get("/providers/{provider}/models")
async def list_provider_models(provider: ProviderName, request: Request) -> list[str]:
    """Suggestions for the model fields."""
    client: httpx.AsyncClient = request.app.state.http
    settings = settings_store.load()
    try:
        if provider == "lmstudio":
            return [m.id for m in await lmstudio.list_models(client, settings.lmStudioUrl)]
        if provider == "gemini":
            if not settings.geminiApiKeys:
                return []
            headers = {"Authorization": f"Bearer {settings.geminiApiKeys[0]}"}
            response = await client.get(f"{GEMINI_BASE}/models", headers=headers, timeout=12)
            response.raise_for_status()
            ids = [m["id"].removeprefix("models/") for m in response.json()["data"]]
            other_uses = ("tts", "image", "live", "audio", "embedding", "robotics", "computer")
            return sorted((i for i in ids if "flash" in i and not any(w in i for w in other_uses)), reverse=True)
        response = await client.get(f"{OPENROUTER_BASE}/models", timeout=12)
        response.raise_for_status()
        return sorted(
            m["id"]
            for m in response.json()["data"]
            if m["id"].endswith(":free") and "image" in m.get("architecture", {}).get("input_modalities", [])
        )
    except (httpx.HTTPError, ValueError, KeyError):
        return []


@router.get("/geocode")
async def geocode(request: Request, q: str) -> list[dict[str, Any]]:
    query = q.strip()
    if len(query) < 2:
        return []
    try:
        return await search_places(request.app.state.http, query[:100])
    except WeatherError as exc:
        raise HTTPException(502, str(exc)) from exc


@router.post("/comfyui/ping")
async def ping_comfyui(request: Request) -> dict[str, Any]:
    settings = settings_store.load()
    try:
        comfy = await request.app.state.comfy.ensure(settings)  # opens it if it isn't running
        info = await comfy.ping()
        missing: list[str] = []
        if settings.vtonMode not in ("mock", "cloudflare"):
            missing = await comfy.missing_nodes(load_workflow(settings.vtonMode, settings.customWorkflowName))
    except ComfyError as exc:
        return {"ok": False, "message": str(exc)}
    if missing:
        return {"ok": False, "message": t("Connected, but this mode needs nodes ComfyUI doesn't have: {missing}.", missing=', '.join(missing)), **info}
    return {"ok": True, "message": t("Connected"), **info}


@router.get("/comfyui/setup")
async def comfyui_setup_status(setup: Setup) -> dict[str, Any]:
    return await setup.public()


@router.post("/comfyui/setup", status_code=202)
async def start_comfyui_setup(setup: Setup) -> dict[str, Any]:
    """Find or install ComfyUI and everything the built-in workflows need. Safe to repeat."""
    try:
        await setup.start()
    except ComfyError as exc:
        raise HTTPException(409, str(exc)) from exc
    return await setup.public()


@router.delete("/comfyui/setup", status_code=204)
async def pause_comfyui_setup(setup: Setup) -> None:
    await setup.stop()


@router.post("/cloudflare")
async def connect_cloudflare(body: CloudflareConnection, request: Request) -> SettingsOut:
    """Check someone's own Cloudflare account, and use it for try-ons from now on."""
    try:
        await Cloudflare(request.app.state.http, body.account, body.token).check()
    except CloudflareError as exc:
        raise HTTPException(422, str(exc)) from exc
    return settings_store.to_public(
        settings_store.save({"cloudflareAccount": body.account, "cloudflareTokens": [body.token], "vtonMode": "cloudflare"})
    )


@router.delete("/cloudflare")
def disconnect_cloudflare() -> SettingsOut:
    values: dict[str, Any] = {"cloudflareAccount": "", "cloudflareTokens": []}
    if settings_store.load().vtonMode == "cloudflare":
        values["vtonMode"] = "mock"
    return settings_store.to_public(settings_store.save(values))


def _install_workflow(raw: Any, name: str) -> SettingsOut:
    try:
        workflow = prepare_custom_workflow(raw)
    except ComfyError as exc:
        raise HTTPException(422, str(exc)) from exc
    config.CUSTOM_WORKFLOW_PATH.write_text(json.dumps(workflow, indent=2), encoding="utf-8")
    return settings_store.to_public(
        settings_store.save({"customWorkflowName": name, "vtonMode": "custom_workflow"})
    )


@router.post("/comfyui/workflow")
async def upload_workflow(file: UploadFile) -> SettingsOut:
    data = await read_upload(file, 5 * 1024 * 1024)
    try:
        raw = json.loads(data.decode("utf-8-sig"))
    except ValueError as exc:
        raise HTTPException(422, t("That file isn't valid JSON.")) from exc
    return _install_workflow(raw, (file.filename or "workflow_api.json")[:120])


@router.post("/comfyui/workflow/preset/{preset}")
def use_workflow_preset(preset: str) -> SettingsOut:
    if preset not in WORKFLOW_PRESETS:
        raise HTTPException(404, t("There is no built-in workflow with that name."))
    return settings_store.to_public(
        settings_store.save({"customWorkflowName": WORKFLOW_PRESETS[preset], "vtonMode": "custom_workflow"})
    )
