from __future__ import annotations

import random
from collections import Counter
from datetime import timedelta
from typing import Any

from PIL import Image, ImageDraw

from app import look
from app.ai.rules import Stylist, Taste, asked_for, review
from app.models import ClothingItem, utcnow

HOT = {"tempUnit": "F", "high": 90, "low": 72, "icon": "sun", "precipitationChance": 0}
COLD = {"tempUnit": "F", "high": 35, "low": 20, "icon": "cloud", "precipitationChance": 10}
WET = {"tempUnit": "F", "high": 58, "low": 48, "icon": "rain", "precipitationChance": 90}


def item(number: int, category: str, kind: str, color: str, **extra: Any) -> ClothingItem:
    values = {"formality": "casual", "warmth_score": 2, "wear_count": 1, "last_worn_at": None, **extra}
    return ClothingItem(id=number, category=category, sub_category=kind, primary_color=color, secondary_colors=[], **values)


def closet() -> list[ClothingItem]:
    return [
        item(1, "top", "t-shirt", "white", warmth_score=1),
        item(2, "top", "wool sweater", "green", warmth_score=5),
        item(3, "top", "oxford shirt", "light blue", formality="smart-casual"),
        item(4, "top", "running tee", "orange", formality="athletic", warmth_score=1),
        item(5, "bottom", "shorts", "khaki", warmth_score=1),
        item(6, "bottom", "slim jeans", "blue"),
        item(7, "bottom", "chinos", "navy", formality="smart-casual"),
        item(8, "bottom", "running shorts", "black", formality="athletic", warmth_score=1),
        item(9, "outerwear", "parka", "olive", warmth_score=5),
        item(10, "shoes", "sandals", "brown", warmth_score=1),
        item(11, "shoes", "leather boots", "brown"),
        item(12, "shoes", "running shoes", "gray", formality="athletic"),
        item(13, "accessory", "wool scarf", "gray"),
    ]


def pick(weather: dict[str, Any] | None, mood: str = "Relaxed", note: str = "", taste: Taste | None = None, count: int = 3, **extra: Any) -> list[list[int]]:
    stylist = Stylist(weather, mood, note, taste or Taste(), random.Random(7))
    return [found.ids for found in stylist.looks(closet(), count, **extra)]


def test_dresses_for_the_weather() -> None:
    for ids in pick(HOT):
        assert 9 not in ids and 13 not in ids and 2 not in ids
    assert 5 in pick(HOT, count=1)[0]
    for ids in pick(COLD):
        assert 9 in ids and 5 not in ids and 10 not in ids
    assert pick(COLD, count=1)[0][:2] == [9, 2]
    assert all(11 in ids for ids in pick(WET))


def test_dresses_for_the_occasion() -> None:
    assert set(pick(HOT, "Workout", count=1)[0]) >= {4, 8, 12}
    assert set(pick(None, "Work", count=1)[0]) >= {3, 7}


def test_listens_to_what_is_asked() -> None:
    assert all(6 not in ids for ids in pick(None, note="No jeans today, please"))
    assert all(2 in ids for ids in pick(None, note="I want to wear my green sweater", count=1))
    assert all(5 not in ids and 8 not in ids for ids in pick(HOT, taste=Taste(notes="I never wear shorts")))
    jeans = item(1, "bottom", "slim jeans", "black")
    assert asked_for("no blue jeans", jeans) == 0 and asked_for("no black jeans", jeans) == -1
    assert asked_for("nothing black", jeans) == -1 and asked_for("avoid black", jeans) == -1
    assert asked_for("dinner with friends, then a long walk", jeans) == 0


def test_learns_from_rejected_looks_and_rest() -> None:
    first = pick(None, count=1)[0]
    core = [i for i in first if i < 9]
    again = pick(None, taste=Taste(rejected=[first]))
    assert all(not set(core) <= set(ids) for ids in again)
    clothes = closet()
    clothes[0].last_worn_at = utcnow() - timedelta(days=1)
    looks = Stylist(HOT, "Relaxed", "", Taste(), random.Random(1)).looks(clothes, 1)
    assert 1 not in looks[0].ids


def test_looks_differ_and_locked_pieces_stay() -> None:
    looks = pick(None)
    assert len({frozenset(ids) for ids in looks}) == 3
    assert len({ids[0] for ids in looks}) == 3
    clothes = closet()
    held = [clothes[1], clothes[10]]
    for found in Stylist(HOT, "", "", Taste(), random.Random(3)).looks(clothes, 3, held):
        assert {2, 11} <= set(found.ids)
    dress = item(20, "top", "midi dress", "red")
    only = Stylist(None, "", "", Taste(), random.Random(3)).looks([*clothes, dress], 2, [clothes[5]])
    assert all(6 in found.ids and 20 not in found.ids for found in only)


def test_packing_light_reuses_the_big_things() -> None:
    def week(light: bool) -> list[list[int]]:
        used: Counter[int] = Counter()
        chance = random.Random(5)
        return [Stylist(WET, "", "", Taste(), chance).looks(closet(), 1, used=used, light=light)[0].ids for _ in range(5)]

    def big(looks: list[list[int]]) -> int:
        return len({i for ids in looks for i in ids if i in range(5, 13)})

    assert big(week(True)) <= big(week(False))
    tops = Counter(i for ids in week(True) for i in ids if i < 5)
    assert max(tops.values()) <= 2


def test_every_look_is_explained() -> None:
    for weather in (HOT, COLD, WET, None):
        for found in Stylist(weather, "Date Night", "", Taste()).looks(closet(), 3):
            assert found.name and "None" not in found.reasoning and found.reasoning.endswith(".")


def test_second_opinion() -> None:
    clothes = {i.id: i for i in closet()}
    assert review([clothes[1]], None, Taste())["verdict"] == "unfinished"
    assert review([clothes[1], clothes[6]], None, Taste())["verdict"] == "great"
    assert review([clothes[1], clothes[5]], COLD, Taste())["verdict"] == "mixed"
    loud = [item(1, "top", "tee", "orange"), item(2, "bottom", "trousers", "purple")]
    assert review(loud, None, Taste())["verdict"] == "mixed"


def test_guesses_from_outline_and_color() -> None:
    def cutout(size: tuple[int, int], color: str, boxes: list[tuple[int, int, int, int]]) -> Image.Image:
        image = Image.new("RGBA", size, (0, 0, 0, 0))
        for box in boxes:
            ImageDraw.Draw(image).rectangle(box, fill=color)
        return image

    legs = look.guess(cutout((200, 400), "#202c50", [(20, 10, 180, 120), (20, 120, 85, 390), (115, 120, 180, 390)]))
    assert (legs.category, legs.primary_color) == ("bottom", "navy")
    shirt = look.guess(cutout((400, 400), "#ffffff", [(20, 20, 380, 130), (100, 130, 300, 380)]))
    assert (shirt.category, shirt.primary_color) == ("top", "white")
    assert look.guess(cutout((400, 200), "#c22f35", [(10, 40, 390, 190)])).category == "shoes"
    assert look.guess(cutout((50, 50), "red", [])).category == "top"


def test_leans_toward_their_style() -> None:
    jeans = item(1, "bottom", "slim jeans", "blue")
    hoodie, shirt = item(2, "top", "hoodie", "gray"), item(3, "top", "oxford shirt", "light blue", formality="smart-casual")
    red, white = item(4, "top", "t-shirt", "red"), item(5, "top", "t-shirt", "white")

    def favorite(style: str, *tops: ClothingItem) -> ClothingItem:
        chosen = Counter(Stylist(None, "", "", Taste(styles=[style]), random.Random(n)).looks([*tops, jeans], 1)[0].ids[0] for n in range(30))
        return next(top for top in tops if top.id == chosen.most_common(1)[0][0])

    assert favorite("Streetwear", hoodie, shirt) is hoodie
    assert favorite("Classic", hoodie, shirt) is shirt
    assert favorite("Colorful", red, white) is red
    assert favorite("Minimal", red, white) is white
