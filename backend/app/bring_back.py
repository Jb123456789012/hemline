"""Clothes that were forgotten and outfits they loved, each brought back as an outfit for a day that is still free."""
from __future__ import annotations

import random
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

from sqlalchemy.orm import Session

from .ai.rules import Look, Stylist, Taste, go_together
from .ai.tasks import around
from .models import ClothingItem, Wear, WornDay
from .wardrobe import can_build_outfit, wear_order

FORGOTTEN_DAYS = 45
LOVED_DAYS = 21  # before an outfit they loved comes up again
REST_DAYS = 30  # after an answer
SMALL_CLOSET = 8  # nothing gets lost in one
CHOICES = 10  # of what has waited longest


@dataclass
class Offer:
    day: date
    look: Look
    weather: dict[str, Any] | None
    item: ClothingItem | None = None  # what was forgotten
    loved: WornDay | None = None  # or the day they loved this outfit


def unworn_since(item: ClothingItem) -> date:
    if item.last_worn_at:
        return item.last_worn_at.astimezone().date()
    return date.fromisoformat(item.idle_since) if item.idle_since else item.created_at.astimezone().date()


def _resting(answered: str, today: date) -> bool:
    return bool(answered) and today - date.fromisoformat(answered) < timedelta(days=REST_DAYS)


def answered_today(session: Session, person_id: int, today: date) -> bool:
    """One a day is enough."""
    return any(
        session.query(kind).filter(kind.person_id == person_id, kind.offered_on == today.isoformat()).count() for kind in (ClothingItem, WornDay)
    )


def _forgotten(items: Sequence[ClothingItem], stylist: Stylist, today: date) -> tuple[ClothingItem, Look] | None:
    waiting = [
        i for i in items
        if i.category in ("top", "bottom", "outerwear", "shoes") and (today - unworn_since(i)).days >= FORGOTTEN_DAYS
        and not _resting(i.offered_on, today) and stylist.suits_day(i)
    ]
    waiting.sort(key=lambda i: (unworn_since(i), i.id))
    choices = waiting[:CHOICES]
    stylist.chance.shuffle(choices)
    for item in choices:
        looks = stylist.looks(around(items, item), 1, [item])
        if looks and item in looks[0].items and can_build_outfit(looks[0].items):
            core = [i for i in looks[0].items if i.category in ("top", "bottom")]
            if all(go_together(a, b) >= 0.5 for n, a in enumerate(core) for b in core[n + 1 :]):
                return item, looks[0]
    return None


def _loved(session: Session, person_id: int, items: Sequence[ClothingItem], stylist: Stylist, today: date) -> tuple[WornDay, Look] | None:
    have = {i.id: i for i in items}
    days = session.query(WornDay).filter(WornDay.person_id == person_id, WornDay.loved, WornDay.day <= (today - timedelta(days=LOVED_DAYS)).isoformat())
    for row in days.order_by(WornDay.day):
        worn = [w.item_id for w in session.query(Wear).filter(Wear.person_id == person_id, Wear.day == row.day)]
        if _resting(row.offered_on, today) or not worn or any(i not in have for i in worn):
            continue
        clothes = [have[i] for i in worn]
        lately = [i for i in clothes if (today - unworn_since(i)).days < LOVED_DAYS and i.category in ("top", "bottom")]
        if lately or not can_build_outfit(clothes) or not all(stylist.suits_day(i) for i in clothes if i.category != "accessory"):
            continue
        look = Look(wear_order(clothes), 0)
        stylist.describe([look])
        return row, look
    return None


def offer(session: Session, person_id: int, items: Sequence[ClothingItem], day: date, weather: dict[str, Any] | None, taste: Taste, today: date) -> Offer | None:
    """The same all day, so it doesn't change each time the screen opens."""
    if len(items) < SMALL_CLOSET:
        return None
    stylist = Stylist(weather, "", "", taste, random.Random(f"{person_id}:{today}"))
    for kind in ("loved", "forgotten") if today.toordinal() % 2 else ("forgotten", "loved"):
        if kind == "forgotten" and (found := _forgotten(items, stylist, today)):
            return Offer(day, found[1], weather, item=found[0])
        if kind == "loved" and (again := _loved(session, person_id, items, stylist, today)):
            return Offer(day, again[1], weather, loved=again[0])
    return None
