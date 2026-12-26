"""Straightens a garment photo to match a neat outline, so every pixel still comes from the real garment."""
from __future__ import annotations

import cv2
import numpy as np
from PIL import Image
from scipy.interpolate import RBFInterpolator
from scipy.ndimage import gaussian_filter1d

_WORK = 1024  # longest side while matching
_POINTS = 240  # along each outline
_INSET = 6  # sample slightly inside the photo's outline, so no background shows at the edge
_GRID = 16
MAX_MISMATCH = 0.12  # 0.02 for a garment laid out on the floor, 0.27 for one on a hanger


class CannotStraighten(RuntimeError):
    """The photo and the neat outline are too different to line up."""


def _outline(alpha: np.ndarray) -> np.ndarray:
    """Evenly spaced points around the garment."""
    contours, _ = cv2.findContours((alpha > 127).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contours:
        raise CannotStraighten("no garment")
    points = max(contours, key=cv2.contourArea)[:, 0].astype(float)
    if len(points) < _POINTS:
        raise CannotStraighten("garment too small")
    closed = np.vstack([points, points[:1]])
    distance = np.r_[0, np.cumsum(np.hypot(*np.diff(closed, axis=0).T))]
    steps = np.linspace(0, distance[-1], _POINTS, endpoint=False)
    return np.stack([np.interp(steps, distance, closed[:, axis]) for axis in (0, 1)], axis=1)


def _match_outlines(flat: np.ndarray, photo: np.ndarray) -> tuple[np.ndarray, float]:
    """For each point of the flat outline, the matching position along the photo's outline, and how badly they differ."""

    def describe(points: np.ndarray) -> tuple[np.ndarray, list[np.ndarray]]:
        low, high = points.min(axis=0), points.max(axis=0)
        placed = (points - low) / (high - low)
        directions = []
        for reach in (3, 7, 15):
            step = np.roll(placed, -reach, axis=0) - np.roll(placed, reach, axis=0)
            directions.append(step / (np.linalg.norm(step, axis=1, keepdims=True) + 1e-9))
        return placed, directions

    (place_a, turns_a), (place_b, turns_b) = describe(flat), describe(photo)
    cost = 14 * ((place_a[:, None] - place_b[None]) ** 2).sum(axis=-1)
    cost += sum(0.5 * (1 - a @ b.T) for a, b in zip(turns_a, turns_b))

    # Walk both outlines together from their most alike point, never going backwards.
    first = int(cost.min(axis=1).argmin())
    best: tuple[float, list[tuple[int, int]]] | None = None
    for start in np.argsort(cost[first])[:9:4]:
        table = np.roll(cost, (-first, -int(start)), axis=(0, 1))
        path_cost, path = _cheapest_path(np.pad(table, ((0, 1), (0, 1)), mode="wrap"))
        if best is None or path_cost < best[0]:
            best = path_cost, [((i + first) % _POINTS, (j + int(start)) % _POINTS) for i, j in path]
    assert best is not None

    # Average the matches of each point on the circle, then smooth them so the edges don't wobble.
    pairs = np.array(best[1])
    circle = np.zeros(_POINTS, complex)
    np.add.at(circle, pairs[:, 0], np.exp(2j * np.pi * pairs[:, 1] / _POINTS))
    along = np.unwrap(np.angle(circle)) / (2 * np.pi) * _POINTS
    index = np.arange(_POINTS)
    return index + gaussian_filter1d(along - index, 2, mode="wrap"), best[0] / _POINTS


def _cheapest_path(cost: np.ndarray) -> tuple[float, list[tuple[int, int]]]:
    rows, columns = cost.shape
    costs = cost.tolist()  # plain lists are much faster than numpy one value at a time
    step_cost, far = 0.04, float("inf")
    previous = [far] * columns
    moves = []
    for i in range(rows):
        current, move, left = [], [], far
        for j in range(columns):
            if i == j == 0:
                value, kind = 0.0, 0
            else:
                value, kind = (previous[j - 1] if j else far), 0
                if previous[j] + step_cost < value:
                    value, kind = previous[j] + step_cost, 1
                if left + step_cost < value:
                    value, kind = left + step_cost, 2
            left = value + costs[i][j]
            current.append(left)
            move.append(kind)
        previous = current
        moves.append(move)
    i, j, path = rows - 1, columns - 1, []
    while i or j:
        path.append((i, j))
        kind = moves[i][j]
        i, j = i - (kind != 2), j - (kind != 1)
    return previous[-1], [*path, (0, 0)]


def _match_details(flat: Image.Image, photo: Image.Image, warp: RBFInterpolator) -> tuple[np.ndarray, np.ndarray]:
    """Prints, logos and buttons found in both pictures, so they end up straight as well."""
    none = np.zeros((0, 2)), np.zeros((0, 2))
    finder = cv2.SIFT_create(6000, contrastThreshold=0.015)
    found = []
    for picture in (flat, photo):
        alpha = np.asarray(picture.getchannel("A"))
        inside = cv2.erode((alpha > 127).astype(np.uint8) * 255, np.ones((25, 25)))
        found.append(finder.detectAndCompute(np.asarray(picture.convert("RGB").convert("L")), inside))
    (points_a, looks_a), (points_b, looks_b) = found
    if looks_a is None or looks_b is None or len(points_b) < 2:
        return none
    matches = [pair[0] for pair in cv2.BFMatcher().knnMatch(looks_a, looks_b, k=2) if pair[0].distance < 0.72 * pair[1].distance]
    if len(matches) <= 8:
        return none
    a = np.array([points_a[m.queryIdx].pt for m in matches])
    b = np.array([points_b[m.trainIdx].pt for m in matches])
    near = np.linalg.norm(warp(a) - b, axis=1) < 90
    a, b = a[near], b[near]
    if len(a) <= 8:
        return none
    # Keep a match only when its neighbours moved the same way, and one per small square.
    moved = b - warp(a)
    neighbours = np.argsort(np.linalg.norm(a[:, None] - a[None], axis=2), axis=1)[:, 1:7]
    agrees = np.linalg.norm(moved - np.median(moved[neighbours], axis=1), axis=1) < 6
    a, b = a[agrees], b[agrees]
    _, single = np.unique((a // 14).astype(int), axis=0, return_index=True)
    return a[single], b[single]


def straighten(photo: Image.Image, flat: Image.Image, longest: int = 1600) -> Image.Image:
    """Bend the photo's cutout into the outline of `flat`, a neat drawing of the same garment."""

    def working(picture: Image.Image) -> tuple[Image.Image, float]:
        scale = _WORK / max(picture.size)
        size = (max(1, round(picture.width * scale)), max(1, round(picture.height * scale)))
        return picture.resize(size, Image.Resampling.LANCZOS), scale

    (small_photo, photo_scale), (small_flat, flat_scale) = working(photo), working(flat)
    outline = _outline(np.asarray(small_flat.getchannel("A")))
    real = _outline(np.asarray(small_photo.getchannel("A")))
    along, mismatch = _match_outlines(outline, real)
    if mismatch > MAX_MISMATCH:
        raise CannotStraighten(f"outlines differ too much ({mismatch:.2f})")

    closed = np.vstack([real, real[:1]])
    target = np.stack([np.interp(along % _POINTS, np.arange(_POINTS + 1), closed[:, axis]) for axis in (0, 1)], axis=1)
    edge = np.roll(target, -2, axis=0) - np.roll(target, 2, axis=0)
    edge /= np.linalg.norm(edge, axis=1, keepdims=True) + 1e-9
    normal = np.stack([-edge[:, 1], edge[:, 0]], axis=1)
    x, y = real[:, 0], real[:, 1]
    clockwise = np.sign((x * np.roll(y, -1) - np.roll(x, -1) * y).sum())
    target += normal * clockwise * _INSET

    def fit(a: np.ndarray, b: np.ndarray) -> RBFInterpolator:
        return RBFInterpolator(a, b, kernel="thin_plate_spline", smoothing=300)

    warp = fit(outline, target)
    details, real_details = _match_details(small_flat, small_photo, warp)
    if len(details):
        warp = fit(np.vstack([outline, details]), np.vstack([target, real_details]))

    # Work the bend out on a coarse grid, then sample the full-size photo.
    out_scale = min(longest, max(photo.size)) / _WORK
    width, height = (round(side * out_scale) for side in small_flat.size)
    columns, rows = small_flat.width // _GRID + 2, small_flat.height // _GRID + 2
    grid = np.stack(np.meshgrid(np.arange(columns) * _GRID, np.arange(rows) * _GRID), axis=-1).reshape(-1, 2)
    coarse = (warp(grid.astype(float)) / photo_scale).reshape(rows, columns, 2).astype(np.float32)
    at_x, at_y = np.meshgrid(
        np.arange(width, dtype=np.float32) / out_scale / _GRID, np.arange(height, dtype=np.float32) / out_scale / _GRID
    )
    places = cv2.remap(coarse, at_x, at_y, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)

    # Colors are weighted by opacity, so nothing bleeds in from outside the garment.
    pixels = np.asarray(photo).astype(np.float32)
    pixels = np.dstack([pixels[..., :3] * (pixels[..., 3:] / 255), pixels[..., 3]])
    sampled = cv2.remap(pixels, places[..., 0], places[..., 1], cv2.INTER_LANCZOS4)
    color = sampled[..., :3] * 255 / np.maximum(sampled[..., 3:], 1)
    neat = cv2.resize(np.asarray(flat.getchannel("A")), (width, height), interpolation=cv2.INTER_CUBIC)
    neat = ((cv2.GaussianBlur(neat, (0, 0), 2.5).astype(np.float32) - 127) * 2.5 + 100).clip(0, 255)  # soft, even edge
    color = color.round().clip(0, 255).astype(np.uint8)
    opacity = sampled[..., 3].clip(0, 255)
    color, opacity = _close_specks(color, opacity, neat)
    return Image.fromarray(np.dstack([color, np.minimum(neat, opacity).round().astype(np.uint8)]), "RGBA")


def _close_specks(color: np.ndarray, opacity: np.ndarray, neat: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Fill pinholes, such as the gap in a curled sleeve, from the fabric around them. Bigger gaps stay open."""
    gaps = ((neat > 0) & (opacity < 250)).astype(np.uint8)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(gaps)
    small = stats[:, cv2.CC_STAT_AREA] < (neat > 0).sum() * 0.001
    small[0] = False
    specks = small[labels].astype(np.uint8)
    if count == 1 or not specks.any():
        return color, opacity
    around = cv2.dilate(specks, np.ones((5, 5), np.uint8))
    return cv2.inpaint(np.ascontiguousarray(color), around, 4, cv2.INPAINT_TELEA), np.where(specks > 0, 255, opacity)
