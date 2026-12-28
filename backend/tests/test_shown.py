from __future__ import annotations

import time

import numpy as np
from conftest import add_item
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app import config, hanger, shown
from app.db import session_scope
from app.hang import legs_together, sleeves_down
from app.models import FLAT_PREFIX, ClothingItem
from app.straps import straps_lost



def drawn(size: tuple[int, int], *shapes: list[tuple[int, int]]) -> Image.Image:
    image = Image.new("RGBA", size)
    for shape in shapes:
        ImageDraw.Draw(image).polygon(shape, fill="navy")
    return image


BODY = [(300, 40), (500, 40), (560, 70), (560, 600), (240, 600), (240, 70)]
JACKET = drawn((800, 640), BODY, [(300, 40), (240, 210), (60, 330), (10, 260)], [(500, 40), (560, 210), (740, 330), (790, 260)])
TANK_TOP = drawn((800, 640), BODY)
TROUSERS = drawn((600, 900), [(200, 20), (400, 20), (420, 250), (560, 880), (420, 880), (300, 300), (180, 880), (40, 880), (180, 250)])


CAMI = drawn((600, 800), [(80, 240), (150, 180), (450, 180), (520, 240), (540, 780), (60, 780)])
for _x in (150, 390):
    ImageDraw.Draw(CAMI).arc((_x, 20, _x + 60, 360), 180, 360, fill="navy", width=12)
STRAPLESS = drawn((600, 800), [(120, 20), (480, 20), (470, 300), (560, 780), (40, 780), (130, 300)])


def cloth(image: Image.Image) -> int:
    return int((np.asarray(image.getchannel("A")) > 127).sum())


def blue(image: Image.Image) -> np.ndarray:
    """Where the drawn clothes are, without their hanger."""
    pixels = np.asarray(image).astype(int)
    return (pixels[..., 3] > 127) & (pixels[..., 2] > pixels[..., 0] + 60)


def wood(image: Image.Image) -> np.ndarray:
    pixels = np.asarray(image).astype(int)
    return (pixels[..., 3] > 127) & (pixels[..., 0] > pixels[..., 2] + 40)


def test_outstretched_sleeves_hang_down() -> None:
    hung, middle = sleeves_down(JACKET)
    assert hung.width / hung.height < 0.8 * JACKET.width / JACKET.height
    assert abs(middle - hung.width / 2) < 0.03 * hung.width


def test_a_top_without_sleeves_keeps_its_shape() -> None:
    hung, _ = sleeves_down(TANK_TOP)
    assert abs(hung.width / hung.height - 320 / 560) < 0.02


def test_spread_legs_come_together() -> None:
    hung, _ = legs_together(TROUSERS)
    assert hung.width / hung.height < 0.7 * 520 / 860


def test_everything_is_about_equally_large() -> None:
    sizes = [cloth(shown.draw(picture, "even", kind)) for picture, kind in ((JACKET, "top"), (TANK_TOP, "top"), (TROUSERS, "bottom"))]
    assert max(sizes) < 1.5 * min(sizes)
    plain = JACKET.copy()
    plain.thumbnail(shown.EVEN)
    assert sizes[0] > 1.3 * cloth(plain)


def test_clothes_hang_from_the_same_line_and_shoes_stand() -> None:
    for picture, kind in ((JACKET, "top"), (TROUSERS, "bottom")):
        rows = np.where((blue(shown.draw(picture, "hung", kind))).any(axis=1))[0]  # type: ignore[arg-type]
        assert abs(int(rows[0]) - shown.TOP_LINE) <= 3
    box = shown.draw(TANK_TOP, "hung", "other").getbbox()
    assert box and box[3] == shown.HUNG[1]


def test_thin_straps_lie_on_the_arms_of_the_hanger() -> None:
    image = shown.draw(CAMI, "hung", "top")
    straps, arms = blue(image), wood(image)
    for side in (np.s_[:, :320], np.s_[:, 320:]):
        strap, arm = straps[side], arms[side]
        x = int(np.where(strap.any(axis=0), strap.argmax(axis=0), 999).argmin())
        top = int(strap[:, x].argmax())
        assert arm[top : top + 25, max(0, x - 6) : x + 7].any()  # it touches the wood
        assert not arm[: top - 6, x].any()  # and lies on top of it
    assert np.where(straps.any(axis=1))[0][-1] < shown.HUNG[1]


def test_only_what_has_no_straps_hangs_from_clips() -> None:
    for picture, how in ((CAMI, "arms"), (STRAPLESS, "clips"), (JACKET, "inside")):
        piece, middle = sleeves_down(picture)
        assert hanger.find(piece, middle).how == how
    assert not wood(shown.draw(STRAPLESS, "hung", "top")).any()


def test_a_smoothed_picture_without_its_straps_gives_way_to_the_photo(client: TestClient) -> None:
    cut = CAMI.copy()
    cut.paste((0, 0, 0, 0), (0, 0, 600, 170))
    assert straps_lost(CAMI, cut)
    assert not straps_lost(CAMI, CAMI) and not straps_lost(JACKET, JACKET)
    item = add_item(client, "top", "camisole")
    name = f"{FLAT_PREFIX}straps"
    cut.save(config.ITEMS_DIR / f"{name}.png")
    with session_scope() as session:
        row = session.get(ClothingItem, item["id"])
        assert row
        CAMI.save(config.STORAGE_DIR / row.cutout_path)
        row.flat_path, row.show_flat = f"items/{name}.png", True
    made = shown.picture("hung", "top", name)
    assert made
    with Image.open(made) as image:
        assert blue(image.convert("RGBA"))[:260].sum() > 1000


def test_an_empty_picture_does_no_harm() -> None:
    for kind in ("top", "bottom", "other"):
        assert shown.draw(Image.new("RGBA", (50, 80)), "even", kind).size == shown.EVEN  # type: ignore[arg-type]


def test_pictures_are_made_when_asked_for_and_go_with_the_item(client: TestClient) -> None:
    item = add_item(client, "top", "t-shirt")
    source = config.STORAGE_DIR / item["cutoutUrl"].removeprefix("/storage/")
    before = source.read_bytes()
    for way in ("evenUrl", "hungUrl"):
        assert client.get(item[way]).headers["content-type"] == "image/webp"
    assert source.read_bytes() == before
    assert len(list(config.SHOWN_DIR.glob(f"{source.stem}.*.webp"))) == 2
    client.delete(f"/api/items/{item['id']}")
    assert not list(config.SHOWN_DIR.glob(f"{source.stem}.*.webp"))
    assert client.get(item["evenUrl"]).status_code == 404
    assert client.get("/api/shown/even/top/..%2Fsecret.webp").status_code == 404


def test_new_clothes_are_prepared_before_anyone_asks(client: TestClient) -> None:
    item = add_item(client, "bottom", "jeans")
    name = item["hungUrl"].split("/")[-1].split(".")[0]
    deadline = time.monotonic() + 20
    while len(list(config.SHOWN_DIR.glob(f"{name}.*.webp"))) < 2 and time.monotonic() < deadline:
        time.sleep(0.05)
    assert len(list(config.SHOWN_DIR.glob(f"{name}.*.webp"))) == 2
