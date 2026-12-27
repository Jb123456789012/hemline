"""Lets sleeves and trouser legs hang down, the way they do on a hanger. Every pixel still comes from the photo."""
from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter1d

_WORK = 840  # longest side while working
_FINE = 2  # how much closer than the picture's own pixels the sleeve is followed, so it doesn't tear


@dataclass
class _Sleeve:
    shoulder: np.ndarray
    armpit: np.ndarray
    axis: np.ndarray  # from the shoulder to the cuff
    length: float
    depth: float  # of the armhole
    alone: np.ndarray  # which pixels belong to it
    area: np.ndarray  # the same with a little of the body, so the two join without a gap
    turn: float  # in radians


def _solid(alpha: np.ndarray) -> np.ndarray:
    count, parts, stats, _ = cv2.connectedComponentsWithStats((alpha > 127).astype(np.uint8))
    if count < 2:
        return np.zeros(alpha.shape, np.uint8)
    return (parts == 1 + int(stats[1:, cv2.CC_STAT_AREA].argmax())).astype(np.uint8)


def _armpits(solid: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
    """The deepest corner on each side of the body, where the sleeve and the side seam meet."""
    height, width = solid.shape
    contour = max(cv2.findContours(solid, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0], key=cv2.contourArea)
    contour = cv2.approxPolyDP(contour, 1.5, True)
    hull = cv2.convexHull(contour, returnPoints=False)
    try:
        defects = cv2.convexityDefects(contour, np.sort(hull, axis=0)[::-1])
    except cv2.error:
        return None
    if defects is None:
        return None
    middle = _middle(solid)
    found: dict[bool, tuple[float, np.ndarray]] = {}
    for start, end, far, depth in defects.reshape(-1, 4):
        a, b, corner = contour[start][0], contour[end][0], contour[far][0].astype(float)
        depth /= 256
        left = corner[0] < middle
        # One end of the hollow is the hem, well below the corner. The other is the cuff, further out.
        if depth < 0.03 * max(width, height) or max(a[1], b[1]) < corner[1] + 0.15 * height:
            continue
        cuff = a if a[1] < b[1] else b
        if abs(cuff[0] - middle) < abs(corner[0] - middle) or (cuff[0] < middle) != left:
            continue
        if min(abs(a[0] - middle), abs(b[0] - middle)) > abs(corner[0] - middle) + 0.12 * width:
            continue
        if depth > found.get(left, (0.0, corner))[0]:
            found[left] = depth, corner
    if len(found) < 2:
        return None
    return found[True][1], found[False][1]


def _middle(solid: np.ndarray) -> float:
    """The line down the front, judged by the hem rather than by sleeves that lie differently."""
    rows = np.where(solid.any(axis=1))[0]
    low = solid[int(rows[0] + 0.25 * (rows[-1] - rows[0])) :]
    columns = low.sum(axis=0)
    strong = np.where(columns > 0.75 * np.percentile(columns, 95))[0]
    return float(strong.mean())


def _sleeve(solid: np.ndarray, armpit: np.ndarray, body: float) -> _Sleeve | None:
    """The left sleeve."""
    height, width = solid.shape
    # The seam runs up from the armpit and a little inwards.
    steps = np.arange(4, height)
    line = armpit + steps[:, None] * np.array([np.sin(np.radians(11)), -np.cos(np.radians(11))])
    line = line[(line[:, 1] >= 0) & (line[:, 0] < width)].astype(int)
    inside = solid[line[:, 1], line[:, 0]] > 0
    if not inside.any():
        return None
    end = len(inside) if inside[inside.argmax() :].all() else int(inside.argmax() + (~inside[inside.argmax() :]).argmax())
    shoulder = line[end - 1].astype(float)
    depth = float(np.hypot(*(armpit - shoulder)))
    if not 0.15 * body < depth < 0.9 * body:
        return None
    cut = solid.copy()
    toward = (shoulder - armpit) / depth
    cv2.line(cut, *(tuple(int(v) for v in np.round(p)) for p in (armpit - 4 * toward, shoulder + 6 * toward)), 0, 3)
    count, parts, stats, _ = cv2.connectedComponentsWithStats(cut, connectivity=4)
    if count < 3:
        return None
    outer = [n for n in range(1, count) if stats[n, 0] < armpit[0] - 0.05 * body and stats[n, 0] + stats[n, 2] < armpit[0] + 0.35 * body]
    if not outer:
        return None
    label = max(outer, key=lambda n: stats[n, cv2.CC_STAT_AREA])
    ys, xs = np.where(parts == label)
    if len(xs) < 0.02 * solid.sum():
        return None
    points = np.stack([xs, ys], axis=1).astype(float)
    root = (shoulder + armpit) / 2
    away = np.hypot(*(points - root).T)
    cuff = points[away > np.percentile(away, 90)].mean(axis=0)
    length = float(np.hypot(*(cuff - root)))
    axis = (cuff - root) / length
    leaning = np.degrees(np.arctan2(-axis[0], axis[1]))  # 0 hangs straight down, 90 sticks out to the side
    # Long sleeves hang almost straight. Short ones are too stiff for that.
    long = np.clip((length / depth - 0.9) / 0.9, 0, 1)
    rest = 30 + (5 - 30) * long
    alone = (parts == label).astype(np.uint8)
    area = cv2.dilate(alone, np.ones((9, 9))) & solid
    turn = min(max(0, leaning - rest), 14 + 90 * long)
    return _Sleeve(shoulder, armpit, axis, length, depth, alone, area, float(np.radians(turn)))


def _drape(picture: np.ndarray, solid: np.ndarray, sleeve: _Sleeve, room: int) -> np.ndarray:
    """The sleeve on its own, bent down at the shoulder, on a canvas with `room` around the picture."""
    height, width = solid.shape
    ys, xs = np.where(cv2.dilate(sleeve.area, np.ones((3, 3))) > 0)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    gx, gy = np.meshgrid(np.arange(x0, x1, 1 / _FINE), np.arange(y0, y1, 1 / _FINE))
    wanted = sleeve.area[np.clip(np.round(gy), 0, height - 1).astype(int), np.clip(np.round(gx), 0, width - 1).astype(int)] > 0
    source = np.stack([gx[wanted], gy[wanted]], axis=1)
    axis = sleeve.axis
    under = np.array([-axis[1], axis[0]])
    along, across = (source - sleeve.shoulder) @ axis, (source - sleeve.shoulder) @ under
    # The top edge keeps its length. The turn builds up over the first part of the sleeve, so the shoulder stays round.
    reach = 0.55 * sleeve.depth
    steps = np.linspace(0, max(1.0, along.max()), 800)
    share = np.clip(steps / reach, 0, 1)
    angles = sleeve.turn * share * share * (3 - 2 * share)

    def turned(vector: np.ndarray, by: np.ndarray) -> np.ndarray:
        # From sticking out to the left towards hanging down.
        c, s = np.cos(by), np.sin(by)
        return np.stack([c * vector[0] + s * vector[1], -s * vector[0] + c * vector[1]], axis=-1)

    spine = np.vstack([[0, 0], np.cumsum(turned(axis, (angles[1:] + angles[:-1]) / 2) * np.diff(steps)[:, None], axis=0)])
    at = np.clip(along, 0, None)
    moved = np.stack([np.interp(at, steps, spine[:, k]) for k in (0, 1)], axis=1) + np.minimum(along, 0)[:, None] * axis
    moved += across[:, None] * turned(under, np.interp(at, steps, angles))
    target = np.round(moved + sleeve.shoulder + room).astype(int)
    order = np.argsort(along, kind="stable")  # where cloth folds over itself, the part nearer the cuff lies in front
    ok = ((target >= 0) & (target < [width + 2 * room, height + 2 * room])).all(axis=1)
    order = order[ok[order]]
    lookup = np.full((height + 2 * room, width + 2 * room, 2), -1, np.float32)
    lookup[target[order, 1], target[order, 0]] = source[order]
    lookup = _mended(lookup)
    layer = cv2.remap(picture, lookup[..., 0], lookup[..., 1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
    layer[lookup[..., 0] < 0] = 0
    # The bent edge is a little ragged.
    edge = np.clip((cv2.GaussianBlur(layer[..., 3], (0, 0), 1.2) - 0.3) / 0.45, 0, 1)
    return layer * edge[..., None]


def _mended(lookup: np.ndarray) -> np.ndarray:
    """Fills the pinholes left where the outside of the bend is stretched."""
    for _ in range(2):
        known = (lookup[..., 0] >= 0).astype(np.float32)
        around = cv2.blur(known, (3, 3), borderType=cv2.BORDER_CONSTANT)
        mean = cv2.blur(lookup * known[..., None], (3, 3), borderType=cv2.BORDER_CONSTANT) / np.maximum(around, 1e-6)[..., None]
        lookup = np.where(((known == 0) & (around > 0.5))[..., None], mean, lookup).astype(np.float32)
    return lookup


def _over(below: np.ndarray, above: np.ndarray) -> np.ndarray:
    """Both with their colors already multiplied by their alpha."""
    return above + below * (1 - above[..., 3:])


def _load(cutout: Image.Image) -> tuple[np.ndarray, np.ndarray]:
    """The picture at working size with its colors multiplied by its alpha, and where the garment is."""
    small = cutout.convert("RGBA")
    small.thumbnail((_WORK, _WORK), Image.Resampling.LANCZOS)
    raw = np.pad(np.asarray(small).astype(np.float32) / 255, ((8, 8), (8, 8), (0, 0)))
    return np.dstack([raw[..., :3] * raw[..., 3:], raw[..., 3]]), _solid((raw[..., 3] * 255).astype(np.uint8))


def _finish(picture: np.ndarray, axis: float) -> tuple[Image.Image, float]:
    alpha = picture[..., 3:]
    colors = np.where(alpha > 0, picture[..., :3] / np.maximum(alpha, 1e-4), 0)
    done = Image.fromarray((np.clip(np.dstack([colors, alpha]), 0, 1) * 255).round().astype(np.uint8), "RGBA")
    box = done.getchannel("A").point(lambda a: 255 if a > 24 else 0).getbbox() or (0, 0, *done.size)
    return done.crop(box), axis - box[0]


def sleeves_down(cutout: Image.Image) -> tuple[Image.Image, float]:
    """A top or jacket with its sleeves down, and how far from the left its middle is.

    One without sleeves, or whose sleeves can't be told apart from the body, comes back as it is.
    """
    picture, solid = _load(cutout)
    if not solid.any():
        return _finish(picture, picture.shape[1] / 2)
    asis = _finish(picture, _middle(solid))
    armpits = _armpits(solid)
    if armpits is None:
        return asis
    body = float(armpits[1][0] - armpits[0][0])
    width = solid.shape[1]
    if body < 0.2 * width:
        return asis
    left = _sleeve(solid, armpits[0], body)
    right = _sleeve(solid[:, ::-1], np.array([width - 1 - armpits[1][0], armpits[1][1]]), body)
    middle = float(armpits[0][0] + armpits[1][0]) / 2
    if left is None or right is None:
        return asis
    if max(left.turn, right.turn) < np.radians(4):
        return _finish(picture, middle)
    room = solid.shape[0] // 2
    rest = solid & (1 - left.alone) & (1 - right.alone[:, ::-1])
    torso = picture * cv2.dilate(_solid(rest * 255), np.ones((5, 5)))[..., None]
    result = np.pad(torso, ((room, room), (room, room), (0, 0)))
    for sleeve, flip in ((left, False), (right, True)):
        layer = _drape(picture[:, ::-1] if flip else picture, solid, sleeve, room)
        if flip:
            layer = layer[:, ::-1]
        # The sleeve lies in front of the body and throws a soft shadow on it.
        shadow = cv2.GaussianBlur(layer[..., 3], (0, 0), 0.03 * body)[..., None] * 0.35
        result[..., :3] *= 1 - shadow
        result = _over(result, layer)
    return _finish(result, middle + room)


def legs_together(cutout: Image.Image) -> tuple[Image.Image, float]:
    """Trousers with their legs next to each other instead of spread, and how far from the left their middle is."""
    picture, solid = _load(cutout)
    height, width = solid.shape
    rows = np.where(solid.any(axis=1))[0]
    if not len(rows):
        return _finish(picture, width / 2)
    top, bottom = int(rows[0]), int(rows[-1])
    waist = np.where(solid[top + round(0.06 * (bottom - top))])[0]
    middle = float(waist[0] + waist[-1]) / 2
    # The gap between the legs, row by row from the hems up to the crotch.
    inner = np.full((height, 2), np.nan)
    last = None
    for y in range(bottom - round(0.04 * (bottom - top)), top + round(0.12 * (bottom - top)), -1):
        filled = np.where(solid[y])[0]
        breaks = np.where(np.diff(filled) > 3)[0]
        if not len(breaks):
            break
        gaps = [(int(filled[b]), int(filled[b + 1])) for b in breaks]
        near = middle if last is None else sum(last) / 2
        last = min(gaps, key=lambda gap: abs(sum(gap) / 2 - near) - 0.5 * (gap[1] - gap[0]))
        inner[y] = last
    known = np.where(~np.isnan(inner[:, 0]))[0]
    if len(known) < 0.25 * (bottom - top):
        return _finish(picture, middle)
    crotch = int(known[0])
    every = np.arange(height)
    edges = np.stack([np.interp(every, known, inner[known, k]) for k in (0, 1)], axis=1)
    edges[:crotch] = edges[crotch].mean()
    centre = float(edges[crotch].mean())
    # Each leg moves in until its outer edge hangs straight down from the hip, or until the legs touch.
    low = slice(max(crotch + 1, bottom - round(0.2 * (bottom - top))), bottom - round(0.05 * (bottom - top)))
    shifts = []
    for side, outer in ((edges[:, 0], solid.argmax(axis=1)), (edges[:, 1], width - 1 - solid[:, ::-1].argmax(axis=1))):
        spread = float(np.median(np.abs(outer[low] - centre))) - abs(float(outer[crotch]) - centre)
        gap = float(np.median(np.abs(side[low] - centre)))
        share = np.clip(spread / gap, 0.2, 1) if gap > 1 else 0.0
        shifts.append(gaussian_filter1d(share * (side - centre), 0.02 * height, mode="nearest"))
    gx, gy = np.meshgrid(np.arange(width, dtype=np.float32), every.astype(np.float32))
    split = edges.mean(axis=1)[:, None]
    result = np.zeros_like(picture)
    for shift, mine in ((shifts[1], gx >= split), (shifts[0], gx < split)):
        leg = picture * mine[..., None].astype(np.float32)
        moved = cv2.remap(leg, gx + shift[:, None].astype(np.float32), gy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
        result = _over(result, moved)
    return _finish(result, middle)

