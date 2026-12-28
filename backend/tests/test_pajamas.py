from __future__ import annotations

from typing import Any

import pytest
from conftest import add_item
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session
from test_planner import day, fill_closet, sky  # noqa: F401

from app.ai.tasks import parse_tags
from app.db import Base, bring_up_to_date
from app.fit import Body, fit_of
from app.flatten import can_flatten
from app.models import ClothingItem
from app.pajamas import part_of, to_pack, two_pieces, worn_as
from app.shown import kind_of
from app.tryon import describe

TRIP = {"place": "Oslo, Norway", "lat": 59.9, "lon": 10.7}


def item(name: str, id: int = 1, **more: Any) -> ClothingItem:
    defaults: dict[str, Any] = {"warmth_score": 3, "primary_color": "navy", "secondary_colors": [], "size": "", "fit_says": ""}
    return ClothingItem(id=id, category="pajamas", sub_category=name, **{**defaults, **more})


@pytest.mark.parametrize(
    ("name", "part", "worn"),
    [
        ("pajama set", "whole", "top"), ("pajama pants set", "whole", "top"), ("pajamas", "whole", "top"), ("", "whole", "top"), ("nightgown", "whole", "top"),
        ("nightshirt", "whole", "top"), ("short-sleeve pajama top", "upper", "top"), ("pajama bottoms", "lower", "bottom"), ("flannel pajama pants", "lower", "bottom"),
        ("pajama shorts", "lower", "bottom"), ("bathrobe", "robe", "top"), ("robe", "robe", "top"),
    ],
)
def test_what_kind_of_pajamas(name: str, part: str, worn: str) -> None:
    assert part_of(item(name)) == part and worn_as(item(name)) == worn == kind_of(item(name))


def test_only_single_pajamas_are_smoothed_out() -> None:
    assert [can_flatten(item(n)) for n in ("pajama set", "pajamas", "pajama top", "pajama bottoms", "nightgown")] == [False, False, True, True, True]
    assert not two_pieces(ClothingItem(category="top", sub_category="tee"))


def test_pajamas_fit_like_loose_clothes() -> None:
    body = Body(parts={"waist": 32, "chest": 40}, sizes="men")
    assert fit_of(item("pajama bottoms", size="M"), body).verdict == "yes"
    assert fit_of(item("pajama bottoms", size="XXXL"), body).verdict == "no"
    assert fit_of(item("pajama set", size="M"), body).verdict == "yes"


def test_packing_takes_few_and_suits_the_weather() -> None:
    cold, hot = [{"low": 28, "tempUnit": "F"}], [{"low": 24, "tempUnit": "C"}]
    warm_set, thin_set = item("pajama set", 1, warmth_score=4), item("pajama set", 2, warmth_score=1)
    assert to_pack([warm_set, thin_set], 3, cold) == [1] and to_pack([warm_set, thin_set], 3, hot) == [2]
    assert to_pack([warm_set, thin_set], 5, cold) == [1, 2] and to_pack([warm_set], 20, cold) == [1]
    assert to_pack([warm_set], 0, cold) == [] and to_pack([], 3, cold) == [] and to_pack([item("robe")], 3, []) == []
    # A top goes with bottoms in its own color, and a pair beats half of one.
    clothes = [item("pajama top", 1, primary_color="red"), item("pajama top", 2), item("pajama bottoms", 3)]
    assert to_pack(clothes, 2, []) == [2, 3] and to_pack(clothes[:1], 2, []) == [1]


def test_ai_answers_become_pajamas() -> None:
    def category(answer: str, name: str) -> str:
        return parse_tags({"category": answer, "subCategory": name}).category

    assert category("pajamas", "pajama set") == category("sleepwear", "robe") == category("top", "Pajama Top") == category("bottom", "pajama pants") == "pajamas"
    assert category("bottom", "sweatpants") == "bottom" and category("top", "dress") == "top"


def test_try_on_of_an_older_outfit_with_pajamas_in_it() -> None:
    garment = describe(item("pajama bottoms", cutout_path="a.png", show_flat=False, flat_path=""))
    assert (garment.category, garment.cloth_type) == ("bottom", "lower")


def test_pajamas_stay_out_of_outfits(client: TestClient) -> None:
    fill_closet(client)
    nights = [add_item(client, "pajamas", name)["id"] for name in ("pajama set", "pajama top", "pajama bottoms")]
    for _ in range(4):
        for outfit in client.post("/api/outfits/generate", json={"mood": "Cozy"}).json()["outfits"]:
            assert not set(outfit["itemIds"]) & set(nights)
        assert not set(client.post("/api/outfits/suggest", json={}).json()) & set(nights)
    client.post("/api/plan/fill", json={"days": [day(n) for n in range(5)]})
    planned = client.get(f"/api/plan?start={day(0)}&days=5").json()
    assert not {i for d in planned for look in d["looks"] for i in look["outfit"]["itemIds"]} & set(nights)
    asked = client.post("/api/outfits/generate", json={"mood": "", "aroundItemId": nights[0]})
    assert asked.status_code == 409 and "Pajamas" in asked.json()["detail"]


def test_a_closet_of_pajamas_has_no_outfits(client: TestClient) -> None:
    add_item(client, "pajamas", "pajama top")
    add_item(client, "pajamas", "pajama bottoms")
    assert client.post("/api/outfits/generate", json={"mood": ""}).status_code == 409


def test_trips_pack_pajamas(client: TestClient, sky: list[str]) -> None:  # noqa: F811
    fill_closet(client)
    first, second = (add_item(client, "pajamas", "pajama set")["id"] for _ in range(2))
    trip = client.post("/api/trips", json={**TRIP, "startDay": day(2), "endDay": day(4)}).json()
    assert trip["pajamaIds"] == [first] and trip["items"][-1]["id"] == first
    assert not {"Pajamas", "Sleepwear"} & {e["name"] for e in trip["extras"]}
    assert all(first not in d["look"]["itemIds"] for d in trip["days"])
    url = f"/api/trips/{trip['id']}"
    assert client.patch(url, json={"packedIds": [first]}).json()["packedIds"] == [first]

    changed = client.patch(url, json={"pajamaIds": [second, trip["items"][0]["id"], 9999]}).json()
    assert changed["pajamaIds"] == [second] and changed["packedIds"] == []
    none = client.patch(url, json={"pajamaIds": []}).json()
    assert none["pajamaIds"] == [] and [e["name"] for e in none["extras"]].count("Pajamas") == 1
    again = client.patch(url, json={"pajamaIds": [second]}).json()
    assert "Pajamas" not in [e["name"] for e in again["extras"]]
    client.delete(f"/api/items/{second}")
    assert client.get("/api/trips").json()[0]["pajamaIds"] == []


def test_a_longer_trip_packs_more_pajamas(client: TestClient, sky: list[str]) -> None:  # noqa: F811
    fill_closet(client)
    first, second = (add_item(client, "pajamas", "pajama set")["id"] for _ in range(2))
    trip = client.post("/api/trips", json={**TRIP, "startDay": day(2), "endDay": day(3)}).json()
    url = f"/api/trips/{trip['id']}"

    def edit(last: int) -> dict[str, Any]:
        return client.put(url, json={**TRIP, "startDay": day(2), "endDay": day(last)}).json()

    assert edit(5)["pajamaIds"] == [first] and edit(8)["pajamaIds"] == [first, second] and edit(4)["pajamaIds"] == [first, second]
    day_trip = edit(2)
    assert day_trip["pajamaIds"] == [] and "Pajamas" not in [e["name"] for e in day_trip["extras"]]
    assert edit(3)["pajamaIds"] == [first]
    client.patch(url, json={"pajamaIds": []})
    without = edit(8)
    assert without["pajamaIds"] == [] and [e["name"] for e in without["extras"]].count("Pajamas") == 1


def test_a_day_trip_needs_none_and_an_empty_drawer_gets_a_reminder(client: TestClient, sky: list[str]) -> None:  # noqa: F811
    fill_closet(client)
    reminded = client.post("/api/trips", json={**TRIP, "startDay": day(2), "endDay": day(3)}).json()
    assert reminded["pajamaIds"] == [] and "Pajamas" in [e["name"] for e in reminded["extras"]]
    add_item(client, "pajamas", "pajama set")
    there_and_back = client.post("/api/trips", json={**TRIP, "startDay": day(5), "endDay": day(5)}).json()
    assert there_and_back["pajamaIds"] == [] and "Pajamas" not in [e["name"] for e in there_and_back["extras"]]


def test_an_older_closet_is_sorted_once(tmp_path: Any) -> None:
    old = create_engine(f"sqlite:///{(tmp_path / 'old.db').as_posix()}")
    Base.metadata.create_all(old)
    names = [("top", "pajama top"), ("bottom", "plaid pajama pants"), ("bottom", "sweatpants"), ("top", "tee"), ("shoes", "pajama slippers")]
    with Session(old) as session:
        session.add_all(ClothingItem(category=c, sub_category=n, image_path="a", cutout_path="b") for c, n in names)
        session.commit()
        session.execute(text('ALTER TABLE "Trip" DROP COLUMN "pajamaIds"'))
        session.commit()

    def filed() -> list[str]:
        with Session(old) as session:
            return [i.category for i in session.query(ClothingItem).order_by(ClothingItem.id)]

    bring_up_to_date(old)
    assert filed() == ["pajamas", "pajamas", "bottom", "top", "shoes"]
    with Session(old) as session:
        session.get(ClothingItem, 1).category = "top"  # type: ignore[union-attr]
        session.commit()
    bring_up_to_date(old)
    assert filed()[0] == "top"
    old.dispose()
