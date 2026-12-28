"""Advice from someone's own closet: what to wear again, what to buy, and what they have enough of."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import Field, model_validator
from sqlalchemy.orm import Session

from ..language import t
from .. import bring_back, styling
from ..ai.rules import Look, Stylist
from ..buying import Closet, called, imagined
from ..models import ClothingItem, Outfit, Person, PlannedLook, WornDay
from ..schemas import ApiModel, Category, Formality, ItemOut
from ..serializers import item_out, outfits_out
from ..wardrobe import can_build_outfit, today
from .common import Db, PersonId
from .planner import PlannedOut, planned_looks, weather_for
from .stylist import owned_items

router = APIRouter(prefix="/api", tags=["advice"])

DAYS_AHEAD = 7


# --- Wear it again ----------------------------------------------------------------------


class OfferOut(ApiModel):
    day: str  # the next one without a plan
    name: str
    reasoning: str
    items: list[ItemOut]
    item_id: int | None  # what was forgotten
    loved_day: str | None  # or when they loved this outfit


async def _next_free_day(request: Request, session: Session, person_id: int) -> tuple[date, dict[str, Any] | None] | None:
    days = [today() + timedelta(days=n) for n in range(1, DAYS_AHEAD + 1)]
    taken = {row.day for row in planned_looks(session, person_id, days[0], days[-1])}
    conditions = await weather_for(request, session, person_id, days)
    for day in days:
        weather, trip = conditions[day.isoformat()]
        if day.isoformat() not in taken and trip is None:  # the bag is packed already
            return day, weather
    return None


@router.get("/again")
async def wear_again(request: Request, session: Db, person_id: PersonId) -> OfferOut | None:
    """An outfit with something they forgot about, or one they loved. None when there is nothing to bring back."""
    now = today()
    items = styling.wearable(session, person_id)
    if len(items) < bring_back.SMALL_CLOSET or bring_back.answered_today(session, person_id, now):
        return None
    free = await _next_free_day(request, session, person_id)
    found = bring_back.offer(session, person_id, items, *free, styling.taste_of(session, person_id), now) if free else None
    if found is None:
        return None
    return OfferOut(
        day=found.day.isoformat(),
        name=found.look.name,
        reasoning=found.look.reasoning,
        items=[item_out(i) for i in found.look.items],
        item_id=found.item.id if found.item else None,
        loved_day=found.loved.day if found.loved else None,
    )


class AnswerIn(ApiModel):
    """What they do with it. Without a day, they don't want it now."""

    item_id: int | None = None
    loved_day: date | None = None
    day: date | None = None
    item_ids: list[int] = Field(default_factory=list, max_length=8)

    @model_validator(mode="after")
    def _about_one(self) -> AnswerIn:
        if (self.item_id is None) == (self.loved_day is None):
            raise ValueError(t("Say which item or which day this is about."))
        return self


@router.post("/again")
async def answer_again(body: AnswerIn, request: Request, session: Db, person_id: PersonId) -> PlannedOut | None:
    about: ClothingItem | WornDay | None
    if body.item_id is not None:
        about = session.get(ClothingItem, body.item_id)
    else:
        about = session.query(WornDay).filter(WornDay.person_id == person_id, WornDay.day == str(body.loved_day)).first()
    if about is None or about.person_id != person_id:
        raise HTTPException(404, t("That's no longer in your closet."))
    planned = None
    if body.day is not None:
        if body.day < today():
            raise HTTPException(422, t("That day is over. Open Today again for a new outfit."))
        items = owned_items(session, person_id, body.item_ids)
        if not can_build_outfit(items):
            raise HTTPException(422, t("That isn't a whole outfit."))
        weather = (await weather_for(request, session, person_id, [body.day]))[body.day.isoformat()][0]
        look = Look(items, 0)
        Stylist(weather, "", "", styling.taste_of(session, person_id)).describe([look])
        outfit = Outfit(
            person_id=person_id, name=look.name, stylist_reasoning=look.reasoning, item_ids=look.ids, weather_snapshot=weather, kind="plan", ai_provider=styling.BUILT_IN,
        )
        session.add(outfit)
        session.flush()
        planned = PlannedLook(person_id=person_id, day=body.day.isoformat(), outfit_id=outfit.id)
        session.add(planned)
    about.offered_on = today().isoformat()
    session.commit()
    return PlannedOut(id=planned.id, outfit=outfits_out(session, [outfit])[0]) if planned else None


# --- Buy it, or skip it --------------------------------------------------------------------


class AdditionOut(ApiModel):
    category: Category
    name: str
    color: str
    outfits: int


class PlentyOut(ApiModel):
    name: str  # such as "black t-shirts"
    item_ids: list[int]


class BuyingOut(ApiModel):
    outfits: int  # tops and bottoms that go well together, and dresses
    add: list[AdditionOut]
    plenty: list[PlentyOut]


def _closet(session: Session, person_id: int) -> Closet:
    """What's in the wash counts too. What is leaving or doesn't fit doesn't."""
    person = session.get(Person, person_id)
    return Closet(styling.available(session, person_id, with_wash=True), styling.taste_of(session, person_id), str(person.taste.get("who", "")) if person else "")


@router.get("/buying")
def what_to_buy(session: Db, person_id: PersonId) -> BuyingOut:
    closet = _closet(session, person_id)
    return BuyingOut(
        outfits=len(closet.cores),
        add=[AdditionOut(category=a.item.category, name=a.item.sub_category, color=a.item.primary_color, outfits=a.outfits) for a in closet.additions()],
        plenty=[PlentyOut(name=called(group[0]), item_ids=[i.id for i in group]) for group in closet.enough()],
    )


class CheckIn(ApiModel):
    """Something they are thinking of buying."""

    category: Category
    sub_category: str = Field(min_length=1, max_length=80)
    primary_color: str = Field(min_length=1, max_length=40)
    warmth_score: int = Field(default=3, ge=1, le=5)
    formality: Formality = "casual"
    print_text: str = Field(default="", max_length=200)
    secondary_colors: list[str] = Field(default_factory=list, max_length=8)


class CheckOut(ApiModel):
    verdict: Literal["buy", "maybe", "skip"]
    title: str
    text: str
    alike: list[ItemOut]
    goes_with: list[ItemOut]


@router.post("/buying/check")
def check_before_buying(body: CheckIn, session: Db, person_id: PersonId) -> CheckOut:
    item = imagined(body.category, body.sub_category, body.primary_color, body.warmth_score, body.formality, body.print_text, body.secondary_colors)
    said = _closet(session, person_id).opinion(item)
    return CheckOut(verdict=said.verdict, title=said.title, text=said.text, alike=[item_out(i) for i in said.alike[:6]], goes_with=[item_out(i) for i in said.goes_with[:6]])
