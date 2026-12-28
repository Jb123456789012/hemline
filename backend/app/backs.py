"""Photos of the back of clothes. They are optional, so nothing ever waits for them.

A photo is kept at once and shown as it is. Its background is removed afterwards, once the item is in the closet.
"""
from __future__ import annotations

import logging
import threading
import uuid
from pathlib import Path

from PIL import Image

from . import config, imaging
from .db import session_scope
from .models import ClothingItem

_cutting = threading.Lock()  # one at a time, so scans that go on meanwhile keep most of the computer
log = logging.getLogger(__name__)


def keep(photo: Image.Image) -> str:
    """Store a photo in the closet, and return its storage path."""
    name = f"{uuid.uuid4().hex}.jpg"
    imaging.save_jpeg(photo, config.ITEMS_DIR / name)
    return f"items/{name}"


def delete(image_path: str, cutout_path: str) -> None:
    if image_path:
        (config.STORAGE_DIR / image_path).unlink(missing_ok=True)
    imaging.delete_picture(cutout_path)


def _turn_like_front(back: Image.Image, item: ClothingItem) -> int:
    """Both sides are nearly always photographed the same way, so the back is turned like the front was."""
    try:
        with Image.open(config.STORAGE_DIR / item.image_path) as front:
            same = (front.width > front.height) == (back.width > back.height)
    except OSError:
        return 0
    return item.rotation if same else 0


def cut_waiting() -> None:
    """Remove the background of every back that still has one."""
    with _cutting:
        with session_scope() as session:
            waiting = session.query(ClothingItem.id).filter(ClothingItem.back_image_path != "", ClothingItem.back_cutout_path == "")
            ids = [row.id for row in waiting]
        for item_id in ids:
            try:
                _cut(item_id)
            except Exception:  # the photo itself is shown until this works, and it's tried again at the next start
                log.exception("The background of a photo of the back couldn't be removed")


def _cut(item_id: int) -> None:
    with session_scope() as session:
        item = session.get(ClothingItem, item_id)
        if item is None or not item.back_image_path or item.back_cutout_path:
            return
        source = item.back_image_path
        photo = imaging.decode_image(Path(config.STORAGE_DIR / source).read_bytes())
        degrees = _turn_like_front(photo, item)
    made = imaging.store_picture(imaging.make_cutout(photo, degrees).image)
    with session_scope() as session:
        # Only if it still is the same photo. It may have been replaced or removed meanwhile.
        kept = session.query(ClothingItem).filter(
            ClothingItem.id == item_id, ClothingItem.back_image_path == source, ClothingItem.back_cutout_path == ""
        ).update({"back_cutout_path": made})
    if not kept:
        imaging.delete_picture(made)
