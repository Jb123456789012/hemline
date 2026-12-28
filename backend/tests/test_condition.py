from __future__ import annotations

import io
import json
from typing import Any

import pytest
from conftest import add_item, photo
from fastapi.testclient import TestClient
from PIL import Image
from test_api import _answer_with

from app import condition
from app.ai.tasks import condition_task, parse_condition
from app.condition import Found
from app.models import ClothingItem


def flaw(kind: str = "stain", where: str = "left cuff", **more: Any) -> dict[str, Any]:
    return {"kind": kind, "where": where, "size": "small", "by": "ai", "state": "open", **more}


def test_an_answer_is_tidied_up() -> None:
    found = parse_condition({"flaws": [{"kind": "Stain", "where": " left  cuff. ", "size": "LARGE"}, {"kind": "stain", "where": "Left cuff", "size": "small"}, {"kind": "curse", "where": "x"}, "no"], "condition": "Fair"})
    assert found.flaws == [flaw(size="large")] and found.grade == "fair"
    assert parse_condition([]).flaws == []
    with pytest.raises(ValueError):
        parse_condition({"condition": "good"})


def test_only_what_two_looks_see_counts() -> None:
    both = condition.agreed(Found([flaw(), flaw("hole", "hem")], "fair"), Found([flaw("tear", "bottom")], "good"))
    assert [f["kind"] for f in both.flaws] == ["hole"] and both.grade == "fair"
    assert condition.agreed(Found([flaw()], "fair"), Found([], "excellent")) == Found([], "excellent")


def test_what_the_owner_says_is_not_contradicted() -> None:
    mine, wrong = flaw("hole", "hem", by="you"), flaw(state="wrong")
    assert condition.with_check([mine, wrong, flaw("fading", "knees")], [flaw("yellowing"), flaw("tear"), flaw("pilling")]) == [mine, wrong, flaw("pilling")]
    # A close-up is newer than the photo, so it can show that a stain is back.
    assert condition.with_spot([flaw(state="fixed")], [flaw()]) == [flaw(by="you")]
    assert condition.for_new_photo([mine, wrong, flaw()]) == [mine]


@pytest.mark.parametrize(("grade", "flaws", "expected"), [
    ("excellent", [flaw()], "good"), ("excellent", [flaw(size="large")], "fair"), ("fair", [flaw(state="fixed")], "good"),
    ("", [], ""), ("fair", [], "fair"), ("excellent", [], "excellent"), ("shabby", [], ""),
])
def test_the_grade_fits_the_flaws(grade: str, flaws: list[dict[str, Any]], expected: str) -> None:
    assert condition.overall(grade, flaws) == expected


def test_the_ai_gets_the_item_but_not_the_private_details(client: TestClient) -> None:
    from app import config

    item = add_item(client, "top", "tee", notes="for Ann", giftFrom="Mom", isGift=True)
    row = ClothingItem(id=1, category="top", sub_category="tee", primary_color="navy", material="cotton", print_text="", print_about="", notes="for Ann", gift_from="Mom")
    cutout = config.STORAGE_DIR / item["cutoutUrl"].removeprefix("/storage/")
    cloud, local = (condition_task(row, cutout).messages(is_local)[0]["content"] for is_local in (False, True))
    assert len(cloud) == 6 and len(local) == 2
    assert "Ann" not in json.dumps(cloud) and "Mom" not in cloud[0]["text"] and "cotton" in cloud[0]["text"]


def test_checking_an_item(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    item = add_item(client, "top", "tee")
    url = f"/api/items/{item['id']}"
    assert (item["flaws"], item["condition"], item["checkedOn"], item["leaving"], item["goneOn"]) == ([], "", "", "", "")
    _answer_with(monkeypatch, {"flaws": [{"kind": "stain", "where": "front", "size": "small"}], "condition": "good"})
    checked = client.post(f"{url}/condition").json()
    assert checked["flaws"] == [flaw(where="front")] and checked["condition"] == "good" and checked["checkedOn"]
    # Saying it's wrong holds through another check, until there's a new photo.
    assert client.put(f"{url}/flaws", json={"flaws": [flaw(where="front", state="wrong")]}).json()["flaws"][0]["state"] == "wrong"
    assert [f["state"] for f in client.post(f"{url}/condition").json()["flaws"]] == ["wrong"]
    spot = client.post(f"{url}/condition", files={"file": ("spot.jpg", photo("red"), "image/jpeg")}).json()
    assert [(f["state"], f["by"]) for f in spot["flaws"]] == [("open", "you")]
    fresh = client.post(f"{url}/photo", files={"file": ("a.jpg", photo(), "image/jpeg")}).json()
    assert fresh["checkedOn"] == "" and len(fresh["flaws"]) == 1
    assert client.put(f"{url}/flaws", json={"flaws": [{"kind": "curse"}]}).status_code == 422


def test_without_ai_a_check_says_so(client: TestClient) -> None:
    item = add_item(client, "top", "tee")
    assert client.post(f"/api/items/{item['id']}/condition").status_code == 503


def test_the_listing_photo_is_a_white_square(client: TestClient) -> None:
    item = add_item(client, "top", "tee")
    picture = Image.open(io.BytesIO(client.get(f"/api/items/{item['id']}/listing.jpg").content))
    assert picture.format == "JPEG" and picture.size == (1600, 1600) and min(picture.getpixel((2, 2))) > 250
    assert not picture.getexif()


def test_letting_go_and_coming_back(client: TestClient) -> None:
    tee, tank, jeans = add_item(client, "top", "tee"), add_item(client, "top", "tank"), add_item(client, "bottom", "jeans")
    look = client.post("/api/outfits", json={"itemIds": [tee["id"], jeans["id"]], "name": "Friday"}).json()
    client.post(f"/api/outfits/{look['id']}/wear")
    client.patch(f"/api/outfits/{look['id']}", json={"isFavorite": True})
    ids = [tee["id"]]
    assert client.post("/api/gone", json={"itemIds": ids}).status_code == 409  # nobody said where it's going

    leaving = client.post(f"/api/items/{tee['id']}/leaving", json={"leaving": "sell", "asking": 12}).json()
    assert (leaving["leaving"], leaving["asking"]) == ("sell", 12) and len(client.get("/api/items").json()) == 3
    picks = client.post("/api/outfits/generate", json={"mood": "Relaxed"}).json()["outfits"]
    assert picks and all(tee["id"] not in o["itemIds"] and tank["id"] in o["itemIds"] for o in picks)

    gone = client.post("/api/gone", json={"itemIds": ids, "soldFor": 10}).json()
    assert [(i["id"], i["soldFor"]) for i in gone] == [(tee["id"], 10)] and gone[0]["goneOn"]
    assert tee["id"] not in [i["id"] for i in client.get("/api/items").json()] and client.get("/api/status").json()["itemCount"] == 2
    assert client.post(f"/api/items/{tee['id']}/wear").status_code == 404
    assert client.post("/api/outfits", json={"itemIds": [tee["id"], jeans["id"]], "name": "x"}).status_code == 404
    assert [i["id"] for i in client.get("/api/outfits?favorites=true").json()[0]["items"]] == [jeans["id"]]
    today = gone[0]["goneOn"]  # the diary still knows what was worn
    diary = client.get(f"/api/diary?start={today}&end={today}").json()
    assert {i["id"] for i in diary[0]["looks"][0]["items"]} == {tee["id"], jeans["id"]}

    back = client.delete(f"/api/gone/{tee['id']}").json()
    assert (back["goneOn"], back["soldFor"], back["leaving"]) == ("", 0, "sell") and client.get("/api/gone").json() == []
    assert client.delete(f"/api/gone/{tee['id']}").status_code == 404


def test_only_a_sale_of_one_item_has_a_price(client: TestClient) -> None:
    items = [add_item(client, "top", "tee"), add_item(client, "top", "tank")]
    for item in items:
        client.post(f"/api/items/{item['id']}/leaving", json={"leaving": "donate"})
    ids = [item["id"] for item in items]
    assert client.post("/api/gone", json={"itemIds": ids, "soldFor": 5}).status_code == 422
    assert client.post("/api/gone", json={"itemIds": ids[:1], "soldFor": 5}).status_code == 422
    assert len(client.post("/api/gone", json={"itemIds": ids}).json()) == 2


def test_nobody_reaches_someone_elses_clothes(client: TestClient) -> None:
    item = add_item(client, "top", "tee")
    client.post(f"/api/items/{item['id']}/leaving", json={"leaving": "donate"})
    client.post("/api/gone", json={"itemIds": [item["id"]]})
    other = client.post("/api/people", json={"name": "Sam"}).json()
    client.post(f"/api/people/{other['id']}/choose")
    assert client.get("/api/gone").json() == [] and client.delete(f"/api/gone/{item['id']}").status_code == 404
    assert client.get(f"/api/items/{item['id']}/listing.jpg").status_code == 404
