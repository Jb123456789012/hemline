from __future__ import annotations

import cv2
import numpy as np
import pytest
from PIL import Image, ImageDraw

from app import flatten, imaging
from app.creases import remove_creases
from app.straighten import CannotStraighten, straighten
from app.straps import find_straps


def shirt(sleeve_end: int) -> Image.Image:
    image = Image.new("RGBA", (400, 400))
    draw = ImageDraw.Draw(image)
    draw.rectangle((110, 20, 290, 380), fill="navy")
    draw.rectangle((20, 20, 90, sleeve_end), fill="navy")
    draw.rectangle((310, 20, 380, sleeve_end), fill="navy")
    draw.rectangle((20, 20, 380, 60), fill="navy")
    return image


def test_drawing_with_other_sleeves_is_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(imaging, "remove_background", lambda image: imaging.Cutout(image, True))
    short, long = shirt(130), shirt(370)
    assert flatten.finish(short, short).size == short.size
    assert flatten.finish(long, long).size == long.size
    for drawn, real in ((long, short), (short, long)):
        with pytest.raises(flatten.BadDrawing):
            flatten.finish(drawn, real)


def tilted(image: Image.Image) -> Image.Image:
    return image.rotate(9, Image.Resampling.BICUBIC, expand=True)


def test_real_photo_is_bent_into_the_drawn_shape() -> None:
    photo = shirt(130)
    ImageDraw.Draw(photo).rectangle((170, 120, 230, 180), fill="gold")
    drawn = shirt(130)  # the drawing lost the print, the result must not
    result = straighten(tilted(photo), drawn)
    assert abs(result.width / result.height - 1) < 0.02
    small = result.resize((400, 400))
    red, green, blue, alpha = small.getpixel((200, 150))
    assert red > 200 and green > 150 and blue < 80 and alpha == 255
    assert small.getpixel((200, 300))[2] > 100 and small.getpixel((60, 300))[3] == 0
    seen, wanted = (np.asarray(i.getchannel("A")) > 127 for i in (small, drawn))
    assert (seen & wanted).sum() / (seen | wanted).sum() > 0.95


def test_very_different_outline_is_refused() -> None:
    bar = Image.new("RGBA", (400, 400))
    ImageDraw.Draw(bar).rectangle((180, 10, 220, 390), fill="navy")
    with pytest.raises(CannotStraighten):
        straighten(bar, shirt(130))


def test_only_creases_are_taken_from_the_ai() -> None:
    fabric = np.random.default_rng(1).normal(0, 6, (600, 600, 1))
    plain = np.full((600, 600, 3), (120, 60, 70), float) + fabric
    print_area, crease, label = np.s_[100:200, 200:400], np.s_[350:356, 100:500], np.s_[450:500, 250:350]
    plain[print_area] += 90
    creased = plain.copy()
    creased[crease] -= 45
    photo = Image.fromarray(np.dstack([creased, np.full((600, 600), 255)]).clip(0, 255).astype(np.uint8), "RGBA")
    smooth = np.full((600, 600, 3), (70, 110, 90), float)  # wrong color, no fabric texture
    smooth[print_area] += 90
    smooth[label] = 255  # invented
    result, share = remove_creases(photo, Image.fromarray(smooth.astype(np.uint8)))
    got = np.asarray(result)[..., :3].astype(float)
    assert abs(got[crease].mean() - plain[crease].mean()) < 12 < abs(creased[crease].mean() - plain[crease].mean())
    assert abs(got[label] - plain[label]).mean() < 6 and abs(got[print_area] - plain[print_area]).mean() < 8
    assert np.corrcoef(got[220:330, 20:580, 0].ravel(), creased[220:330, 20:580, 0].ravel())[0, 1] > 0.9
    assert 0 < share < 0.15


def test_thin_straps_survive_a_drawing_that_has_them_elsewhere() -> None:
    def cami(left: int, right: int) -> Image.Image:
        image = Image.new("RGBA", (440, 600))
        draw = ImageDraw.Draw(image)
        draw.polygon([(60, 220), (110, 170), (330, 170), (380, 220), (400, 580), (40, 580)], fill="navy")
        for x in (left, right):
            draw.arc((x, 20, x + 50, 320), 180, 360, fill="navy", width=8)
        return image

    photo = cami(110, 280)
    result = straighten(photo, cami(130, 255))
    kept, wanted = (find_straps(np.asarray(i.getchannel("A").resize((440, 600)))).sum() for i in (result, photo))
    assert kept > 0.85 * wanted
    assert cv2.connectedComponents((np.asarray(result.getchannel("A")) > 127).astype(np.uint8))[0] == 2  # one piece


def test_clothes_without_straps_are_bent_as_a_whole() -> None:
    for picture in (shirt(130), shirt(370)):
        assert not find_straps(np.asarray(picture.getchannel("A"))).any()
