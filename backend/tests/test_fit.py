from __future__ import annotations

import pytest
from conftest import add_item
from fastapi.testclient import TestClient

from app.fit import Body, fit_of, left_out, shoe_length
from app.models import ClothingItem


def verdict(size: str, sizes: str = "men", category: str = "top", kind: str = "", shoe: str = "", **parts: float) -> str:
    item = ClothingItem(category=category, sub_category=kind, size=size, fit_says="")
    return fit_of(item, Body(parts, shoe, sizes)).verdict


@pytest.mark.parametrize(
    ("size", "expected"),
    [
        ("M", "yes"), ("Medium", "yes"), ("L/G", "yes"), ("MT", "yes"), ("US M / EU L", "yes"), ("M/L", "yes"), ("40R", "yes"), ("42 L", "yes"),
        ("EU 50", "yes"), ("50", "yes"),  # a 50 can be the European 40
        ("S", "maybe"), ("XXL", "no"), ("XS", "no"), ("2XL", "no"), ("Extra Small", "no"), ("X-Large", "maybe"), ("Men's XS", "no"), ("36", "no"),
        ("", "unknown"), ("16 34/35", "unknown"), ("Youth L", "unknown"), ("4T", "unknown"), ("slim", "unknown"), ("One size", "yes"),
    ],
)
def test_mens_tops(size: str, expected: str) -> None:
    assert verdict(size, chest=40) == expected


@pytest.mark.parametrize(
    ("size", "expected"),
    [
        ("34x32", "yes"), ("W34 L32", "yes"), ("34/32", "yes"), ("34", "yes"), ("32", "maybe"), ("30", "no"), ("38", "no"), ("36", "maybe"),
        ("34x28", "maybe"), ("34x36", "maybe"), ("M", "yes"), ("S", "maybe"), ("XXL", "no"), ("EU 50", "yes"), ("33x7", "yes"),
    ],
)
def test_mens_bottoms(size: str, expected: str) -> None:
    assert verdict(size, category="bottom", waist=34, inseam=32) == expected


@pytest.mark.parametrize(
    ("size", "expected"), [("8", "yes"), ("10", "yes"), ("29", "yes"), ("M", "yes"), ("EU 38", "yes"), ("UK 12", "yes"), ("2", "no"), ("00", "no"), ("0", "no"), ("24", "no"), ("18", "no"), ("1X", "no"), ("8-10", "yes")]
)
def test_womens_bottoms(size: str, expected: str) -> None:
    assert verdict(size, "women", "bottom", waist=29.5, hips=39) == expected


def test_dress_goes_by_every_measurement() -> None:
    assert verdict("6", "women", kind="wrap dress", chest=35, waist=28, hips=38) == "yes"
    assert verdict("6", "women", kind="wrap dress", chest=35, waist=28, hips=44) == "no"
    assert verdict("6", "women", kind="wrap dress", chest=35, waist=22) == "maybe"  # it hangs loose at the waist


@pytest.mark.parametrize(
    ("size", "expected"), [("10", "yes"), ("US 10 D", "yes"), ("EU 44", "yes"), ("UK 9", "yes"), ("10.5", "yes"), ("11", "maybe"), ("8", "no"), ("EU 41", "no"), ("M 10 / W 11.5", "yes"), ("28", "yes"), ("5Y", "unknown")]
)
def test_shoes(size: str, expected: str) -> None:
    assert verdict(size, category="shoes", shoe="10") == expected


def test_both_charts_give_the_benefit_of_the_doubt() -> None:
    assert verdict("S", "men", chest=30) == "maybe" and verdict("S", "women", chest=30) == "yes"
    assert verdict("S", "mix", chest=30) == "yes"
    assert shoe_length("8.5", True) == shoe_length("7", False)


def test_nothing_is_left_out_without_a_reason() -> None:
    item = ClothingItem(category="top", sub_category="tee", size="XS", fit_says="")
    assert not left_out(item, Body()) and left_out(item, Body({"chest": 46}))
    assert not left_out(item, Body({"chest": 46}, leave_out="none"))
    item.fit_says = "yes"
    assert not left_out(item, Body({"chest": 46}))
    item.size, item.fit_says = "", "no"
    assert left_out(item, Body())


BODY = {"unit": "in", "sizes": "men", "chest": 40, "waist": 34, "shoe": "10"}


def test_clothes_that_do_not_fit_stay_out_of_looks(client: TestClient) -> None:
    small = add_item(client, "top", "tee", size="XS")
    snug = add_item(client, "top", "polo", size="S")
    right = add_item(client, "top", "sweater", size="M")
    jeans = add_item(client, "bottom", "jeans", size="34x32")
    chinos = add_item(client, "bottom", "chinos")
    assert small["fit"] == "unknown" and not small["leftOut"]
    before = client.post("/api/outfits/generate", json={}).json()["outfits"]
    assert any(small["id"] in o["itemIds"] for o in before)

    assert client.put("/api/fit", json=BODY).json()["chest"] == 40
    items = {i["id"]: i for i in client.get("/api/items").json()}
    assert items[small["id"]]["leftOut"] and "XS" in items[small["id"]]["fitWhy"]
    assert items[snug["id"]]["fit"] == "maybe" and not items[snug["id"]]["leftOut"]
    assert items[chinos["id"]]["fit"] == "unknown" and not items[chinos["id"]]["leftOut"]
    # Looks from before are only shown where everything in them still fits.
    assert all(small["id"] not in o["itemIds"] for o in client.get("/api/outfits").json())
    looks = client.post("/api/outfits/generate", json={}).json()["outfits"]
    assert looks and all(small["id"] not in o["itemIds"] for o in looks)
    for _ in range(5):
        assert small["id"] not in client.post("/api/outfits/suggest", json={}).json()

    # Asked for by name, it comes along, and that look stays.
    around = client.post("/api/outfits/generate", json={"aroundItemId": small["id"]}).json()["outfits"]
    assert around and all(small["id"] in o["itemIds"] for o in around)
    assert {o["id"] for o in around} <= {o["id"] for o in client.get("/api/outfits").json()}
    assert small["id"] in client.post("/api/outfits/suggest", json={"lockedIds": [small["id"]]}).json()

    client.put("/api/fit", json={**BODY, "leaveOut": "doubtful"})
    looks = client.post("/api/outfits/generate", json={}).json()["outfits"]
    assert looks and all(right["id"] in o["itemIds"] for o in looks)
    client.post(f"/api/items/{right['id']}/fit", json={"says": "no"})
    refused = client.post("/api/outfits/generate", json={})
    assert refused.status_code == 409 and "My measurements" in refused.json()["detail"]
    assert client.post(f"/api/items/{small['id']}/fit", json={"says": "yes"}).json()["leftOut"] is False
    assert client.post("/api/outfits/generate", json={}).status_code == 200
    forgotten = {i["id"]: i for i in client.post("/api/items/fit/forget").json()}
    assert forgotten[small["id"]]["leftOut"] and not forgotten[right["id"]]["leftOut"]
    assert jeans["id"] in forgotten


def test_measurements_are_checked_and_private(client: TestClient) -> None:
    assert client.get("/api/fit").json()["chest"] is None
    wrong = client.put("/api/fit", json={**BODY, "waist": 86})
    assert wrong.status_code == 422 and "waist" in wrong.json()["detail"]
    assert client.put("/api/fit", json={**BODY, "shoe": "big"}).status_code == 422
    client.put("/api/fit", json=BODY)
    session = client.get("/api/session").json()
    assert "chest" not in str(session) and "fit" not in session["person"]
    # Someone else starts with their own.
    other = client.post("/api/people", json={"name": "Sam"}).json()
    client.post(f"/api/people/{other['id']}/choose")
    assert client.get("/api/fit").json()["chest"] is None


def test_metric_reasons(client: TestClient) -> None:
    item = add_item(client, "bottom", "jeans", size="30")
    client.put("/api/fit", json={**BODY, "unit": "cm"})
    why = next(i for i in client.get("/api/items").json() if i["id"] == item["id"])["fitWhy"]
    assert "76 cm" in why and "86" in why
