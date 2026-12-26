"""Removes creases from a real garment photo, using an AI-smoothed copy only where it is needed.

The AI's copy also changes colors, fabric and labels, so most of it is thrown away:
- Soft creases: only the difference in light and shade is taken. The fabric stays the real one.
- Sharp folds and curled hems: a small patch of the AI's picture, in the real garment's color.
- Anything the AI added, such as a label or pocket, is ignored.
"""
from __future__ import annotations

import cv2
import numpy as np
from PIL import Image

_STRENGTH = 0.9
_MIN_LIKENESS = 0.2  # below this, the AI drew something else


def _lab(picture: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(picture.astype(np.float32) / 255, cv2.COLOR_RGB2LAB)


def _edges(light: np.ndarray) -> np.ndarray:
    return np.hypot(cv2.Sobel(light, cv2.CV_32F, 1, 0), cv2.Sobel(light, cv2.CV_32F, 0, 1))


def _disc(size: float) -> np.ndarray:
    side = int(size) | 1
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (side, side))


def _fill_rings(added: np.ndarray, largest: float) -> np.ndarray:
    """An added label shows up as a ring of new lines. Mark the middle of it as added too."""
    contours, _ = cv2.findContours((added > 0.3).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    rings = [contour for contour in contours if cv2.contourArea(contour) < largest]
    return cv2.drawContours(added.copy(), rings, -1, 1.0, cv2.FILLED)


def remove_creases(photo: Image.Image, smoothed: Image.Image) -> tuple[Image.Image, float]:
    """`smoothed` is the AI's copy of `photo` in the same position. Also returns the share of AI pixels used."""
    pixels = np.asarray(photo)
    scale = max(photo.size) / 1024
    inside = cv2.erode((pixels[..., 3] > 250).astype(np.uint8), np.ones((3, 3), np.uint8))
    garment = inside > 0
    if not garment.any():
        return photo, 0.0
    weight = inside.astype(np.float32)
    real = _lab(pixels[..., :3])
    drawn = _lab(np.asarray(smoothed.convert("RGB").resize(photo.size, Image.Resampling.LANCZOS)))

    def blur(values: np.ndarray, radius: float, within: np.ndarray = weight) -> np.ndarray:
        """Blur that ignores everything outside the garment."""
        total = np.maximum(cv2.GaussianBlur(within, (0, 0), radius * scale), 1e-3)
        if values.ndim == 3:
            return cv2.GaussianBlur(values * within[..., None], (0, 0), radius * scale) / total[..., None]
        return cv2.GaussianBlur(values * within, (0, 0), radius * scale) / total

    # Light and shade, without fabric texture and without the overall lighting.
    soft_real, soft_drawn = blur(real[..., 0], 3), blur(drawn[..., 0], 3)
    shade_real = soft_real - blur(real[..., 0], 70)
    shade_drawn = soft_drawn - blur(drawn[..., 0], 70)
    if shade_real[garment].std() < 0.05:
        return photo, 0.0
    likeness = np.corrcoef(shade_real[garment], shade_drawn[garment])[0, 1]
    if not likeness > _MIN_LIKENESS:
        return photo, 0.0

    lines_real, lines_drawn = blur(_edges(soft_real), 6), blur(_edges(soft_drawn), 6)
    added = np.clip((lines_drawn - lines_real) / (lines_real + 0.3) - 0.15, 0, 1).astype(np.float32)
    added = _fill_rings(added, garment.sum() * 0.05)
    added = cv2.GaussianBlur(cv2.dilate(added, np.ones((int(9 * scale) | 1,) * 2, np.uint8)), (0, 0), 5 * scale)

    result = real.copy()
    change = np.clip(shade_drawn - shade_real, -30, 30) * (1 - np.clip(2 * added, 0, 1))
    result[..., 0] = np.clip(result[..., 0] + _STRENGTH * change * weight, 0, 100)

    # Folds with a hard edge: lines in the photo where the AI has plain fabric.
    fine_real, fine_drawn = blur(_edges(blur(real[..., 0], 2)), 4), blur(_edges(blur(drawn[..., 0], 2)), 4)
    usual = float(np.median(fine_real[garment]))
    folds = (fine_real - 1.3 * fine_drawn > usual + 2) & (fine_drawn < 1.2 * usual + 0.6) & (added < 0.1) & garment
    patches = cv2.morphologyEx(folds.astype(np.uint8), cv2.MORPH_OPEN, np.ones((int(5 * scale) | 1,) * 2, np.uint8))
    share = 0.0
    if patches.any():
        mix = cv2.GaussianBlur(cv2.dilate(patches, _disc(13 * scale)).astype(np.float32), (0, 0), 4 * scale)
        around = weight * (1 - mix)
        recolored = drawn + blur(result, 25, around) - blur(drawn, 25, around)
        result = result * (1 - mix[..., None]) + recolored * mix[..., None]
        share = float((mix * weight).sum() / weight.sum())

    color = (cv2.cvtColor(result.astype(np.float32), cv2.COLOR_LAB2RGB) * 255).round().clip(0, 255).astype(np.uint8)
    color = np.where(garment[..., None], color, pixels[..., :3])
    return Image.fromarray(np.dstack([color, pixels[..., 3]]), "RGBA"), share
