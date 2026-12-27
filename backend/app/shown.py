"""The pictures of clothes in the closet: everything about equally large, and hung the way it hangs on a rail.

They are made from an item's own picture when they are first asked for, and can be thrown away at any time.
"""
from __future__ import annotations

import logging
import re
import threading
from pathlib import Path
from typing import Literal

from PIL import Image

from . import config, imaging
from .hang import legs_together, sleeves_down
from .models import ClothingItem

Way = Literal["even", "hung"]
Kind = Literal["top", "bottom", "other"]

VERSION = 1  # raise it when the pictures come out differently, so phones ask for them again
EVEN = (640, 800)
HUNG = (640, 900)
TOP_LINE = 150  # where clothes start below the rail in a hung picture; also in frontend/src/app/closet/rail.tsx
_SAME = 265_000  # pixels of cloth in an even picture
_SMALLER = 180_000  # the same for shoes and accessories, which would look huge next to a jacket
_NAME = re.compile(r"[\w-]{1,80}")
_making = threading.Semaphore(2)  # the first look at a large closet asks for everything at once
log = logging.getLogger(__name__)


def kind_of(item: ClothingItem) -> Kind:
    if item.category in ("top", "outerwear"):
        return "top"
    return "bottom" if item.category == "bottom" else "other"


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
    piece, axis = _posed(picture, kind)
    wide, high = EVEN if way == "even" else (HUNG[0], HUNG[1] - TOP_LINE)
    cloth = _SMALLER if kind == "other" else _SAME
    scale = min(wide / piece.width, high / piece.height, (cloth / max(1.0, _weight(piece))) ** 0.5)
    if way == "hung" and kind != "other":  # its middle hangs under the hook
        scale = min(scale, wide / 2 / max(axis, piece.width - axis))
    piece = piece.resize((max(1, round(piece.width * scale)), max(1, round(piece.height * scale))), Image.Resampling.LANCZOS)
    axis *= scale
    if way == "even":
        canvas, at = Image.new("RGBA", EVEN), ((EVEN[0] - piece.width) // 2, (EVEN[1] - piece.height) // 2)
    elif kind == "other":  # stands on a shelf
        canvas, at = Image.new("RGBA", HUNG), ((HUNG[0] - piece.width) // 2, HUNG[1] - piece.height)
    else:
        canvas, at = Image.new("RGBA", HUNG), (round(HUNG[0] / 2 - axis), TOP_LINE)
    canvas.paste(piece, at)
    return canvas


def picture(way: Way, kind: Kind, name: str) -> Path | None:
    """The file with this picture, made now if need be. None when there is no such item."""
    if not _NAME.fullmatch(name):
        return None
    path, source = _path(way, kind, name), config.ITEMS_DIR / f"{name}.png"
    if path.exists():
        return path
    with _making:
        if path.exists():
            return path
        try:
            with Image.open(source) as image:
                drawn = draw(image, way, kind)
        except FileNotFoundError:
            return None
        fresh = path.with_suffix(f".{threading.get_ident()}.tmp")
        drawn.save(fresh, "WEBP", quality=86)
        fresh.replace(path)
    return path
