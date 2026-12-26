from __future__ import annotations

import asyncio
import json
from typing import Any

import httpx
import pytest

from app.ai.router import AiRouter, AiTask, AiUnavailableError, extract_json
from app.settings_store import Settings

TASK: AiTask[int] = AiTask(
    name="number",
    messages=lambda local: [{"role": "user", "content": "short" if local else "long"}],
    schema={"type": "object"},
    parse=lambda raw: int(raw["n"]),
    needs_vision=True,
)


def reply(content: str) -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})


class FakeApis:
    """Answers per (host, model, key) and records every chat request."""

    def __init__(self, answers: dict[tuple[str, str], httpx.Response], local: dict[str, Any] | None = None) -> None:
        self.answers, self.local, self.calls = answers, local, []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.method == "GET":
            if self.local is None:
                raise httpx.ConnectError("refused", request=request)
            return httpx.Response(200, json=self.local)
        model = json.loads(request.content)["model"]
        key = request.headers.get("authorization", "").removeprefix("Bearer ")
        self.calls.append((model, key))
        return self.answers.get((model, key), httpx.Response(503, json={"error": {"message": "down"}}))


def run(apis: FakeApis, settings: Settings, times: int = 1) -> Any:
    async def go() -> Any:
        async with httpx.AsyncClient(transport=httpx.MockTransport(apis)) as client:
            router = AiRouter(client)
            result = None
            for _ in range(times):
                result = await router.run(settings, TASK)
            return result

    return asyncio.run(go())


def settings(**values: Any) -> Settings:
    base: dict[str, Any] = {
        "geminiApiKeys": ["g1", "g2"], "geminiModel": "flash",
        "openrouterApiKeys": ["o1", "o2"], "openrouterFreeModels": ["a:free", "b:free"],
    }
    return Settings(**{**base, **values})


LIMITED = httpx.Response(429, json={"error": {"message": "quota"}})


def test_gemini_rotates_to_the_next_key_on_429() -> None:
    apis = FakeApis({("flash", "g1"): LIMITED, ("flash", "g2"): reply('{"n": 7}')})
    result = run(apis, settings())
    assert (result.data, result.provider) == (7, "gemini")
    assert apis.calls == [("flash", "g1"), ("flash", "g2")]


def test_a_limited_key_is_rested_on_the_next_request() -> None:
    apis = FakeApis({("flash", "g1"): LIMITED, ("flash", "g2"): reply('{"n": 7}')})
    run(apis, settings(), times=2)
    assert apis.calls == [("flash", "g1"), ("flash", "g2"), ("flash", "g2")]


def test_openrouter_rotates_keys_then_models() -> None:
    apis = FakeApis(
        {("flash", "g1"): LIMITED, ("flash", "g2"): LIMITED, ("a:free", "o1"): LIMITED,
         ("a:free", "o2"): LIMITED, ("b:free", "o1"): reply('{"n": 3}')}
    )
    result = run(apis, settings())
    assert (result.provider, result.model) == ("openrouter", "b:free")


def test_503_skips_the_model_without_trying_other_keys() -> None:
    apis = FakeApis({("b:free", "o1"): reply('{"n": 3}')})
    result = run(apis, settings(geminiApiKeys=[]))
    assert result.model == "b:free"
    assert apis.calls == [("a:free", "o1"), ("b:free", "o1")]


def test_rejected_key_is_skipped() -> None:
    bad = httpx.Response(401, json={"error": {"message": "bad key"}})
    apis = FakeApis({("a:free", "o1"): bad, ("a:free", "o2"): reply('{"n": 1}')})
    assert run(apis, settings(geminiApiKeys=[])).data == 1


def test_falls_back_to_a_local_vision_model() -> None:
    local = {
        "models": [
            {"type": "llm", "key": "text-only", "size_bytes": 1, "capabilities": {"vision": False}, "loaded_instances": []},
            {"type": "llm", "key": "big-vl", "size_bytes": 9, "capabilities": {"vision": True}, "loaded_instances": []},
            {"type": "llm", "key": "small-vl", "size_bytes": 5, "capabilities": {"vision": True}, "loaded_instances": []},
        ]
    }
    apis = FakeApis({("small-vl", ""): reply('<think>hm {</think>```json\n{"n": 9}\n```')}, local)
    result = run(apis, settings(geminiApiKeys=[], openrouterApiKeys=[]))
    assert (result.data, result.provider, result.model) == (9, "lmstudio", "small-vl")


def test_priority_and_disabled_providers_are_respected() -> None:
    apis = FakeApis({("a:free", "o1"): reply('{"n": 1}'), ("flash", "g1"): reply('{"n": 2}')})
    first = run(apis, settings(providerPriority=["openrouter", "gemini", "lmstudio"]))
    assert first.provider == "openrouter"
    off = {"gemini": True, "openrouter": False, "lmstudio": True}
    assert run(apis, settings(providerPriority=["openrouter", "gemini", "lmstudio"], providerEnabled=off)).data == 2


def test_error_explains_every_failure_and_hides_keys() -> None:
    with pytest.raises(AiUnavailableError) as caught:
        run(FakeApis({}), settings())
    text = str(caught.value)
    assert "Google Gemini" in text and "OpenRouter" in text and "Local AI" in text
    assert "g1" not in text


@pytest.mark.parametrize("text", ['{"n": 1}', 'Sure!\n```json\n{"n": 1}\n```', 'Here {you} go: {"n": 1} done'])
def test_extract_json(text: str) -> None:
    assert extract_json(text) == {"n": 1}
