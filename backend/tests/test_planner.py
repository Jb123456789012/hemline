from __future__ import annotations

import io
from datetime import date, timedelta
from typing import Any

import httpx
import pytest
from conftest import add_item
from fastapi.testclient import TestClient
from PIL import Image

from app import settings_store, weather
from app.wardrobe import today


def day(offset: int) -> str:
    return (today() + timedelta(days=offset)).isoformat()


def fill_closet(client: TestClient) -> list[int]:
    clothes = [("top", "tee"), ("top", "oxford shirt"), ("top", "sweater"), ("bottom", "jeans"), ("bottom", "chinos"), ("shoes", "sneakers")]
    return [add_item(client, category, kind)["id"] for category, kind in clothes]


@pytest.fixture
def sky(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """A weather service with a forecast for ten days and an archive."""
    asked: list[str] = []

    async def answer(_client: Any, url: str, params: dict[str, Any]) -> dict[str, Any]:
        asked.append(url)
        if url == weather.HISTORY_URL:
            first, last = date.fromisoformat(params["start_date"]), date.fromisoformat(params["end_date"])
            days = [first + timedelta(days=n) for n in range((last - first).days + 1)]
        else:
            days = [today() + timedelta(days=n) for n in range(10)]
        daily = {
            "time": [d.isoformat() for d in days],
            "weather_code": [61] * len(days),
            "temperature_2m_max": [60.4] * len(days),
            "temperature_2m_min": [45.0] * len(days),
        }
        if url == weather.FORECAST_URL:
            daily["precipitation_probability_max"] = [70] * len(days)
        return {"daily": daily}

    monkeypatch.setattr(weather, "_get", answer)
    weather._days_cache.clear()
    settings_store.save({"weatherLat": 41.9, "weatherLon": -87.6, "weatherLocationName": "Chicago"})
    return asked


def test_choosing_works_without_ai(client: TestClient) -> None:
    fill_closet(client)
    answer = client.post("/api/outfits/generate", json={"mood": "Work"}).json()
    assert answer["provider"] == "builtin" and answer["notice"] is None and len(answer["outfits"]) == 3


def test_failing_ai_is_replaced_and_explained(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.ai.router import AiRouter, ProviderError

    async def refuse(*_: Any, **__: Any) -> str:
        raise ProviderError("rate limit reached", "provider")

    monkeypatch.setattr(AiRouter, "_chat", refuse)
    client.post("/api/settings/keys/gemini", json={"keys": "AIzaKey-that-will-not-answer"})
    fill_closet(client)
    answer = client.post("/api/outfits/generate", json={}).json()
    assert answer["provider"] == "builtin" and "rate limit" in answer["notice"]


def test_wash_keeps_clothes_out_of_looks(client: TestClient) -> None:
    tee, shirt, sweater, jeans, chinos, _ = fill_closet(client)
    for number in (tee, shirt):
        assert client.post(f"/api/items/{number}/wash", json={"inWash": True}).json()["inWash"] is True
    looks = client.post("/api/outfits/generate", json={}).json()["outfits"]
    assert looks and all(tee not in o["itemIds"] and shirt not in o["itemIds"] for o in looks)
    # Asked for by name, it's going to be clean in time.
    around = client.post("/api/outfits/generate", json={"aroundItemId": tee}).json()["outfits"]
    assert around and all(tee in o["itemIds"] for o in around)
    client.post(f"/api/items/{sweater}/wash", json={"inWash": True})
    refused = client.post("/api/outfits/generate", json={})
    assert refused.status_code == 409 and "wash" in refused.json()["detail"]
    assert all(not i["inWash"] for i in client.post("/api/items/clean").json())
    assert client.post("/api/outfits/generate", json={}).status_code == 200
    assert {jeans, chinos}


def test_own_looks_can_be_made_changed_and_turned_down(client: TestClient) -> None:
    tee, shirt, _, jeans, chinos, shoes = fill_closet(client)
    own = client.post("/api/outfits", json={"itemIds": [jeans, tee]})
    assert own.status_code == 201
    look = own.json()
    assert look["itemIds"] == [tee, jeans] and look["isFavorite"] and look["kind"] == "own" and look["name"]
    assert [o["id"] for o in client.get("/api/outfits?favorites=true").json()] == [look["id"]]
    assert client.get("/api/outfits").json() == []  # not one of today's picks
    assert client.post("/api/outfits", json={"itemIds": [tee, 9999]}).status_code == 404

    picks = client.post("/api/outfits/generate", json={}).json()["outfits"]
    # The picks are partly by chance. One that is this very look already would keep its reason.
    first = next(o["id"] for o in picks if set(o["itemIds"]) != {shirt, chinos, shoes})
    changed = client.patch(f"/api/outfits/{first}", json={"itemIds": [shirt, chinos, shoes], "name": "Mine"}).json()
    assert changed["itemIds"] == [shirt, chinos, shoes] and changed["stylistReasoning"] == "" and changed["name"] == "Mine"
    client.patch(f"/api/outfits/{first}", json={"isRejected": True})
    assert first not in [o["id"] for o in client.get("/api/outfits").json()]
    client.patch(f"/api/outfits/{first}", json={"isRejected": False})
    assert [o["id"] for o in client.get("/api/outfits").json()] == [o["id"] for o in picks]

    idea = client.post("/api/outfits/suggest", json={"lockedIds": [tee], "currentIds": [tee, jeans]}).json()
    assert tee in idea and set(idea) != {tee, jeans}
    opinion = client.post("/api/outfits/review", json={"itemIds": [tee]}).json()
    assert opinion["verdict"] == "unfinished"


def test_week_is_planned_once(client: TestClient, sky: list[str]) -> None:
    fill_closet(client)
    days = [day(n) for n in range(5)]
    assert client.post("/api/plan/fill", json={"days": days}).json() == {"planned": 5, "notice": None}
    plan = client.get(f"/api/plan?start={day(0)}&days=7").json()
    assert [len(d["looks"]) for d in plan] == [1, 1, 1, 1, 1, 0, 0]
    assert plan[0]["weather"]["high"] == 60 and plan[0]["weather"]["precipitationChance"] == 70
    assert client.post("/api/plan/fill", json={"days": days}).json()["planned"] == 0
    neighbours = [set(a["looks"][0]["outfit"]["itemIds"]) != set(b["looks"][0]["outfit"]["itemIds"]) for a, b in zip(plan[:4], plan[1:5])]
    assert all(neighbours)

    planned = plan[1]["looks"][0]
    client.post(f"/api/plan/{planned['id']}/another")
    swapped = client.get(f"/api/plan?start={day(1)}&days=1").json()[0]["looks"]
    assert len(swapped) == 1 and set(swapped[0]["outfit"]["itemIds"]) != set(planned["outfit"]["itemIds"])
    assert client.delete(f"/api/plan/{swapped[0]['id']}").status_code == 204
    assert client.get(f"/api/plan?start={day(1)}&days=1").json()[0]["looks"] == []
    put_back = {"day": day(1), "outfitId": swapped[0]["outfit"]["id"]}
    assert client.post("/api/plan", json=put_back).json()["id"] == client.post("/api/plan", json=put_back).json()["id"]
    client.patch(f"/api/outfits/{put_back['outfitId']}", json={"isRejected": True})
    assert client.get(f"/api/plan?start={day(1)}&days=1").json()[0]["looks"] == []


def test_diary_remembers_what_was_worn(client: TestClient) -> None:
    tee, _, sweater, jeans, *_ = fill_closet(client)
    look = client.post("/api/outfits", json={"itemIds": [tee, jeans]}).json()["id"]
    client.post(f"/api/outfits/{look}/wear")
    client.post(f"/api/outfits/{look}/wear?day={day(-3)}")
    client.post(f"/api/items/{sweater}/wear")
    assert client.post(f"/api/outfits/{look}/wear?day={day(5)}").status_code == 422
    diary = client.get(f"/api/diary?start={day(-10)}&end={day(0)}").json()
    assert [(d["day"], [o["id"] for o in d["looks"]], [i["id"] for i in d["items"]]) for d in diary] == [
        (day(-3), [look], []),
        (day(0), [look], [sweater]),
    ]
    counts = {i["id"]: i["wearCount"] for i in client.get("/api/items").json()}
    assert counts[tee] == 2 and counts[sweater] == 1
    client.delete(f"/api/outfits/{look}/wear")
    left = {i["id"]: i for i in client.get("/api/items").json()}
    assert left[tee]["wearCount"] == 1 and left[tee]["lastWornAt"].startswith(day(-3)[:7])


def test_trip_packs_light_and_shows_in_the_plan(client: TestClient, sky: list[str]) -> None:
    fill_closet(client)
    body = {"place": "Oslo, Norway", "lat": 59.9, "lon": 10.7, "startDay": day(7), "endDay": day(12), "note": "Lots of walking"}
    trip = client.post("/api/trips", json=body).json()
    assert len(trip["days"]) == 6 and all(d["look"] for d in trip["days"])
    # A forecast while there is one, then the same dates a year ago.
    assert [d["weather"]["usual"] for d in trip["days"]] == [False] * 3 + [True] * 3
    assert weather.HISTORY_URL in sky
    assert "Umbrella" in [e["name"] for e in trip["extras"]]
    worn = {i for d in trip["days"] for i in d["look"]["itemIds"]}
    assert worn == {i["id"] for i in trip["items"]}

    plan = client.get(f"/api/plan?start={day(6)}&days=3").json()
    assert [d["trip"] for d in plan] == [None, "Oslo", "Oslo"] and [len(d["looks"]) for d in plan] == [0, 1, 1]
    packed = client.patch(f"/api/trips/{trip['id']}", json={"packedIds": [trip["items"][0]["id"], 9999]}).json()
    assert packed["packedIds"] == [trip["items"][0]["id"]]
    before = trip["days"][2]["look"]["itemIds"]
    after = client.post(f"/api/trips/{trip['id']}/days/{day(9)}/another").json()["days"][2]["look"]["itemIds"]
    assert set(before) != set(after)
    assert client.post("/api/trips", json={**body, "endDay": day(6)}).status_code == 422
    assert client.delete(f"/api/trips/{trip['id']}").status_code == 204
    assert client.get("/api/trips").json() == []
    assert all(not d["looks"] for d in client.get(f"/api/plan?start={day(6)}&days=7").json())


def test_dates_are_shifted_from_last_year(sky: list[str]) -> None:
    import asyncio

    async def ask() -> list[dict[str, Any]]:
        async with httpx.AsyncClient() as http:
            return await weather.for_dates(http, 1, 2, "C", date(2028, 2, 27), date(2028, 3, 2))

    assert [d["day"] for d in asyncio.run(ask())] == ["2028-02-27", "2028-02-28", "2028-02-29", "2028-03-01", "2028-03-02"]


def drawing() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGBA", (200, 260), (30, 40, 90, 255)).save(buffer, "PNG")
    return buffer.getvalue()


def test_basics_need_no_photo_and_can_get_one_later(client: TestClient) -> None:
    from conftest import photo

    tags = '{"category": "top", "subCategory": "t-shirt", "primaryColor": "navy", "warmthScore": 1}'
    added = client.post("/api/items/basic", files={"file": ("a.png", drawing(), "image/png")}, data={"tags": tags})
    assert added.status_code == 201
    item = added.json()
    assert item["isBasic"] and not item["flattenFailed"] and client.get(item["cutoutUrl"]).status_code == 200
    turned = client.post(f"/api/items/{item['id']}/rotate", json={"degrees": 90}).json()
    assert client.get(turned["imageUrl"]).status_code == 200
    assert client.post(f"/api/items/{item['id']}/recut").status_code == 409
    assert client.post("/api/flatten", json={"itemIds": [item["id"]]}).status_code == 409
    client.post(f"/api/items/{item['id']}/wear")
    real = client.post(f"/api/items/{item['id']}/photo", files={"file": ("b.jpg", photo(), "image/jpeg")}).json()
    assert not real["isBasic"] and real["wearCount"] == 1 and real["subCategory"] == "t-shirt"
    assert client.get(turned["cutoutUrl"]).status_code == 404 and client.get(real["cutoutUrl"]).status_code == 200
    bad = client.post("/api/items/basic", files={"file": ("a.png", b"nope", "image/png")}, data={"tags": tags})
    assert bad.status_code == 422
    assert client.post("/api/items/basic", files={"file": ("a.png", drawing(), "image/png")}, data={"tags": "{}"}).status_code == 422


def test_scan_comes_with_a_guess(client: TestClient) -> None:
    from conftest import photo

    draft = client.post("/api/scan", files={"file": ("a.jpg", photo("navy"), "image/jpeg")}).json()
    assert draft["tags"] is None and draft["guess"]["category"] in ("top", "bottom")
