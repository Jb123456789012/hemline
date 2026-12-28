"""Looks for the days ahead, what was worn on the days behind, and trips."""
from __future__ import annotations

from collections import Counter
from collections.abc import Callable
from datetime import date, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import Field, model_validator
from sqlalchemy.orm import Session

from ..language import IN_ENGLISH, everywhere, later, plural, speaking, t, together
from .. import pajamas, settings_store, styling, weather
from ..ai.rules import daytime_celsius
from ..models import ClothingItem, Outfit, PlannedLook, Trip, Wear, WornDay
from ..schemas import ApiModel, ItemOut, OutfitOut
from ..serializers import item_out, outfits_out
from ..wardrobe import today, wear_order
from ..words import garment, listed
from .common import Ai, Db, PersonId, past_or_today
from .stylist import clothes_to_choose_from, find_outfit

router = APIRouter(prefix="/api", tags=["planner"])

MAX_DAYS = 14
MAX_TRIP_DAYS = 21


class PlannedOut(ApiModel):
    id: int
    outfit: OutfitOut


class DayOut(ApiModel):
    day: str
    weather: dict[str, Any] | None
    trip: str | None = None  # where they are that day, when it isn't home
    looks: list[PlannedOut]


class PlanIn(ApiModel):
    day: date
    outfit_id: int


class FillIn(ApiModel):
    days: list[date] = Field(min_length=1, max_length=MAX_DAYS)
    mood: str = Field(default="", max_length=60)
    note: str = Field(default="", max_length=200)


class FillOut(ApiModel):
    planned: int
    notice: str | None = None


async def _home_days(request: Request) -> dict[str, dict[str, Any]]:
    """The forecast by day. Planning goes on without one."""
    settings = settings_store.load()
    if settings.weatherLat is None or settings.weatherLon is None:
        return {}
    try:
        days = await weather.coming_days(request.app.state.http, settings.weatherLat, settings.weatherLon, settings.tempUnit)
    except weather.WeatherError:
        return {}
    return {d["day"]: d for d in days}


def _trips_between(session: Session, person_id: int, first: date, last: date) -> list[Trip]:
    mine = session.query(Trip).filter(Trip.person_id == person_id)
    return mine.filter(Trip.start_day <= last.isoformat(), Trip.end_day >= first.isoformat()).all()


async def weather_for(request: Request, session: Session, person_id: int, days: list[date]) -> dict[str, tuple[dict[str, Any] | None, str | None]]:
    """Each day's weather, at home or wherever they are, and the place when they're away."""
    home = await _home_days(request)
    found: dict[str, tuple[dict[str, Any] | None, str | None]] = {d.isoformat(): (home.get(d.isoformat()), None) for d in days}
    for trip in _trips_between(session, person_id, min(days), max(days)):
        for entry in await _trip_days(request, trip):
            if entry["day"] in found:
                found[entry["day"]] = (entry["weather"], trip.place.split(",")[0])
    return found


def planned_looks(session: Session, person_id: int, first: date, last: date) -> list[PlannedLook]:
    mine = session.query(PlannedLook).filter(PlannedLook.person_id == person_id)
    return mine.filter(PlannedLook.day.between(first.isoformat(), last.isoformat())).order_by(PlannedLook.id).all()


def _looks(session: Session, rows: list[PlannedLook]) -> dict[str, list[PlannedOut]]:
    outfits = {o.id: o for o in session.query(Outfit).filter(Outfit.id.in_([r.outfit_id for r in rows]))}
    shown = {o.id: o for o in outfits_out(session, list(outfits.values()))}
    by_day: dict[str, list[PlannedOut]] = {}
    for row in rows:
        if row.outfit_id in shown:
            by_day.setdefault(row.day, []).append(PlannedOut(id=row.id, outfit=shown[row.outfit_id]))
    return by_day


@router.get("/plan")
async def read_plan(
    request: Request, session: Db, person_id: PersonId, start: date, days: Annotated[int, Query(ge=1, le=MAX_DAYS)] = 7
) -> list[DayOut]:
    dates = [start + timedelta(days=n) for n in range(days)]
    conditions = await weather_for(request, session, person_id, dates)
    looks = _looks(session, planned_looks(session, person_id, dates[0], dates[-1]))
    return [
        DayOut(day=key, weather=conditions[key][0], trip=conditions[key][1], looks=looks.get(key, []))
        for key in (d.isoformat() for d in dates)
    ]


@router.post("/plan", status_code=201)
def plan_look(body: PlanIn, session: Db, person_id: PersonId) -> PlannedOut:
    outfit = find_outfit(session, body.outfit_id, person_id)
    row = (
        session.query(PlannedLook)
        .filter(PlannedLook.person_id == person_id, PlannedLook.day == body.day.isoformat(), PlannedLook.outfit_id == outfit.id)
        .first()
    )
    if row is None:
        row = PlannedLook(person_id=person_id, day=body.day.isoformat(), outfit_id=outfit.id)
        session.add(row)
        session.commit()
    return PlannedOut(id=row.id, outfit=outfits_out(session, [outfit])[0])


def _planned_look(session: Session, planned_id: int, person_id: int) -> PlannedLook:
    row = session.get(PlannedLook, planned_id)
    if row is None or row.person_id != person_id:
        raise HTTPException(404, t("That outfit is no longer in your plan."))
    return row


@router.delete("/plan/{planned_id}", status_code=204)
def unplan_look(planned_id: int, session: Db, person_id: PersonId) -> None:
    session.delete(_planned_look(session, planned_id, person_id))
    session.commit()


async def _fill(
    request: Request, session: Session, ai: Any, person_id: int, days: list[date], mood: str, note: str, avoid: list[int]
) -> str | None:
    """Plans one look for each day, without wearing the same things as the days around them."""
    items = clothes_to_choose_from(session, person_id)
    conditions = await weather_for(request, session, person_id, days)
    around = planned_looks(session, person_id, min(days) - timedelta(days=3), max(days) + timedelta(days=3))
    nearby = session.query(Outfit).filter(Outfit.id.in_([r.outfit_id for r in around])).all()
    used = Counter(i for outfit in nearby for i in outfit.item_ids) + Counter(avoid)
    choice = await styling.choose_days(
        ai,
        settings_store.load(),
        items,
        [(d, conditions[d.isoformat()][0]) for d in days],
        mood,
        note,
        styling.taste_of(session, person_id),
        used,
    )
    for day, look in zip(days, choice.looks, strict=True):
        outfit = Outfit(
            person_id=person_id,
            name=look["name"],
            occasion=note,
            mood=mood,
            weather_snapshot=conditions[day.isoformat()][0],
            stylist_reasoning=look["reasoning"],
            item_ids=look["itemIds"],
            kind="plan",
            ai_provider=choice.provider,
            ai_model=choice.model,
        )
        session.add(outfit)
        session.flush()
        session.add(PlannedLook(person_id=person_id, day=day.isoformat(), outfit_id=outfit.id))
    return choice.notice


@router.post("/plan/fill")
async def fill_plan(body: FillIn, request: Request, session: Db, ai: Ai, person_id: PersonId) -> FillOut:
    """Chooses a look for each of these days that has none."""
    taken = {r.day for r in planned_looks(session, person_id, min(body.days), max(body.days))}
    days = sorted({d for d in body.days if d.isoformat() not in taken})
    if not days:
        return FillOut(planned=0)
    notice = await _fill(request, session, ai, person_id, days, body.mood, body.note.strip(), [])
    session.commit()
    return FillOut(planned=len(days), notice=notice)


@router.post("/plan/{planned_id}/another")
async def plan_another(planned_id: int, request: Request, session: Db, ai: Ai, person_id: PersonId) -> FillOut:
    """Swaps a planned look for a different one."""
    row = _planned_look(session, planned_id, person_id)
    outfit = session.get(Outfit, row.outfit_id)
    day, mood = date.fromisoformat(row.day), outfit.mood if outfit else ""
    avoid = [i for i in (outfit.item_ids if outfit else []) for _ in range(2)]
    session.delete(row)
    session.flush()
    notice = await _fill(request, session, ai, person_id, [day], mood, "", avoid)
    session.commit()
    return FillOut(planned=1, notice=notice)


# --- What was worn ------------------------------------------------------------------


class FeltIO(ApiModel):
    """How an outfit was: too cold, comfortable or too warm, and whether they loved it."""

    warmth: Literal["", "cold", "good", "warm"] = ""
    loved: bool = False
    skipped: bool = False  # the question was closed without an answer


class WornOut(ApiModel):
    day: str
    looks: list[OutfitOut]
    items: list[ItemOut]  # worn on their own, without a look
    felt: FeltIO | None  # None until they have been asked


@router.get("/diary")
def read_diary(session: Db, person_id: PersonId, start: date, end: date) -> list[WornOut]:
    rows = (
        session.query(Wear)
        .filter(Wear.person_id == person_id, Wear.day.between(start.isoformat(), end.isoformat()))
        .order_by(Wear.day, Wear.id)
        .all()
    )
    outfits = session.query(Outfit).filter(Outfit.id.in_({r.outfit_id for r in rows if r.outfit_id})).all()
    looks = {o.id: o for o in outfits_out(session, outfits, with_gone=True)}
    items = {i.id: i for i in session.query(ClothingItem).filter(ClothingItem.id.in_({r.item_id for r in rows}))}
    said = session.query(WornDay).filter(WornDay.person_id == person_id, WornDay.day.between(start.isoformat(), end.isoformat()))
    felt = {row.day: FeltIO.model_validate(row) for row in said}
    days: dict[str, WornOut] = {}
    for row in rows:
        entry = days.setdefault(row.day, WornOut(day=row.day, looks=[], items=[], felt=felt.get(row.day)))
        look = looks.get(row.outfit_id) if row.outfit_id else None
        if look is None:
            if row.item_id in items:
                entry.items.append(item_out(items[row.item_id]))
        elif all(o.id != look.id for o in entry.looks):
            entry.looks.append(look)
    return list(days.values())


async def _celsius_on(request: Request, session: Session, person_id: int, day: date) -> float | None:
    """How warm a day was, at home or wherever they were."""
    settings = settings_store.load()
    trips = _trips_between(session, person_id, day, day)
    lat, lon = (trips[0].lat, trips[0].lon) if trips else (settings.weatherLat, settings.weatherLon)
    if lat is None or lon is None:
        return None
    try:
        return daytime_celsius(await weather.on_day(request.app.state.http, lat, lon, settings.tempUnit, day))
    except weather.WeatherError:
        return None


@router.put("/diary/{day}/felt")
async def say_how_it_was(day: date, body: FeltIO, request: Request, session: Db, person_id: PersonId) -> FeltIO:
    """Remembers how a day's outfit was, with the weather that day, so the next outfits suit them better."""
    day = past_or_today(day)
    if session.query(Wear).filter(Wear.person_id == person_id, Wear.day == day.isoformat()).count() == 0:
        raise HTTPException(409, t("Add what you wore that day first."))

    def answer() -> WornDay | None:
        return session.query(WornDay).filter(WornDay.person_id == person_id, WornDay.day == day.isoformat()).first()

    row = answer()
    celsius = row.celsius if row else None
    if body.warmth and celsius is None:
        celsius = await _celsius_on(request, session, person_id, day)
        session.rollback()  # someone may have answered on another device meanwhile
        row = answer()
    if row is None:
        row = WornDay(person_id=person_id, day=day.isoformat())
        session.add(row)
    row.warmth, row.loved, row.skipped, row.celsius = body.warmth, body.loved, body.skipped, celsius
    session.commit()
    return FeltIO.model_validate(row)


# --- Trips -----------------------------------------------------------------------------


class ExtraIn(ApiModel):
    name: str = Field(min_length=1, max_length=60)
    packed: bool = False


class TripIn(ApiModel):
    place: str = Field(min_length=1, max_length=160)
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    start_day: date
    end_day: date
    note: str = Field(default="", max_length=200)
    name: str = Field(default="", max_length=60)

    @model_validator(mode="after")
    def _in_order(self) -> TripIn:
        if self.end_day < self.start_day:
            raise ValueError(t("The trip ends before it starts."))
        if (self.end_day - self.start_day).days >= MAX_TRIP_DAYS:
            raise ValueError(t("Trips can be up to {MAX_TRIP_DAYS} days long.", MAX_TRIP_DAYS=MAX_TRIP_DAYS))
        return self


class TripEdit(TripIn):
    new_outfits: bool = False  # for the days to come, instead of keeping the ones they have


class TripUpdate(ApiModel):
    packed_ids: list[int] | None = Field(default=None, max_length=300)
    pajama_ids: list[int] | None = Field(default=None, max_length=40)
    extras: list[ExtraIn] | None = Field(default=None, max_length=60)


class TripDayOut(ApiModel):
    day: str
    weather: dict[str, Any] | None
    look: OutfitOut | None


class TripOut(ApiModel):
    id: int
    name: str
    place: str
    lat: float
    lon: float
    start_day: str
    end_day: str
    note: str
    days: list[TripDayOut]
    items: list[ItemOut]  # everything the looks need, once each, and then the pajamas
    pajama_ids: list[int]
    packed_ids: list[int]
    extras: list[ExtraIn]
    notice: str | None = None


def _dates(start: date, end: date) -> list[date]:
    return [start + timedelta(days=n) for n in range((end - start).days + 1)]


async def _trip_days(request: Request, trip: Trip) -> list[dict[str, Any]]:
    """The days of a trip, with a real forecast as soon as there is one."""
    if trip.end_day < today().isoformat():
        return trip.days
    try:
        ahead = await weather.coming_days(request.app.state.http, trip.lat, trip.lon, settings_store.load().tempUnit)
    except weather.WeatherError:
        return trip.days
    forecast = {d["day"]: d for d in ahead}
    return [{**entry, "weather": forecast.get(entry["day"], entry["weather"])} for entry in trip.days]


_PAJAMAS = later("Pajamas")  # for people who have none in their closet
_REMINDERS = {*everywhere(_PAJAMAS), "Sleepwear"}  # as earlier versions called it


_FOR_EACH_DAY = ("underwear", "socks")


def _bag(nights: int, conditions: list[dict[str, Any]], has_pajamas: bool) -> dict[str, str]:
    """Things nobody photographs but everybody forgets."""
    days = nights + 1
    names = {
        "underwear": plural(days, "Underwear for {n} day", "Underwear for {n} days"),
        "socks": plural(days, "Socks for {n} day", "Socks for {n} days"),
    }
    if nights:
        if not has_pajamas:
            names["pajamas"] = t(_PAJAMAS)
        names["toiletries"] = t("Toothbrush and toiletries")
    names["charger"] = t("Phone charger")
    if any((d.get("precipitationChance") or 0) >= 40 or d["icon"] in ("rain", "storm") for d in conditions):
        names["umbrella"] = t("Umbrella")
    hot = [d for d in conditions if d["high"] >= (77 if d["tempUnit"] == "F" else 25)]
    if hot:
        names |= {"sunscreen": t("Sunscreen"), "sunglasses": t("Sunglasses")}
    if any(d["low"] <= (36 if d["tempUnit"] == "F" else 2) for d in conditions):
        names["cold"] = t("Hat and gloves")
    return names


def _in_every_language(bag: Callable[[], dict[str, str]]) -> dict[str, str]:
    """What each name in the bag stands for. They're saved in the language of whoever planned the trip."""
    found: dict[str, str] = {}
    for code in IN_ENGLISH:
        with speaking(code):
            found |= {str(name): thing for thing, name in bag().items()}
    return found


def _rebagged(extras: list[dict[str, Any]], before: Callable[[], dict[str, str]], after: Callable[[], dict[str, str]], longer: bool) -> list[dict[str, Any]]:
    """The same list for a trip that changed. What they added, packed or took off themselves stays that way."""
    was, now, could_be = _in_every_language(before), after(), _in_every_language(after)
    kept: list[dict[str, Any]] = []
    for extra in extras:
        thing = was.get(extra["name"])
        if thing in now:
            more = longer and thing in _FOR_EACH_DAY  # so what's in the bag isn't enough
            kept.append({"name": now[thing], "packed": extra["packed"] and not more})
        elif thing is None or extra["packed"]:
            kept.append(extra)
    there = {could_be.get(extra["name"]) for extra in kept}
    new = [thing for thing in now if thing not in was.values() and thing not in there]
    return [*kept, *({"name": now[thing], "packed": False} for thing in new)]


async def _trip_out(request: Request, session: Session, trip: Trip, notice: str | None = None) -> TripOut:
    days = await _trip_days(request, trip)
    outfits = session.query(Outfit).filter(Outfit.id.in_([d["outfitId"] for d in days if d["outfitId"]])).all()
    looks = {o.id: o for o in outfits_out(session, outfits)}
    needed = {i.id: i for look in looks.values() for i in look.items}
    sleeping = {i.id: item_out(i) for i in session.query(ClothingItem).filter(ClothingItem.id.in_(trip.pajama_ids), ClothingItem.gone_on == "")}
    needed = {**sleeping, **needed}
    order = {i.id: n for n, i in enumerate(wear_order(session.query(ClothingItem).filter(ClothingItem.id.in_(needed)).all()))}
    return TripOut(
        id=trip.id,
        name=trip.name,
        place=trip.place,
        lat=trip.lat,
        lon=trip.lon,
        start_day=trip.start_day,
        end_day=trip.end_day,
        note=trip.note,
        days=[TripDayOut(day=d["day"], weather=d["weather"], look=looks.get(d["outfitId"])) for d in days],
        items=sorted(needed.values(), key=lambda i: order[i.id]),
        pajama_ids=[i for i in trip.pajama_ids if i in sleeping],
        packed_ids=[i for i in trip.packed_ids if i in needed],
        extras=[ExtraIn(**e) for e in trip.extras],
        notice=notice,
    )


async def _pack(
    request: Request, session: Session, ai: Any, trip: Trip, days: list[tuple[date, dict[str, Any] | None]], used: Counter[int], light: bool
) -> tuple[list[Outfit], str | None]:
    items = clothes_to_choose_from(session, trip.person_id)
    choice = await styling.choose_days(
        ai, settings_store.load(), items, days, "", f"A trip to {trip.place}. {trip.note}".strip(), styling.taste_of(session, trip.person_id), used, light
    )
    outfits = [
        Outfit(
            person_id=trip.person_id,
            name=look["name"],
            occasion=trip.place[:200],
            weather_snapshot=conditions,
            stylist_reasoning=look["reasoning"],
            item_ids=look["itemIds"],
            kind="trip",
            ai_provider=choice.provider,
            ai_model=choice.model,
        )
        for look, (_, conditions) in zip(choice.looks, days, strict=True)
    ]
    session.add_all(outfits)
    session.flush()
    session.add_all(
        PlannedLook(person_id=trip.person_id, day=day.isoformat(), outfit_id=outfit.id) for outfit, (day, _) in zip(outfits, days, strict=True)
    )
    return outfits, choice.notice


@router.get("/trips")
async def list_trips(request: Request, session: Db, person_id: PersonId) -> list[TripOut]:
    """Trips that aren't over yet come first, then the past ones."""
    rows = session.query(Trip).filter(Trip.person_id == person_id).order_by(Trip.start_day).all()
    now = today().isoformat()
    ordered = [t for t in rows if t.end_day >= now] + [t for t in reversed(rows) if t.end_day < now]
    return [await _trip_out(request, session, trip) for trip in ordered]


@router.post("/trips", status_code=201)
async def add_trip(body: TripIn, request: Request, session: Db, ai: Ai, person_id: PersonId) -> TripOut:
    clothes_to_choose_from(session, person_id)  # say so before looking anything up
    unit = settings_store.load().tempUnit
    try:
        found = await weather.for_dates(request.app.state.http, body.lat, body.lon, unit, body.start_day, body.end_day)
    except weather.WeatherError:
        found = []
    by_day = {d["day"]: d for d in found}
    nights = (body.end_day - body.start_day).days
    to_sleep_in = pajamas.to_pack(styling.available(session, person_id), nights, found)
    trip = Trip(
        person_id=person_id,
        name=body.name.strip(),
        place=body.place,
        lat=body.lat,
        lon=body.lon,
        start_day=body.start_day.isoformat(),
        end_day=body.end_day.isoformat(),
        note=body.note.strip(),
        extras=[{"name": name, "packed": False} for name in _bag(nights, found, bool(to_sleep_in)).values()],
        pajama_ids=to_sleep_in,
        packed_ids=[],
    )
    days = [(d, by_day.get(d.isoformat())) for d in _dates(body.start_day, body.end_day)]
    outfits, notice = await _pack(request, session, ai, trip, days, Counter(), light=True)
    trip.days = [
        {"day": day.isoformat(), "outfitId": outfit.id, "weather": conditions}
        for (day, conditions), outfit in zip(days, outfits, strict=True)
    ]
    session.add(trip)
    session.commit()
    return await _trip_out(request, session, trip, notice)


def _trip(session: Session, trip_id: int, person_id: int) -> Trip:
    trip = session.get(Trip, trip_id)
    if trip is None or trip.person_id != person_id:
        raise HTTPException(404, t("That trip no longer exists."))
    return trip


def _drop_planned(session: Session, trip: Trip, outfit_ids: list[int]) -> None:
    mine = session.query(PlannedLook).filter(PlannedLook.person_id == trip.person_id)
    mine.filter(PlannedLook.outfit_id.in_(outfit_ids)).delete()


def _moved(trip: Trip, start: date, end: date) -> int:
    """How many days the outfits move along: with the whole trip, but not when it only gets longer or shorter."""
    first, last = date.fromisoformat(trip.start_day), date.fromisoformat(trip.end_day)
    same_length = end - start == last - first
    apart = start > last or end < first
    return (start - first).days if same_length or apart else 0


def _more_pajamas(session: Session, trip: Trip, nights: int, conditions: list[dict[str, Any]]) -> list[int]:
    """What they sleep in stays. A longer trip can need more."""
    before = len(trip.days) - 1
    if nights == 0 or nights <= before:
        return trip.pajama_ids if nights else []
    if before and not trip.pajama_ids:
        return []  # they have none, or didn't want any
    closet = styling.available(session, trip.person_id)
    enough = len(pajamas.to_pack(closet, before, conditions))
    more = pajamas.to_pack(closet, nights, conditions)[enough:]
    return [*trip.pajama_ids, *(i for i in more if i not in trip.pajama_ids)]


@router.put("/trips/{trip_id}")
async def edit_trip(trip_id: int, body: TripEdit, request: Request, session: Db, ai: Ai, person_id: PersonId) -> TripOut:
    """Changes the details. Outfits and what is packed stay, except on days that are no longer part of the trip."""
    trip = _trip(session, trip_id, person_id)
    now, nights = today().isoformat(), (body.end_day - body.start_day).days
    same_place = (trip.lat, trip.lon) == (body.lat, body.lon)
    same_days = (trip.start_day, trip.end_day) == (body.start_day.isoformat(), body.end_day.isoformat())
    new_weather = not (same_place and same_days)
    listed_before = (await _trip_out(request, session, trip)).items

    found: dict[str, dict[str, Any]] = {}
    if new_weather:
        try:
            days = await weather.for_dates(request.app.state.http, body.lat, body.lon, settings_store.load().tempUnit, body.start_day, body.end_day)
            found = {d["day"]: d for d in days}
        except weather.WeatherError:
            pass

    move = _moved(trip, body.start_day, body.end_day)
    had = {(date.fromisoformat(d["day"]) + timedelta(days=move)).isoformat(): d for d in trip.days}
    known = {d["day"]: d["weather"] for d in trip.days} if same_place else {}
    entries: list[dict[str, Any]] = []
    for key in (d.isoformat() for d in _dates(body.start_day, body.end_day)):
        conditions = known.get(key) if key in known and (key < now or key not in found) else found.get(key)
        outfit_id = had[key]["outfitId"] if key in had else None
        entries.append({"day": key, "outfitId": outfit_id, "weather": conditions})
    # Today's outfit may be on already.
    empty = [e for e in entries if e["day"] >= now and (e["outfitId"] is None or (body.new_outfits and e["day"] > now))]

    notice = None
    if empty:
        kept = [e["outfitId"] for e in entries if e not in empty]
        used = Counter(i for o in session.query(Outfit).filter(Outfit.id.in_(kept)) for i in o.item_ids) + Counter(set(trip.packed_ids))
        plan = Trip(person_id=person_id, place=body.place, note=body.note.strip())  # nothing is saved until the outfits are there
        outfits, notice = await _pack(request, session, ai, plan, [(date.fromisoformat(e["day"]), e["weather"]) for e in empty], used, light=True)
        for entry, outfit in zip(empty, outfits, strict=True):
            entry["outfitId"] = outfit.id
    session.refresh(trip)  # someone may have packed something meanwhile

    staying = {e["outfitId"] for e in entries}
    _drop_planned(session, trip, [d["outfitId"] for d in trip.days if d["outfitId"] not in staying])
    if new_weather:
        fresh = {e["outfitId"] for e in empty}
        for entry in entries:
            if entry["outfitId"] not in fresh and entry["day"] >= now:
                _dress_for(session, trip, entry, had[entry["day"]]["day"], body.place, same_place)
        old = [d["weather"] for d in trip.days if d["weather"]]
        new = [e["weather"] for e in entries if e["weather"]] or old
        before, slept = len(trip.days) - 1, bool(trip.pajama_ids)
        trip.pajama_ids = _more_pajamas(session, trip, nights, new)
        trip.extras = _rebagged(
            trip.extras, lambda: _bag(before, old, slept), lambda: _bag(nights, new, bool(trip.pajama_ids)), longer=nights > before
        )
    trip.days = entries
    trip.name, trip.note = body.name.strip(), body.note.strip()
    trip.place, trip.lat, trip.lon = body.place, body.lat, body.lon
    trip.start_day, trip.end_day = body.start_day.isoformat(), body.end_day.isoformat()
    session.commit()

    answer = await _trip_out(request, session, trip)
    needed = {i.id for i in answer.items}
    spare = [garment(i.sub_category or i.category, i.primary_color) for i in listed_before if i.id in trip.packed_ids and i.id not in needed]
    if spare:
        spare_notice = t("These are packed, but your outfits no longer need them: {items}. You can take them out of your bag.", items=listed(spare))
    answer.notice = together(notice, spare_notice if spare else None)
    return answer


def _dress_for(session: Session, trip: Trip, entry: dict[str, Any], old_day: str, place: str, same_place: bool) -> None:
    """Keeps an outfit for a day that has moved, or a trip that goes somewhere else."""
    if same_place and entry["day"] == old_day:
        return
    outfit = session.get(Outfit, entry["outfitId"])
    if outfit is not None:
        outfit.occasion, outfit.weather_snapshot, outfit.stylist_reasoning = place[:200], entry["weather"], ""  # it was about other weather
    planned = session.query(PlannedLook).filter(PlannedLook.person_id == trip.person_id, PlannedLook.outfit_id == entry["outfitId"])
    row = planned.filter(PlannedLook.day == old_day).first()
    if row is None or entry["day"] == old_day:
        return
    if planned.filter(PlannedLook.day == entry["day"]).count():
        session.delete(row)
    else:
        row.day = entry["day"]


@router.patch("/trips/{trip_id}")
async def update_trip(trip_id: int, body: TripUpdate, request: Request, session: Db, person_id: PersonId) -> TripOut:
    trip = _trip(session, trip_id, person_id)
    if body.packed_ids is not None:
        trip.packed_ids = sorted(set(body.packed_ids))
    if body.extras is not None:
        trip.extras = [e.model_dump() for e in body.extras]
    if body.pajama_ids is not None:
        mine = session.query(ClothingItem.id).filter(
            ClothingItem.person_id == person_id, ClothingItem.category == pajamas.PAJAMAS, ClothingItem.id.in_(body.pajama_ids), ClothingItem.gone_on == "",
        )
        trip.pajama_ids = [row.id for row in mine.order_by(ClothingItem.id)]
        others = [e for e in trip.extras if e["name"] not in _REMINDERS]
        trip.extras = others if trip.pajama_ids else [{"name": t(_PAJAMAS), "packed": False}, *others]
    session.commit()
    return await _trip_out(request, session, trip)


@router.post("/trips/{trip_id}/days/{day}/another")
async def repack_day(trip_id: int, day: date, request: Request, session: Db, ai: Ai, person_id: PersonId) -> TripOut:
    """A different look for one day, out of what is already in the bag where possible."""
    trip = _trip(session, trip_id, person_id)
    entry = next((d for d in trip.days if d["day"] == day.isoformat()), None)
    if entry is None:
        raise HTTPException(404, t("That day isn't part of the trip."))
    others = [d["outfitId"] for d in trip.days if d is not entry]
    used = Counter(i for o in session.query(Outfit).filter(Outfit.id.in_(others)) for i in o.item_ids)
    old = session.get(Outfit, entry["outfitId"])
    for item_id in old.item_ids if old else []:
        used[item_id] += 4  # enough to count as worn out
    conditions = next(d["weather"] for d in await _trip_days(request, trip) if d["day"] == entry["day"])
    outfits, notice = await _pack(request, session, ai, trip, [(day, conditions)], used, light=True)
    _drop_planned(session, trip, [entry["outfitId"]])
    trip.days = [{**d, "outfitId": outfits[0].id} if d is entry else d for d in trip.days]
    session.commit()
    return await _trip_out(request, session, trip, notice)


@router.delete("/trips/{trip_id}", status_code=204)
def delete_trip(trip_id: int, session: Db, person_id: PersonId) -> None:
    trip = _trip(session, trip_id, person_id)
    _drop_planned(session, trip, [d["outfitId"] for d in trip.days])
    session.delete(trip)
    session.commit()
