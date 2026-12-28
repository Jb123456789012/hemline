"""The pictures of clothes in the closet: everything about equally large, and hung the way it hangs on a rail.

They are made from an item's own picture in the background, or when they are asked for before that. They can be thrown
away at any time.
"""
from __future__ import annotations

import io
import logging
import re
import threading
from pathlib import Path
from queue import SimpleQueue
from typing import Literal

from PIL import Image

from . import config, hanger, imaging
from .db import session_scope
from .hang import legs_together, sleeves_down
from .models import FLAT_PREFIX, ClothingItem
from .pajamas import worn_as
from .straps import straps_lost

Way = Literal["even", "hung"]
Kind = Literal["top", "bottom", "other"]

VERSION = 2  # raise it when the pictures come out differently, so phones ask for them again
EVEN = (640, 800)
HUNG = (640, 900)
TOP_LINE = 150  # where clothes start below the rail in a hung picture; also in frontend/src/lib/cloth-rail.ts
_SAME = 265_000  # pixels of cloth in an even picture
_SMALLER = 180_000  # the same for shoes and accessories, which would look huge next to a jacket
_NAME = re.compile(r"[\w-]{1,80}")
_making = threading.Semaphore(2)  # the first look at a large closet asks for everything at once
log = logging.getLogger(__name__)


def kind_of(item: ClothingItem) -> Kind:
    category = worn_as(item)
    if category in ("top", "outerwear"):
        return "top"
    return "bottom" if category == "bottom" else "other"


def url(item: ClothingItem, way: Way) -> str:
    return f"/api/shown/{way}/{kind_of(item)}/{Path(item.picture_path).stem}.webp?v={VERSION}"


def _path(way: Way, kind: Kind, name: str) -> Path:
    return config.SHOWN_DIR / f"{name}.{way}-{kind}-{VERSION}.webp"


def _weight(image: Image.Image) -> float:
    """How many pixels the cloth itself covers."""
    return sum(n * count for n, count in enumerate(image.getchannel("A").histogram())) / 255


def _posed(picture: Image.Image, kind: Kind) -> tuple[Image.Image, float]:
    if kind == "top":
        return sleeves_down(picture)
    if kind == "bottom":
        return legs_together(picture)
    image = picture.convert("RGBA")
    box = image.getchannel("A").point(lambda a: 255 if a > 24 else 0).getbbox() or (0, 0, *image.size)
    image = image.crop(box)
    return image, image.width / 2


def draw(picture: Image.Image, way: Way, kind: Kind) -> Image.Image:
    return _placed(*_posed(picture, kind), way, kind)


def _placed(piece: Image.Image, axis: float, way: Way, kind: Kind) -> Image.Image:
    wide, high = EVEN if way == "even" else (HUNG[0], HUNG[1] - TOP_LINE)
    cloth = _SMALLER if kind == "other" else _SAME
    scale = min(wide / piece.width, high / piece.height, (cloth / max(1.0, _weight(piece))) ** 0.5)
    if way == "hung" and kind != "other":  # its middle hangs under the hook
        scale = min(scale, wide / 2 / max(axis, piece.width - axis))
    piece = piece.resize((max(1, round(piece.width * scale)), max(1, round(piece.height * scale))), Image.Resampling.LANCZOS)
    axis *= scale
    if way == "hung" and kind == "top":
        return _on_hanger(piece, axis)
    if way == "even":
        canvas, at = Image.new("RGBA", EVEN), ((EVEN[0] - piece.width) // 2, (EVEN[1] - piece.height) // 2)
    elif kind == "other":  # stands on a shelf
        canvas, at = Image.new("RGBA", HUNG), ((HUNG[0] - piece.width) // 2, HUNG[1] - piece.height)
    else:
        canvas, at = Image.new("RGBA", HUNG), (round(HUNG[0] / 2 - axis), TOP_LINE)
    canvas.paste(piece, at)
    return canvas


def _on_hanger(piece: Image.Image, axis: float) -> Image.Image:
    wide, high = HUNG[0], HUNG[1] - TOP_LINE
    hold = hanger.find(piece, axis)
    # Where the hanger moves it down or aside, a large piece needs to be a little smaller to fit.
    scale = min(1.0, (high - hold.drop) / piece.height, wide / 2 / max(hold.middle, piece.width - hold.middle))
    if scale < 1:
        piece = piece.resize((max(1, round(piece.width * scale)), max(1, round(piece.height * scale))), Image.Resampling.LANCZOS)
        hold = hanger.find(piece, axis * scale)
    behind, front = hanger.draw(HUNG, TOP_LINE, hold)
    cloth = Image.new("RGBA", HUNG)
    cloth.paste(piece, (round(wide / 2 - hold.middle), round(TOP_LINE + hold.drop)))
    behind.alpha_composite(cloth)
    if front:
        behind.alpha_composite(front)
    return behind


def picture(way: Way, kind: Kind, name: str) -> Path | None:
    """The file with this picture, made now if need be. None when there is no such item."""
    if not _NAME.fullmatch(name):
        return None
    path = _path(way, kind, name)
    return path if path.exists() or _make(kind, name) else None


def _make(kind: Kind, name: str) -> bool:
    """Makes both pictures of an item. Letting the sleeves down is most of the work, and both need it."""
    source = config.ITEMS_DIR / f"{name}.png"
    ways: tuple[Way, ...] = ("hung", "even")
    with _making:
        missing = [way for way in ways if not _path(way, kind, name).exists()]
        if not missing:
            return True
        try:
            # Read first, because Windows can't delete a file that is open.
            with Image.open(io.BytesIO(source.read_bytes())) as image:
                image.load()
            piece, axis = _posed(_with_straps(image, name) if kind == "top" else image, kind)
        except FileNotFoundError:
            return False
        for way in missing:
            path = _path(way, kind, name)
            fresh = path.with_suffix(f".{threading.get_ident()}.tmp")
            _placed(piece, axis, way, kind).save(fresh, "WEBP", quality=86)
            fresh.replace(path)
        if source.exists():
            return True
        for way in ways:  # the item was deleted meanwhile
            _path(way, kind, name).unlink(missing_ok=True)
        return False


def _with_straps(image: Image.Image, name: str) -> Image.Image:
    """The photo itself instead, when this is a smoothed picture that lost its straps."""
    if not name.startswith(FLAT_PREFIX):
        return image
    with session_scope() as session:
        item = session.query(ClothingItem).filter(ClothingItem.flat_path == f"items/{name}.png").first()
        path = config.STORAGE_DIR / item.cutout_path if item else None
    if path is None or not path.exists():
        return image
    with Image.open(io.BytesIO(path.read_bytes())) as photo:
        photo = photo.convert("RGBA")
    return photo if straps_lost(photo, image.convert("RGBA")) else image


# --- Ahead of time, so the closet never has to wait for them ---

_queue: SimpleQueue[tuple[Kind, str]] = SimpleQueue()
_queued: set[tuple[Kind, str]] = set()
_starting = threading.Lock()
_worker: threading.Thread | None = None


def prepare(item: ClothingItem) -> None:
    """Has an item's pictures made in the background, unless that was already asked for."""
    global _worker
    wanted = kind_of(item), Path(item.picture_path).stem
    with _starting:
        if wanted in _queued:
            return
        _queued.add(wanted)
        _queue.put(wanted)
        if _worker is None:
            _worker = threading.Thread(target=_work, name="closet pictures", daemon=True)
            _worker.start()


def prepare_all() -> None:
    """For clothes from before these pictures existed. The newest come first, as in the closet."""
    with session_scope() as session:
        for item in session.query(ClothingItem).order_by(ClothingItem.id.desc()):
            prepare(item)


def _work() -> None:
    while True:
        kind, name = _queue.get()
        try:
            _make(kind, name)
        except Exception:  # it is tried again when the picture is asked for
            log.exception("A closet picture couldn't be made")
