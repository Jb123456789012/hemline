"""Straightens clothes into neat flat lays, keeping the real photo wherever possible.

The Qwen image editing model in ComfyUI is used twice, and its pictures are never shown as they are, because they
invent labels and fabric:
1. It draws how the garment looks laid flat, and the real photo is bent into that shape (straighten.py).
2. It smooths the straightened photo, and only the crease repairs are copied over (creases.py).
"""
from __future__ import annotations

import asyncio
import json
import logging
from dataclasses import dataclass
from typing import Any

import httpx
import numpy as np
from PIL import Image
from sqlalchemy import and_, or_, update

from .language import again, plural, t
from . import config, gpu, imaging, settings_store
from .ai import lmstudio
from .comfy_process import NOT_SET_UP, ComfyProcess
from .creases import remove_creases
from .comfyui_client import ComfyClient, ComfyError, Workflow, fill, new_seed
from .db import session_scope
from .models import FLAT_PREFIX, ClothingItem
from .pajamas import two_pieces, worn_as
from .settings_store import Settings
from .straighten import CannotStraighten, straighten

log = logging.getLogger(__name__)

CAN_FLATTEN = ("top", "bottom", "outerwear", "pajamas")
SIZE = 1024
ATTEMPTS = 2
_LAYOUT = {
    "bottom": "both legs or the skirt spread straight and even, waistband level at the top",
    "top": "sleeves spread evenly at both sides, hem level",
    "outerwear": "sleeves spread evenly at both sides, hem level",
}

_FLAT_PROMPT = (
    "Edit this photo of a {garment}: straighten the garment so it lies flat and even, {layout}. It is the "
    "same real photograph of the same garment. Keep its real proportions, body width and length, sleeve "
    "length, fabric weave and grain, natural small creases, seams, stitching, collar, every print, letter, "
    "logo, neck label and button exactly as they are. Do not add, remove or redraw any detail. Plain white "
    "background, no hanger."
)
# No garment name or color: naming a color made the model repaint patterned clothes.
_SMOOTH_PROMPT = (
    "Steam out the creases in this photo. Only remove the wrinkles, folds and crease shadows from the fabric. "
    "Everything else in the photo stays identical: same garment, same outline and position, same colors, same "
    "pattern and stripes, same fabric texture, same prints, letters, logos, neck label, seams, pockets and "
    "buttons. Add nothing. Plain white background."
)


def can_flatten(item: ClothingItem) -> bool:
    """One garment at a time: a photo of a top next to its bottoms has no single shape to straighten."""
    return item.category in CAN_FLATTEN and not two_pieces(item)


def _workflow() -> Workflow:
    return json.loads((config.WORKFLOWS_DIR / "flatten_api.json").read_text(encoding="utf-8"))


def _square_side(cutout: Image.Image) -> int:
    return round(max(cutout.size) * 1.08)


def _on_square(cutout: Image.Image) -> Image.Image:
    side = _square_side(cutout)
    square = Image.new("RGBA", (side, side), "white")
    square.alpha_composite(cutout, ((side - cutout.width) // 2, (side - cutout.height) // 2))
    return square.convert("RGB").resize((SIZE, SIZE), Image.Resampling.LANCZOS)


def _off_square(drawn: Image.Image, cutout: Image.Image) -> Image.Image:
    """The part of a drawing that `_on_square` filled with the cutout."""
    side = _square_side(cutout)
    left, top = (side - cutout.width) // 2, (side - cutout.height) // 2
    full = drawn.convert("RGB").resize((side, side), Image.Resampling.LANCZOS)
    return full.crop((left, top, left + cutout.width, top + cutout.height))


class BadDrawing(RuntimeError):
    """The model changed the garment instead of only flattening it."""


def _sleeve_reach(picture: Image.Image) -> float:
    """Width below the chest compared with the full width: about 0.7 for short sleeves and 1 for long ones."""
    mask = np.asarray(picture.getchannel("A")) > 127
    rows, columns = np.where(mask.any(axis=1))[0], np.where(mask.any(axis=0))[0]
    if not len(rows):
        return 0.0
    top, height = rows[0], rows[-1] - rows[0]
    band = mask[top + int(height * 0.55) : top + int(height * 0.7) + 1]
    widths = [np.ptp(np.where(row)[0]) for row in band if row.any()]
    return float(np.median(widths) / max(1, np.ptp(columns))) if widths else 0.0


def finish(drawn: Image.Image, cutout: Image.Image) -> Image.Image:
    """Bend the real photo into the drawing's shape. The drawing itself is never shown."""
    result = imaging.remove_background(drawn)
    if not result.ok:
        raise BadDrawing("no garment in the drawing")
    if abs(_sleeve_reach(result.image) - _sleeve_reach(cutout)) > 0.13:
        raise BadDrawing("the sleeves or shape changed")
    try:
        return straighten(cutout, result.image)
    except CannotStraighten as exc:
        raise BadDrawing(str(exc)) from exc


def _waiting_items() -> dict[int, list[int]]:
    """Clothes that still need flattening, oldest first, for each person."""
    drawing = ~ClothingItem.flat_path.startswith(f"items/{FLAT_PREFIX}")
    never_done = or_(ClothingItem.flat_path == "", and_(drawing, ClothingItem.show_flat))
    state = ClothingItem.flatten_state
    found: dict[int, list[int]] = {}
    with session_scope() as session:
        rows = session.query(ClothingItem).filter(
            ClothingItem.category.in_(CAN_FLATTEN), ClothingItem.gone_on == "", or_(state == "waiting", and_(state == "old", never_done))
        )
        for item in rows.order_by(ClothingItem.id):
            if can_flatten(item):
                found.setdefault(item.person_id, []).append(item.id)
    return found


def _set_state(item_ids: list[int], state: str) -> None:
    with session_scope() as session:
        session.execute(update(ClothingItem).where(ClothingItem.id.in_(item_ids)).values(flatten_state=state))


@dataclass
class _Tally:
    """How one person's share of the queue is going."""

    done: int = 0
    skipped: int = 0
    error: str | None = None


class FlattenQueue:
    """Works through clothes one at a time in the background. Everyone shares the graphics card.

    What is still waiting is also kept with each item, so it carries on after a restart.
    """

    def __init__(self, client: httpx.AsyncClient, process: ComfyProcess) -> None:
        self._client = client
        self._process = process
        self._message = ""
        self._tallies: dict[int, _Tally] = {}
        self._queue: list[tuple[int, int]] = []  # person and item
        self._current: tuple[int, int, asyncio.Task[bool]] | None = None
        self._task: asyncio.Task[None] | None = None

    @property
    def running(self) -> bool:
        return self._task is not None and not self._task.done()

    def _waiting(self, person_id: int) -> list[int]:
        return [item for person, item in self._queue if person == person_id]

    def public(self, person_id: int) -> dict[str, Any]:
        tally, waiting = self._tallies.get(person_id, _Tally()), self._waiting(person_id)
        mine = self._current is not None and self._current[0] == person_id
        message = self._message
        if not message and gpu.in_use():
            message = t("Paused while the graphics card is busy")
        elif not message and self._current and not mine:
            message = t("Waiting for someone else's photos to finish")
        return {
            "running": self.running and bool(waiting),
            "itemIds": waiting,
            "currentId": self._current[1] if mine and self._current else None,
            "done": tally.done,
            "total": tally.done + len(waiting),
            "message": again(message),
            "error": again(tally.error),
        }

    async def add(self, settings: Settings, item_ids: list[int], person_id: int) -> None:
        """Items someone asked for. They go ahead of the ones that were added automatically."""
        if not await self._process.available(settings):
            raise ComfyError(t(NOT_SET_UP))
        _set_state(item_ids, "waiting")
        self._enqueue(settings, item_ids, person_id, first=True)

    async def add_waiting(self) -> None:
        """Everything that hasn't been flattened yet. Quietly does nothing until ComfyUI is set up."""
        settings = settings_store.load()
        if not settings.autoFlatten or not _waiting_items() or not await self._process.available(settings):
            return
        for person_id, item_ids in _waiting_items().items():
            self._enqueue(settings, item_ids, person_id, first=False)

    def _enqueue(self, settings: Settings, item_ids: list[int], person_id: int, first: bool) -> None:
        if not self._waiting(person_id):
            self._tallies[person_id] = _Tally()
        current = self._current[:2] if self._current else None
        new = [(person_id, i) for i in item_ids]
        if first:
            rest = [entry for entry in self._queue if entry not in new or entry == current]
            start = 1 if current in rest[:1] else 0
            self._queue = rest[:start] + [entry for entry in new if entry != current] + rest[start:]
        else:
            self._queue += [entry for entry in new if entry not in self._queue]
        if self._queue and not self.running:
            self._task = asyncio.create_task(self._work(settings))

    async def stop(self, person_id: int | None = None) -> None:
        """Stop one person's items and carry on with the others. Without a person, pause everything."""
        if person_id is None:
            if self._task and not self._task.done():
                self._task.cancel()
                await asyncio.gather(self._task, return_exceptions=True)
            return
        _set_state(self._waiting(person_id), "")
        self._queue = [entry for entry in self._queue if entry[0] != person_id]
        self._tallies.pop(person_id, None)
        if self._current and self._current[0] == person_id:
            self._current[2].cancel()

    async def _work(self, settings: Settings) -> None:
        try:
            comfy = await self._process.ensure(settings, self._report)
            self._message = ""
            if await comfy.missing_nodes(_workflow()):
                raise ComfyError(t("ComfyUI is missing an add-on for smoothing out photos. Press Set up ComfyUI in Settings."))
            while self._queue:
                await self._next(settings, comfy)
                if not self._queue and not gpu.in_use():
                    # Nobody asked for this work, so don't leave the graphics card full. More may arrive meanwhile.
                    await comfy.release_memory()
        except ComfyError as exc:
            self._fail(str(exc))
        except Exception:
            log.exception("Flattening failed")
            self._fail(t("Smoothing stopped unexpectedly. The server window has the details."))
        finally:
            if self._current:
                self._current[2].cancel()
            self._current, self._message, self._queue = None, "", []

    async def _next(self, settings: Settings, comfy: ComfyClient) -> None:
        entry = person_id, item_id = self._queue[0]
        task = asyncio.create_task(self._flatten(settings, comfy, item_id))
        self._current = person_id, item_id, task
        # `wait` never raises, so a stopped item can be told apart from the whole queue being stopped.
        await asyncio.wait([task])
        self._current = None
        if task.cancelled():
            return  # stopped by this person, or still in the queue because the graphics card was needed
        error = task.exception()
        if error and not isinstance(error, BadDrawing):
            if not isinstance(error, ComfyError) or await self._process.answers(settings):
                _set_state([item_id], "failed")  # so one item can't hold up the others again and again
            raise error
        tally = self._tallies.setdefault(person_id, _Tally())
        if error:
            self._give_up(item_id)
            tally.skipped += 1
        if entry in self._queue:
            self._queue.remove(entry)
            if not error and task.result():  # its picture was changed meanwhile, so do it again
                self._queue.append(entry)
                return
        tally.done += 1
        if tally.skipped and not self._waiting(person_id):
            tally.error = plural(
                tally.skipped,
                "1 item couldn't be smoothed out without changing how it looks, so your own photo is used. For a better result, lay it on the floor with the sleeves or legs spread out and take a new photo.",
                "{n} items couldn't be smoothed out without changing how they look, so your own photos are used. For a better result, lay each one on the floor with the sleeves or legs spread out and take a new photo.",
            )

    def _fail(self, message: str) -> None:
        for person_id in {person for person, _ in self._queue}:
            self._tallies.setdefault(person_id, _Tally()).error = message

    def _report(self, message: str) -> None:
        self._message = message

    async def _flatten(self, settings: Settings, comfy: ComfyClient, item_id: int) -> bool:
        """Returns True when the item's picture was changed meanwhile, so the result was thrown away."""
        with session_scope() as session:
            item = session.get(ClothingItem, item_id)
            if item is None or not can_flatten(item):  # deleted or changed while waiting
                return False
            source, layout = item.cutout_path, _LAYOUT[worn_as(item)]
            garment = f"{item.primary_color} {item.sub_category or item.category}".strip()
        with Image.open(config.STORAGE_DIR / source) as image:
            cutout = image.convert("RGBA")
        prompt = _FLAT_PROMPT.format(garment=garment, layout=layout)
        for attempt in range(1, ATTEMPTS + 1):
            drawn = await self._draw(settings, comfy, item_id, cutout, prompt)
            try:
                flat = await asyncio.to_thread(finish, drawn, cutout)
                break
            except BadDrawing as exc:
                log.info("Flattened picture of item %s rejected: %s", item_id, exc)
                if attempt == ATTEMPTS:
                    raise
        smoothed = await self._draw(settings, comfy, item_id, flat, _SMOOTH_PROMPT)
        flat, share = await asyncio.to_thread(lambda: remove_creases(flat, _off_square(smoothed, flat)))
        log.info("Item %s flattened, %.0f%% of it repaired by AI", item_id, 100 * share)
        return self._store(item_id, source, flat)

    async def _draw(
        self, settings: Settings, comfy: ComfyClient, item_id: int, picture: Image.Image, prompt: str
    ) -> Image.Image:
        data = await asyncio.to_thread(lambda: imaging.png_bytes(_on_square(picture)))
        async with gpu.background():
            await lmstudio.unload_all(self._client, settings.lmStudioUrl)
            gpu.comfy_models_loaded = True
            name = await comfy.upload(data, f"flatten-{item_id}.png")
            values = {"garment_image": name, "prompt": prompt, "seed": new_seed()}
            drawn = await comfy.run(fill(_workflow(), values), lambda _fraction, _message: self._report(""))
        return await asyncio.to_thread(imaging.decode_image, drawn)

    @staticmethod
    def _give_up(item_id: int) -> None:
        with session_scope() as session:
            item = session.get(ClothingItem, item_id)
            if item is not None:
                item.flatten_state = "failed"
                if item.flat_is_drawing:  # earlier versions showed the AI's drawing; go back to the photo
                    item.show_flat = False

    @staticmethod
    def _store(item_id: int, source: str, flat: Image.Image) -> bool:
        path = imaging.store_picture(flat, FLAT_PREFIX)
        previous, changed = path, False
        with session_scope() as session:
            item = session.get(ClothingItem, item_id)
            # Turned, recut or deleted meanwhile: this picture no longer matches the item.
            if item is not None and item.cutout_path == source:
                previous, item.flat_path, item.show_flat, item.flatten_state = item.flat_path, path, True, ""
            else:
                changed = item is not None
        imaging.delete_picture(previous)
        return changed
