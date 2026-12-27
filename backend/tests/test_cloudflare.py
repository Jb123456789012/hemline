from __future__ import annotations

import asyncio
import base64
import io
import json
from collections.abc import Callable
from typing import Any

import httpx
import pytest
from conftest import add_item, photo
from fastapi.testclient import TestClient
from PIL import Image

from app import cloudflare, dress, settings_store
from app.cloudflare import Cloudflare, CloudflareError

ACCOUNT, TOKEN = "0123456789abcdef" * 2, "test-token-for-the-tests-0123456789"


def picture(size: tuple[int, int] = (832, 1248)) -> dict[str, Any]:
    buffer = io.BytesIO()
    Image.new("RGB", size, "teal").save(buffer, "PNG")
    return {"success": True, "result": {"image": base64.b64encode(buffer.getvalue()).decode()}}


def failure(code: int, status: int) -> httpx.Response:
    return httpx.Response(status, json={"success": False, "errors": [{"code": code, "message": "x"}], "result": None})


def draw(answer: Callable[[httpx.Request], httpx.Response]) -> Image.Image:
    async def run() -> Image.Image:
        async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as client:
            person, item = Image.new("RGB", (832, 1248), "white"), Image.new("RGB", (1024, 1024), "navy")
            person.info["exif"] = b"where it was taken"
            return await Cloudflare(client, ACCOUNT, TOKEN).draw(person, [item], "Put it on")

    return asyncio.run(run())


def test_what_is_sent() -> None:
    sent: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        return httpx.Response(200, json=picture())

    assert draw(answer).size == (832, 1248)
    (request,) = sent
    assert str(request.url) == f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/ai/run/@cf/black-forest-labs/flux-2-klein-4b"
    assert request.headers["authorization"] == f"Bearer {TOKEN}"
    body = request.content
    for field in (b'name="prompt"', b'name="width"\r\n\r\n832', b'name="height"\r\n\r\n1248', b'name="input_image_0"', b'name="input_image_1"'):
        assert field in body
    assert b"where it was taken" not in body
    for part in body.split(b"\x89PNG")[1:]:
        assert max(Image.open(io.BytesIO(b"\x89PNG" + part)).size) < 512


def test_problems_are_explained(monkeypatch: pytest.MonkeyPatch) -> None:
    waits: list[float] = []

    async def no_wait(seconds: float) -> None:
        waits.append(seconds)

    monkeypatch.setattr(cloudflare.asyncio, "sleep", no_wait)
    with pytest.raises(CloudflareError, match="used up"):
        draw(lambda _request: failure(3036, 429))
    assert waits == []  # waiting doesn't help
    with pytest.raises(CloudflareError, match="busy"):
        draw(lambda _request: failure(3040, 429))
    assert len(waits) == 3
    with pytest.raises(CloudflareError, match="didn't accept"):
        draw(lambda _request: failure(10000, 401))
    with pytest.raises(CloudflareError, match="without a picture"):
        draw(lambda _request: httpx.Response(200, json={"result": {}}))


def test_off_until_connected_and_agreed(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    assert client.get("/api/settings").json()["vtonMode"] == "mock"
    assert client.patch("/api/settings", json={"vtonMode": "cloudflare"}).status_code == 409
    details = {"account": f"https://dash.cloudflare.com/{ACCOUNT}/ai", "token": TOKEN}
    assert client.post("/api/cloudflare", json=details).status_code == 422  # nobody agreed
    assert client.post("/api/cloudflare", json={**details, "agreed": False}).status_code == 422
    assert client.post("/api/cloudflare", json={**details, "account": "me", "agreed": True}).status_code == 422

    async def refuse(_self: Cloudflare) -> None:
        raise CloudflareError("no")

    async def accept(_self: Cloudflare) -> None:
        pass

    monkeypatch.setattr(Cloudflare, "check", refuse)
    assert client.post("/api/cloudflare", json={**details, "agreed": True}).status_code == 422
    assert settings_store.load().cloudflareTokens == []
    monkeypatch.setattr(Cloudflare, "check", accept)
    answer = client.post("/api/cloudflare", json={**details, "agreed": True})
    assert answer.json()["vtonMode"] == "cloudflare" and answer.json()["cloudflareAccount"] == ACCOUNT
    assert TOKEN not in answer.text and TOKEN not in client.get("/api/settings").text
    off = client.delete("/api/cloudflare").json()
    assert off["vtonMode"] == "mock" and off["cloudflareTokens"] == [] and off["cloudflareAccount"] == ""


def test_a_try_on_goes_through_cloudflare(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    settings_store.save({"cloudflareAccount": ACCOUNT, "cloudflareTokens": [TOKEN], "vtonMode": "cloudflare"})
    drawn: list[str] = []

    async def fake_draw(_self: Cloudflare, image: Image.Image, items: list[Image.Image], prompt: str) -> Image.Image:
        drawn.append(prompt)
        return image.copy()

    monkeypatch.setattr(Cloudflare, "draw", fake_draw)
    monkeypatch.setattr(dress.imaging, "person_mask", lambda image: Image.new("L", image.size, 255))
    top, bottom = add_item(client, "top", "t-shirt"), add_item(client, "bottom", "jeans")
    client.post("/api/avatars", files={"file": ("me.jpg", photo(), "image/jpeg")})
    outfit = client.post("/api/outfits", json={"name": "Test", "itemIds": [top["id"], bottom["id"]]}).json()
    job = client.post(f"/api/outfits/{outfit['id']}/tryon", json={}).json()
    for _ in range(100):
        job = client.get(f"/api/tryon/{job['id']}").json()
        if job["status"] != "running":
            break
        asyncio.run(asyncio.sleep(0.05))
    assert job["status"] == "done", json.dumps(job)
    assert len(drawn) == 2 and job["renderUrl"]
