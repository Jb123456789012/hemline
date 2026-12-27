"""Facts about clothes that both the AI and the built-in stylist go by, and the diary of what was worn."""
from __future__ import annotations

from collections.abc import Iterable, Sequence
from datetime import date, datetime, timedelta

from sqlalchemy import func
from sqlalchemy.orm import Session

from .models import ClothingItem, Wear, utcnow

RECENT_DAYS = 5
ONE_PIECE_WORDS = ("dress", "jumpsuit", "romper", "overalls", "one-piece", "playsuit", "gown")
WEAR_ORDER = ("outerwear", "top", "bottom", "shoes", "accessory", "pajamas")


def is_one_piece(item: ClothingItem) -> bool:
    name = (item.sub_category or "").lower()
    # "dress shirt" is a top, not a dress.
    return item.category == "top" and "shirt" not in name and any(w in name for w in ONE_PIECE_WORDS)


def worn_recently(item: ClothingItem, now: datetime) -> bool:
    return item.last_worn_at is not None and now - item.last_worn_at < timedelta(days=RECENT_DAYS)


def can_build_outfit(items: Sequence[ClothingItem]) -> bool:
    has_top = any(i.category == "top" and not is_one_piece(i) for i in items)
    has_bottom = any(i.category == "bottom" for i in items)
    return (has_top and has_bottom) or any(is_one_piece(i) for i in items)


def wear_order(items: Iterable[ClothingItem]) -> list[ClothingItem]:
    return sorted(items, key=lambda i: WEAR_ORDER.index(i.category))


# --- The diary ---------------------------------------------------------------------


def today() -> date:
    return utcnow().astimezone().date()


def _moment(day: date) -> datetime:
    """Now for today, and noon for any other day."""
    now = utcnow().astimezone()
    return utcnow() if day == now.date() else datetime(day.year, day.month, day.day, 12).astimezone()


def mark_worn(session: Session, item: ClothingItem, day: date, outfit_id: int | None = None) -> None:
    """Count one wear per calendar day, however often the button is pressed."""
    row = session.query(Wear).filter(Wear.item_id == item.id, Wear.day == day.isoformat()).first()
    if row:
        row.outfit_id = row.outfit_id or outfit_id
        return
    session.add(Wear(person_id=item.person_id, item_id=item.id, outfit_id=outfit_id, day=day.isoformat()))
    item.wear_count += 1
    if item.last_worn_at is None or item.last_worn_at.astimezone().date() < day:
        item.last_worn_at = _moment(day)


def unmark_worn(session: Session, item: ClothingItem, day: date) -> None:
    """Take back a day's wear."""
    row = session.query(Wear).filter(Wear.item_id == item.id, Wear.day == day.isoformat()).first()
    if row is None:
        return
    session.delete(row)
    session.flush()
    item.wear_count = max(0, item.wear_count - 1)
    latest = session.query(func.max(Wear.day)).filter(Wear.item_id == item.id).scalar()
    if item.last_worn_at is None or item.last_worn_at.astimezone().date() == day:
        item.last_worn_at = _moment(date.fromisoformat(latest)) if latest else None
