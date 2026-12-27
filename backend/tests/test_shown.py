from __future__ import annotations

import time

import numpy as np
from conftest import add_item
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app import config, shown
from app.hang import legs_together, sleeves_down




def drawn(size: tuple[int, int], *shapes: list[tuple[int, int]]) -> Image.Image:
    image = Image.new("RGBA", size)
    for shape in shapes:
        ImageDraw.Draw(image).polygon(shape, fill="navy")
    return image


BODY = [(300, 40), (500, 40), (560, 70), (560, 600), (240, 600), (240, 70)]
JACKET = drawn((800, 640), BODY, [(300, 40), (240, 210), (60, 330), (10, 260)], [(500, 40), (560, 210), (740, 330), (790, 260)])
TANK_TOP = drawn((800, 640), BODY)
TROUSERS = drawn((600, 900), [(200, 20), (400, 20), (420, 250), (560, 880), (420, 880), (300, 300), (180, 880), (40, 880), (180, 250)])


def cloth(image: Image.Image) -> int:
    return int((np.asarray(image.getchannel("A")) > 127).sum())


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
        box = shown.draw(picture, "hung", kind).getbbox()  # type: ignore[arg-type]
        assert box and abs(box[1] - shown.TOP_LINE) <= 3
    box = shown.draw(TANK_TOP, "hung", "other").getbbox()
    assert box and box[3] == shown.HUNG[1]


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
