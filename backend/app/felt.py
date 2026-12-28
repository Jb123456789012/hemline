"""What people say about the outfits they wore: how warm they were, and whether they loved it."""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field

from sqlalchemy.orm import Session

from .models import Wear, WornDay

REMEMBERED = 40  # answers. What someone said years ago says less about them now
WAY = {"cold": -1, "good": 0, "warm": 1}


@dataclass
class Felt:
    # For each day with weather: how warm it was in Celsius, and -1 for too cold, 1 for too warm or 0 for comfortable.
    days: list[tuple[float, int]] = field(default_factory=list)
    loved: list[list[int]] = field(default_factory=list)  # item ids of what they wore


def felt_by(session: Session, person_id: int) -> Felt:
    """Only for days that still have something in the diary, so a wear that is taken back takes its answer along."""
    mine = session.query(WornDay).filter(WornDay.person_id == person_id, WornDay.skipped.is_(False))
    rows = mine.order_by(WornDay.day.desc()).limit(REMEMBERED).all()
    worn: dict[str, list[int]] = defaultdict(list)
    for wear in session.query(Wear).filter(Wear.person_id == person_id, Wear.day.in_([row.day for row in rows])):
        worn[wear.day].append(wear.item_id)
    kept = [row for row in rows if row.day in worn]
    return Felt(
        days=[(row.celsius, WAY[row.warmth]) for row in kept if row.warmth and row.celsius is not None],
        loved=[worn[row.day] for row in kept if row.loved],
    )
