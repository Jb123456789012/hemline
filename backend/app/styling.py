"""Chooses outfits: with the AI in Settings when it answers, and with the built-in stylist when it doesn't."""
from __future__ import annotations

import logging
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any

from sqlalchemy import or_
from sqlalchemy.orm import Session

from .language import t
from .ai.lookbook import Pick, learn
from .ai.router import AiResult, AiRouter, AiTask, AiUnavailableError, T
from .ai.rules import Look, Stylist, Taste
from .ai.tasks import around, days_task, expected_outfits, outfit_task
from .felt import felt_by
from .fit import body_of, left_out
from .models import ClothingItem, Outfit, Person, Wear
from .pajamas import PAJAMAS
from .settings_store import Settings
from .wardrobe import can_build_outfit

log = logging.getLogger(__name__)

BUILT_IN = "builtin"
REMEMBERED_LIKES, REMEMBERED_REJECTIONS = 12, 24


@dataclass
class Choice:
    """Looks as name, itemIds and reasoning, and who chose them."""

    looks: list[dict[str, Any]]
    provider: str
    model: str
    latency_ms: int = 0
    notice: str | None = None


def picks_of(said: dict[str, Any]) -> list[Pick]:
    return [Pick(p["a"], p["b"], p["choice"]) for p in said.get("picks", [])]


def taste_of(session: Session, person_id: int) -> Taste:
    person = session.get(Person, person_id)
    said = person.taste if person else {}
    mine = session.query(Outfit).filter(Outfit.person_id == person_id)
    worn = session.query(Wear.outfit_id).filter(Wear.person_id == person_id, Wear.outfit_id.is_not(None))
    liked = mine.filter(Outfit.is_rejected.is_(False), or_(Outfit.is_favorite, Outfit.id.in_(worn)))
    rejected = mine.filter(Outfit.is_rejected)
    felt = felt_by(session, person_id)
    return Taste(
        styles=list(said.get("styles", [])),
        notes=str(said.get("notes", "")),
        runs=str(said.get("runs", "")),
        learned=learn(picks_of(said)),
        liked=[o.item_ids for o in liked.order_by(Outfit.id.desc()).limit(REMEMBERED_LIKES)],
        rejected=[o.item_ids for o in rejected.order_by(Outfit.id.desc()).limit(REMEMBERED_REJECTIONS)],
        felt=felt.days,
        loved=felt.loved[:REMEMBERED_LIKES],
    )


def available(session: Session, person_id: int, with_wash: bool = False) -> list[ClothingItem]:
    """Everything in someone's closet that isn't in the wash, on its way out, or left out because of how it fits."""
    mine = session.query(ClothingItem).filter(ClothingItem.person_id == person_id, ClothingItem.leaving == "", ClothingItem.gone_on == "")
    body = body_of(session.get(Person, person_id))
    if not with_wash:
        mine = mine.filter(ClothingItem.in_wash.is_(False))
    return [item for item in mine.order_by(ClothingItem.id) if not left_out(item, body)]


def wearable(session: Session, person_id: int) -> list[ClothingItem]:
    """What outfits are made of: everything available but pajamas."""
    return [item for item in available(session, person_id) if item.category != PAJAMAS]


def missing(items: Sequence[ClothingItem], everything: Sequence[ClothingItem]) -> str | None:
    """Why there is nothing to choose from, or None when there is."""
    if can_build_outfit(items):
        return None
    if can_build_outfit([item for item in everything if not item.in_wash]):
        if any(item.leaving for item in everything):
            return t("Too many of your clothes are left out, because they're in your clear-out or because of how they fit. You can change that under You.")
        return t("Too many of your clothes are left out because of how they fit. You can change that under You > My measurements.")
    if any(item.in_wash for item in everything):
        return t("Too many of your clothes are in the wash. Mark some as clean to get outfits.")
    return t("Add at least one top and one bottom, or a dress, to get outfits.")


def _entry(look: Look) -> dict[str, Any]:
    return {"name": look.name, "itemIds": look.ids, "reasoning": look.reasoning}


async def _ask(ai: AiRouter, settings: Settings, task: AiTask[T]) -> tuple[AiResult[T] | None, str | None]:
    """The AI's answer, or why there is none. Not having set one up needs no explanation."""
    try:
        return await ai.run(settings, task), None
    except AiUnavailableError as exc:
        log.info("The built-in stylist answers instead: %s", exc)
        return None, t("These are from the built-in stylist. {exc}", exc=exc) if ai.is_set_up(settings) else None


async def choose(
    ai: AiRouter,
    settings: Settings,
    items: Sequence[ClothingItem],
    weather: dict[str, Any] | None,
    mood: str,
    note: str,
    taste: Taste,
    required: ClothingItem | None = None,
) -> Choice:
    if required:
        items = around(items, required)
    result, notice = await _ask(ai, settings, outfit_task(items, weather, mood, note, required, taste))
    if result:
        return Choice(result.data, result.provider, result.model, result.latency_ms)
    stylist = Stylist(weather, mood, note, taste)
    looks = stylist.looks(items, max(1, expected_outfits(items)), [required] if required else [])
    return Choice([_entry(look) for look in looks], BUILT_IN, "", notice=notice)


async def choose_days(
    ai: AiRouter,
    settings: Settings,
    items: Sequence[ClothingItem],
    days: Sequence[tuple[date, dict[str, Any] | None]],
    mood: str,
    note: str,
    taste: Taste,
    planned: Counter[int] | None = None,
    light: bool = False,
) -> Choice:
    """One look for each day. `planned` counts items that other days of the same week already use."""
    named = [(day.strftime("%A %d %B"), weather) for day, weather in days]
    result, notice = await _ask(ai, settings, days_task(items, named, mood, note, taste, light))
    looks: list[dict[str, Any] | None] = result.data if result else [None] * len(days)
    used: Counter[int] = Counter(planned or {})
    for look in looks:
        used.update(look["itemIds"] if look else [])
    chosen: list[dict[str, Any]] = []
    for look, (_, weather) in zip(looks, days, strict=True):
        if look is None:  # `looks` adds what it takes to `used`
            look = _entry(Stylist(weather, mood, note, taste).looks(items, 1, used=used, light=light)[0])
        chosen.append(look)
    if result:
        return Choice(chosen, result.provider, result.model, result.latency_ms)
    return Choice(chosen, BUILT_IN, "", notice=notice)
