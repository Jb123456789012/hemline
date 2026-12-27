"""What pajamas are, and which ones to pack for a trip. They stay out of everyday outfits."""
from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Any, Literal

from .models import ClothingItem

PAJAMAS = "pajamas"
NIGHTS_EACH = 4  # how many nights people wear the same ones on a trip

# What earlier versions, and some AI models, file under tops or bottoms.
NAMED = re.compile(r"\b(pajamas?|pyjamas?|pjs?|night ?gowns?|night ?shirts?|night ?dress(es)?|nighties?|sleepwear|sleep ?shirts?|sleep (shorts?|pants?|sets?|tops?|bottoms?))\b", re.I)
_SET = re.compile(r"\b(sets?|two[ -]piece)\b")
_ROBE = re.compile(r"robe\b")
# These lists are also in frontend/src/lib/looks.ts.
_LOWER = re.compile(r"\b(bottoms?|pants?|shorts|trousers|joggers|leggings|sweatpants)\b")
_UPPER = re.compile(r"\b(tops?|shirt|t-shirt|tee|tank|henley|camisole|cami|sweatshirt|hoodie)\b")

Part = Literal["whole", "upper", "lower", "robe"]


def part_of(item: ClothingItem) -> Part:
    """Whether these pajamas are all someone needs for the night, or half of it."""
    name = (item.sub_category or "").lower()
    if _SET.search(name):
        return "whole"
    if _ROBE.search(name):
        return "robe"
    if _LOWER.search(name):
        return "lower"
    return "upper" if _UPPER.search(name) else "whole"


def worn_as(item: ClothingItem) -> str:
    """The category an item hangs, fits and is laid out like. Only pajamas differ from their own."""
    if item.category != PAJAMAS:
        return item.category
    return "bottom" if part_of(item) == "lower" else "top"


def two_pieces(item: ClothingItem) -> bool:
    """A photo that probably shows a top and bottoms next to each other."""
    name = (item.sub_category or "").lower()
    return item.category == PAJAMAS and part_of(item) == "whole" and not re.search(r"night|gown|dress|onesie|romper", name)


def _wanted_warmth(conditions: Sequence[dict[str, Any]]) -> int | None:
    lows = [(d["low"] - 32) / 1.8 if d["tempUnit"] == "F" else d["low"] for d in conditions]
    if not lows:
        return None
    low = sum(lows) / len(lows)
    return 4 if low < 3 else 3 if low < 12 else 2 if low < 20 else 1


def to_pack(items: Sequence[ClothingItem], nights: int, conditions: Sequence[dict[str, Any]]) -> list[int]:
    """The ids of pajamas for a trip: as few as are comfortable, and right for the weather."""
    wanted = _wanted_warmth(conditions)

    def off(item: ClothingItem) -> int:
        return 0 if wanted is None else abs(item.warmth_score - wanted)

    parts: dict[Part, list[ClothingItem]] = {"whole": [], "upper": [], "lower": [], "robe": []}
    for item in sorted((i for i in items if i.category == PAJAMAS), key=lambda i: (off(i), i.id)):
        parts[part_of(item)].append(item)
    choices = [[item] for item in parts["whole"]]
    uppers, halves = list(parts["upper"]), []
    for lower in parts["lower"]:
        if uppers:  # a top in the same color is probably from the same set
            upper = min(uppers, key=lambda i: (i.primary_color != lower.primary_color, off(i)))
            uppers.remove(upper)
            choices.append([upper, lower])
        else:
            halves.append([lower])
    halves += [[upper] for upper in uppers]
    choices.sort(key=lambda choice: sum(off(i) for i in choice) / len(choice))
    count = -(-nights // NIGHTS_EACH)
    return [item.id for choice in [*choices, *halves][:count] for item in choice]
