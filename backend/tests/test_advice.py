from __future__ import annotations

from datetime import timedelta

import pytest
from conftest import add_item
from fastapi.testclient import TestClient
from test_planner import day, sky  # noqa: F401

from app import settings_store
from app.ai.rules import Stylist, Taste, asked_for
from app.buying import Closet, called, imagined
from app.db import SessionLocal
from app.models import ClothingItem, WornDay
from app.wardrobe import today


def make(category: str, name: str, color: str, warmth: int = 2, formality: str = "casual", **extra: object) -> ClothingItem:
    item = imagined(category, name, color, warmth, formality)
    for key, value in extra.items():
        setattr(item, key, value)
    return item


def numbered(*items: ClothingItem) -> list[ClothingItem]:
    for n, item in enumerate(items, 1):
        item.id = n
    return list(items)


# --- How it felt ------------------------------------------------------------------------


def test_too_cold_means_dressing_warmer_and_only_near_that_weather() -> None:
    cold = Taste(felt=[(10.0, -1), (11.0, -1)])
    assert cold.felt_shift(10) < 0 and abs(cold.felt_shift(28)) < abs(cold.felt_shift(10)) / 2
    warm = Taste(felt=[(10.0, 1)])
    assert warm.felt_shift(10) > 0
    assert Taste().felt_shift(10) == 0


def test_feelings_are_kept_with_the_weather_of_that_day(client: TestClient, sky: list[str]) -> None:  # noqa: F811
    item = add_item(client, "top", "tee")
    url = f"/api/diary/{day(0)}/felt"
    assert client.put(url, json={"warmth": "cold"}).status_code == 409  # nothing worn yet
    client.post(f"/api/items/{item['id']}/wear")
    assert client.get(f"/api/diary?start={day(0)}&end={day(0)}").json()[0]["felt"] is None
    assert client.put(url, json={"warmth": "cold", "loved": True}).json() == {"warmth": "cold", "loved": True, "skipped": False}
    assert client.get(f"/api/diary?start={day(0)}&end={day(0)}").json()[0]["felt"]["warmth"] == "cold"
    with SessionLocal() as session:
        row = session.query(WornDay).one()
        assert row.celsius == pytest.approx(((60.4 * 2 + 45) / 3 - 32) / 1.8, abs=0.5)
    client.put(url, json={"skipped": True})
    with SessionLocal() as session:
        assert session.query(WornDay).one().skipped
    assert client.put(f"/api/diary/{day(2)}/felt", json={"warmth": "good"}).status_code in (409, 422)
    assert client.put(url, json={"warmth": "boiling"}).status_code == 422


def test_feelings_work_without_a_city(client: TestClient) -> None:
    settings_store.save({"weatherLat": None, "weatherLon": None})
    item = add_item(client, "top", "tee")
    client.post(f"/api/items/{item['id']}/wear")
    assert client.put(f"/api/diary/{day(0)}/felt", json={"warmth": "warm"}).status_code == 200


# --- Notes about pairs --------------------------------------------------------------------


@pytest.mark.parametrize("note", ["No black and blue together", "never brown with black"])
def test_a_rule_about_two_colors_does_not_rule_out_either(note: str) -> None:
    black = make("top", "tee", "black")
    assert asked_for(note, black) == 0
    assert asked_for("no black", black) < 0
    stylist = Stylist(None, "", "", Taste(notes=note))
    other = make("bottom", "jeans", "blue" if "blue" in note else "brown")
    assert stylist._together(black, other) < Stylist(None, "", "", Taste())._together(black, other)


# --- Buying ---------------------------------------------------------------------------------


def basics() -> list[ClothingItem]:
    tops = [make("top", "t-shirt", "black") for _ in range(4)] + [make("top", "t-shirt", c) for c in ("white", "gray")]
    return numbered(*tops, make("bottom", "jeans", "blue"), make("bottom", "chinos", "beige"), make("shoes", "sneakers", "white"))


def test_enough_of_the_same_is_said_plainly() -> None:
    closet = Closet(basics(), Taste(), "men")
    assert [called(g[0]) for g in closet.enough()] == ["black t-shirts"]
    said = closet.opinion(imagined("top", "T-Shirt", "Black", 1, "casual"))
    assert said.verdict == "skip" and said.title == "You already own four like this" and len(said.alike) == 4


def test_patterned_clothes_are_not_more_of_the_same() -> None:
    """Striped, flowered and dotted t-shirts are all mostly black, and still nobody has too many black t-shirts."""
    patterned = [make("top", "t-shirt", "black", secondary_colors=c) for c in (["gray"], ["pink", "blue"], ["white"])] + [make("top", "t-shirt", "black", print_text="KARL")]
    closet = Closet(numbered(*patterned), Taste(), "men")
    assert closet.enough() == []
    assert closet.opinion(imagined("top", "t-shirt", "black", 1, "casual")).alike == []
    assert closet.opinion(imagined("top", "t-shirt", "black", 1, "casual", "KARL")).alike == []
    assert closet.opinion(imagined("top", "t-shirt", "black", 1, "casual", other_colors=["gray"])).alike == []
    shoes = numbered(*(make("shoes", "sneakers", "black", secondary_colors=c) for c in ([], ["white"], ["gray"], ["red"])))
    assert [[i.id for i in g] for g in Closet(shoes, Taste(), "men").enough()] == [[1, 2, 3]]


def test_new_outfits_are_counted_and_match_what_is_suggested() -> None:
    closet = Closet(basics(), Taste(), "men")
    trousers = closet.opinion(imagined("bottom", "chinos", "gray", 2, "casual"))
    assert trousers.verdict == "buy" and trousers.outfits == len(trousers.goes_with) and str(trousers.outfits) in trousers.title
    for addition in closet.additions():
        assert closet.opinion(addition.item).outfits == addition.outfits >= 3
        assert addition.item.sub_category not in ("heels", "skirt", "blouse")


def test_shoes_that_are_covered_are_not_worth_buying() -> None:
    closet = Closet(basics(), Taste(), "men")
    before = closet.adds(imagined("shoes", "boots", "brown", 4, "casual"))
    more = Closet([*basics(), *numbered(make("shoes", "sneakers", "black"), make("shoes", "boots", "black"))], Taste(), "men")
    assert more.adds(imagined("shoes", "boots", "brown", 4, "casual")) <= before


def test_what_they_never_wear_is_not_suggested() -> None:
    said = Closet(basics(), Taste(notes="I never wear shorts"), "men").opinion(imagined("bottom", "shorts", "navy", 1, "casual"))
    assert said.verdict == "skip"


def test_buying_over_the_api(client: TestClient) -> None:
    empty = client.get("/api/buying").json()
    assert empty == {"outfits": 0, "add": [], "plenty": []}
    for color in ("black", "black", "black", "white"):
        add_item(client, "top", "t-shirt", primaryColor=color)
    for color in ("blue", "gray"):
        add_item(client, "bottom", "jeans", primaryColor=color)
    said = client.get("/api/buying").json()
    assert said["outfits"] > 0 and said["plenty"][0]["name"] == "black t-shirts" and len(said["plenty"][0]["itemIds"]) == 3
    checked = client.post("/api/buying/check", json={"category": "top", "subCategory": "t-shirt", "primaryColor": "black", "warmthScore": 1}).json()
    assert checked["verdict"] == "skip" and len(checked["alike"]) == 3


# --- Bringing back -----------------------------------------------------------------------------


def closet_of_forgotten(client: TestClient, days: int = 90) -> list[int]:
    clothes = [
        ("top", "t-shirt", "white"), ("top", "sweater", "gray"), ("top", "button-up shirt", "light blue"), ("top", "polo", "green"),
        ("bottom", "jeans", "blue"), ("bottom", "chinos", "beige"), ("shoes", "sneakers", "white"), ("outerwear", "denim jacket", "blue"),
    ]
    ids = [add_item(client, c, n, primaryColor=color)["id"] for c, n, color in clothes]
    with SessionLocal() as session:
        for item in session.query(ClothingItem):
            item.idle_since = (today() - timedelta(days=days)).isoformat()
        session.commit()
    return ids


def test_nothing_is_brought_back_too_soon(client: TestClient, sky: list[str]) -> None:  # noqa: F811
    closet_of_forgotten(client, 10)
    assert client.get("/api/again").json() is None


def test_a_forgotten_item_comes_back_once_a_day(client: TestClient, sky: list[str]) -> None:  # noqa: F811
    closet_of_forgotten(client)
    offer = client.get("/api/again").json()
    assert offer["day"] == day(1) and offer["itemId"] in [i["id"] for i in offer["items"]] and offer["lovedDay"] is None
    assert client.get("/api/again").json() == offer  # the same all day
    ids = [i["id"] for i in offer["items"]]
    planned = client.post("/api/again", json={"itemId": offer["itemId"], "day": offer["day"], "itemIds": ids}).json()
    assert [i["id"] for i in planned["outfit"]["items"]] == ids
    assert client.get("/api/again").json() is None
    plan = client.get(f"/api/plan?start={day(1)}&days=1").json()
    assert plan[0]["looks"][0]["id"] == planned["id"]


def test_not_now_rests_the_item(client: TestClient, sky: list[str]) -> None:  # noqa: F811
    closet_of_forgotten(client)
    offer = client.get("/api/again").json()
    assert client.post("/api/again", json={"itemId": offer["itemId"]}).json() is None
    assert client.get("/api/again").json() is None
    with SessionLocal() as session:
        session.get(ClothingItem, offer["itemId"]).offered_on = day(-1)
        session.commit()
    assert client.get("/api/again").json()["itemId"] != offer["itemId"]


def test_a_loved_outfit_comes_back(client: TestClient, sky: list[str]) -> None:  # noqa: F811
    ids = closet_of_forgotten(client, 1)
    outfit = [ids[1], ids[4], ids[6]]
    for i in outfit:
        client.post(f"/api/items/{i}/wear?day={day(-40)}")
    client.put(f"/api/diary/{day(-40)}/felt", json={"loved": True})
    with SessionLocal() as session:
        for item in session.query(ClothingItem):  # only the loved outfit is old enough
            item.offered_on = day(-2)
        session.commit()
    offer = client.get("/api/again").json()
    assert offer["lovedDay"] == day(-40) and sorted(i["id"] for i in offer["items"]) == sorted(outfit)
    client.post("/api/again", json={"lovedDay": offer["lovedDay"]})
    assert client.get("/api/again").json() is None


def test_answers_need_one_subject_and_your_own_clothes(client: TestClient) -> None:
    assert client.post("/api/again", json={}).status_code == 422
    assert client.post("/api/again", json={"itemId": 9999}).status_code == 404


# --- Clearing out ---------------------------------------------------------------------------------


def test_keeping_and_marking_what_was_not_worn(client: TestClient) -> None:
    ids = [add_item(client, "top", n)["id"] for n in ("tee", "polo", "sweater")]
    client.post(f"/api/items/{ids[2]}/wear")
    items = {i["id"]: i for i in client.post("/api/items/unworn", json={"itemIds": ids}).json()}
    assert items[ids[0]]["idleSince"] < day(-364) and items[ids[2]]["idleSince"] == ""  # it was worn today
    assert client.post(f"/api/items/{ids[0]}/keep").json()["keptOn"] == day(0)
    again = {i["id"]: i for i in client.post("/api/items/unworn", json={"itemIds": [ids[0]]}).json()}
    assert again[ids[0]]["keptOn"] == day(0) and again[ids[1]]["idleSince"] == ""




def test_grey_and_gray_are_one_color(tmp_path):
    from sqlalchemy import create_engine, text
    from sqlalchemy.orm import Session

    from app.db import bring_up_to_date
    from app.models import ClothingItem

    engine = create_engine(f"sqlite:///{(tmp_path / 'old.db').as_posix()}")
    bring_up_to_date(engine)
    with Session(engine) as session:
        session.add(ClothingItem(image_path="a", cutout_path="a", category="top", primary_color="dark grey", secondary_colors=["grey", "red"]))
        session.commit()
        assert session.query(ClothingItem).one().primary_color == "dark gray"
        session.execute(text("UPDATE ClothingItem SET primaryColor = 'grey', secondaryColors = '[\"red\", \"grey\"]'"))
        session.commit()
    bring_up_to_date(engine)
    with Session(engine) as session:
        item = session.query(ClothingItem).one()
        assert (item.primary_color, item.secondary_colors) == ("gray", ["red", "gray"])
    engine.dispose()
