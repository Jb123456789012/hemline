"""Realistic try-on that stays true to the clothes, with the Qwen image editing model in ComfyUI.

Given a whole outfit at once, the model sees each item small and redraws the whole photo in its own style. So:
- Items are put on one at a time, each from its own full-size picture.
- Shoes are small in a full-body photo, so they are done in a close-up.
- Only the parts that changed are copied into the real photo. Face, hands and background are never redrawn.
- Colors are pulled back to those of the real item.
"""
from __future__ import annotations

import asyncio
import json
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from .language import t
from .words import garment, said_of
from . import config, imaging
from .comfyui_client import ComfyClient, ComfyError, Workflow, fill, new_seed

LONGEST = 2048  # of the finished picture
_PIXELS = 1024 * 1024  # what the model works best with
# Jackets that close at the front. Whatever is worn under them can't be seen.
_CLOSED = re.compile(r"half.?zip|quarter.?zip|pullover|hoodie|sweatshirt|poncho", re.I)

# Only the item's own name is used. Naming parts, such as a zipper or collar, makes the model add them.
_WEAR = (
    "Image 2 is a photo of {name}. The person in image 1 now wears exactly this {name} {how}. It is the same "
    "physical item, with the same material, color and details, and nothing added to it. Everything else in image 1 "
    "stays the same."
)
_WEAR_BOTH = (
    "Image 2 is a photo of {name}. Image 3 is a photo of {under}. The person in image 1 now wears exactly this {name} "
    "from image 2 on the outside, and this {under} from image 3 underneath it, {how}. They are the same physical items, "
    "with the same material, color and details, and nothing added to them. Everything else in image 1 stays the same."
)
_LEGS, _UPPER_BODY = "instead of the clothing on their legs", "instead of the clothing on their upper body"
_EVERYTHING = "instead of their clothes"
_MARK_SHOES = (
    "Recolor only the person's shoes to flat solid pure bright green, like a green screen, with no shading. "
    "Everything else in the photo stays exactly the same."
)
# With the old shoes still visible, the model tends to leave them on. So they are turned into flat gray shapes first.
# Shapes that still show laces or folds look finished to the model, and get left as they are.
_SHOES = (
    "Image 2 shows {name}. Image 1 has unfinished gray shapes where the shoes belong. Draw exactly these {name} from "
    "image 2 on both feet in image 1, over all of the gray: the same shape, sole, laces, material, pattern and colors. "
    "Keep the direction and position of each foot. Everything else in image 1 stays the same."
)
_GRAY = 135.0

_TRIES = 3  # the model sometimes leaves one shoe out, or returns the picture of the item

Box = tuple[int, int, int, int]
Edit = Callable[[Image.Image, list[Image.Image], str], Awaitable[Image.Image]]


@dataclass(frozen=True)
class Piece:
    category: str
    name: str
    picture: Path
    one_piece: bool = False
    warmth: int = 3


def listed_on(pieces: Sequence[Piece]) -> str:
    first = said_of("item", pieces[0].name)
    if len(pieces) == 1:
        return t("Putting on the {item}", **first)
    return t("Putting on the {item} and {other}", **first, **said_of("other", pieces[1].name))


@dataclass(frozen=True)
class Step:
    """One edit: an item, or an item with another one showing under it."""

    pieces: tuple[Piece, ...]
    how: str
    shoes: bool = False

    @property
    def message(self) -> str:
        return listed_on(self.pieces)

    @property
    def prompt(self) -> str:
        if self.shoes:
            return _SHOES.format(name=self.pieces[0].name)
        if len(self.pieces) == 1:
            return _WEAR.format(name=self.pieces[0].name, how=self.how)
        return _WEAR_BOTH.format(name=self.pieces[0].name, under=self.pieces[1].name, how=self.how)


def plan(pieces: list[Piece]) -> tuple[list[Step], str | None]:
    """The edits in order, and a note about items that can't be seen."""
    steps = [Step((p,), _LEGS) for p in pieces if p.category == "bottom"]
    upper = sorted(
        (p for p in pieces if p.category in ("top", "outerwear")), key=lambda p: (p.category != "outerwear", -p.warmth)
    )
    note = None
    if upper:
        shown = 1 if upper[0].category == "outerwear" and _CLOSED.search(upper[0].name) and not upper[-1].one_piece else 2
        worn, hidden = tuple(upper[:shown]), ", ".join(garment(p.name) for p in upper[shown:])
        note = t("Hidden under the {item}: {hidden}.", hidden=hidden, **said_of("item", worn[0].name)) if hidden else None
        steps.append(Step(worn, _EVERYTHING if any(p.one_piece for p in worn) else _UPPER_BODY))
    steps += [Step((p,), "", shoes=True) for p in pieces if p.category == "shoes"]
    steps += [Step((p,), "as well") for p in pieces if p.category == "accessory"]
    return steps, note


def workflow(references: int) -> Workflow:
    """The try-on workflow with room for this many item pictures: none, one or two."""
    found: Workflow = json.loads((config.WORKFLOWS_DIR / "dress_api.json").read_text(encoding="utf-8"))
    first = next(k for k, node in found.items() if node["inputs"].get("image") == "{{garment_image}}")
    encoders = [n for n in found.values() if n["class_type"] == "TextEncodeQwenImageEditPlus"]
    if references == 0:
        for node in encoders:
            del node["inputs"]["image2"]
        del found[first]
    if references == 2:
        found["second"] = {"class_type": "LoadImage", "inputs": {"image": "{{outfit_image}}"}}
        for node in encoders:
            node["inputs"]["image3"] = ["second", 0]
    return found


# --- Pictures -----------------------------------------------------------------


def _lab(pixels: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(pixels.astype(np.float32) / 255, cv2.COLOR_RGB2LAB)


def _rgb(lab: np.ndarray) -> np.ndarray:
    return (cv2.cvtColor(lab.astype(np.float32), cv2.COLOR_LAB2RGB) * 255).round().clip(0, 255).astype(np.uint8)


def _work_size(size: tuple[int, int]) -> tuple[int, int]:
    scale = (_PIXELS / (size[0] * size[1])) ** 0.5
    return round(size[0] * scale / 16) * 16, round(size[1] * scale / 16) * 16


def _grow(box: Box, share: float, size: tuple[int, int]) -> Box:
    margin = round(share * max(box[2] - box[0], box[3] - box[1]))
    return max(0, box[0] - margin), max(0, box[1] - margin), min(size[0], box[2] + margin), min(size[1], box[3] + margin)


def reference(path: Path, shoes: bool = False) -> tuple[Image.Image, np.ndarray | None]:
    """The item large on white, and its color when it has one main color."""
    with Image.open(path) as image:
        item = image.convert("RGBA")
    item = item.crop(item.getchannel("A").getbbox() or (0, 0, *item.size))
    pixels = np.asarray(item)
    solid = pixels[..., 3] > 200
    if shoes:  # they are often photographed while worn, with trousers above them
        solid[: item.height // 2] = False
    color = None
    if solid.any():
        colors = _lab(pixels[..., :3])[solid]
        color = np.median(colors, axis=0)
        if _like(colors, color).mean() < 0.4:  # plaid or a busy print: the middle of its colors is none of them
            color = None
    side = round(max(item.size) * 1.06)
    sheet = Image.new("RGBA", (side, side), "white")
    sheet.alpha_composite(item, ((side - item.width) // 2, (side - item.height) // 2))
    return sheet.convert("RGB").resize((1024, 1024), Image.Resampling.LANCZOS), color


def _line_up(before: np.ndarray, after: np.ndarray, body: np.ndarray, closeup: bool = False) -> np.ndarray:
    """The model shifts the picture by a few pixels. Undo that, going by the edges in both.

    The surroundings and the head count, and not the rest: new clothes have other edges than the old ones.
    """

    def edges(pixels: np.ndarray) -> np.ndarray:
        gray = cv2.GaussianBlur(cv2.cvtColor(pixels, cv2.COLOR_RGB2GRAY), (0, 0), 1.5)
        return cv2.GaussianBlur(np.abs(cv2.Laplacian(gray, cv2.CV_32F)), (0, 0), 2)

    height, width = before.shape[:2]
    around = cv2.erode((~body).astype(np.uint8), np.ones((max(before.shape) // 60 | 1,) * 2, np.uint8))
    rows = np.where(body.any(axis=1))[0]
    if len(rows) and not closeup:
        around[: int(rows[0] + 0.12 * (rows[-1] - rows[0]))] = 1
    if around.mean() < 0.15:  # the person fills the picture
        around[:] = 1
    warp = np.eye(2, 3, dtype=np.float32)
    # Roughly first, or a larger shift is not found. That only moves the picture: stretching it as well goes wrong
    # where all the edges run one way, such as a wall of boards.
    for share, steps, kind in ((0.25, 100, cv2.MOTION_TRANSLATION), (1.0, 60, cv2.MOTION_AFFINE)):
        size = round(width * share), round(height * share)
        old, new = (edges(cv2.resize(p, size, interpolation=cv2.INTER_AREA)) for p in (before, after))
        mask = cv2.resize(around, size, interpolation=cv2.INTER_NEAREST)
        found = warp.copy()
        found[:, 2] *= share
        criteria = (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, steps, 1e-6)
        try:
            _, found = cv2.findTransformECC(old, new, found, kind, criteria, mask, 5)
        except cv2.error:  # too different to line up
            continue
        found[:, 2] /= share
        if np.abs(found[:, :2] - np.eye(2)).max() < 0.05 and np.abs(found[:, 2]).max() < 0.05 * max(before.shape):
            warp = found
    flags = cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP
    return cv2.warpAffine(after, warp, (width, height), flags=flags, borderMode=cv2.BORDER_REPLICATE)


def _usual_line(source: np.ndarray, target: np.ndarray, trust: np.ndarray) -> tuple[float, float]:
    """The line through most of the points. The new clothes are far off it, and hardly count."""
    slope, offset = 1.0, float(np.median((target - source)[trust >= 1] if (trust >= 1).any() else target - source))
    if source.std() < 1:
        return slope, offset
    for _ in range(15):
        weight = trust / np.maximum(np.abs(target - source * slope - offset), 0.5)
        x, y = np.average(source, weights=weight), np.average(target, weights=weight)
        spread = np.average((source - x) ** 2, weights=weight)
        slope = float(np.average((source - x) * (target - y), weights=weight) / max(float(spread), 1e-3))
        slope = min(1.3, max(0.75, slope))
        offset = float(y - slope * x)
    return slope, offset


def _terms(lab: np.ndarray) -> np.ndarray:
    l, a, b = (lab / 50.0).reshape(-1, 3).T
    return np.stack([np.ones_like(l), l, a, b, l * l, a * a, b * b, l * a, l * b, a * b], axis=1)


def _same_light(new_lab: np.ndarray, old_lab: np.ndarray, body: np.ndarray) -> np.ndarray:
    """The new picture with its colors matched to the old one, to compare the two.

    The model makes some colors stronger than others, such as a blue sky. The surroundings show how. This can bend the
    colors of new clothes, so it is only used to find them.
    """
    grid = np.s_[::6, ::6]
    source, target = (cv2.GaussianBlur(p, (0, 0), 2)[grid].reshape(-1, 3) for p in (new_lab, old_lab))
    trust = np.where(body[grid].ravel(), 0.15, 1.0)
    terms, start = _terms(source), np.eye(10, 3, k=-1) * 50  # `start` changes nothing
    rest, table = target - source, np.zeros((10, 3))
    hold = np.eye(10) * 1e-3 * len(terms)
    for _ in range(12):
        off = np.linalg.norm(rest - terms @ table, axis=1)
        weighted = terms * (trust / np.maximum(off, 1.0))[:, None]
        table = np.linalg.solve(weighted.T @ terms + hold, weighted.T @ rest)
    return (_terms(new_lab) @ (start + table)).reshape(new_lab.shape).astype(np.float32)


def _like(lab: np.ndarray, color: np.ndarray) -> np.ndarray:
    """From 1 for this color to 0 for another one. Lightness counts less, because of folds and shade."""
    return np.clip(2 - np.linalg.norm((lab - color) * (0.4, 1.0, 1.0), axis=-1) / 10, 0, 1)


def _head(old_lab: np.ndarray, body: np.ndarray) -> np.ndarray:
    """The hair and face, going by the proportions of a standing person. They are always kept from the photo."""
    found = np.zeros(body.shape, bool)
    rows = np.where(body.any(axis=1))[0]
    if not len(rows) or body.mean() > 0.95:  # nobody was made out
        return found
    top, tall = int(rows[0]), int(rows[-1] - rows[0])
    found[: top + round(tall * 0.115)] = True
    # Chin and beard: only as wide as the face, because a collar can be next to them.
    face = _skin(old_lab) & body
    columns = np.where(face[top + round(tall * 0.05) : top + round(tall * 0.115)].mean(axis=0) > 0.4)[0]
    if len(columns):
        found[: top + round(tall * 0.14), columns[0] : columns[-1] + 1] = True
    return found


def _skin(lab: np.ndarray) -> np.ndarray:
    l, a, b = np.moveaxis(lab, 2, 0)
    return (l > 25) & (a > 5) & (a < 35) & (b > 5) & (b < 45)


def changes(
    before: Image.Image,
    after: Image.Image,
    person: Image.Image,
    color: np.ndarray | None = None,
    clothes: bool = False,
    shoes: Image.Image | None = None,
) -> tuple[Image.Image, Image.Image]:
    """What the model changed on purpose: its picture in the photo's own light, and a mask of the changed part.

    With `clothes`, the head is left alone, and so are the thin edges that show when the model moved the person a little.
    `shoes` is where the old shoes were. All of that is replaced, or a bit of them would show beside the new ones.
    """
    old = np.asarray(before.convert("RGB"))
    body = np.asarray(person) > 127
    drawn = np.asarray(after.convert("RGB").resize(before.size, Image.Resampling.LANCZOS))
    new = _line_up(old, drawn, body, closeup=shoes is not None)
    old_lab, new_lab = _lab(old), _lab(new)
    # The model also shifts the light of the whole photo a little. Undo that, going by the surroundings, because a
    # dress or a long coat can be most of the person.
    grid = np.s_[::6, ::6]
    sources, targets = (cv2.GaussianBlur(p, (0, 0), 2)[grid].reshape(-1, 3) for p in (new_lab, old_lab))
    trust = np.where(body[grid].ravel(), 0.05, 1.0)
    for channel in range(3):
        slope, offset = _usual_line(sources[:, channel], targets[:, channel], trust)
        new_lab[..., channel] = new_lab[..., channel] * slope + offset

    matched = _same_light(new_lab, old_lab, body)
    # Each match is wrong about some colors, so something only counts as changed when both say so.
    gap = np.minimum(
        *(np.linalg.norm(cv2.GaussianBlur(p - old_lab, (0, 0), 2.5), axis=2) for p in (matched, new_lab))
    )
    # The neck and hands get redrawn a little too. Skin that stays skin is kept from the photo. Further down, beige
    # trousers can look like skin as well, so less is kept there.
    limit = np.full((len(gap), 1), 12.0)
    if body.any():
        rows = np.where(body.any(axis=1))[0]
        limit[: int(rows[0] + 0.2 * (rows[-1] - rows[0]))] = 18
    gap[_skin(cv2.GaussianBlur(old_lab, (0, 0), 2)) & _skin(cv2.GaussianBlur(matched, (0, 0), 2)) & (gap < limit)] = 0
    head = _head(old_lab, body) if clothes else np.zeros(body.shape, bool)
    gap[head] = 0
    # How much the drawing differs where nothing was meant to change.
    still = gap[~body] if (~body).mean() > 0.15 else gap
    threshold = max(6.0, 4 * float(np.median(still)))
    mask = (gap > threshold).astype(np.uint8)
    side = max(before.size)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (side // 45 | 1,) * 2)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    if clothes or shoes:
        wide = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (side // 90 | 1,) * 2)
        mask &= cv2.dilate(cv2.morphologyEx(mask, cv2.MORPH_OPEN, wide), wide)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)
    holes, inside, sizes, _ = cv2.connectedComponentsWithStats(1 - mask, connectivity=4)
    small = [i for i in range(1, holes) if sizes[i, cv2.CC_STAT_AREA] < mask.size * 0.002]
    mask[np.isin(inside, small)] = 1  # old and new can look alike there, such as beige trousers and bare legs
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask)
    touching = set(np.unique(labels[body]))
    for i in range(1, count):  # clothes are on the person, so anything else is a side effect
        if i not in touching or stats[i, cv2.CC_STAT_AREA] < mask.size * 0.0008:
            mask[labels == i] = 0
    # New clothes can be wider than the old ones, but they are always on the person.
    worn = body | (np.asarray(imaging.person_mask(Image.fromarray(new))) > 127)
    mask &= cv2.dilate(worn.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (side // 130 | 1,) * 2))
    mask[head] = 0
    if shoes:
        old_shoes = np.asarray(shoes.resize(before.size)) > 127
        mask |= cv2.dilate(old_shoes.astype(np.uint8), np.ones((side // 170 | 1,) * 2, np.uint8))

    # Bare arms and legs that a new dress shows, in the tone of the skin that was already bare.
    if clothes and color is not None and _like(color, np.array((color[0], 14.0, 18.0))) == 0:  # not for skin-colored clothes
        bare, kept = _skin(new_lab) & (mask > 0), _skin(old_lab) & body & (mask == 0) & ~head
        if bare.any() and kept.mean() > 0.003:
            tone = np.clip(np.median(old_lab[kept], axis=0) - np.median(new_lab[bare], axis=0), -12, 12)
            new_lab += cv2.GaussianBlur(bare.astype(np.float32), (0, 0), 2)[..., None] * tone.astype(np.float32)

    solid = cv2.erode(mask, np.ones((5, 5), np.uint8)) > 0
    if color is not None and solid.any():
        # The real item's color, leaving room for the light in the photo.
        now = np.median(new_lab[solid], axis=0)
        same = _like(cv2.GaussianBlur(new_lab, (0, 0), 1), now)  # not the print on it, bare arms, or the floor
        # Shoes next to a dress can have nearly its color, but they are not part of it.
        count, labels, stats, _ = cv2.connectedComponentsWithStats(((same > 0.5) & (mask > 0)).astype(np.uint8))
        if count > 1:
            sizes = stats[:, cv2.CC_STAT_AREA]
            same[np.isin(labels, [i for i in range(1, count) if mask.size * 0.0008 < sizes[i] < sizes[1:].max() * 0.1])] = 0
        shift = np.clip((color - now) * (0.4, 1.0, 1.0), (-12, -30, -30), (12, 30, 30))
        # A small difference is the light in either photo, not the color of the item.
        shift[1:] *= max(0.0, 1 - 4 / max(float(np.hypot(*(color - now)[1:])), 1e-6))
        # Along the edge of the item, the background in between is left out, or it would get a colored rim.
        inner = cv2.erode(mask, np.ones((side // 60 | 1,) * 2, np.uint8)) > 0
        item = np.where(inner, 1, np.clip((np.linalg.norm(matched - old_lab, axis=2) - 6) / 12, 0, 1)) * mask * same
        new_lab += cv2.GaussianBlur(item.astype(np.float32), (0, 0), 1)[..., None] * shift.astype(np.float32)
    soft = cv2.GaussianBlur(cv2.dilate(mask, np.ones((side // 170 | 1,) * 2, np.uint8)).astype(np.float32), (0, 0), 2)
    if clothes:
        soft *= 1 - cv2.GaussianBlur(head.astype(np.float32), (0, 0), 3)
    return Image.fromarray(_rgb(new_lab)), Image.fromarray((soft * 255).round().astype(np.uint8))


def gray_shoes(
    before: Image.Image, marked: Image.Image, person: Image.Image
) -> tuple[Image.Image, Image.Image, Box] | None:
    """The photo with plain gray shapes where the model painted the person's shoes green, a mask of them, and their box.

    Reflections and other people's shoes are left out.
    """
    new = np.asarray(marked.convert("RGB").resize(before.size, Image.Resampling.LANCZOS)).astype(int)
    old = np.asarray(before.convert("RGB")).astype(int)

    def greenness(pixels: np.ndarray) -> np.ndarray:
        return pixels[..., 1] - np.maximum(pixels[..., 0], pixels[..., 2])

    green = ((greenness(new) > 60) & (greenness(new) - greenness(old) > 40)).astype(np.uint8)
    near = cv2.dilate((np.asarray(person) > 127).astype(np.uint8), np.ones((9, 9), np.uint8))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(cv2.morphologyEx(green, cv2.MORPH_OPEN, np.ones((3, 3))))
    keep = [
        i
        for i in range(1, count)
        if stats[i, cv2.CC_STAT_AREA] > green.size * 0.0004 and near[labels == i].mean() > 0.4
    ]
    if not keep:
        return None
    shoes = np.isin(labels, keep)
    rows, columns = np.where(shoes)
    soft = cv2.GaussianBlur(cv2.dilate(shoes.astype(np.uint8), np.ones((7, 7), np.uint8)).astype(np.float32), (0, 0), 1)
    pixels = old * (1 - soft[..., None]) + _GRAY * soft[..., None]
    box = int(columns.min()), int(rows.min()), int(columns.max()) + 1, int(rows.max()) + 1
    return Image.fromarray(pixels.round().clip(0, 255).astype(np.uint8)), Image.fromarray(shoes.astype(np.uint8) * 255), box


def _same_scene(before: Image.Image, drawn: Image.Image, person: Image.Image) -> bool:
    """Whether the surroundings are still there. Now and then the model returns the picture of the item instead."""
    small = 160, 160
    old, new = (_lab(np.asarray(p.convert("RGB").resize(small, Image.Resampling.BOX))) for p in (before, drawn))
    around = np.asarray(person.resize(small)) < 128
    return not around.any() or float(np.median(np.linalg.norm(old - new, axis=2)[around])) < 20


def _missed(plain: Image.Image, drawn: Image.Image, shoes: Image.Image) -> bool:
    """Whether the model left a gray shape as it was, instead of drawing a shoe there."""
    before = np.asarray(plain.convert("RGB"))
    after = np.asarray(drawn.convert("RGB").resize(plain.size))
    lab = _lab(after)
    gap = np.linalg.norm(_lab(before) - lab, axis=2)
    texture = np.abs(cv2.Laplacian(cv2.cvtColor(after, cv2.COLOR_RGB2GRAY), cv2.CV_32F))
    mask = (np.asarray(shoes.resize(plain.size)) > 127).astype(np.uint8)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask)
    for i in range(1, count):
        inside = cv2.erode((labels == i).astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
        if stats[i, cv2.CC_STAT_AREA] > mask.size * 0.004 and inside.any():
            # Smooth leather has hardly any texture, but it has light and shade. A flat shape has neither.
            if gap[inside].mean() < 4 or (texture[inside].mean() < 4 and lab[..., 0][inside].std() < 4):
                return True
    return False


# --- Dressing ------------------------------------------------------------------


def _paste(
    photo: Image.Image, box: Box, before: Image.Image, drawn: Image.Image, person: Image.Image,
    color: np.ndarray | None, clothes: bool = False, shoes: Image.Image | None = None
) -> Image.Image:
    """Copy what changed in this part of the photo into the photo."""
    changed, mask = changes(before, drawn, person.crop(box).resize(before.size), color, clothes, shoes)
    size = box[2] - box[0], box[3] - box[1]
    result = photo.copy()
    result.paste(changed.resize(size, Image.Resampling.LANCZOS), box[:2], mask.resize(size, Image.Resampling.BILINEAR))
    return result


def _part(photo: Image.Image, box: Box) -> Image.Image:
    part = photo.crop(box)
    return part.resize(_work_size(part.size), Image.Resampling.LANCZOS)


async def dress(
    photo: Image.Image, steps: list[Step], edit: Edit, report: Callable[[int, str], None]
) -> tuple[Image.Image, str | None]:
    """Returns the finished picture, and a note when the shoes couldn't be changed."""
    photo = photo.convert("RGB")
    photo.thumbnail((LONGEST, LONGEST), Image.Resampling.LANCZOS)
    person = await asyncio.to_thread(imaging.person_mask, photo)
    bounds = person.point(lambda v: 255 if v > 127 else 0).getbbox() or (0, 0, *photo.size)
    whole = _grow(bounds, 0.08, photo.size)
    result, note = photo, None
    for number, step in enumerate(steps):
        report(number, t("Finding your shoes") if step.shoes else step.message)
        found = [await asyncio.to_thread(reference, piece.picture, step.shoes) for piece in step.pieces]
        pictures = [picture for picture, _ in found]
        color = found[0][1] if len(found) == 1 else None
        before = await asyncio.to_thread(_part, result, whole)
        around = person.crop(whole).resize(before.size)
        if not step.shoes:
            for _ in range(_TRIES):
                drawn = await edit(before, pictures, step.prompt)
                if await asyncio.to_thread(_same_scene, before, drawn, around):
                    break
            else:
                raise ComfyError(t("The AI couldn't put the {item} on this photo. Try again.", **said_of("item", step.pieces[0].name)))
            clothes = step.pieces[0].category != "accessory"  # it can be a hat or glasses
            result = await asyncio.to_thread(_paste, result, whole, before, drawn, person, color, clothes)
            continue
        marked = await edit(before, [], _MARK_SHOES)
        shoes = await asyncio.to_thread(gray_shoes, before, marked, around)
        if shoes is None:
            note = t("Your shoes couldn't be found in this photo, so they stay as they are.")
            continue
        report(number, step.message)
        gray, shapes, feet = shoes
        close = _grow(feet, 0.2, before.size)
        across, down = (whole[2] - whole[0]) / before.width, (whole[3] - whole[1]) / before.height
        box = (
            whole[0] + round(close[0] * across), whole[1] + round(close[1] * down),
            whole[0] + round(close[2] * across), whole[1] + round(close[3] * down),
        )
        near = await asyncio.to_thread(_part, result, box)
        plain = gray.crop(close).resize(near.size, Image.Resampling.LANCZOS)
        for _ in range(_TRIES):
            drawn = await edit(plain, pictures, step.prompt)
            shown = await asyncio.to_thread(_same_scene, near, drawn, person.crop(box).resize(near.size))
            if shown and not await asyncio.to_thread(_missed, plain, drawn, shapes.crop(close)):
                break
        else:
            note = t("The new shoes didn't come out right, so yours stay as they are. Try again for another version.")
            continue
        result = await asyncio.to_thread(_paste, result, box, near, drawn, person, color, False, shapes.crop(close))
    return result, note


def editor(comfy: ComfyClient, name: str, progress: Callable[[float], None]) -> Edit:
    """Runs one edit in ComfyUI."""

    async def upload(picture: Image.Image, kind: str) -> str:
        return await comfy.upload(await asyncio.to_thread(imaging.png_bytes, picture), f"{name}-{kind}.png")

    async def edit(picture: Image.Image, items: list[Image.Image], prompt: str) -> Image.Image:
        values: dict[str, object] = {
            "person_image": await upload(picture, "person"), "prompt": prompt, "seed": new_seed()
        }
        for token, item in zip(("garment_image", "outfit_image"), items):
            values[token] = await upload(item, token)
        filled = fill(workflow(len(items)), values)
        return imaging.decode_image(await comfy.run(filled, lambda fraction, _message: progress(fraction)))

    return edit
