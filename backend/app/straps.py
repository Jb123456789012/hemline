"""Finds the thin straps of camis and dresses. They need care, because they easily get lost."""
from __future__ import annotations

import cv2
import numpy as np
from PIL import Image


def find_straps(alpha: np.ndarray) -> np.ndarray:
    """1 where the upper part is narrow and long, and 0 elsewhere. The picture has to be cropped to the garment."""
    height, width = alpha.shape
    size = max(3, round(width * 23 / 400)) | 1
    cloth = np.pad((alpha > 127).astype(np.uint8), size)
    body = cv2.morphologyEx(cloth, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size, size)))
    thin = (cloth & (1 - body))[size:-size, size:-size]
    thin[int(0.4 * height) :] = 0
    _, parts, stats, _ = cv2.connectedComponentsWithStats(thin)
    long = stats[:, cv2.CC_STAT_HEIGHT] >= width * 22 / 400
    long[0] = False
    return long[parts].astype(np.uint8)


def strap_size(picture: Image.Image) -> int:
    """How many pixels straps cover when the garment is 400 pixels wide."""
    alpha = picture.getchannel("A")
    box = alpha.point(lambda a: 255 if a > 24 else 0).getbbox()
    if box is None:
        return 0
    alpha = alpha.crop(box)
    small = alpha.resize((400, max(1, round(alpha.height * 400 / alpha.width))), Image.Resampling.BOX)
    return int(find_straps(np.asarray(small)).sum())


def straps_lost(photo: Image.Image, smoothed: Image.Image) -> bool:
    """Whether smoothing cut off thin straps, which it does when they lie a little differently in its drawing."""
    before = strap_size(photo)
    return before > 500 and strap_size(smoothed) < 0.7 * before
