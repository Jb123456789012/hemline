from __future__ import annotations

import numpy as np
import pytest
from PIL import Image, ImageDraw

from app import imaging
from app.imaging import _cut_by_frame, refine_mask

CARPET, DARK, LIGHT = (196, 175, 145), (25, 25, 32), (95, 95, 100)


def striped_shirt() -> tuple[Image.Image, np.ndarray]:
    photo = Image.new("RGB", (400, 400), CARPET)
    draw = ImageDraw.Draw(photo)
    for y in range(80, 320, 40):
        draw.rectangle((100, y, 300, y + 19), fill=DARK)
        draw.rectangle((100, y + 20, 300, y + 39), fill=LIGHT)
    mask = np.zeros((400, 400), np.uint8)
    mask[80:320, 100:301] = 255
    return photo, mask


def test_missing_stripe_is_restored() -> None:
    photo, mask = striped_shirt()
    mask[162:178, 130:270] = 0
    assert refine_mask(photo, mask)[80:320, 100:301].min() == 255


def test_real_opening_is_kept() -> None:
    photo, mask = striped_shirt()
    ImageDraw.Draw(photo).rectangle((150, 150, 200, 260), fill=CARPET)
    mask[150:261, 150:201] = 0
    assert refine_mask(photo, mask)[160:250, 160:190].max() == 0


def test_stray_objects_go_and_a_second_shoe_stays() -> None:
    photo = Image.new("RGB", (400, 400), CARPET)
    mask = np.zeros((400, 400), np.uint8)
    mask[100:200, 50:150] = mask[100:200, 220:320] = 255
    mask[350:365, 350:365] = 255
    refined = refine_mask(photo, mask)
    assert refined[150, 100] == refined[150, 270] == 255
    assert refined[357, 357] == 0


def test_item_cut_off_by_the_frame_is_noticed() -> None:
    mask = np.zeros((400, 400), np.uint8)
    mask[100:300, 100:300] = 255
    assert not _cut_by_frame(mask)
    mask[100:300, 300:] = 255
    assert _cut_by_frame(mask)


def test_turning_is_clockwise_and_lossless() -> None:
    image = Image.new("RGBA", (30, 20), "red")
    image.putpixel((0, 0), (0, 0, 255, 255))
    turned = imaging.turn(image, 90)
    assert turned.size == (20, 30) and turned.getpixel((19, 0)) == (0, 0, 255, 255)
    assert imaging.turn(turned, 270).tobytes() == image.tobytes()


@pytest.mark.parametrize("size", [(600, 1200), (1200, 900), (768, 1024)])
def test_render_borders_are_removed(size: tuple[int, int]) -> None:
    padded = imaging.pad_to(Image.new("RGB", size, "navy"), (768, 1024)).resize((880, 1184))
    result = imaging.unpad(padded, size, (768, 1024))
    assert abs(result.width / result.height - size[0] / size[1]) < 0.02
    assert max(result.convert("L").getdata()) < 40  # no white left
