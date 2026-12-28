from __future__ import annotations

from collections import Counter
from datetime import date
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import Field
from sqlalchemy.orm import Session

from .. import config, language, settings_store, styling, weather, words
from ..ai.rules import Stylist, review
from ..fit import body_of
from ..language import t
from ..models import ClothingItem, Outfit, Person, PlannedLook, UserAvatar
from ..pajamas import PAJAMAS
from ..schemas import ApiModel, GenerateRequest, GenerateResponse, OutfitCreate, OutfitOut, OutfitUpdate
from ..serializers import outfits_out
from ..tryon import describe
from ..wardrobe import mark_worn, today, unmark_worn, wear_order
from .common import Ai, Db, PersonId, TryOn, past_or_today

router = APIRouter(prefix="/api", tags=["stylist"])


async def weather_now(request: Request) -> dict[str, Any] | None:
    settings = settings_store.load()
    if settings.weatherLat is None or settings.weatherLon is None:
        return None
    return await weather.current(
        request.app.state.http,
        settings.weatherLat,
        settings.weatherLon,
        settings.weatherLocationName,
        settings.tempUnit,
    )


async def _weather_if_known(request: Request) -> dict[str, Any] | None:
    """Styling still works without a forecast."""
    try:
        return await weather_now(request)
    except weather.WeatherError:
        return None


@router.get("/weather")
async def read_weather(request: Request) -> dict[str, Any] | None:
    try:
        return await weather_now(request)
    except weather.WeatherError as exc:
        raise HTTPException(502, str(exc)) from exc


def clothes_to_choose_from(session: Session, person_id: int) -> list[ClothingItem]:
    items = styling.wearable(session, person_id)
    problem = styling.missing(items, session.query(ClothingItem).filter(ClothingItem.person_id == person_id, ClothingItem.gone_on == "").all())
    if problem:
        raise HTTPException(409, problem)
    return items


def owned_items(session: Session, person_id: int, item_ids: list[int]) -> list[ClothingItem]:
    mine = session.query(ClothingItem).filter(ClothingItem.person_id == person_id, ClothingItem.gone_on == "")
    rows = mine.filter(ClothingItem.id.in_(item_ids)).all()
    if len(rows) != len(set(item_ids)):
        raise HTTPException(404, t("One of those items is no longer in your closet."))
    return wear_order(rows)


@router.post("/outfits/generate")
async def generate(
    body: GenerateRequest, request: Request, session: Db, ai: Ai, person_id: PersonId
) -> GenerateResponse:
    items = clothes_to_choose_from(session, person_id)
    chosen = None
    if body.around_item_id is not None:
        chosen = session.get(ClothingItem, body.around_item_id)
        if chosen is None or chosen.person_id != person_id or chosen.gone_on:
            raise HTTPException(404, t("That item is no longer in your closet."))
        if chosen.category == PAJAMAS:
            raise HTTPException(409, t("Pajamas aren't used in outfits. If you wear this during the day, change what it is under Edit details."))
        # Asking for it by name means it's going to be clean in time.
        items = [*(i for i in items if i.id != chosen.id), chosen]
    snapshot = await _weather_if_known(request)
    note = body.note.strip()
    taste = styling.taste_of(session, person_id)
    choice = await styling.choose(ai, settings_store.load(), items, snapshot, body.mood, note, taste, chosen)
    if not choice.looks:
        raise HTTPException(409, t("You don't have anything to wear with that yet."))
    outfits = [
        Outfit(
            person_id=person_id,
            name=entry["name"],
            occasion=note,
            mood=body.mood,
            weather_snapshot=snapshot,
            stylist_reasoning=entry["reasoning"],
            item_ids=entry["itemIds"],
            ai_provider=choice.provider,
            ai_model=choice.model,
        )
        for entry in choice.looks
    ]
    session.add_all(outfits)
    session.commit()
    return GenerateResponse(
        outfits=outfits_out(session, outfits),
        provider=choice.provider,
        model=choice.model,
        latency_ms=choice.latency_ms,
        notice=choice.notice,
    )


@router.get("/outfits")
def list_outfits(session: Db, person_id: PersonId, favorites: bool = False, limit: int = 3) -> list[OutfitOut]:
    query = session.query(Outfit).filter(Outfit.person_id == person_id)
    query = query.filter(Outfit.is_favorite) if favorites else query.filter(Outfit.kind == "picks")
    rows = query.order_by(Outfit.id.desc()).limit(min(max(limit, 1), 200)).all()
    if not favorites:
        # Only the latest set, in the order the stylist gave it.
        rows = sorted((r for r in rows if rows[0].created_at.timestamp() - r.created_at.timestamp() < 1), key=lambda r: r.id)
    shown = outfits_out(session, [r for r in rows if not r.is_rejected])
    since = body_of(session.get(Person, person_id)).since
    if not favorites and since:
        # Picked before their measurements changed, so these may have clothes in them that no longer fit.
        shown = [o for o in shown if o.created_at > since or not any(i.left_out for i in o.items)]
    return shown


def find_outfit(session: Session, outfit_id: int, person_id: int) -> Outfit:
    outfit = session.get(Outfit, outfit_id)
    if outfit is None or outfit.person_id != person_id:
        raise HTTPException(404, t("That outfit no longer exists."))
    return outfit


# --- Looks put together by hand -----------------------------------------------------


def _name(items: list[ClothingItem]) -> str:
    core = [i for i in items if i.category in ("top", "bottom")] or items
    colors = list(dict.fromkeys(i.primary_color.lower() for i in core if i.primary_color))[:2]
    if language.names():
        name = str(words.listed([words.color_word(color) for color in colors]))
        return name[:1].upper() + name[1:] or t("My outfit")
    return " and ".join(color.title() for color in colors) or t("My outfit")


@router.post("/outfits", status_code=201)
def create_outfit(body: OutfitCreate, session: Db, person_id: PersonId) -> OutfitOut:
    items = owned_items(session, person_id, body.item_ids)
    outfit = Outfit(
        person_id=person_id,
        name=body.name.strip() or _name(items),
        item_ids=[i.id for i in items],
        is_favorite=True,
        kind="own",
    )
    session.add(outfit)
    session.commit()
    return outfits_out(session, [outfit])[0]


class SuggestRequest(ApiModel):
    locked_ids: list[int] = Field(default_factory=list, max_length=8)
    current_ids: list[int] = Field(default_factory=list, max_length=8)


@router.post("/outfits/suggest")
async def suggest(body: SuggestRequest, request: Request, session: Db, person_id: PersonId) -> list[int]:
    """Another combination that works, at once and without AI. Locked pieces stay."""
    locked = owned_items(session, person_id, body.locked_ids)
    items = styling.wearable(session, person_id)
    items += [i for i in locked if i not in items]
    taste = styling.taste_of(session, person_id)
    stylist = Stylist(await _weather_if_known(request), "", "", taste)
    looks = stylist.looks(items, 1, locked, used=Counter(body.current_ids))
    if not looks:
        raise HTTPException(409, t("You don't have anything else to go with these yet."))
    return looks[0].ids


class ReviewRequest(ApiModel):
    item_ids: list[int] = Field(min_length=1, max_length=8)


class ReviewOut(ApiModel):
    verdict: str  # great, good, mixed or unfinished
    lines: list[str]
    name: str


@router.post("/outfits/review")
async def review_outfit(body: ReviewRequest, request: Request, session: Db, person_id: PersonId) -> ReviewOut:
    items = owned_items(session, person_id, body.item_ids)
    opinion = review(items, await _weather_if_known(request), styling.taste_of(session, person_id))
    return ReviewOut(name=_name(items), **opinion)


# --- Any look --------------------------------------------------------------------------


@router.get("/outfits/{outfit_id}")
def read_outfit(outfit_id: int, session: Db, person_id: PersonId) -> OutfitOut:
    return outfits_out(session, [find_outfit(session, outfit_id, person_id)])[0]


@router.patch("/outfits/{outfit_id}")
async def update_outfit(
    outfit_id: int, body: OutfitUpdate, session: Db, tryon: TryOn, person_id: PersonId
) -> OutfitOut:
    outfit = find_outfit(session, outfit_id, person_id)
    stale = None
    if body.name is not None:
        outfit.name = body.name.strip() or outfit.name
    if body.item_ids is not None:
        ids = [i.id for i in owned_items(session, person_id, body.item_ids)]
        if set(ids) != set(outfit.item_ids):
            # What was said and drawn was about the other clothes.
            for job in tryon.running():
                if job.outfit_id == outfit.id:
                    tryon.cancel(job)
            stale, outfit.try_on_render_path = outfit.try_on_render_path, None
            outfit.item_ids, outfit.stylist_reasoning = ids, ""
    if body.is_favorite is not None:
        outfit.is_favorite = body.is_favorite
    if body.is_rejected is not None:
        outfit.is_rejected = body.is_rejected
        if body.is_rejected:
            outfit.is_favorite = False
            ahead = session.query(PlannedLook).filter(PlannedLook.outfit_id == outfit.id)
            ahead.filter(PlannedLook.day >= today().isoformat()).delete()
    session.commit()
    if stale:
        (config.STORAGE_DIR / stale).unlink(missing_ok=True)
    return outfits_out(session, [outfit])[0]


@router.post("/outfits/{outfit_id}/wear")
def wear_outfit(outfit_id: int, session: Db, person_id: PersonId, day: date | None = None) -> OutfitOut:
    outfit = find_outfit(session, outfit_id, person_id)
    for item in session.query(ClothingItem).filter(ClothingItem.id.in_(outfit.item_ids), ClothingItem.gone_on == ""):
        mark_worn(session, item, past_or_today(day), outfit.id)
    session.commit()
    return outfits_out(session, [outfit])[0]


@router.delete("/outfits/{outfit_id}/wear")
def unwear_outfit(outfit_id: int, session: Db, person_id: PersonId, day: date | None = None) -> OutfitOut:
    outfit = find_outfit(session, outfit_id, person_id)
    for item in session.query(ClothingItem).filter(ClothingItem.id.in_(outfit.item_ids)):
        unmark_worn(session, item, past_or_today(day))
    session.commit()
    return outfits_out(session, [outfit])[0]


class TryOnRequest(ApiModel):
    avatar_id: int | None = Field(default=None, description="Defaults to the default reference photo")


@router.post("/outfits/{outfit_id}/tryon", status_code=202)
async def start_tryon(
    outfit_id: int, body: TryOnRequest, session: Db, tryon: TryOn, person_id: PersonId
) -> dict[str, Any]:
    outfit = find_outfit(session, outfit_id, person_id)
    rows = {i.id: i for i in session.query(ClothingItem).filter(ClothingItem.id.in_(outfit.item_ids), ClothingItem.gone_on == "")}
    garments = [describe(rows[i]) for i in outfit.item_ids if i in rows]
    if not garments:
        raise HTTPException(409, t("Every item in this outfit has been deleted."))
    photos = session.query(UserAvatar).filter(UserAvatar.person_id == person_id)
    if body.avatar_id is not None:
        avatar = photos.filter(UserAvatar.id == body.avatar_id).first()
    else:
        avatar = photos.order_by(UserAvatar.is_default.desc(), UserAvatar.id.desc()).first()
    settings = settings_store.load()
    if avatar is None and settings.vtonMode != "mock":
        raise HTTPException(409, t("Add a full-body photo of yourself first."))
    path = config.STORAGE_DIR / avatar.image_path if avatar else None
    return tryon.start(settings, outfit.id, garments, path).public()


@router.get("/tryon")
def running_tryons(session: Db, tryon: TryOn, person_id: PersonId) -> list[dict[str, Any]]:
    """Previews still being made, so the app can show them again after a reload."""
    jobs = {job.outfit_id: job for job in tryon.running()}
    mine = session.query(Outfit.id).filter(Outfit.person_id == person_id, Outfit.id.in_(jobs))
    return [jobs[outfit_id].public() for (outfit_id,) in mine]


@router.get("/tryon/{job_id}")
def tryon_status(job_id: str, tryon: TryOn) -> dict[str, Any]:
    job = tryon.get(job_id)
    if job is None:
        raise HTTPException(404, t("That preview is no longer running. Start it again."))
    return job.public()


@router.delete("/tryon/{job_id}", status_code=204)
async def cancel_tryon(job_id: str, tryon: TryOn) -> None:
    job = tryon.get(job_id)
    if job:
        tryon.cancel(job)
