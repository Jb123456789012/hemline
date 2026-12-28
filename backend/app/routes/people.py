"""The shared password and the people who each have their own wardrobe."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import Field, field_validator
from sqlalchemy.orm import Session

from ..language import IN_ENGLISH, later, t
from ..words import several
from .. import access, drafts
from ..ai.lookbook import ROUNDS, Answer, Page, Pick, Who, has_more, learn, next_round, shown_to
from ..fit import PARTS, body_of, shoe_length
from ..models import ClothingItem, Outfit, Person, PlannedLook, Trip, UserAvatar, Wear, WornDay, utcnow
from ..schemas import ApiModel
from .common import Db, PersonId, find_person

router = APIRouter(prefix="/api", tags=["people"])


class PickIO(ApiModel):
    """One comparison of two outfits, by the names of their pictures."""

    a: str = Field(max_length=8)
    b: str = Field(max_length=8)
    choice: Answer


class TasteIO(ApiModel):
    """What the stylist should know about someone: outfits they picked, and anything in their own words."""

    who: Who = ""  # whose clothes to show
    picks: list[PickIO] = Field(default_factory=list, max_length=80)
    styles: list[str] = Field(default_factory=list, max_length=12)
    notes: str = Field(default="", max_length=400)
    runs: Literal["cold", "hot", ""] = ""

    @field_validator("styles")
    @classmethod
    def _short(cls, value: list[str]) -> list[str]:
        return list(dict.fromkeys(style.strip()[:30] for style in value if style.strip()))


class LookOut(ApiModel):
    id: str
    picture: str
    alt: str


class LeanOut(ApiModel):
    name: str
    share: float


class StyleOut(ApiModel):
    """What someone's picks say about them."""

    line: str
    leans: list[LeanOut]
    colors: list[str]
    often: list[str]
    rarely: list[str]
    warmth: str
    favorites: list[LookOut]
    more: bool  # whether there are outfits left to compare


class PersonOut(ApiModel):
    id: int
    name: str
    set_up: bool  # False until they have been through the welcome screens
    guided: bool  # True once they are done with the first steps on Today
    language: str  # such as "es", or "" for the language of each device
    taste: TasteIO
    style: StyleOut | None  # None until they have picked outfits


class SessionOut(ApiModel):
    signed_in: bool
    has_password: bool
    people: list[PersonOut] = []
    person: PersonOut | None = None


class PasswordIn(ApiModel):
    password: str = Field(max_length=200)


class PasswordChange(ApiModel):
    current: str = Field(default="", max_length=200)
    new: str | None = Field(default=None, max_length=200)  # None removes the password


class PersonIn(ApiModel):
    name: str = Field(max_length=40)

    @field_validator("name")
    @classmethod
    def _not_empty(cls, value: str) -> str:
        if not value.strip():
            raise ValueError(t("Enter a name."))
        return value.strip()


class PersonUpdate(ApiModel):
    name: str | None = Field(default=None, max_length=40)
    set_up: bool | None = None
    guided: bool | None = None
    language: str | None = None
    taste: TasteIO | None = None

    @field_validator("language")
    @classmethod
    def _spoken(cls, value: str | None) -> str | None:
        if value and value not in IN_ENGLISH:
            raise ValueError(t("Hemline doesn't speak that language yet."))
        return value

    @field_validator("name")
    @classmethod
    def _not_empty(cls, value: str | None) -> str | None:
        return PersonIn(name=value).name if value is not None else None


def _remember(response: Response, name: str, value: str) -> None:
    response.set_cookie(name, value, max_age=access.COOKIE_AGE, httponly=True, samesite="lax")


def _everyone(session: Session) -> list[Person]:
    return session.query(Person).order_by(Person.id).all()


def _look(page: Page) -> LookOut:
    return LookOut(id=page.id, picture=f"/looks/{page.id}.webp", alt=page.alt)


def _style(taste: TasteIO) -> StyleOut | None:
    learned = learn([Pick(p.a, p.b, p.choice) for p in taste.picks])
    if learned is None:
        return None
    return StyleOut(
        line=learned.line(),
        leans=[LeanOut(name=name, share=share) for name, share in learned.leans],
        colors=list(learned.liked_colors),
        often=[several(kind) for kind in learned.often],
        rarely=[several(kind) for kind in learned.rarely],
        warmth=t("You {habit}", habit=learned.warmth_line()) if learned.warmth_line() else "",
        favorites=[_look(shown_to(taste.who, key)) for key in learned.favorites],
        more=has_more(taste.who, [Pick(p.a, p.b, p.choice) for p in taste.picks]),
    )


def _out(person: Person) -> PersonOut:
    taste = TasteIO(**person.taste)
    return PersonOut(id=person.id, name=person.name, set_up=person.set_up, guided=person.guided, language=person.language, taste=taste, style=_style(taste))


def _check(password: str) -> None:
    try:
        right = access.check(password)
    except access.TooManyTries as exc:
        raise HTTPException(429, str(exc)) from exc
    if not right:
        raise HTTPException(403, t("That password isn't right."))


def _session(request: Request, session: Session, signed_in: bool) -> SessionOut:
    if not signed_in:
        return SessionOut(signed_in=False, has_password=True)
    person = find_person(request, session)
    return SessionOut(
        signed_in=True,
        has_password=access.has_password(),
        people=[_out(p) for p in _everyone(session)],
        person=_out(person) if person else None,
    )


@router.get("/session")
def read_session(request: Request, session: Db) -> SessionOut:
    return _session(request, session, access.is_signed_in(request.cookies.get(access.SESSION_COOKIE)))


@router.post("/session")
def sign_in(body: PasswordIn, request: Request, response: Response, session: Db) -> SessionOut:
    _check(body.password)
    if access.has_password():
        _remember(response, access.SESSION_COOKIE, access.token())
    return _session(request, session, True)


@router.delete("/session", status_code=204)
def sign_out(response: Response) -> None:
    response.delete_cookie(access.SESSION_COOKIE)
    response.delete_cookie(access.PERSON_COOKIE)


@router.put("/password")
def change_password(body: PasswordChange, request: Request, response: Response, session: Db) -> SessionOut:
    if access.has_password():
        _check(body.current)
    if body.new is not None and len(body.new) < 4:
        raise HTTPException(422, t("Use at least 4 characters."))
    access.set_password(body.new)
    if body.new is None:
        response.delete_cookie(access.SESSION_COOKIE)
    else:
        _remember(response, access.SESSION_COOKIE, access.token())
    return _session(request, session, True)


def _person(session: Session, person_id: int) -> Person:
    person = session.get(Person, person_id)
    if person is None:
        raise HTTPException(404, t("That person is no longer in the app."))
    return person


@router.post("/people", status_code=201)
def add_person(body: PersonIn, request: Request, response: Response, session: Db) -> PersonOut:
    if any(p.name.casefold() == body.name.casefold() for p in _everyone(session)):
        raise HTTPException(409, t("{name} already has a closet.", name=body.name))
    current = find_person(request, session)
    if current:  # with one person nobody had to choose, so remember it before there are two
        _remember(response, access.PERSON_COOKIE, str(current.id))
    person = Person(name=body.name)
    session.add(person)
    session.commit()
    return _out(person)


@router.post("/people/{person_id}/choose")
def choose_person(person_id: int, response: Response, session: Db) -> PersonOut:
    person = _person(session, person_id)
    _remember(response, access.PERSON_COOKIE, str(person.id))
    return _out(person)


@router.patch("/people/{person_id}")
def update_person(person_id: int, body: PersonUpdate, session: Db) -> PersonOut:
    person = _person(session, person_id)
    if body.name is not None:
        if any(p.id != person_id and p.name.casefold() == body.name.casefold() for p in _everyone(session)):
            raise HTTPException(409, t("{name} already has a closet.", name=body.name))
        person.name = body.name
    if body.set_up is not None:
        person.set_up = body.set_up
    if body.guided is not None:
        person.guided = body.guided
    if body.language is not None:
        person.language = body.language
    if body.taste is not None:
        person.taste = body.taste.model_dump()
    session.commit()
    return _out(person)


# --- Measurements. Only for the person themselves, so not part of the session, which lists everyone. ---


class FitIO(ApiModel):
    """Someone's measurements as they are now, in inches whatever they typed them in, and what to leave out."""

    unit: Literal["in", "cm"] = "in"
    sizes: Who = ""  # whose size charts to go by
    chest: float | None = None
    waist: float | None = None
    hips: float | None = None
    inseam: float | None = None
    shoe: str = Field(default="", max_length=20)
    leave_out: Literal["none", "sure", "doubtful"] = "sure"


_CHECK = {
    "chest": later("Check the chest. It doesn't look right in {unit}."),
    "waist": later("Check the waist. It doesn't look right in {unit}."),
    "hips": later("Check the hips. It doesn't look right in {unit}."),
    "inseam": later("Check the inseam. It doesn't look right in {unit}."),
}
_POSSIBLE = {"chest": (20, 80), "waist": (15, 80), "hips": (20, 85), "inseam": (15, 45)}


@router.get("/fit")
def read_fit(session: Db, person_id: PersonId) -> FitIO:
    person = _person(session, person_id)
    return FitIO(**{**person.fit, "sizes": body_of(person).sizes})


@router.put("/fit")
def change_fit(body: FitIO, session: Db, person_id: PersonId) -> FitIO:
    for part in PARTS:
        value, (low, high) = getattr(body, part), _POSSIBLE[part]
        if value is not None and not low <= value <= high:
            raise HTTPException(422, t(_CHECK[part], unit=t("centimeters") if body.unit == "cm" else t("inches")))
    body.shoe = body.shoe.strip()
    if body.shoe and shoe_length(body.shoe, True) is None:
        raise HTTPException(422, t("Enter a shoe size such as 10, UK 9 or EU 43."))
    person = _person(session, person_id)
    person.fit = {**body.model_dump(), "since": utcnow().isoformat()}
    session.commit()
    return read_fit(session, person_id)


class RoundIn(ApiModel):
    who: Who
    picks: list[PickIO] = Field(default_factory=list, max_length=80)
    rounds: int = Field(default=ROUNDS, ge=1, le=40)
    seed: int = 0


class RoundOut(ApiModel):
    """Two outfits to compare, or what the picks say once there is nothing left to ask."""

    looks: list[LookOut]
    celsius: int | None = None  # set when the question is about the weather
    ahead: list[str] = []  # pictures that the next round could show
    style: StyleOut | None = None


@router.post("/style/round")
def style_round(body: RoundIn) -> RoundOut:
    """The next two outfits to compare. The picks so far come along, so going back is just leaving one out."""
    picks = [Pick(p.a, p.b, p.choice) for p in body.picks]
    now = next_round(body.who, picks, body.rounds, body.seed)
    if now is None:
        return RoundOut(looks=[], style=_style(TasteIO(who=body.who, picks=body.picks)))
    ahead: dict[str, None] = {}
    for choice in ("a", "b", "both", "neither"):
        then = next_round(body.who, [*picks, Pick(now.a.id, now.b.id, choice)], body.rounds, body.seed)
        if then:
            ahead |= dict.fromkeys((_look(then.a).picture, _look(then.b).picture))
    return RoundOut(looks=[_look(now.a), _look(now.b)], celsius=now.celsius, ahead=list(ahead))


@router.delete("/people/{person_id}", status_code=204)
def remove_person(person_id: int, session: Db, current: PersonId) -> None:
    person = _person(session, person_id)
    if person_id == current:
        raise HTTPException(409, t("Switch to someone else first."))
    if any(session.query(kind).filter(kind.person_id == person_id).count() for kind in (ClothingItem, UserAvatar)):
        raise HTTPException(409, t("{name} still has clothes or photos here. Delete those first.", name=person.name))
    for kind in (Outfit, PlannedLook, Trip, Wear, WornDay):
        session.query(kind).filter(kind.person_id == person_id).delete()
    session.delete(person)
    session.commit()
    for draft in drafts.list_all(person_id):
        drafts.discard(draft.id)
