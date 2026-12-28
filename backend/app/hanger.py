"""The hanger inside a top, dress or jacket. It shows wherever the cloth doesn't cover it, such as between two straps."""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal

import cv2
import numpy as np
from PIL import Image, ImageDraw

WOOD, EDGE, SHINE = "#a9794d", "#7b5230", "#c39a6e"
_FINE = 3  # drawn this much larger first, for smooth edges
_ROOT = 6  # how far below the clothes' line the arms leave the neck
_SLOPE = math.tan(math.radians(17))
_ARM = 7  # half as thick as an arm
_STRAP = 4  # how much of a strap lies on top of the arm
_LOWEST = 50  # how far clothes may move down for the arms

Side = tuple[float, float]  # how far from the middle, and how far below the top of the cloth


@dataclass
class Hold:
    """How a piece hangs. Everything is measured in the pixels of the picture it was found in."""

    how: Literal["inside", "arms", "clips"]
    middle: float  # from the left of the piece
    left: Side = (0, 0)
    right: Side = (0, 0)
    drop: float = 0  # how far below the clothes' line the piece starts


def find(piece: Image.Image, middle: float) -> Hold:
    """Where a hanger holds this piece. `inside` means that the clothes hide its arms."""
    cloth = np.asarray(piece.getchannel("A")) > 60
    inside = Hold("inside", middle)
    if not cloth.any() or min(cloth.shape) < 60:
        return inside
    top = np.where(cloth.any(axis=0), cloth.argmax(axis=0), cloth.shape[0])
    high = np.where(top < 45)[0]
    centre = (int(high[0]) + int(high[-1])) // 2
    left, right = centre - _peak(top[centre::-1]), centre + _peak(top[centre:])
    if right - left < 20:
        return inside
    low = float(np.percentile(top[left : right + 1], 90))
    depth = low - max(top[left], top[right])
    if low >= 25 and depth < 12 and abs(int(top[left]) - int(top[right])) >= 12:
        # One strap is missing in the photo, so nothing could hang from the other. Its body is what's held.
        return _clipped(cloth, int(low))
    if _strapless(cloth, low):
        return _clipped(cloth, 0)
    bare = _width(cloth, 40) < 1.8 * (right - left)
    if low < (26 if bare else 50):
        return inside
    axis = (left + right) / 2  # a piece hangs with the middle of its straps under the hook
    half = (right - left) / 2
    level = (float(top[left]) + float(top[right])) / 2
    drop = _ROOT + _SLOPE * half - _ARM - _STRAP - level
    return Hold("arms", axis, (half, float(top[left])), (half, float(top[right])), min(_LOWEST, max(0, drop)))


def straps_lost(photo: Image.Image, smoothed: Image.Image) -> bool:
    """Whether smoothing cut off thin straps, which it does when they lie a little differently in its drawing."""
    before = _straps(photo)
    return before > 500 and _straps(smoothed) < 0.7 * before


def _straps(picture: Image.Image) -> int:
    """How much of the upper part is narrow and long, at a width of 400 pixels."""
    alpha = picture.getchannel("A")
    box = alpha.point(lambda a: 255 if a > 24 else 0).getbbox()
    if box is None:
        return 0
    alpha = alpha.crop(box)
    small = alpha.resize((400, max(1, round(alpha.height * 400 / alpha.width))), Image.Resampling.BOX)
    cloth = np.pad((np.asarray(small) > 127).astype(np.uint8), 24)
    body = cv2.morphologyEx(cloth, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (23, 23)))
    thin = (cloth & (1 - body))[: 24 + int(0.4 * small.height)]
    stats = cv2.connectedComponentsWithStats(thin)[2][1:]
    return int(stats[stats[:, cv2.CC_STAT_HEIGHT] >= 22, cv2.CC_STAT_AREA].sum())


def _peak(top: np.ndarray) -> int:
    """The highest place of the outermost strap, counted from the middle outwards."""
    high = np.where(top <= top.min() + 12)[0]
    starts = np.where(np.diff(high) > 1)[0]
    outer = high[starts[-1] + 1 :] if len(starts) else high
    best = outer[top[outer] == top[outer].min()]
    return int(best[len(best) // 2])


def _width(cloth: np.ndarray, row: int) -> int:
    across = np.where(cloth[min(row, len(cloth) - 1)])[0]
    return int(across[-1] - across[0]) if len(across) else 0


def _strapless(cloth: np.ndarray, low: float) -> bool:
    """Whether it starts straight across the chest, without a neck or shoulders."""
    start = _width(cloth, 10)
    return low < 30 and start > 0.7 * _width(cloth, 80) and start > 0.75 * _width(cloth, 140)


def _clipped(cloth: np.ndarray, start: int) -> Hold:
    """Held by two clips near the ends of its upper edge, which is at `start`."""
    across = np.where(cloth[min(start + 10, len(cloth) - 1)])[0]
    middle = (float(across[0]) + float(across[-1])) / 2
    half = max(30.0, 0.36 * (across[-1] - across[0]))

    def edge(x: float) -> float:
        column = cloth[start:, min(max(0, round(x)), cloth.shape[1] - 1)]
        return start + float(column.argmax())

    return Hold("clips", middle, (half, edge(middle - half)), (half, edge(middle + half)), -start)


def draw(size: tuple[int, int], line: int, hold: Hold) -> tuple[Image.Image, Image.Image | None]:
    """What is behind the clothes, and what is in front of them. Clothes start `line` pixels from the top.

    The hook above it is drawn in frontend/src/lib/cloth-rail.ts, along with the clips of trousers and skirts.
    """
    large = size[0] * _FINE, size[1] * _FINE
    behind = Image.new("RGBA", large)
    pen = ImageDraw.Draw(behind)
    x = size[0] / 2
    y = line + hold.drop
    if hold.how == "clips":
        front = Image.new("RGBA", large)
        _clips(pen, ImageDraw.Draw(front), x, line, [(x - hold.left[0], y + hold.left[1]), (x + hold.right[0], y + hold.right[1])])
        return behind.resize(size, Image.Resampling.LANCZOS), front.resize(size, Image.Resampling.LANCZOS)
    if hold.how == "arms":
        for way, (out, below) in ((-1, hold.left), (1, hold.right)):
            _arm(pen, x, way, line + _ROOT, out, y + below + _STRAP + _ARM)
    _shape(pen, [(x - 24, line + 22), (x - 21, line - 2), (x - 14, line - 22), (x - 6, line - 29), (x + 6, line - 29), (x + 14, line - 22), (x + 21, line - 2), (x + 24, line + 22)])
    return behind.resize(size, Image.Resampling.LANCZOS), None


def _shape(pen: ImageDraw.ImageDraw, points: list[tuple[float, float]]) -> None:
    corners = [(px * _FINE, py * _FINE) for px, py in points]
    pen.polygon(corners, fill=WOOD)
    pen.line([*corners, corners[0]], fill=EDGE, width=2 * _FINE, joint="curve")


def _arm(pen: ImageDraw.ImageDraw, x: float, way: int, root: float, out: float, at: float) -> None:
    """One arm, from the neck to just past the strap that lies on it."""
    end = min(out + 40, x - 12)
    along = np.linspace(0, end, 60)
    middle = root + (at - root) * (along / out) ** 1.12
    half = np.interp(along, [0, out, end], [_ARM + 3, _ARM, _ARM - 1])
    half *= np.sqrt(np.clip((end - along) / 8, 0, 1))  # a round tip
    upper = [(x + way * a, m - h) for a, m, h in zip(along, middle, half, strict=True)]
    lower = [(x + way * a, m + h) for a, m, h in zip(along, middle, half, strict=True)]
    _shape(pen, upper + lower[::-1])
    pen.line([(px * _FINE, (py + 4) * _FINE) for px, py in upper[4:-8]], fill=SHINE, width=2 * _FINE, joint="curve")


def _clips(back: ImageDraw.ImageDraw, front: ImageDraw.ImageDraw, x: float, line: int, at: list[tuple[float, float]]) -> None:
    """A metal bar with two clips, like the one for trousers."""
    bar = line - 24
    for y, color, thick in ((bar, "#7f858c", 9), (bar - 2, "#e6eaee", 3)):
        back.line([((at[0][0] - 6) * _FINE, y * _FINE), ((at[1][0] + 6) * _FINE, y * _FINE)], fill=color, width=thick * _FINE)
    for cx, cy in at:
        box = [(cx - 13) * _FINE, (bar - 8) * _FINE, (cx + 13) * _FINE, (cy + 18) * _FINE]
        for n in range(int(box[0]), int(box[2]) + 1):
            part = (n - box[0]) / (box[2] - box[0])
            tone = np.interp(part, [0, 0.4, 1], [0x90, 0xF0, 0x7E])
            front.line([(n, box[1]), (n, box[3])], fill=(int(tone), int(tone) + 3, int(tone) + 7, 255))
        front.rectangle(box, outline="#5d6268", width=2 * _FINE)
