"""Image decoding, background removal and collage rendering. Everything runs locally."""
from __future__ import annotations

import base64
import io
import threading
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps, UnidentifiedImageError
from pillow_heif import register_heif_opener
from scipy import ndimage

from .language import t
from . import config

register_heif_opener()

ORIGINAL_MAX = 3000  # enough to read the text on a neck label
CUTOUT_MAX = 2000
THUMB_MAX = 480


class ImageError(ValueError):
    """The upload is not an image this app can use."""


def decode_image(data: bytes) -> Image.Image:
    if not data:
        raise ImageError(t("The file is empty."))
    try:
        image = Image.open(io.BytesIO(data))
        image.load()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, SyntaxError) as exc:
        raise ImageError(t("That file isn't a readable photo. Use JPG, PNG, WebP or HEIC.")) from exc
    image = ImageOps.exif_transpose(image)
    if image.mode in ("RGBA", "LA", "P", "PA"):
        rgba = image.convert("RGBA")
        backdrop = Image.new("RGBA", rgba.size, "white")
        image = Image.alpha_composite(backdrop, rgba)
    image = image.convert("RGB")
    image.thumbnail((ORIGINAL_MAX, ORIGINAL_MAX), Image.Resampling.LANCZOS)
    return image


_session: Any = None
_rembg_lock = threading.Lock()


def _rembg_session() -> Any:
    global _session
    if _session is None:
        from rembg import new_session

        # CPU only, so tagging never competes with ComfyUI or LM Studio for VRAM.
        _session = new_session(config.REMBG_MODEL, providers=["CPUExecutionProvider"])
    return _session


def warm_up() -> None:
    with _rembg_lock:
        _rembg_session()


@dataclass
class Cutout:
    image: Image.Image
    ok: bool
    warning: str | None = None


def _lab(image: Image.Image) -> np.ndarray:
    """Lab color puts perceived differences on one scale; float so distances don't overflow."""
    raw = np.asarray(image.convert("RGB").convert("LAB"))
    # Pillow stores the two color channels as signed bytes.
    return np.dstack([raw[..., 0], raw[..., 1:].astype(np.int8)]).astype(np.float32)


def _main_colors(pixels: np.ndarray, count: int = 16) -> np.ndarray:
    """The most common colors among N x 3 pixels, so every stripe of a pattern is represented."""
    if len(pixels) > 40_000:
        pixels = pixels[np.random.default_rng(0).choice(len(pixels), 40_000, replace=False)]
    bins, inverse, sizes = np.unique((pixels // 12).astype(int), axis=0, return_inverse=True, return_counts=True)
    inverse = inverse.reshape(-1)
    return np.stack([pixels[inverse == i].mean(axis=0) for i in np.argsort(sizes)[::-1][:count]])


def _distances(pixels: np.ndarray, palette: np.ndarray) -> np.ndarray:
    """Distance from each pixel to the nearest palette color."""
    return np.linalg.norm(pixels[:, None, :] - palette[None], axis=2).min(axis=1)


def _looks_like_fabric(pixels: np.ndarray, fabric: np.ndarray, background: np.ndarray) -> bool:
    """Only a clear match counts: a beige wall behind a beige sweater must stay removed."""
    sample = pixels[:: max(1, len(pixels) // 4000)]
    clear = _distances(sample, fabric) < 0.5 * _distances(sample, background)
    return bool(clear.mean() > 0.6)


def refine_mask(photo: Image.Image, mask: np.ndarray) -> np.ndarray:
    """Repair a cutout mask using the photo itself.

    Gaps inside the garment are restored when their color matches the fabric rather than
    the background, which brings back missing stripes and keeps real openings, such as the
    space between a sleeve and the body. Stray objects away from the garment are dropped.
    """
    mask = mask.copy()
    solid = mask > 127
    parts, count = ndimage.label(solid)
    if count == 0:
        return mask
    areas = np.bincount(parts.ravel())
    areas[0] = 0
    # A second shoe is a large part; a scrap of background is a small one.
    keep = areas >= areas.max() * 0.08
    near_kept = ndimage.binary_dilation(keep[parts], iterations=4)
    mask[~near_kept] = 0
    solid &= near_kept
    # Fabric is opaque: only the outline may be soft.
    mask[ndimage.binary_erosion(solid, iterations=4)] = 255

    holes, count = ndimage.label(ndimage.binary_fill_holes(solid) & ~solid)
    if count == 0:
        return mask
    lab = _lab(photo)
    outside = ~ndimage.binary_dilation(ndimage.binary_fill_holes(solid), iterations=6)
    fabric = _main_colors(lab[ndimage.binary_erosion(solid, iterations=3)]) if solid.sum() > 500 else None
    if fabric is None or not len(fabric):
        return mask
    background = _main_colors(lab[outside]) if outside.sum() > 500 else None
    garment_area = solid.sum()
    for index, region in enumerate(ndimage.find_objects(holes), start=1):
        hole = holes[region] == index
        size = int(hole.sum())
        if size > garment_area * 0.25:
            continue
        speck = size < garment_area * 0.0002
        if speck or background is None or _looks_like_fabric(lab[region][hole], fabric, background):
            # Include the soft edge around the gap, or a faint outline would remain.
            grown = np.zeros_like(solid)
            grown[region] = hole
            mask[ndimage.binary_dilation(grown, iterations=3) & ndimage.binary_fill_holes(solid)] = 255
    return mask


def _cut_by_frame(mask: np.ndarray) -> bool:
    """True when a sizeable stretch of the garment runs off the edge of the photo."""
    edges = (mask[0], mask[-1], mask[:, 0], mask[:, -1])
    return any((edge > 127).mean() > 0.06 for edge in edges)


def remove_background(image: Image.Image) -> Cutout:
    """Return a transparent, tightly cropped cutout, or the full photo if isolation fails."""
    from rembg import remove

    source = image.copy()
    source.thumbnail((CUTOUT_MAX, CUTOUT_MAX), Image.Resampling.LANCZOS)
    try:
        with _rembg_lock:
            raw: Image.Image = remove(source, session=_rembg_session(), only_mask=True)
        mask = refine_mask(source, np.asarray(raw.convert("L")))
    except Exception as exc:  # model download or inference failure must not lose the photo
        return Cutout(source.convert("RGBA"), False, t("Background removal failed, so the full photo is used. ({exc})", exc=exc))

    solid = mask > 24
    if solid.mean() < 0.01:
        return Cutout(
            source.convert("RGBA"),
            False,
            t("The item was hard to find in this photo, so the full photo is used. A plain background helps."),
        )
    result = source.convert("RGBA")
    result.putalpha(Image.fromarray(mask))
    rows, cols = np.where(solid.any(axis=1))[0], np.where(solid.any(axis=0))[0]
    pad = max(8, round(max(result.size) * 0.02))
    box = (
        max(0, int(cols[0]) - pad),
        max(0, int(rows[0]) - pad),
        min(result.width, int(cols[-1]) + 1 + pad),
        min(result.height, int(rows[-1]) + 1 + pad),
    )
    warning = t("Part of this item is outside the photo. Step back and take it again to get all of it.")
    return Cutout(result.crop(box), True, warning if _cut_by_frame(mask) else None)


def person_mask(photo: Image.Image) -> Image.Image:
    """White where the person is, the same size as the photo. All white when nobody can be made out."""
    from rembg import remove

    source = photo.copy()
    source.thumbnail((CUTOUT_MAX, CUTOUT_MAX), Image.Resampling.LANCZOS)
    try:
        with _rembg_lock:
            mask: Image.Image = remove(source, session=_rembg_session(), only_mask=True).convert("L")
    except Exception:
        return Image.new("L", photo.size, 255)
    if (np.asarray(mask) > 127).mean() < 0.01:
        return Image.new("L", photo.size, 255)
    return mask.resize(photo.size, Image.Resampling.BILINEAR)


_TURNS = {90: Image.Transpose.ROTATE_270, 180: Image.Transpose.ROTATE_180, 270: Image.Transpose.ROTATE_90}


def turn(image: Image.Image, degrees: int) -> Image.Image:
    """Rotate clockwise by a multiple of 90 degrees, without any loss."""
    method = _TURNS.get(degrees % 360)
    return image.transpose(method) if method is not None else image.copy()


def make_cutout(photo: Image.Image, rotation: int = 0) -> Cutout:
    """The finished picture of an item: background removed and turned upright."""
    cutout = remove_background(photo)
    cutout.image = turn(cutout.image, rotation)
    return cutout


def save_jpeg(image: Image.Image, path: Path, quality: int = 90) -> None:
    image.convert("RGB").save(path, "JPEG", quality=quality, optimize=True)


def save_cutout(image: Image.Image, path: Path) -> None:
    image.save(path, "PNG", optimize=True)


def thumb_path(cutout: Path) -> Path:
    return cutout.with_name(f"{cutout.stem}_thumb.webp")


def save_thumb(cutout: Path) -> None:
    with Image.open(cutout) as image:
        small = image.convert("RGBA")
        small.thumbnail((THUMB_MAX, THUMB_MAX), Image.Resampling.LANCZOS)
        small.save(thumb_path(cutout), "WEBP", quality=84)


def store_picture(image: Image.Image, prefix: str = "") -> str:
    """Save a closet picture and its thumbnail, and return its storage path.

    The name is always new, so phones don't keep showing the old picture from their cache.
    """
    name = f"{prefix}{uuid.uuid4().hex}.png"
    save_cutout(image, config.ITEMS_DIR / name)
    save_thumb(config.ITEMS_DIR / name)
    return f"items/{name}"


def delete_picture(path: str) -> None:
    if path:
        file = config.STORAGE_DIR / path
        file.unlink(missing_ok=True)
        thumb_path(file).unlink(missing_ok=True)
        for made in config.SHOWN_DIR.glob(f"{file.stem}.*.webp"):  # one that is being made now is removed by shown.py
            made.unlink(missing_ok=True)


def on_white(image: Image.Image) -> Image.Image:
    rgba = image.convert("RGBA")
    return Image.alpha_composite(Image.new("RGBA", rgba.size, "white"), rgba).convert("RGB")


def _data_url(flat: Image.Image, max_size: int) -> str:
    flat.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)
    buffer = io.BytesIO()
    flat.save(buffer, "JPEG", quality=88)
    return "data:image/jpeg;base64," + base64.b64encode(buffer.getvalue()).decode()


def vision_data_url(cutout: Path, max_size: int) -> str:
    """A small JPEG on white: cheap to send, and the room behind the item stays private."""
    with Image.open(cutout) as image:
        return _data_url(on_white(image), max_size)


def photo_data_url(photo: Image.Image, max_size: int) -> str:
    return _data_url(photo.convert("RGB"), max_size)


def square_jpeg(cutout: Path, side: int = 1600) -> bytes:
    """The item in the middle of a white square, the way shops and marketplaces show clothes."""
    with Image.open(cutout) as image:
        rgba = image.convert("RGBA")
    box = rgba.getchannel("A").point(lambda a: 255 if a > 16 else 0).getbbox()
    item = ImageOps.contain(rgba.crop(box) if box else rgba, (round(side * 0.9), round(side * 0.9)), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (side, side), "white")
    canvas.alpha_composite(item, ((side - item.width) // 2, (side - item.height) // 2))
    buffer = io.BytesIO()
    canvas.convert("RGB").save(buffer, "JPEG", quality=90)
    return buffer.getvalue()


def closeup_data_urls(cutout: Path) -> list[str]:
    """Four overlapping close-ups, so small label text survives the shrinking AI models do."""
    with Image.open(cutout) as image:
        flat = on_white(image)
    width, height = flat.size
    return [
        _data_url(
            flat.crop((round(x * width), round(y * height), round((x + 0.6) * width), round((y + 0.6) * height))), 1200
        )
        for y in (0, 0.4)
        for x in (0, 0.4)
    ]


def pad_to(image: Image.Image, size: tuple[int, int], color: str = "white") -> Image.Image:
    return ImageOps.pad(image.convert("RGB"), size, Image.Resampling.LANCZOS, color=color)


def unpad(image: Image.Image, original: tuple[int, int], padded: tuple[int, int]) -> Image.Image:
    """Cut off the borders that pad_to added, from a render of any size made from the padded picture."""
    scale = min(padded[0] / original[0], padded[1] / original[1])
    share_x, share_y = original[0] * scale / padded[0], original[1] * scale / padded[1]
    # A little extra goes too, because renders blur the edge between the photo and the border.
    x = 0 if share_x > 0.995 else round(image.width * ((1 - share_x) / 2 + 0.004))
    y = 0 if share_y > 0.995 else round(image.height * ((1 - share_y) / 2 + 0.004))
    return image.crop((x, y, image.width - x, image.height - y))


def png_bytes(image: Image.Image) -> bytes:
    buffer = io.BytesIO()
    image.save(buffer, "PNG")
    return buffer.getvalue()


# --- Collages -------------------------------------------------------------

Garment = tuple[str, Path]  # (category, cutout file)

_CANVAS = (1200, 1500)
# category -> (centre x, centre y, max width, max height), in canvas pixels
_FLATLAY = {
    "bottom": (430, 1010, 560, 860),
    "top": (430, 440, 640, 640),
    "outerwear": (400, 470, 720, 780),
    "shoes": (930, 1240, 420, 380),
}


def _fit(path: Path, max_w: int, max_h: int) -> Image.Image:
    with Image.open(path) as image:
        rgba = image.convert("RGBA")
    scale = min(max_w / rgba.width, max_h / rgba.height)
    size = (max(1, round(rgba.width * scale)), max(1, round(rgba.height * scale)))
    return rgba.resize(size, Image.Resampling.LANCZOS)


def _place(canvas: Image.Image, piece: Image.Image, cx: int, cy: int) -> None:
    x, y = cx - piece.width // 2, cy - piece.height // 2
    shadow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    tint = Image.new("RGBA", piece.size, (20, 28, 40, 255))
    tint.putalpha(piece.getchannel("A").point(lambda a: a * 70 // 255))
    shadow.paste(tint, (x + 8, y + 16), tint)
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(16)))
    canvas.paste(piece, (x, y), piece)


def flat_lay(garments: Sequence[Garment], avatar: Path | None = None) -> Image.Image:
    """The mock try-on: the outfit laid out in wearing order, with the reference photo inset."""
    canvas = Image.new("RGBA", _CANVAS, "#e8ebee")
    by_category: dict[str, list[Path]] = {}
    for category, path in garments:
        by_category.setdefault(category, []).append(path)

    has_outerwear = bool(by_category.get("outerwear"))
    for category in ("bottom", "outerwear", "top", "shoes"):
        paths = by_category.get(category, [])
        cx, cy, w, h = _FLATLAY[category]
        if category == "top" and has_outerwear:
            # Lay the top beside the jacket, below the photo inset, so both stay visible.
            cx, cy, w, h = 690, 740, 440, 500
        if category == "outerwear" and by_category.get("top"):
            cx = 340
        for index, path in enumerate(paths):
            _place(canvas, _fit(path, w, h), cx + index * 70, cy + index * 50)

    accessories = by_category.get("accessory", [])[:4]
    top_edge = 560 if avatar else 160
    if accessories:
        slot = min(240, (1010 - top_edge) // len(accessories))
        for index, path in enumerate(accessories):
            _place(canvas, _fit(path, 240, slot - 20), 1040, top_edge + slot // 2 + index * slot)

    if avatar:
        with Image.open(avatar) as photo:
            inset = ImageOps.fit(photo.convert("RGB"), (270, 400), Image.Resampling.LANCZOS, centering=(0.5, 0.35))
        corner = Image.new("L", inset.size, 0)
        ImageDraw.Draw(corner).rounded_rectangle((0, 0, *inset.size), radius=28, fill=255)
        frame = Image.new("RGBA", (inset.width + 16, inset.height + 16), (0, 0, 0, 0))
        ImageDraw.Draw(frame).rounded_rectangle((0, 0, *frame.size), radius=34, fill="white")
        frame.paste(inset, (8, 8), corner)
        _place(canvas, frame, 1010, 270)
    return canvas.convert("RGB")


def garment_sheet(garments: Sequence[Garment]) -> Image.Image:
    """All garments on one white sheet: the reference for single-pass try-on models."""
    cols = 1 if len(garments) == 1 else 2
    rows = -(-len(garments) // cols)
    cell = 640 if cols == 2 else 1024
    sheet = Image.new("RGBA", (cols * cell, rows * cell), "white")
    for index, (_, path) in enumerate(garments):
        piece = _fit(path, cell - 60, cell - 60)
        x = (index % cols) * cell + (cell - piece.width) // 2
        y = (index // cols) * cell + (cell - piece.height) // 2
        sheet.paste(piece, (x, y), piece)
    return sheet.convert("RGB")
