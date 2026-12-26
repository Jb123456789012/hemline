from __future__ import annotations

import asyncio
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from conftest import add_item, photo
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

from app import access, flatten, gpu, settings_store
from app.db import bring_up_to_date, session_scope
from app.main import app
from app.models import Outfit


@pytest.fixture
def phone(client: TestClient) -> TestClient:
    """A second device with its own cookies."""
    return TestClient(app)


@pytest.fixture(autouse=True)
def fresh_password() -> Iterator[None]:
    access.forget()
    yield
    access.forget()


def test_everything_is_locked_once_a_password_is_set(client: TestClient, phone: TestClient) -> None:
    item = add_item(client, "top", "tee")
    assert client.put("/api/password", json={"new": "abc"}).status_code == 422
    assert client.put("/api/password", json={"new": "hanger-7"}).json()["hasPassword"] is True
    assert client.get("/api/items").status_code == 200  # the device that set it stays signed in
    for path in ("/api/items", "/api/settings", "/api/status", "/api/avatars", item["cutoutUrl"], item["imageUrl"]):
        assert phone.get(path).status_code == 401, path
    assert phone.post("/api/people", json={"name": "X"}).status_code == 401
    assert phone.put("/api/password", json={"new": "mine"}).status_code == 401
    assert phone.get("/api/session").json() == {"signedIn": False, "hasPassword": True, "people": [], "person": None}
    assert phone.post("/api/session", json={"password": "wrong"}).status_code == 403
    assert phone.post("/api/session", json={"password": "hanger-7"}).json()["signedIn"] is True
    assert phone.get(item["cutoutUrl"]).status_code == 200
    assert "hanger-7" not in client.get("/api/settings").text


def test_new_password_signs_out_other_devices(client: TestClient, phone: TestClient) -> None:
    client.put("/api/password", json={"new": "first"})
    phone.post("/api/session", json={"password": "first"})
    assert client.put("/api/password", json={"current": "nope", "new": "second"}).status_code == 403
    assert client.put("/api/password", json={"current": "first", "new": "second"}).status_code == 200
    assert client.get("/api/items").status_code == 200 and phone.get("/api/items").status_code == 401
    assert client.put("/api/password", json={"current": "second", "new": None}).json()["hasPassword"] is False
    assert phone.get("/api/items").status_code == 200


def test_guessing_is_limited(client: TestClient, phone: TestClient) -> None:
    client.put("/api/password", json={"new": "hanger-7"})
    codes = [phone.post("/api/session", json={"password": f"no{i}"}).status_code for i in range(access.MAX_TRIES + 1)]
    assert codes[-2:] == [403, 429]
    assert client.get("/api/items").status_code == 200  # signed-in devices carry on


def test_each_person_only_sees_their_own_things(client: TestClient, phone: TestClient) -> None:
    mine = add_item(client, "top", "tee")
    avatar = client.post("/api/avatars", files={"file": ("me.jpg", photo(), "image/jpeg")}).json()
    draft = client.post("/api/scan", files={"file": ("a.jpg", photo(), "image/jpeg")}).json()
    with session_scope() as session:
        session.add(Outfit(name="Mine", item_ids=[mine["id"]], is_favorite=True))
    outfit = client.get("/api/outfits").json()[0]

    other = client.post("/api/people", json={"name": " Alex "}).json()
    assert other["name"] == "Alex" and client.post("/api/people", json={"name": "alex"}).status_code == 409
    assert phone.get("/api/items").status_code == 401  # two people now, so this device has to choose
    assert phone.get("/api/session").json()["person"] is None
    phone.post(f"/api/people/{other['id']}/choose")
    assert client.get("/api/session").json()["person"]["id"] == 1  # adding someone keeps your own wardrobe open

    for path in ("/api/items", "/api/avatars", "/api/scan", "/api/outfits", "/api/outfits?favorites=true"):
        assert phone.get(path).json() == [] and len(client.get(path).json()) == 1, path
    assert phone.get("/api/status").json()["itemCount"] == 0
    tags = {"category": "top", "subCategory": "x", "primaryColor": "red"}
    item, scan, look, shot = (f"/api/items/{mine['id']}", f"/api/scan/{draft['id']}", f"/api/outfits/{outfit['id']}", f"/api/avatars/{avatar['id']}")
    for method, path, body in (
        ("PUT", item, tags), ("DELETE", item, None), ("POST", f"{item}/wear", None), ("DELETE", f"{item}/wear", None), ("POST", f"{item}/recut", None),
        ("POST", f"{item}/label", None), ("POST", f"{item}/rotate", {"degrees": 90}), ("POST", f"{item}/picture", {"showFlat": False}),
        ("POST", f"{scan}/tag", None), ("POST", f"{scan}/rotate", {"degrees": 90}), ("POST", f"{scan}/save", tags),
        ("PATCH", look, {"isFavorite": False}), ("POST", f"{look}/wear", None), ("DELETE", f"{look}/wear", None), ("POST", f"{look}/tryon", {}),
        ("PATCH", shot, {"isDefault": True}), ("DELETE", shot, None),
    ):
        assert phone.request(method, path, json=body).status_code == 404, (method, path)
    phone.delete(scan)
    assert len(client.get("/api/scan").json()) == 1
    assert phone.post("/api/flatten", json={"itemIds": [mine["id"]]}).status_code == 409

    first = phone.post("/api/avatars", files={"file": ("s.jpg", photo(), "image/jpeg")}).json()
    assert first["isDefault"] and client.get("/api/avatars").json()[0]["isDefault"]
    assert client.delete(f"/api/people/{other['id']}").status_code == 409  # still has a photo
    assert phone.delete(f"/api/people/{other['id']}").status_code == 409  # the one in use
    phone.delete(f"/api/avatars/{first['id']}")
    assert client.delete(f"/api/people/{other['id']}").status_code == 204
    assert client.post("/api/people", json={"name": "Sam"}).json()["id"] > other["id"]


def test_one_person_can_stop_flattening_without_stopping_the_other(monkeypatch: pytest.MonkeyPatch) -> None:
    async def scenario() -> None:
        class Process:
            async def available(self, _settings: Any) -> bool:
                return True

            async def ensure(self, _settings: Any, _report: Any) -> Any:
                class Comfy:
                    async def missing_nodes(self, _workflow: Any) -> list[str]:
                        return []

                    async def release_memory(self) -> None:
                        pass

                return Comfy()

        finished: list[int] = []
        gate = asyncio.Event()

        async def fake(_self: Any, _settings: Any, _comfy: Any, item_id: int) -> None:
            await gate.wait()
            if item_id == 12:
                raise flatten.BadDrawing("no")
            finished.append(item_id)

        monkeypatch.setattr(flatten.FlattenQueue, "_flatten", fake)
        monkeypatch.setattr(gpu, "_last_wanted", float("-inf"))
        queue = flatten.FlattenQueue(None, Process())  # type: ignore[arg-type]
        settings = settings_store.Settings()
        await queue.add(settings, [1, 2], 1)
        await asyncio.sleep(0.01)
        await queue.add(settings, [11, 12], 2)
        await asyncio.sleep(0.01)
        assert queue.public(1)["total"] == 2 and queue.public(2)["message"].startswith("Waiting")
        assert queue.public(3)["running"] is False
        await queue.stop(1)
        gate.set()
        for _ in range(100):
            if not queue.running:
                break
            await asyncio.sleep(0.01)
        assert finished == [11] and queue.public(1)["done"] == 0
        assert queue.public(2)["done"] == 2 and queue.public(2)["error"].startswith("1 item")
        await queue.add(settings, [5], 1)
        await asyncio.sleep(0.05)
        assert finished == [11, 5] and queue.public(1) | {"itemIds": []} == queue.public(1)
        gate.clear()
        await queue.add(settings, [6], 1)
        await asyncio.sleep(0.01)
        await queue.stop()
        assert not queue.running and queue._current is None

    asyncio.run(scenario())


def test_first_steps_are_for_new_people_until_they_put_them_away(client: TestClient) -> None:
    sam = client.post("/api/people", json={"name": "Sam"}).json()
    assert sam["guided"] is False and sam["setUp"] is False
    assert client.patch(f"/api/people/{sam['id']}", json={"guided": True}).json()["guided"] is True
    assert client.patch(f"/api/people/{sam['id']}", json={"name": "Sam B"}).json()["guided"] is True


def test_people_from_an_earlier_version_get_no_first_steps(tmp_path: Path) -> None:
    old = create_engine(f"sqlite:///{(tmp_path / 'old.db').as_posix()}")
    bring_up_to_date(old)
    with old.begin() as connection:
        connection.execute(text('INSERT INTO "Person" (id, name, "setUp", guided, taste, "createdAt") VALUES (1, \'Jo\', 1, 0, \'{}\', \'2026-01-01 00:00:00\'), (2, \'New\', 0, 0, \'{}\', \'2026-01-01 00:00:00\')'))
        connection.execute(text('ALTER TABLE "Person" DROP COLUMN guided'))
    bring_up_to_date(old)
    with old.connect() as connection:
        assert connection.execute(text('SELECT name, guided FROM "Person" ORDER BY id')).all() == [("Jo", 1), ("New", 0)]
    old.dispose()
