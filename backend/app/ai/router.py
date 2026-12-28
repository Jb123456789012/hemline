"""Sends one request through the configured providers until one returns valid JSON.

Every provider is reached through its OpenAI-compatible /chat/completions endpoint.
Within a provider the router rotates API keys and model names on rate limits and
outages, then moves on to the next provider in the user's priority order.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Generic, TypeVar

import httpx

from ..language import t
from .. import gpu
from ..settings_store import Settings, mask
from . import lmstudio

log = logging.getLogger(__name__)

GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai"
OPENROUTER_BASE = "https://openrouter.ai/api/v1"
LABELS = {"gemini": "Google Gemini", "openrouter": "OpenRouter", "lmstudio": "Local AI"}

T = TypeVar("T")
Messages = list[dict[str, Any]]


@dataclass
class AiTask(Generic[T]):
    """What to ask. `messages` receives True for the local provider, to send a shorter prompt."""

    name: str
    messages: Callable[[bool], Messages]
    schema: dict[str, Any]
    parse: Callable[[Any], T]  # raises ValueError when the answer is unusable
    needs_vision: bool = False


@dataclass
class AiResult(Generic[T]):
    data: T
    provider: str
    model: str
    latency_ms: int


@dataclass
class AiUnavailableError(Exception):
    reasons: list[str] = field(default_factory=list)

    def __str__(self) -> str:
        if not self.reasons:
            return t("No AI helper is connected yet. Add a free key under You > AI helper.")
        return " ".join((t("The AI helper couldn't answer."), *self.reasons))


class ProviderError(Exception):
    """One failed attempt. `scope` says what to skip: this pair, the key, the model or the provider."""

    def __init__(self, message: str, scope: str = "pair", cooldown: float = 0) -> None:
        super().__init__(message)
        self.scope = scope
        self.cooldown = cooldown


def extract_json(text: str) -> Any:
    """Parse JSON from a reply that may include reasoning or a Markdown fence."""
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()
    fence = re.search(r"```(?:json)?\s*(.*?)```", text, flags=re.S)
    if fence:
        text = fence.group(1).strip()
    decoder = json.JSONDecoder()
    for match in re.finditer(r"[{\[]", text):
        try:
            return decoder.raw_decode(text, match.start())[0]
        except json.JSONDecodeError:
            continue
    raise ValueError("the reply was not JSON")


def _error_text(response: httpx.Response) -> str:
    try:
        body = response.json()
        if isinstance(body, list) and body:
            body = body[0]
        error = body.get("error", body)
        message = error.get("message") if isinstance(error, dict) else error
        return str(message)[:200]
    except (ValueError, AttributeError):
        return f"HTTP {response.status_code}"


def _retry_after(response: httpx.Response) -> float:
    try:
        return min(max(float(response.headers.get("retry-after", "")), 5), 3600)
    except ValueError:
        return 60


def _classify(response: httpx.Response) -> ProviderError:
    status, text = response.status_code, _error_text(response)
    if status == 429:
        return ProviderError(t("rate limit reached"), "pair", _retry_after(response))
    if status in (401, 403) or (status == 400 and "api key" in text.lower()):
        return ProviderError(t("key rejected: {text}", text=text), "key")
    if status == 402:
        return ProviderError(t("the account has no free quota"), "key")
    if status in (400, 404, 422):
        return ProviderError(t("model refused the request: {text}", text=text), "model")
    return ProviderError(t("temporarily unavailable (HTTP {status})", status=status), "model", 30)


class AiRouter:
    def __init__(self, client: httpx.AsyncClient) -> None:
        self._client = client
        self._cooldowns: dict[tuple[str, str, str], float] = {}
        self._next_key: dict[str, int] = {}

    # -- Single request ------------------------------------------------------

    async def _chat(
        self, base: str, key: str, payload: dict[str, Any], timeout: float, optional: tuple[str, ...] = ()
    ) -> str:
        headers = {"Authorization": f"Bearer {key}"} if key else {}
        url = f"{base.rstrip('/')}/chat/completions"
        limits = httpx.Timeout(timeout, connect=8)
        try:
            response = await self._client.post(url, json=payload, headers=headers, timeout=limits)
            if response.status_code in (400, 422) and any(name in payload for name in optional):
                # Not every model accepts these extras; the prompt alone also asks for JSON.
                plain = {k: v for k, v in payload.items() if k not in optional}
                response = await self._client.post(url, json=plain, headers=headers, timeout=limits)
        except httpx.TimeoutException as exc:
            raise ProviderError(t("timed out"), "model", 30) from exc
        except httpx.HTTPError as exc:
            raise ProviderError(t("could not be reached"), "provider") from exc
        if response.is_error:
            raise _classify(response)
        try:
            body = response.json()
        except ValueError as exc:
            raise ProviderError(t("sent an unreadable reply")) from exc
        if body.get("error"):  # OpenRouter can report upstream failures with HTTP 200
            error = body["error"]
            code = error.get("code") if isinstance(error, dict) else None
            raise ProviderError(t("the model is busy"), "pair" if code == 429 else "model", 60)
        try:
            content = body["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ProviderError(t("sent an empty reply")) from exc
        if not content:
            raise ProviderError(t("sent an empty reply"))
        return content

    @staticmethod
    def is_set_up(settings: Settings) -> bool:
        """Whether any AI was meant to answer. The local one counts only once someone has chosen it."""
        enabled = settings.providerEnabled
        return bool(
            (enabled.get("gemini", True) and settings.geminiApiKeys)
            or (enabled.get("openrouter", True) and settings.openrouterApiKeys)
            or (enabled.get("lmstudio", True) and settings.lmStudioModel)
        )

    @staticmethod
    def _json_format(task: AiTask[Any]) -> dict[str, Any]:
        return {
            "type": "json_schema",
            "json_schema": {"name": task.name, "strict": True, "schema": task.schema},
        }

    # -- Rotation --------------------------------------------------------------

    def _candidates(self, provider: str, keys: list[str], models: list[str]) -> list[tuple[str, str]]:
        """(model, key) pairs: preferred model first, starting from the last key that worked."""
        start = self._next_key.get(provider, 0) % len(keys)
        rotated = keys[start:] + keys[:start]
        now = time.monotonic()
        return [
            (model, key)
            for model in models
            for key in rotated
            if self._cooldowns.get((provider, model, key), 0) <= now
        ]

    async def _try_cloud(self, provider: str, settings: Settings, task: AiTask[T]) -> AiResult[T]:
        if provider == "gemini":
            base, keys, models = GEMINI_BASE, settings.geminiApiKeys, [settings.geminiModel]
        else:
            base, keys, models = OPENROUTER_BASE, settings.openrouterApiKeys, settings.openrouterFreeModels
        if not models:
            raise ProviderError(t("no models are listed in Settings"))
        messages = await asyncio.to_thread(task.messages, False)
        skipped: set[str] = set()
        last = ProviderError(t("rate limit reached on every key"))
        for model, key in self._candidates(provider, keys, models):
            if model in skipped or key in skipped:
                continue
            payload: dict[str, Any] = {
                "model": model,
                "messages": messages,
                "response_format": self._json_format(task),
            }
            started = time.perf_counter()
            try:
                text = await self._chat(base, key, payload, 90, optional=("response_format",))
                data = task.parse(extract_json(text))
            except ValueError as exc:
                last = ProviderError(t("{model} gave an unusable answer: {problem}", model=model, problem=exc))
                skipped.add(model)
            except ProviderError as exc:
                last = exc
                log.info("%s %s with key %s: %s", provider, model, mask(key), exc)
                if exc.cooldown:
                    until = time.monotonic() + exc.cooldown
                    for k in keys if exc.scope == "model" else [key]:
                        self._cooldowns[(provider, model, k)] = until
                if exc.scope == "provider":
                    break
                if exc.scope == "key":
                    skipped.add(key)
                elif exc.scope == "model":
                    skipped.add(model)
            else:
                self._next_key[provider] = keys.index(key)
                return AiResult(data, provider, model, round((time.perf_counter() - started) * 1000))
        raise last

    async def _try_local(self, settings: Settings, task: AiTask[T]) -> AiResult[T]:
        try:
            models = await lmstudio.list_models(self._client, settings.lmStudioUrl)
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            raise ProviderError(t("the server is not running")) from exc
        model = lmstudio.pick_model(models, settings.lmStudioModel, task.needs_vision)
        if not model:
            raise ProviderError(t("no vision model is installed") if task.needs_vision else t("no model is installed"))
        payload: dict[str, Any] = {
            "model": model,
            "messages": await asyncio.to_thread(task.messages, True),
            "response_format": self._json_format(task),
            "reasoning_effort": "none",  # thinking adds minutes to a simple JSON answer
            "ttl": 300,  # LM Studio unloads a just-in-time model after 5 idle minutes
        }
        try:
            async with gpu.exclusive(wait_seconds=240):
                await self._release_comfy(settings)
                last = ProviderError(t("gave no usable answer"))
                for _ in range(2):
                    started = time.perf_counter()
                    text = await self._chat(
                        settings.lmStudioUrl, "", payload, 300, optional=("reasoning_effort", "ttl", "response_format")
                    )
                    try:
                        data = task.parse(extract_json(text))
                    except ValueError as exc:
                        last = ProviderError(t("{model} gave an unusable answer: {problem}", model=model, problem=exc))
                        continue
                    return AiResult(data, "lmstudio", model, round((time.perf_counter() - started) * 1000))
                raise last
        except gpu.GpuBusyError as exc:
            raise ProviderError(t("a try-on render is using the graphics card")) from exc

    async def _release_comfy(self, settings: Settings) -> None:
        if not gpu.comfy_models_loaded:
            return
        try:
            await self._client.post(
                f"{settings.comfyUiUrl}/free", json={"unload_models": True, "free_memory": True}, timeout=10
            )
            await asyncio.sleep(2)  # ComfyUI frees memory from its own worker loop
        except httpx.HTTPError:
            pass  # ComfyUI was closed, which freed the memory too
        gpu.comfy_models_loaded = False

    async def run(self, settings: Settings, task: AiTask[T]) -> AiResult[T]:
        reasons: list[str] = []
        for provider in settings.providerPriority:
            if not settings.providerEnabled.get(provider, True):
                continue
            if provider == "gemini" and not settings.geminiApiKeys:
                continue
            if provider == "openrouter" and not settings.openrouterApiKeys:
                continue
            try:
                if provider == "lmstudio":
                    return await self._try_local(settings, task)
                return await self._try_cloud(provider, settings, task)
            except ProviderError as exc:
                log.warning("%s failed for %s: %s", provider, task.name, exc)
                reasons.append(f"{LABELS[provider]}: {exc}.")
        raise AiUnavailableError(reasons)

    # -- Connection tests --------------------------------------------------------

    async def ping(self, provider: str, key: str, model: str) -> int:
        """Send a tiny real request and return its latency in milliseconds."""
        base = GEMINI_BASE if provider == "gemini" else OPENROUTER_BASE
        payload = {"model": model, "messages": [{"role": "user", "content": "Reply with the word OK."}]}
        started = time.perf_counter()
        await self._chat(base, key, payload, 30)
        self._cooldowns.pop((provider, model, key), None)
        return round((time.perf_counter() - started) * 1000)

    async def ping_local(self, base_url: str, model: str) -> int:
        payload = {
            "model": model,
            "messages": [{"role": "user", "content": "Reply with the word OK."}],
            "reasoning_effort": "none",
        }
        started = time.perf_counter()
        await self._chat(base_url, "", payload, 60, optional=("reasoning_effort",))
        return round((time.perf_counter() - started) * 1000)
