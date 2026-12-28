from __future__ import annotations

from datetime import date, timedelta
from typing import Annotated

from fastapi import Depends, HTTPException, Request, UploadFile
from sqlalchemy.orm import Session

from ..language import t
from .. import access, config
from ..ai.router import AiRouter
from ..db import get_session
from ..comfy_setup import ComfySetup
from ..flatten import FlattenQueue
from ..models import Person
from ..tryon import TryOnManager
from ..wardrobe import today

Db = Annotated[Session, Depends(get_session)]


def find_person(request: Request, session: Session) -> Person | None:
    """Whose wardrobe this device shows. None when there are several people and nobody is chosen yet."""
    chosen = request.cookies.get(access.PERSON_COOKIE, "")
    person = session.get(Person, int(chosen)) if chosen.isascii() and chosen.isdigit() and len(chosen) < 10 else None
    if person is None:
        people = session.query(Person).limit(2).all()
        person = people[0] if len(people) == 1 else None
    return person


def get_person_id(request: Request, session: Db) -> int:
    person = find_person(request, session)
    if person is None:
        raise HTTPException(401, t("Choose whose closet to open."))
    return person.id


PersonId = Annotated[int, Depends(get_person_id)]


def get_router(request: Request) -> AiRouter:
    return request.app.state.ai


def get_tryon(request: Request) -> TryOnManager:
    return request.app.state.tryon


def get_flatten(request: Request) -> FlattenQueue:
    return request.app.state.flatten


def get_setup(request: Request) -> ComfySetup:
    return request.app.state.comfy_setup


Ai = Annotated[AiRouter, Depends(get_router)]
TryOn = Annotated[TryOnManager, Depends(get_tryon)]
Flatten = Annotated[FlattenQueue, Depends(get_flatten)]
Setup = Annotated[ComfySetup, Depends(get_setup)]


async def read_upload(file: UploadFile, limit: int = config.MAX_UPLOAD_BYTES) -> bytes:
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, t("That file is larger than {size} MB.", size=limit // 1024 // 1024))
    return data


def past_or_today(day: date | None) -> date:
    """Clothes can't be worn tomorrow. A day of slack allows for a phone in another time zone."""
    if day is not None and day > today() + timedelta(days=1):
        raise HTTPException(422, t("That day is in the future."))
    return day or today()
