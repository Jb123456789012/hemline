from __future__ import annotations

import asyncio
import time
from collections.abc import Callable
from typing import Any

import pytest
from conftest import add_item, photo
from fastapi.testclient import TestClient

from app import flatten, gpu, settings_store
from app.db import session_scope
from app.main import app
from app.models import ClothingItem


@pytest.fixture
def comfy(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    """A pretend ComfyUI that works, and can be told to fail or to wait."""
    control: dict[str, Any] = {"hold": False, "runs": 0}

    async def ready(*_: Any) -> Any:
        return []

    async def upload(*_: Any) -> str:
        return "garment.png"

    async def run(*_: Any, **__: Any) -> bytes:
        control["runs"] += 1
        while control["hold"]:
            await asyncio.sleep(0.01)
        return photo()

    for name, fake in (("ping", ready), ("missing_nodes", ready), ("release_memory", ready), ("upload", upload), ("run", run)):
        monkeypatch.setattr(flatten.ComfyClient, name, fake)
    monkeypatch.setattr(gpu, "_last_wanted", float("-inf"))
    settings_store.save({"autoFlatten": True})
    return control


def until(check: Callable[[], Any]) -> Any:
    for _ in range(200):
        if result := check():
            return result
        time.sleep(0.05)
    raise AssertionError("it never happened")


def item(client: TestClient, item_id: int) -> dict[str, Any]:
    return next(i for i in client.get("/api/items").json() if i["id"] == item_id)


def state(item_id: int) -> str:
    with session_scope() as session:
        return session.get(ClothingItem, item_id).flatten_state  # type: ignore[union-attr]


def test_new_clothes_are_flattened_by_themselves_and_undo_sticks(client: TestClient, comfy: dict[str, Any]) -> None:
    shirt, shoes = add_item(client, "top", "tee"), add_item(client, "shoes", "boots")
    flat = until(lambda: (i := item(client, shirt["id"]))["showFlat"] and i)
    assert not shirt["hasFlat"] and not flat["flatIsDrawing"] and not item(client, shoes["id"])["hasFlat"]
    client.post(f"/api/items/{shirt['id']}/picture", json={"showFlat": False})
    hat = add_item(client, "top", "vest")  # the next save looks for work again
    until(lambda: item(client, hat["id"])["hasFlat"])
    assert item(client, shirt["id"])["cutoutUrl"] == shirt["cutoutUrl"]
    turned = client.post(f"/api/items/{shirt['id']}/rotate", json={"degrees": 90}).json()
    assert turned["hasFlat"] and not turned["flatIsDrawing"]


def test_switched_off_and_on_again(client: TestClient, comfy: dict[str, Any]) -> None:
    client.patch("/api/settings", json={"autoFlatten": False})
    shirt = add_item(client, "top", "tee")
    assert client.get("/api/flatten").json()["running"] is False and comfy["runs"] == 0
    client.patch("/api/settings", json={"autoFlatten": True})
    until(lambda: item(client, shirt["id"])["hasFlat"])


def test_carries_on_after_a_restart_but_not_after_stop(client: TestClient, comfy: dict[str, Any]) -> None:
    comfy["hold"] = True
    ids = [add_item(client, "top", "tee")["id"] for _ in range(2)]
    status = until(lambda: (s := client.get("/api/flatten").json())["currentId"] and s)
    assert status["itemIds"] == ids and status["currentId"] == ids[0]
    client.portal.call(app.state.flatten.stop)  # type: ignore[union-attr]  # what closing the app does
    assert [state(i) for i in ids] == ["waiting", "waiting"]
    client.portal.call(app.state.flatten.add_waiting)  # type: ignore[union-attr]
    assert client.get("/api/flatten").json()["itemIds"] == ids
    client.delete("/api/flatten")
    assert [state(i) for i in ids] == ["", ""]
    client.portal.call(app.state.flatten.add_waiting)  # type: ignore[union-attr]
    assert client.get("/api/flatten").json()["itemIds"] == []


def test_failed_items_wait_for_a_retry(client: TestClient, comfy: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse(*_: Any) -> Any:
        raise flatten.BadDrawing("no")

    finish = flatten.finish
    monkeypatch.setattr(flatten, "finish", refuse)
    shirt = add_item(client, "top", "tee")
    until(lambda: item(client, shirt["id"])["flattenFailed"])
    runs = comfy["runs"]
    client.portal.call(app.state.flatten.add_waiting)  # type: ignore[union-attr]
    assert comfy["runs"] == runs and item(client, shirt["id"])["cutoutUrl"] == shirt["cutoutUrl"]
    monkeypatch.setattr(flatten, "finish", finish)
    until(lambda: not client.get("/api/flatten").json()["running"])
    client.post("/api/flatten", json={"itemIds": [shirt["id"]]})
    done = until(lambda: (i := item(client, shirt["id"]))["showFlat"] and i)
    assert not done["flattenFailed"]


def test_turning_an_item_while_it_is_flattened_starts_it_again(client: TestClient, comfy: dict[str, Any]) -> None:
    comfy["hold"] = True
    shirt = add_item(client, "top", "tee")
    until(lambda: comfy["runs"])
    client.post(f"/api/items/{shirt['id']}/rotate", json={"degrees": 90})
    comfy["hold"] = False
    until(lambda: item(client, shirt["id"])["showFlat"])
    assert comfy["runs"] == 4


def test_clothes_from_before_are_picked_up_unless_the_photo_was_chosen(client: TestClient, comfy: dict[str, Any]) -> None:
    client.patch("/api/settings", json={"autoFlatten": False})
    new, drawing, undone, straight = (add_item(client, "top", "tee")["id"] for _ in range(4))
    with session_scope() as session:
        for item_id, path, show in ((new, "", False), (drawing, "items/x.png", True), (undone, "items/y.png", False), (straight, "items/flat-z.png", True)):
            row = session.get(ClothingItem, item_id)
            assert row
            row.flatten_state, row.flat_path, row.show_flat = "old", path, show
    assert flatten._waiting_items() == {1: [new, drawing]}


def test_background_work_steps_aside(monkeypatch: pytest.MonkeyPatch) -> None:
    async def scenario() -> None:
        monkeypatch.setattr(gpu, "_lock", asyncio.Lock())
        monkeypatch.setattr(gpu, "_last_wanted", float("-inf"))
        monkeypatch.setattr(gpu, "QUIET_SECONDS", 0.3)
        started: list[float] = []

        async def slow() -> None:
            async with gpu.background():
                started.append(time.monotonic())
                await asyncio.sleep(30)

        first = asyncio.create_task(slow())
        await asyncio.sleep(0.05)
        asked = time.monotonic()
        async with gpu.exclusive(5):
            assert time.monotonic() - asked < 0.2 and first.cancelled()
            second = asyncio.create_task(slow())
            await asyncio.sleep(0.6)
            assert len(started) == 1
        finished = time.monotonic()
        while len(started) < 2:
            await asyncio.sleep(0.02)
        assert started[1] - finished >= 0.3
        second.cancel()

    asyncio.run(scenario())
