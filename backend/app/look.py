"""A first guess at what a garment is, from its outline and colors alone. Used when there is no AI to ask."""
from __future__ import annotations

import colorsys
from collections import Counter

import cv2
import numpy as np
from PIL import Image

from .ai.colors import COLOR_HEX
from .schemas import ClothingTags

_SIZE = 200
# Real cloth in a real room is duller than a paint chart, so these are colors as a phone sees them.
_ON_CLOTH = (
    ("black", "141416"), ("black", "24222a"), ("charcoal", "33343a"), ("charcoal", "504d4a"), ("gray", "85827b"),
    ("gray", "a3a3a3"), ("white", "f1f1ef"), ("white", "d9d9da"), ("cream", "d4cbb8"), ("beige", "a8a194"),
    ("brown", "5a4636"), ("tan", "a98b66"), ("navy", "252c42"), ("blue", "57697c"), ("blue", "40567a"), ("blue", "5b6670"),
    ("light blue", "a3b6c9"), ("green", "53605a"), ("green", "35503e"), ("olive", "54543a"), ("burgundy", "6e2c36"),
    ("burgundy", "8d3f48"), ("red", "b3282f"), ("pink", "d9b0b4"), ("purple", "4d3a63"),
)
_KNOWN = [(n, h) for n, h in COLOR_HEX.items() if n not in ("denim", "indigo", "maroon", "camel", "ivory", "gold", "silver")]
_NAMES, _VALUES = zip(*_KNOWN, *_ON_CLOTH, strict=True)


def _to_lab(rgb: np.ndarray) -> np.ndarray:
    return cv2.cvtColor((rgb.reshape(1, -1, 3) / 255).astype(np.float32), cv2.COLOR_RGB2LAB)[0]


_PALETTE = _to_lab(np.array([[int(v[i : i + 2], 16) for i in (0, 2, 4)] for v in _VALUES], np.float32))


def _colors(rgb: np.ndarray) -> list[str]:
    """Color names by how much of the garment they cover."""
    lab = _to_lab(rgb)
    # Folds and shadows change how light a fabric looks more than they change its hue.
    weights = np.array([0.7, 1.35, 1.35], np.float32)
    distance = np.linalg.norm((lab[:, None] - _PALETTE[None]) * weights, axis=2)
    counts = Counter(_NAMES[n] for n in distance.argmin(axis=1))
    total = sum(counts.values())
    ranked = [(name, n / total) for name, n in counts.most_common(6)]
    first = ranked[0][0]
    seen = [first]
    for name, share in ranked[1:]:
        if share < 0.14 or len(seen) == 3:
            break
        if all(_differ(name, other) for other in seen):  # not just the same fabric in shadow
            seen.append(name)
    return seen


def _differ(a: str, b: str) -> bool:
    one, two = (colorsys.rgb_to_hls(*(int(COLOR_HEX[n][i : i + 2], 16) / 255 for i in (0, 2, 4))) for n in (a, b))
    hue = abs(one[0] - two[0])
    gray = one[2] < 0.2 or two[2] < 0.2
    return abs(one[1] - two[1]) > 0.38 or (not gray and min(hue, 1 - hue) > 0.12)


def _is_two_legs(row: np.ndarray) -> bool:
    """Whether a line across the garment crosses two pieces of about the same width. A sleeve is much narrower."""
    edges = np.flatnonzero(np.diff(np.concatenate(([0], row.astype(np.int8), [0]))))
    widths = edges[1::2] - edges[::2]
    return len(widths) == 2 and min(widths) > 0.5 * max(widths)


def _category(mask: np.ndarray) -> str:
    rows, columns = np.where(mask)
    shape = mask[rows.min() : rows.max() + 1, columns.min() : columns.max() + 1]
    height, width = shape.shape
    clean = cv2.morphologyEx(shape.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8)).astype(bool)
    lower = clean[int(height * 0.6) : int(height * 0.95)]
    legs = np.mean([_is_two_legs(row) for row in lower]) if len(lower) else 0
    if legs > 0.5 and height > width * 1.05:
        return "bottom"
    if height > width * 2.1:  # trousers folded or with the legs together
        return "bottom"
    if width > height * 1.35:
        return "shoes"
    return "top"


def guess(cutout: Image.Image) -> ClothingTags:
    small = cutout.convert("RGBA")
    small.thumbnail((_SIZE, _SIZE))
    pixels = np.asarray(small)
    mask = pixels[..., 3] > 200
    if mask.mean() < 0.01:
        return ClothingTags(category="top")
    # The outer edge blends into the background, which would add colors that aren't there.
    inside = cv2.erode(mask.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
    colors = _colors(pixels[..., :3][inside if inside.any() else mask].astype(np.float32))
    return ClothingTags(category=_category(mask), primary_color=colors[0], secondary_colors=colors[1:])
