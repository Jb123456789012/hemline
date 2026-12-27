from __future__ import annotations

import asyncio
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

from app import dress, imaging

SHIRT, SHOES = (300, 250, 500, 600), (320, 1050, 480, 1100)


def scene(shirt: str = "white", shoes: str = "gray") -> Image.Image:
    noise = np.random.default_rng(3).normal(0, 9, (1200, 800, 1))
    y, x = np.mgrid[0:1200, 0:800]  # sky to deck, shade to sun
    colors = np.stack([30 + x * 0.1, 60 + y * 0.07, 230 - y * 0.08], axis=2)
    image = Image.fromarray((colors + noise).clip(0, 255).astype(np.uint8))
    draw = ImageDraw.Draw(image)
    for x in range(0, 800, 90):
        draw.line((x, 0, x + 60, 1200), fill="black", width=4)
    draw.ellipse((350, 100, 450, 240), fill="peachpuff")
    draw.rectangle(SHIRT, fill=shirt)
    draw.rectangle((330, 600, 470, 1050), fill="navy")
    draw.rectangle(SHOES, fill=shoes)
    return image


def noisy(image: Image.Image) -> Image.Image:
    noise = np.random.default_rng(1).normal(0, 40, (*image.size[::-1], 3))
    return Image.fromarray((np.asarray(image) + noise).clip(0, 255).astype(np.uint8))


def painted(image: Image.Image) -> Image.Image:
    """The gray shapes get a texture and a color."""
    pixels = np.asarray(image).copy()
    gray = np.abs(pixels.astype(int) - 135).max(axis=2) < 6
    pixels[gray] = np.asarray(noisy(Image.new("RGB", image.size, (200, 60, 90))))[gray]
    return Image.fromarray(pixels)


def person() -> Image.Image:
    mask = Image.new("L", (800, 1200))
    ImageDraw.Draw(mask).rectangle((300, 100, 500, 1100), fill=255)
    return mask


@pytest.fixture(autouse=True)
def known_person(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(imaging, "person_mask", lambda photo: person().resize(photo.size))


def test_only_the_changed_clothes_are_taken() -> None:
    before = scene()
    after = scene("darkgreen").transform((800, 1200), Image.Transform.AFFINE, (1, 0, 4, 0, 1, -3))
    after = Image.eval(after, lambda v: round(v * 0.96 + 5))  # moved a little, and in another light
    picture, mask = dress.changes(before, after, person())
    inside = np.asarray(mask) / 255
    x0, y0, x1, y1 = SHIRT
    assert inside[y0 + 10 : y1 - 10, x0 + 10 : x1 - 10].min() > 0.95
    inside[y0 - 15 : y1 + 15, x0 - 15 : x1 + 15] = 0
    assert (inside > 0.5).mean() < 0.01  # edges can end up a pixel or two apart
    assert np.abs(np.asarray(picture)[y0 + 20 : y1 - 20, x0 + 20 : x1 - 20].mean((0, 1)) - (0, 100, 0)).max() < 14


def test_colors_move_towards_the_real_item() -> None:
    real = np.median(dress._lab(np.full((1, 1, 3), (60, 60, 62), np.uint8))[0], axis=0)
    plain, _ = dress.changes(scene(), scene("midnightblue"), person())
    fixed, _ = dress.changes(scene(), scene("midnightblue"), person(), real)
    middle = (400, 420)
    assert max(fixed.getpixel(middle)) - min(fixed.getpixel(middle)) < max(plain.getpixel(middle)) - min(plain.getpixel(middle))


def test_a_long_dress_is_taken_whole() -> None:
    after = scene()
    draw = ImageDraw.Draw(after)
    draw.rectangle((300, 250, 500, 1000), fill="navy")
    for y in range(265, 1000, 24):  # dots
        for x in range(312, 500, 24):
            draw.ellipse((x, y, x + 6, y + 6), fill="white")
    before = scene()
    ImageDraw.Draw(before).rectangle((330, 600, 470, 1050), fill="tan")
    _, mask = dress.changes(before, after, person(), None, clothes=True)
    assert (np.asarray(mask)[260:990, 310:490] > 200).mean() > 0.99


def test_clothes_leave_the_head_alone() -> None:
    after = scene("darkgreen")
    ImageDraw.Draw(after).ellipse((345, 95, 455, 200), fill="crimson")  # a hat that nobody asked for
    _, mask = dress.changes(scene(), after, person(), None, clothes=True)
    assert np.asarray(mask)[:205].max() < 40 and np.asarray(mask)[260:590, 310:490].min() > 200
    _, mask = dress.changes(scene(), after, person())  # it can be the item itself
    assert np.asarray(mask)[110:190, 380:420].min() > 200


def test_smooth_leather_counts_as_finished() -> None:
    gray, shapes = Image.new("RGB", (400, 200), (135, 135, 135)), Image.new("L", (400, 200), 255)
    light = np.linspace(0.4, 1, 400)[None, :, None] * np.array([150, 75, 45])
    leather = Image.fromarray(np.broadcast_to(light, (200, 400, 3)).astype(np.uint8))
    assert not dress._missed(gray, leather, shapes)
    assert dress._missed(gray, Image.new("RGB", (400, 200), (180, 180, 180)), shapes)  # another flat shape


def test_only_items_of_one_color_have_a_color(tmp_path: Path) -> None:
    plain, plaid = Image.new("RGBA", (200, 200), "navy"), Image.new("RGBA", (200, 200), "navy")
    ImageDraw.Draw(plaid).rectangle((0, 0, 99, 200), fill="red")
    plain.save(tmp_path / "plain.png")
    plaid.save(tmp_path / "plaid.png")
    draw = ImageDraw.Draw(plaid)
    draw.rectangle((100, 0, 134, 200), fill="yellow")
    plaid.save(tmp_path / "busy.png")
    assert dress.reference(tmp_path / "plain.png")[1] is not None
    assert dress.reference(tmp_path / "busy.png")[1] is None


def test_old_shoes_become_gray_and_reflections_are_left_alone() -> None:
    marked = scene(shoes="lime")
    ImageDraw.Draw(marked).rectangle((20, 1000, 90, 1060), fill="lime")  # a reflection
    before = scene(shoes="crimson")
    found = dress.gray_shoes(before, marked, person())
    assert found
    gray, shapes, box = found
    assert box == pytest.approx((320, 1050, 481, 1101), abs=4)
    assert np.ptp(gray.getpixel((400, 1075))) < 4
    assert dress._missed(gray, gray, shapes) and not dress._missed(gray, noisy(gray), shapes)
    assert gray.getpixel((50, 1030)) == before.getpixel((50, 1030))
    assert dress.gray_shoes(before, before, person()) is None


def test_jackets_go_over_tops_and_pullovers_hide_them(tmp_path: Path) -> None:
    def pieces(*names: tuple[str, str]) -> list[dress.Piece]:
        return [dress.Piece(category, name, tmp_path, name == "dress") for category, name in names]

    def prompts(*names: tuple[str, str]) -> tuple[list[tuple[str, ...]], str | None]:
        steps, note = dress.plan(pieces(*names))
        return [tuple(p.name for p in s.pieces) for s in steps], note

    shoes, jeans, tee = ("shoes", "sneakers"), ("bottom", "jeans"), ("top", "tee")
    assert prompts(shoes, ("outerwear", "coat"), tee, jeans) == ([("jeans",), ("coat", "tee"), ("sneakers",)], None)
    worn, note = prompts(tee, ("outerwear", "half zip jacket"), ("accessory", "watch"))
    assert worn == [("half zip jacket",), ("watch",)] and note == "Hidden under the half zip jacket: tee."
    assert prompts(("outerwear", "hoodie"), ("top", "dress"))[0] == [("hoodie", "dress")]


@pytest.mark.parametrize("references", [0, 1, 2])
def test_workflow_has_a_picture_for_each_item(references: int) -> None:
    text = str(dress.workflow(references))
    assert ("garment_image" in text, "outfit_image" in text) == (references > 0, references > 1)
    assert ("image2" in text, "image3" in text) == (references > 0, references > 1)


@pytest.mark.parametrize(("visible", "works_on_try"), [(True, 1), (True, 2), (True, 9), (False, 1)])
def test_shoes_are_done_close_up_with_retries(tmp_path: Path, visible: bool, works_on_try: int) -> None:
    path = tmp_path / "item.png"
    Image.new("RGBA", (200, 300), "teal").save(path)
    steps, _ = dress.plan([dress.Piece("shoes", "sneakers", path), dress.Piece("bottom", "jeans", path)])
    seen: list[tuple[int, float]] = []

    async def edit(picture: Image.Image, items: list[Image.Image], prompt: str) -> Image.Image:
        seen.append((len(items), picture.width / picture.height))
        if not items and visible:
            pixels = np.asarray(picture).copy()
            pixels[np.abs(pixels.astype(int) - 128).max(axis=2) < 6] = (0, 255, 0)
            return Image.fromarray(pixels)
        return painted(picture) if len(seen) - 2 >= works_on_try else picture

    before = scene()
    result, note = asyncio.run(dress.dress(before, steps, edit, lambda *_: None))
    tries = min(works_on_try, 3) if visible else 0
    assert [count for count, _ in seen] == [1, 0] + [1] * tries
    changed = np.abs(np.asarray(result).astype(int) - np.asarray(before)).max(axis=2) > 0
    if visible and works_on_try <= 3:
        assert note is None and seen[-1][1] > 1  # a wide close-up of the feet
        assert changed[SHOES[1] + 10 : SHOES[3] - 10, SHOES[0] + 10 : SHOES[2] - 10].any()
    else:
        assert note and not changed.any()  # nothing half-finished, nothing redrawn
