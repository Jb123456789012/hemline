from __future__ import annotations

import asyncio
import io
import uuid
from datetime import date, timedelta
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from PIL import Image, UnidentifiedImageError
from pydantic import Field, ValidationError
from sqlalchemy import update
from sqlalchemy.orm import Session

from ..language import t
from .. import backs, condition, config, drafts, imaging, settings_store, shown
from ..ai.router import AiUnavailableError
from ..ai.tasks import agreed_label, agreed_print, condition_task, has_screen, label_task, print_task, tag_task, text_task, value_task
from ..models import BASIC_PREFIX, FLAT_PREFIX, ClothingItem, UserAvatar, Wear
from ..schemas import (
    ApiModel, AvatarOut, AvatarUpdate, ClothingTags, DraftOut, EstimateRequest, FitSays, FlattenRequest, Flaw, ItemOut, Leaving, PictureRequest, RotateRequest, Side,
)
from ..serializers import avatar_out, item_out
from ..comfyui_client import ComfyError
from ..flatten import can_flatten
from ..wardrobe import mark_worn, today, unmark_worn
from .common import Ai, Db, Flatten, PersonId, past_or_today, read_upload

router = APIRouter(prefix="/api", tags=["wardrobe"])


async def _decode(file: UploadFile):  # type: ignore[no-untyped-def]
    data = await read_upload(file)
    try:
        return await asyncio.to_thread(imaging.decode_image, data)
    except imaging.ImageError as exc:
        raise HTTPException(422, str(exc)) from exc


# --- Scan ---------------------------------------------------------------------


def _own_draft(draft_id: str, person_id: int) -> None:
    if not drafts.belongs_to(draft_id, person_id):
        raise HTTPException(404, t("This scan has already been saved or discarded."))


@router.post("/scan", status_code=201)
async def scan(file: UploadFile, person_id: PersonId) -> DraftOut:
    """Store a photo and strip its background."""
    image = await _decode(file)
    return await asyncio.to_thread(drafts.create, image, person_id)


@router.get("/scan")
def list_drafts(person_id: PersonId) -> list[DraftOut]:
    return drafts.list_all(person_id)


@router.post("/scan/{draft_id}/tag")
async def tag_draft(draft_id: str, ai: Ai, person_id: PersonId) -> DraftOut:
    _own_draft(draft_id, person_id)
    settings, cutout, label_photo = settings_store.load(), drafts.cutout_path(draft_id), drafts.label_photo(draft_id)
    try:
        result = await ai.run(settings, tag_task(cutout, label_photo))
        tags = result.data.tags
        if result.data.turn and not drafts.rotated_by_hand(draft_id):
            await asyncio.to_thread(drafts.rotate, draft_id, result.data.turn, by_hand=False)
        checked = {"brand": tags.brand, "size": tags.size, "print_text": tags.print_text}
        if any(checked.values()):
            try:
                second = (await ai.run(settings, text_task(cutout, second_look=label_photo is not None, label=label_photo))).data
                checked = {**agreed_label(checked, second), "print_text": agreed_print(tags.print_text, second["printText"])}
            except AiUnavailableError:  # The other tags are still good; an unchecked label is not.
                checked = {"brand": "", "size": ""}
    except AiUnavailableError as exc:
        raise HTTPException(503, str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(404, t("This scan has already been saved or discarded.")) from exc
    draft = drafts.save_tags(draft_id, tags.model_copy(update=checked), result.provider, result.model)
    if draft is None:
        raise HTTPException(404, t("This scan has already been saved or discarded."))
    return draft


@router.post("/scan/{draft_id}/label")
async def add_draft_label(draft_id: str, file: UploadFile, ai: Ai, person_id: PersonId) -> DraftOut:
    """A close-up of the label, for a brand and size that can't be read in the photo of the whole item."""
    _own_draft(draft_id, person_id)
    image = await _decode(file)
    await asyncio.to_thread(drafts.add_label_photo, draft_id, image)
    draft = drafts.get(draft_id)
    if draft and draft.tags:  # it was tagged without this photo
        settings, cutout, photo = settings_store.load(), drafts.cutout_path(draft_id), drafts.label_photo(draft_id)
        try:
            first = await ai.run(settings, label_task(cutout, label=photo))
            second = await ai.run(settings, label_task(cutout, second_look=True, label=photo))
        except AiUnavailableError as exc:
            raise HTTPException(503, str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(404, t("This scan has already been saved or discarded.")) from exc
        draft = drafts.save_label(draft_id, agreed_label(first.data, second.data))
    if draft is None:
        raise HTTPException(404, t("This scan has already been saved or discarded."))
    return draft


@router.post("/scan/{draft_id}/rotate")
def rotate_draft(draft_id: str, body: RotateRequest, person_id: PersonId) -> DraftOut:
    _own_draft(draft_id, person_id)
    draft = drafts.rotate(draft_id, body.degrees, by_hand=True)
    if draft is None:
        raise HTTPException(404, t("This scan has already been saved or discarded."))
    return draft


@router.post("/scan/{draft_id}/back")
async def add_draft_back(draft_id: str, file: UploadFile, person_id: PersonId) -> DraftOut:
    """A photo of the back. It's only kept for now, so it never holds up a scan."""
    _own_draft(draft_id, person_id)
    image = await _decode(file)
    draft = await asyncio.to_thread(drafts.set_back, draft_id, image)
    if draft is None:
        drafts.discard(draft_id)
        raise HTTPException(404, t("This scan has already been saved or discarded."))
    return draft


@router.delete("/scan/{draft_id}/back", status_code=204)
def remove_draft_back(draft_id: str, person_id: PersonId) -> None:
    _own_draft(draft_id, person_id)
    drafts.set_back(draft_id, None)


@router.post("/scan/{draft_id}/save", status_code=201)
def save_draft(
    draft_id: str, tags: ClothingTags, session: Db, person_id: PersonId, flatten: Flatten, later: BackgroundTasks, back: str | None = None
) -> ItemOut:
    """Add a scan to the closet. Flattening follows by itself, after the answer is sent.

    `back` is another scan that turned out to show the back of this item.
    """
    _own_draft(draft_id, person_id)
    if back:
        if back == draft_id:
            raise HTTPException(422, t("Choose a different photo for the back."))
        _own_draft(back, person_id)
        drafts.set_back(draft_id, None)
        back_image, back_cutout = drafts.promote(back)
    else:
        back_image, back_cutout = drafts.promote_back(draft_id), ""
    rotation, print_read = drafts.rotation(draft_id), drafts.print_was_read(draft_id)
    image_path, cutout_path = drafts.promote(draft_id)
    item = ClothingItem(
        person_id=person_id,
        image_path=image_path,
        cutout_path=cutout_path,
        back_image_path=back_image,
        back_cutout_path=back_cutout,
        rotation=rotation,
        wear_count=0,
        print_read=print_read or bool(tags.print_text or tags.print_about),
        **tags.model_dump(),
    )
    session.add(item)
    session.commit()
    later.add_task(flatten.add_waiting)
    if back_image and not back_cutout:
        later.add_task(backs.cut_waiting)
    return item_out(item)


@router.delete("/scan/{draft_id}", status_code=204)
def discard_draft(draft_id: str, person_id: PersonId) -> None:
    if drafts.belongs_to(draft_id, person_id):
        drafts.discard(draft_id)


# --- Closet ---------------------------------------------------------------------


def _item(session: Session, item_id: int, person_id: int) -> ClothingItem:
    item = session.get(ClothingItem, item_id)
    if item is None or item.person_id != person_id or item.gone_on:
        raise HTTPException(404, t("That item is no longer in your closet."))
    return item


@router.get("/items")
def list_items(session: Db, person_id: PersonId) -> list[ItemOut]:
    mine = session.query(ClothingItem).filter(ClothingItem.person_id == person_id, ClothingItem.gone_on == "")
    rows = mine.order_by(ClothingItem.created_at.desc(), ClothingItem.id.desc()).all()
    return [item_out(row) for row in rows]


def _what_it_is(item: ClothingItem) -> tuple[Any, ...]:
    """The details that a value depends on."""
    return item.category, item.sub_category, item.brand, item.material, item.price, item.print_text


@router.post("/items/estimate")
async def estimate_items(body: EstimateRequest, session: Db, ai: Ai, person_id: PersonId) -> list[ItemOut]:
    """Ask the AI helper what these would sell for. It answers for as many as it can."""
    mine = session.query(ClothingItem).filter(ClothingItem.person_id == person_id, ClothingItem.gone_on == "", ClothingItem.id.in_(body.item_ids))
    items = mine.all()
    if not items:
        raise HTTPException(404, t("Those items are no longer in your closet."))
    asked = {item.id: _what_it_is(item) for item in items}
    try:
        found = (await ai.run(settings_store.load(), value_task(items, body.currency))).data
    except AiUnavailableError as exc:
        raise HTTPException(503, str(exc)) from exc
    session.expire_all()  # something may have changed while it was thinking
    items = mine.all()
    for item in items:
        if item.id in found and _what_it_is(item) == asked.get(item.id):
            item.estimate_low, item.estimate_high = found[item.id]
            item.estimate_currency = body.currency
    session.commit()
    return [item_out(item) for item in items]


@router.put("/items/{item_id}")
def update_item(
    item_id: int, tags: ClothingTags, session: Db, person_id: PersonId, flatten: Flatten, later: BackgroundTasks
) -> ItemOut:
    item = _item(session, item_id, person_id)
    if (item.category, item.sub_category) != (tags.category, tags.sub_category):  # it may be something that can be flattened now
        later.add_task(flatten.add_waiting)
    before = _what_it_is(item)
    # A page from before an update doesn't know the newer details, and must not empty them.
    for name, value in tags.model_dump(exclude_unset=True).items():
        setattr(item, name, value)
    if _what_it_is(item) != before:  # the estimate was for something else
        item.estimate_low = item.estimate_high = 0
    item.print_read = item.print_read or bool(item.print_text or item.print_about)
    session.commit()
    return item_out(item)


@router.post("/items/{item_id}/wear")
def wear_item(item_id: int, session: Db, person_id: PersonId, day: date | None = None) -> ItemOut:
    item = _item(session, item_id, person_id)
    mark_worn(session, item, past_or_today(day))
    session.commit()
    return item_out(item)


@router.delete("/items/{item_id}/wear")
def unwear_item(item_id: int, session: Db, person_id: PersonId, day: date | None = None) -> ItemOut:
    item = _item(session, item_id, person_id)
    unmark_worn(session, item, past_or_today(day))
    session.commit()
    return item_out(item)


class WashRequest(ApiModel):
    in_wash: bool


@router.post("/items/clean")
def everything_is_clean(session: Db, person_id: PersonId) -> list[ItemOut]:
    """Laundry day is over."""
    mine = session.query(ClothingItem).filter(ClothingItem.person_id == person_id)
    mine.filter(ClothingItem.in_wash).update({"in_wash": False})
    session.commit()
    return list_items(session, person_id)


@router.post("/items/{item_id}/wash")
def wash_item(item_id: int, body: WashRequest, session: Db, person_id: PersonId) -> ItemOut:
    """Clothes in the wash stay in the closet, but nothing is suggested with them."""
    item = _item(session, item_id, person_id)
    item.in_wash = body.in_wash
    session.commit()
    return item_out(item)


@router.get("/shown/{way}/{kind}/{name}.webp")
def shown_picture(way: shown.Way, kind: shown.Kind, name: str) -> FileResponse:
    """An item's picture for the closet. It never changes: an item with a new picture has a new name."""
    path = shown.picture(way, kind, name)
    if path is None:
        raise HTTPException(404, t("This picture is missing."))
    return FileResponse(path, media_type="image/webp", headers={"Cache-Control": "private, max-age=31536000, immutable"})


class FitRequest(ApiModel):
    says: FitSays


@router.post("/items/fit/forget")
def forget_fits(session: Db, person_id: PersonId) -> list[ItemOut]:
    """Go by the sizes again, for when what they said about their clothes is no longer true."""
    session.query(ClothingItem).filter(ClothingItem.person_id == person_id).update({"fit_says": ""})
    session.commit()
    return list_items(session, person_id)


@router.post("/items/{item_id}/fit")
def say_fit(item_id: int, body: FitRequest, session: Db, person_id: PersonId) -> ItemOut:
    """What they say about how it fits now counts for more than its size."""
    item = _item(session, item_id, person_id)
    item.fit_says = body.says
    session.commit()
    return item_out(item)


@router.post("/items/basic", status_code=201)
async def add_basic(file: UploadFile, session: Db, person_id: PersonId, tags: str = Form(max_length=5000)) -> ItemOut:
    """Add an everyday basic with a drawn picture, so the closet can be filled before the camera comes out."""
    try:
        details = ClothingTags.model_validate_json(tags)
    except ValidationError as exc:
        raise HTTPException(422, t("Those details can't be read.")) from exc
    data = await read_upload(file, 5 * 1024 * 1024)

    def store() -> tuple[str, str]:
        with Image.open(io.BytesIO(data), formats=("PNG",)) as drawn:
            if max(drawn.size) > imaging.CUTOUT_MAX:
                raise ValueError("too large")
            picture = drawn.convert("RGBA")
        original = f"{BASIC_PREFIX}{uuid.uuid4().hex}.png"
        imaging.save_cutout(picture, config.ITEMS_DIR / original)
        return f"items/{original}", imaging.store_picture(picture)

    try:
        image_path, cutout_path = await asyncio.to_thread(store)
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise HTTPException(422, t("That picture can't be used.")) from exc
    item = ClothingItem(
        person_id=person_id,
        image_path=image_path,
        cutout_path=cutout_path,
        flatten_state="",
        print_read=True,  # it's a drawing
        **details.model_dump(),
    )
    session.add(item)
    session.commit()
    return item_out(item)


@router.post("/items/{item_id}/photo")
async def replace_photo(
    item_id: int, file: UploadFile, session: Db, person_id: PersonId, flatten: Flatten, later: BackgroundTasks
) -> ItemOut:
    """Give an item a new photo. Its details, wears and looks stay."""
    item = _item(session, item_id, person_id)
    photo = await _decode(file)
    name = f"{uuid.uuid4().hex}.jpg"

    def store() -> str:
        cutout = imaging.make_cutout(photo)
        imaging.save_jpeg(photo, config.ITEMS_DIR / name)
        return imaging.store_picture(cutout.image)

    cutout_path = await asyncio.to_thread(store)
    session.refresh(item)
    previous, old_photo = (item.cutout_path, item.flat_path), config.STORAGE_DIR / item.image_path
    item.image_path, item.cutout_path = f"items/{name}", cutout_path
    item.flat_path, item.show_flat, item.rotation, item.flatten_state = "", False, 0, "waiting"
    item.flaws, item.condition, item.checked_on = condition.for_new_photo(item.flaws), "", ""
    session.commit()
    later.add_task(flatten.add_waiting)
    old_photo.unlink(missing_ok=True)
    for path in previous:
        imaging.delete_picture(path)
    return item_out(item)


@router.post("/items/{item_id}/back")
async def set_back(item_id: int, file: UploadFile, session: Db, person_id: PersonId, later: BackgroundTasks) -> ItemOut:
    """Add a photo of the back, or take a new one."""
    item = _item(session, item_id, person_id)
    path = await asyncio.to_thread(backs.keep, await _decode(file))
    session.refresh(item)
    previous = item.back_image_path, item.back_cutout_path
    item.back_image_path, item.back_cutout_path = path, ""
    session.commit()
    backs.delete(*previous)
    later.add_task(backs.cut_waiting)
    return item_out(item)


@router.delete("/items/{item_id}/back")
def remove_back(item_id: int, session: Db, person_id: PersonId) -> ItemOut:
    item = _item(session, item_id, person_id)
    previous = item.back_image_path, item.back_cutout_path
    item.back_image_path = item.back_cutout_path = ""
    session.commit()
    backs.delete(*previous)
    return item_out(item)


@router.post("/items/{item_id}/recut")
def recut_item(
    item_id: int, session: Db, person_id: PersonId, flatten: Flatten, later: BackgroundTasks
) -> ItemOut:
    """Make a fresh cutout from the original photo, which is never changed."""
    item = _item(session, item_id, person_id)
    photo = config.STORAGE_DIR / item.image_path
    if item.is_basic:
        raise HTTPException(409, t("This item has no photo yet. Add one first."))
    if not photo.exists():
        raise HTTPException(409, t("The original photo is missing, so the background can't be removed again."))
    cutout = imaging.make_cutout(imaging.decode_image(photo.read_bytes()), item.rotation)
    if not cutout.ok:
        raise HTTPException(422, cutout.warning or t("The background couldn't be removed again."))
    previous = item.cutout_path
    item.cutout_path = imaging.store_picture(cutout.image)
    if item.show_flat or not item.flat_path:  # otherwise this person prefers the photo
        item.flatten_state = "waiting"
        later.add_task(flatten.add_waiting)
    item.show_flat = False  # show the new cutout, not the flattened picture
    session.commit()
    imaging.delete_picture(previous)
    return item_out(item)


@router.post("/items/{item_id}/rotate")
def rotate_item(
    item_id: int, body: RotateRequest, session: Db, person_id: PersonId, flatten: Flatten, later: BackgroundTasks
) -> ItemOut:
    """Turn an item's pictures clockwise. The original photo stays as it was taken."""
    item = _item(session, item_id, person_id)
    if body.side == "back":
        return _rotate_back(session, item, body.degrees)
    previous = [item.cutout_path, item.flat_path]
    turned = []
    for path, prefix in zip(previous, ("", "" if item.flat_is_drawing else FLAT_PREFIX)):
        if path:
            with Image.open(config.STORAGE_DIR / path) as image:
                turned.append(imaging.store_picture(imaging.turn(image, body.degrees), prefix))
        else:
            turned.append("")
    item.cutout_path, item.flat_path = turned
    item.rotation = (item.rotation + body.degrees) % 360
    if item.flatten_state == "failed":  # it may work the right way up
        item.flatten_state = "waiting"
        later.add_task(flatten.add_waiting)
    session.commit()
    for path in previous:
        imaging.delete_picture(path)
    return item_out(item)


def _rotate_back(session: Session, item: ClothingItem, degrees: int) -> ItemOut:
    previous = item.back_cutout_path
    if not previous:
        raise HTTPException(409, t("The photo of the back isn't ready yet. Try again in a moment."))
    with Image.open(config.STORAGE_DIR / previous) as image:
        item.back_cutout_path = imaging.store_picture(imaging.turn(image, degrees))
    session.commit()
    imaging.delete_picture(previous)
    return item_out(item)


@router.post("/items/{item_id}/picture")
def choose_picture(item_id: int, body: PictureRequest, session: Db, person_id: PersonId) -> ItemOut:
    """Show the real photo or the flattened picture."""
    item = _item(session, item_id, person_id)
    if body.show_flat and not item.flat_path:
        raise HTTPException(409, t("This photo hasn't been smoothed out yet."))
    item.show_flat = body.show_flat
    session.commit()
    return item_out(item)


@router.post("/flatten", status_code=202)
async def start_flatten(
    body: FlattenRequest, session: Db, flatten: Flatten, person_id: PersonId
) -> dict[str, Any]:
    """Straighten clothes into flat lays with ComfyUI, one after another in the background."""
    rows = session.query(ClothingItem).filter(
        ClothingItem.id.in_(body.item_ids),
        ClothingItem.person_id == person_id,
        ~ClothingItem.image_path.startswith(f"items/{BASIC_PREFIX}"),  # those are flat already
    )
    ids = [row.id for row in rows if can_flatten(row)]
    if not ids:
        raise HTTPException(409, t("Only tops, bottoms, outerwear and single pajama tops or bottoms can be smoothed out."))
    try:
        await flatten.add(settings_store.load(), ids, person_id)
    except ComfyError as exc:
        raise HTTPException(503, str(exc)) from exc
    return flatten.public(person_id)


@router.get("/flatten")
def flatten_status(flatten: Flatten, person_id: PersonId) -> dict[str, Any]:
    return flatten.public(person_id)


@router.delete("/flatten", status_code=204)
async def stop_flatten(flatten: Flatten, person_id: PersonId) -> None:
    await flatten.stop(person_id)


@router.post("/items/{item_id}/label")
async def read_label(item_id: int, session: Db, ai: Ai, person_id: PersonId) -> ItemOut:
    """Fill in brand and size from a visible label, and what is printed on it. Anything already entered is kept."""
    item = _item(session, item_id, person_id)
    settings, cutout = settings_store.load(), config.STORAGE_DIR / item.cutout_path
    try:
        first = (await ai.run(settings, text_task(cutout))).data
        second = (await ai.run(settings, text_task(cutout, second_look=True))).data
    except AiUnavailableError as exc:
        raise HTTPException(503, str(exc)) from exc
    session.refresh(item)
    label = agreed_label(first, second)
    item.brand = item.brand or label["brand"]
    item.size = item.size or label["size"]
    _fill_in_print(item, agreed_print(first["printText"], second["printText"]), first["printAbout"])
    session.commit()
    return item_out(item)


def _fill_in_print(item: ClothingItem, words: str, about: str) -> None:
    if not has_screen(item.sub_category):
        item.print_text = item.print_text or words
        item.print_about = item.print_about or about
    item.print_read = True


@router.post("/items/{item_id}/print")
async def read_print(item_id: int, session: Db, ai: Ai, person_id: PersonId) -> ItemOut:
    """Write down the words and graphics on an item, for searching. Anything already entered is kept."""
    item = _item(session, item_id, person_id)
    settings, cutout = settings_store.load(), config.STORAGE_DIR / item.cutout_path
    try:
        found = (await ai.run(settings, print_task(cutout))).data
        words = found["printText"]
        if words and not item.print_text:
            words = agreed_print(words, (await ai.run(settings, print_task(cutout, second_look=True))).data["printText"])
    except AiUnavailableError as exc:
        raise HTTPException(503, str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(409, t("This item's picture is missing.")) from exc
    session.refresh(item)
    _fill_in_print(item, words, found["printAbout"])
    session.commit()
    return item_out(item)


# --- Condition, and clothes that are leaving -----------------------------------------


@router.post("/items/{item_id}/condition")
async def check_condition(item_id: int, session: Db, ai: Ai, person_id: PersonId, file: UploadFile | None = None) -> ItemOut:
    """Have the AI helper look for stains, holes and wear, in the item's own photo or in a close-up of one spot."""
    item = _item(session, item_id, person_id)
    if item.is_basic and file is None:
        raise HTTPException(409, t("This item only has a drawing. Add a photo of it first."))
    settings, picture = settings_store.load(), item.cutout_path
    cutout = config.STORAGE_DIR / picture
    spot = await asyncio.to_thread(imaging.photo_data_url, await _decode(file), 1600) if file else None
    try:
        found = (await ai.run(settings, condition_task(item, cutout, spot))).data
        if found.flaws and not spot:  # nobody pointed at anything, so a second look has to see it too
            found = condition.agreed(found, (await ai.run(settings, condition_task(item, cutout, second_look=True))).data)
    except AiUnavailableError as exc:
        raise HTTPException(503, str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(409, t("This item's picture is missing.")) from exc
    session.refresh(item)
    if item.cutout_path != picture and not spot:
        raise HTTPException(409, t("The photo changed during the check. Try again."))
    if spot:
        item.flaws = condition.with_spot(item.flaws, found.flaws)
        item.condition = condition.overall(item.condition or found.grade, item.flaws)
    else:
        item.flaws = condition.with_check(item.flaws, found.flaws)
        item.condition = condition.overall(found.grade, item.flaws)
        item.checked_on = today().isoformat()
    session.commit()
    return item_out(item)


class FlawsRequest(ApiModel):
    flaws: list[Flaw] = Field(max_length=condition.MOST)


@router.put("/items/{item_id}/flaws")
def write_flaws(item_id: int, body: FlawsRequest, session: Db, person_id: PersonId) -> ItemOut:
    """What they say is wrong with it, repaired, or never was wrong."""
    item = _item(session, item_id, person_id)
    item.flaws = [flaw.model_dump() for flaw in body.flaws]
    item.condition = condition.overall(item.condition, item.flaws)
    session.commit()
    return item_out(item)


@router.get("/items/{item_id}/listing.jpg")
async def listing_photo(item_id: int, session: Db, person_id: PersonId, side: Side = "front") -> Response:
    """The item as photographed, on white. Never the smoothed picture: a buyer has to see the real thing."""
    item = _item(session, item_id, person_id)
    picture = item.back_cutout_path if side == "back" else item.cutout_path
    if not picture:
        raise HTTPException(404, t("This item's picture is missing."))
    try:
        data = await asyncio.to_thread(imaging.square_jpeg, config.STORAGE_DIR / picture)
    except FileNotFoundError as exc:
        raise HTTPException(404, t("This item's picture is missing.")) from exc
    return Response(data, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


class LeavingRequest(ApiModel):
    leaving: Leaving
    asking: float | None = Field(default=None, ge=0, le=1_000_000)


@router.post("/items/{item_id}/leaving")
def plan_to_leave(item_id: int, body: LeavingRequest, session: Db, person_id: PersonId) -> ItemOut:
    """It stays in the closet until it's really gone, but nothing is suggested with it."""
    item = _item(session, item_id, person_id)
    item.leaving = body.leaving
    if body.asking is not None:
        item.asking = body.asking
    session.commit()
    return item_out(item)


@router.post("/items/{item_id}/keep")
def keep_item(item_id: int, session: Db, person_id: PersonId) -> ItemOut:
    """They hardly wear it and want to keep it, so it isn't pointed out again for a year."""
    item = _item(session, item_id, person_id)
    item.kept_on = today().isoformat()
    session.commit()
    return item_out(item)


class UnwornRequest(ApiModel):
    item_ids: list[int] = Field(max_length=1000)


@router.post("/items/unworn")
def say_unworn(body: UnwornRequest, session: Db, person_id: PersonId) -> list[ItemOut]:
    """Which clothes they haven't worn in a year or more. Hemline only knows about wears since it was installed."""
    mine = session.query(ClothingItem).filter(ClothingItem.person_id == person_id, ClothingItem.gone_on == "", ClothingItem.last_worn_at.is_(None))
    chosen, a_year_ago = set(body.item_ids), (today() - timedelta(days=366)).isoformat()
    for item in mine:
        if item.id not in chosen:
            item.idle_since = ""
        elif not item.idle_since:
            item.idle_since, item.kept_on = a_year_ago, ""
    session.commit()
    return list_items(session, person_id)


class GoneRequest(ApiModel):
    item_ids: list[int] = Field(min_length=1, max_length=1000)
    sold_for: float = Field(default=0, ge=0, le=1_000_000)


def _gone(session: Session, person_id: int) -> list[ItemOut]:
    mine = session.query(ClothingItem).filter(ClothingItem.person_id == person_id, ClothingItem.gone_on != "")
    return [item_out(row) for row in mine.order_by(ClothingItem.gone_on.desc(), ClothingItem.id.desc())]


@router.get("/gone")
def list_gone(session: Db, person_id: PersonId) -> list[ItemOut]:
    """Everything that was sold, donated or recycled."""
    return _gone(session, person_id)


@router.post("/gone")
def mark_gone(body: GoneRequest, session: Db, person_id: PersonId) -> list[ItemOut]:
    """These have left the house. What each was going to is what happened to it."""
    items = [_item(session, item_id, person_id) for item_id in dict.fromkeys(body.item_ids)]
    if any(not item.leaving for item in items):
        raise HTTPException(409, t("Choose first whether you're selling, donating or recycling it."))
    if body.sold_for and (len(items) > 1 or items[0].leaving != "sell"):
        raise HTTPException(422, t("A price goes with one item that was sold."))
    for item in items:
        item.gone_on, item.sold_for, item.in_wash = today().isoformat(), body.sold_for, False
    session.commit()
    return _gone(session, person_id)


@router.delete("/gone/{item_id}")
def bring_back(item_id: int, session: Db, person_id: PersonId) -> ItemOut:
    """Put something back in the closet, on the list it was on before."""
    item = session.get(ClothingItem, item_id)
    if item is None or item.person_id != person_id or not item.gone_on:
        raise HTTPException(404, t("That item isn't on this list anymore."))
    item.gone_on, item.sold_for = "", 0
    session.commit()
    return item_out(item)


@router.delete("/items/{item_id}", status_code=204)
def delete_item(item_id: int, session: Db, person_id: PersonId) -> None:
    item = _item(session, item_id, person_id)
    photo, pictures = config.STORAGE_DIR / item.image_path, (item.cutout_path, item.flat_path)
    back = item.back_image_path, item.back_cutout_path
    session.query(Wear).filter(Wear.item_id == item.id).delete()
    session.delete(item)
    session.commit()
    photo.unlink(missing_ok=True)
    backs.delete(*back)
    for path in pictures:
        imaging.delete_picture(path)


# --- Reference photos --------------------------------------------------------------


@router.get("/avatars")
def list_avatars(session: Db, person_id: PersonId) -> list[AvatarOut]:
    mine = session.query(UserAvatar).filter(UserAvatar.person_id == person_id)
    rows = mine.order_by(UserAvatar.is_default.desc(), UserAvatar.id.desc()).all()
    return [avatar_out(row) for row in rows]


@router.post("/avatars", status_code=201)
async def add_avatar(
    file: UploadFile, session: Db, person_id: PersonId, label: str = Form(default="", max_length=80)
) -> AvatarOut:
    image = await _decode(file)
    name = f"{uuid.uuid4().hex}.jpg"
    await asyncio.to_thread(imaging.save_jpeg, image, config.USER_PHOTOS_DIR / name, 93)
    count = session.query(UserAvatar).filter(UserAvatar.person_id == person_id).count()
    avatar = UserAvatar(
        person_id=person_id,
        label=label.strip() or t("Photo {n}", n=count + 1),
        image_path=f"user_photos/{name}",
        is_default=count == 0,
    )
    session.add(avatar)
    session.commit()
    return avatar_out(avatar)


def _avatar(session: Session, avatar_id: int, person_id: int) -> UserAvatar:
    avatar = session.get(UserAvatar, avatar_id)
    if avatar is None or avatar.person_id != person_id:
        raise HTTPException(404, t("That photo has already been removed."))
    return avatar


@router.patch("/avatars/{avatar_id}")
def update_avatar(avatar_id: int, body: AvatarUpdate, session: Db, person_id: PersonId) -> AvatarOut:
    avatar = _avatar(session, avatar_id, person_id)
    if body.label is not None:
        avatar.label = body.label.strip()
    if body.is_default:
        session.execute(update(UserAvatar).where(UserAvatar.person_id == person_id).values(is_default=False))
        avatar.is_default = True
    session.commit()
    return avatar_out(avatar)


@router.delete("/avatars/{avatar_id}", status_code=204)
def delete_avatar(avatar_id: int, session: Db, person_id: PersonId) -> None:
    avatar = _avatar(session, avatar_id, person_id)
    path, was_default = config.STORAGE_DIR / avatar.image_path, avatar.is_default
    session.delete(avatar)
    session.flush()
    if was_default:
        mine = session.query(UserAvatar).filter(UserAvatar.person_id == person_id)
        newest = mine.order_by(UserAvatar.id.desc()).first()
        if newest:
            newest.is_default = True
    session.commit()
    path.unlink(missing_ok=True)
