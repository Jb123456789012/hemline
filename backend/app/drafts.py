"""Scanned photos waiting for review. Kept on disk so a refresh doesn't lose them."""
from __future__ import annotations

import json
import re
import shutil
import time
import uuid
from pathlib import Path
from typing import Any

from PIL import Image

from . import config, imaging, look
from .schemas import ClothingTags, DraftOut

_ID = re.compile(r"^[0-9a-f]{32}$")
MAX_AGE_SECONDS = 7 * 24 * 3600


def _paths(draft_id: str) -> tuple[Path, Path, Path]:
    base = config.DRAFTS_DIR
    return base / f"{draft_id}.json", base / f"{draft_id}.jpg", base / f"{draft_id}.png"


def create(image: Image.Image, person_id: int) -> DraftOut:
    draft_id = uuid.uuid4().hex
    meta_path, photo, cutout_path = _paths(draft_id)
    imaging.save_jpeg(image, photo)
    cutout = imaging.make_cutout(image)
    imaging.save_cutout(cutout.image, cutout_path)
    imaging.save_thumb(cutout_path)
    guess = look.guess(cutout.image) if cutout.ok else None
    _write(
        meta_path,
        {
            "cutoutOk": cutout.ok,
            "warning": cutout.warning,
            "personId": person_id,
            "guess": guess.model_dump(by_alias=True) if guess else None,
        },
    )
    draft = get(draft_id)
    assert draft is not None
    return draft


def _write(path: Path, meta: dict[str, Any]) -> None:
    path.write_text(json.dumps(meta), encoding="utf-8")


def get(draft_id: str) -> DraftOut | None:
    if not _ID.match(draft_id):
        return None
    meta_path, photo, cutout = _paths(draft_id)
    if not (meta_path.exists() and photo.exists() and cutout.exists()):
        return None
    meta, back = json.loads(meta_path.read_text(encoding="utf-8")), _back_file(draft_id)
    return DraftOut.model_validate(
        {
            "id": draft_id,
            "imageUrl": f"/storage/drafts/{photo.name}",
            "cutoutUrl": f"/storage/drafts/{cutout.name}?v={cutout.stat().st_mtime_ns}",  # it changes when turned
            "backUrl": f"/storage/drafts/{back.name}?v={back.stat().st_mtime_ns}" if back.exists() else None,
            **meta,
        }
    )


def belongs_to(draft_id: str, person_id: int) -> bool:
    if get(draft_id) is None:
        return False
    return json.loads(_paths(draft_id)[0].read_text(encoding="utf-8")).get("personId", 1) == person_id


def cutout_path(draft_id: str) -> Path:
    return _paths(draft_id)[2]


def _label_file(draft_id: str) -> Path:
    return config.DRAFTS_DIR / f"{draft_id}.label.jpg"


def label_photo(draft_id: str) -> Path | None:
    """The close-up of its label, if one was taken. It's only needed until the item is saved."""
    path = _label_file(draft_id)
    return path if path.exists() else None


def add_label_photo(draft_id: str, image: Image.Image) -> None:
    imaging.save_jpeg(image, _label_file(draft_id))


def _back_file(draft_id: str) -> Path:
    return config.DRAFTS_DIR / f"{draft_id}.back.jpg"


def set_back(draft_id: str, image: Image.Image | None) -> DraftOut | None:
    """Keep a photo of the back with a scan, or take it off again. Its background is removed after the item is saved."""
    if image is None:
        _back_file(draft_id).unlink(missing_ok=True)
    else:
        imaging.save_jpeg(image, _back_file(draft_id))
    return get(draft_id)


def promote_back(draft_id: str) -> str:
    """Move the photo of the back into the closet, and return its stored path. "" when there is none."""
    source = _back_file(draft_id)
    if not source.exists():
        return ""
    name = f"{uuid.uuid4().hex}.jpg"
    shutil.move(source, config.ITEMS_DIR / name)
    return f"items/{name}"


def rotation(draft_id: str) -> int:
    return json.loads(_paths(draft_id)[0].read_text(encoding="utf-8")).get("rotation", 0)


def rotated_by_hand(draft_id: str) -> bool:
    return bool(json.loads(_paths(draft_id)[0].read_text(encoding="utf-8")).get("rotatedByHand"))


def rotate(draft_id: str, degrees: int, by_hand: bool) -> DraftOut | None:
    """Turn a draft's cutout clockwise. The photo itself stays as it was taken."""
    if get(draft_id) is None:
        return None
    meta_path, _, cutout = _paths(draft_id)
    with Image.open(cutout) as image:
        turned = imaging.turn(image, degrees)
    imaging.save_cutout(turned, cutout)
    imaging.save_thumb(cutout)
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    meta["rotation"] = (meta.get("rotation", 0) + degrees) % 360
    meta["rotatedByHand"] = by_hand or meta.get("rotatedByHand", False)
    _write(meta_path, meta)
    return get(draft_id)


def save_label(draft_id: str, label: dict[str, str]) -> DraftOut | None:
    """Put what a label says into the tags. A blank never replaces something that was read before."""
    meta_path = _paths(draft_id)[0]
    if not meta_path.exists():
        return None
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    if meta.get("tags"):
        meta["tags"].update({name: value for name, value in label.items() if value})
        _write(meta_path, meta)
    return get(draft_id)


def save_tags(draft_id: str, tags: ClothingTags, provider: str, model: str) -> DraftOut | None:
    meta_path = _paths(draft_id)[0]
    if not meta_path.exists():
        return None
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    meta.update(tags=tags.model_dump(by_alias=True), provider=provider, model=model)
    _write(meta_path, meta)
    return get(draft_id)


def print_was_read(draft_id: str) -> bool:
    """Whether AI looked for words and graphics on it. A scan tagged by an earlier version doesn't have them."""
    return "printText" in (json.loads(_paths(draft_id)[0].read_text(encoding="utf-8")).get("tags") or {})


def list_all(person_id: int) -> list[DraftOut]:
    files = sorted(config.DRAFTS_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime)
    return [draft for path in files if belongs_to(path.stem, person_id) and (draft := get(path.stem))]


def promote(draft_id: str) -> tuple[str, str]:
    """Move a draft into the closet and return its stored (photo, cutout) paths."""
    meta_path, photo, cutout = _paths(draft_id)
    for source in (photo, cutout, imaging.thumb_path(cutout)):
        shutil.move(source, config.ITEMS_DIR / source.name)
    meta_path.unlink(missing_ok=True)
    _label_file(draft_id).unlink(missing_ok=True)
    return f"items/{photo.name}", f"items/{cutout.name}"


def discard(draft_id: str) -> None:
    if not _ID.match(draft_id):
        return
    meta_path, photo, cutout = _paths(draft_id)
    for path in (meta_path, photo, cutout, imaging.thumb_path(cutout), _label_file(draft_id), _back_file(draft_id)):
        path.unlink(missing_ok=True)


def remove_expired() -> None:
    cutoff = time.time() - MAX_AGE_SECONDS
    for path in config.DRAFTS_DIR.iterdir():
        if path.is_file() and path.stat().st_mtime < cutoff:
            path.unlink(missing_ok=True)
