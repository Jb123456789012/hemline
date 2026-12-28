from __future__ import annotations

import io
import json
import sqlite3
import time
from datetime import timedelta
from typing import Any

import pytest
from conftest import add_item, photo
from fastapi.testclient import TestClient
from PIL import Image

from app import config, flatten, settings_store
from app.ai.router import AiResult, AiRouter, AiTask
from app.ai.tasks import agreed_label, agreed_print, parse_tags, value_task
from app.db import session_scope
from app.models import ClothingItem, utcnow
from app.wardrobe import mark_worn, today, unmark_worn


def test_keys_are_encrypted_and_never_returned(client: TestClient) -> None:
    secrets = ["AIzaTestKeyNumberOne1111", "AIzaTestKeyNumberTwo2222"]
    body = client.post("/api/settings/keys/gemini", json={"keys": ", ".join(secrets)}).json()
    assert len(body["geminiApiKeys"]) == 2
    text = client.get("/api/settings").text
    assert not any(s in text for s in secrets)
    raw = sqlite3.connect(config.DB_PATH).execute("select value from AppSettings where key='geminiApiKeys'").fetchone()[0]
    assert "AIza" not in raw
    assert settings_store.load().geminiApiKeys == secrets

    left = client.delete(f"/api/settings/keys/gemini/{body['geminiApiKeys'][0]['id']}").json()
    assert len(left["geminiApiKeys"]) == 1
    assert settings_store.load().geminiApiKeys == secrets[1:]


def test_env_seeds_only_unset_values(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    settings_store.save({"tempUnit": "C"})
    monkeypatch.setenv("TEMP_UNIT", "F")
    monkeypatch.setenv("GEMINI_API_KEYS", "k-one-1234567890,k-two-1234567890")
    settings_store.seed_from_env()
    loaded = settings_store.load()
    assert loaded.tempUnit == "C"
    assert loaded.geminiApiKeys == ["k-one-1234567890", "k-two-1234567890"]


def test_paid_openrouter_models_are_refused(client: TestClient) -> None:
    response = client.patch("/api/settings", json={"openrouterFreeModels": ["openai/gpt-paid"]})
    assert response.status_code == 422
    assert ":free" in response.json()["detail"]


def test_status_asks_for_setup_until_a_provider_exists(client: TestClient) -> None:
    assert client.get("/api/status").json()["aiReady"] is False
    client.post("/api/settings/keys/openrouter", json={"keys": "sk-or-1234567890abcdef"})
    assert client.get("/api/status").json()["aiReady"] is True


def test_other_websites_cannot_change_data(client: TestClient) -> None:
    blocked = client.patch("/api/settings", json={"tempUnit": "C"}, headers={"origin": "https://evil.example"})
    assert blocked.status_code == 403
    proxied = {"origin": "http://192.168.1.5:3000", "x-forwarded-host": "192.168.1.5:3000"}
    assert client.patch("/api/settings", json={"tempUnit": "C"}, headers=proxied).status_code == 200


def test_scan_save_edit_wear_delete(client: TestClient) -> None:
    item = add_item(client, "top", "oxford shirt", season=["winter", "spring"], warmthScore=2)
    assert item["season"] == ["spring", "winter"]
    assert client.get("/api/scan").json() == []
    for url in (item["imageUrl"], item["cutoutUrl"], item["thumbUrl"]):
        assert client.get(url).status_code == 200

    client.post(f"/api/items/{item['id']}/wear")
    worn = client.post(f"/api/items/{item['id']}/wear").json()
    assert worn["wearCount"] == 1 and worn["lastWornAt"]

    undone = client.delete(f"/api/items/{item['id']}/wear").json()
    assert undone["wearCount"] == 0 and undone["lastWornAt"] is None
    assert client.delete(f"/api/items/{item['id']}/wear").json()["wearCount"] == 0
    client.post(f"/api/items/{item['id']}/wear")

    edited = client.put(f"/api/items/{item['id']}", json={"category": "top", "subCategory": "blouse"}).json()
    assert edited["subCategory"] == "blouse" and edited["wearCount"] == 1

    assert client.delete(f"/api/items/{item['id']}").status_code == 204
    assert client.get("/api/items").json() == []
    assert client.get(item["cutoutUrl"]).status_code == 404


def test_bad_uploads_and_ids(client: TestClient) -> None:
    assert client.post("/api/scan", files={"file": ("a.jpg", b"nope", "image/jpeg")}).status_code == 422
    assert client.post("/api/scan/..%2f..%2fdata/tag").status_code == 404
    assert client.get("/storage/..%2fdata%2fwardrobe.db").status_code == 404


def test_tagging_without_a_provider_keeps_the_draft(client: TestClient) -> None:
    draft = client.post("/api/scan", files={"file": ("a.jpg", photo(), "image/jpeg")}).json()
    assert client.post(f"/api/scan/{draft['id']}/tag").status_code == 503
    assert [d["id"] for d in client.get("/api/scan").json()] == [draft["id"]]


def test_default_avatar_moves_when_deleted(client: TestClient) -> None:
    ids = [client.post("/api/avatars", files={"file": ("me.jpg", photo(), "image/jpeg")}).json()["id"] for _ in range(2)]
    client.patch(f"/api/avatars/{ids[1]}", json={"isDefault": True})
    assert [a["isDefault"] for a in client.get("/api/avatars").json()] == [True, False]
    client.delete(f"/api/avatars/{ids[1]}")
    assert client.get("/api/avatars").json()[0]["isDefault"] is True


def _answer_with(monkeypatch: pytest.MonkeyPatch, raw: Any) -> None:
    async def fake(self: AiRouter, settings: Any, task: AiTask[Any]) -> AiResult[Any]:
        return AiResult(task.parse(raw), "gemini", "flash", 12)

    monkeypatch.setattr(AiRouter, "run", fake)


def test_generate_and_mock_tryon(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    assert client.post("/api/outfits/generate", json={}).status_code == 409
    top, bottom = add_item(client, "top", "tee"), add_item(client, "bottom", "jeans")
    shoes, coat = add_item(client, "shoes", "boots"), add_item(client, "outerwear", "parka")
    t, b, s, c = (i["id"] for i in (top, bottom, shoes, coat))
    _answer_with(
        monkeypatch,
        {"outfits": [
            {"name": "One", "itemIds": [t, b, 999], "reasoning": "x"},  # 999 isn't owned
            {"name": "Two", "itemIds": [t, b, s], "reasoning": "y"},
            {"name": "Three", "itemIds": [c, t, b, s], "reasoning": "z"},
        ]},
    )
    body = client.post("/api/outfits/generate", json={"mood": "Cozy"}).json()
    assert [o["itemIds"] for o in body["outfits"]] == [[t, b], [t, b, s], [c, t, b, s]]
    assert body["provider"] == "gemini"
    assert [o["name"] for o in client.get("/api/outfits").json()] == ["One", "Two", "Three"]

    outfit = body["outfits"][2]["id"]
    client.post("/api/avatars", files={"file": ("me.jpg", photo(), "image/jpeg")})
    job = client.post(f"/api/outfits/{outfit}/tryon", json={}).json()
    for _ in range(100):
        job = client.get(f"/api/tryon/{job['id']}").json()
        if job["status"] != "running":
            break
        time.sleep(0.05)
    assert job["status"] == "done", job
    assert client.get(job["renderUrl"]).status_code == 200

    client.patch(f"/api/outfits/{outfit}", json={"isFavorite": True})
    assert client.get("/api/outfits?favorites=true").json()[0]["tryOnRenderUrl"] == job["renderUrl"]
    client.post(f"/api/outfits/{outfit}/wear")
    assert all(i["wearCount"] == 1 for i in client.get("/api/items").json())
    client.delete(f"/api/outfits/{outfit}/wear")
    assert all(i["wearCount"] == 0 for i in client.get("/api/items").json())
    assert client.get("/api/tryon").json() == []  # finished ones are left out


def test_looks_around_one_item(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    tee, shirt = add_item(client, "top", "tee")["id"], add_item(client, "top", "shirt")["id"]
    jeans, boots = add_item(client, "bottom", "jeans")["id"], add_item(client, "shoes", "boots")["id"]
    _answer_with(
        monkeypatch,
        {"outfits": [
            {"name": "One", "itemIds": [shirt, jeans], "reasoning": "x"},  # the other top is out, the tee goes in
            {"name": "Two", "itemIds": [tee, jeans, boots], "reasoning": "y"},
        ]},
    )
    looks = client.post("/api/outfits/generate", json={"aroundItemId": tee}).json()["outfits"]
    assert [look["itemIds"] for look in looks] == [[tee, jeans], [tee, jeans, boots]]
    assert client.post("/api/outfits/generate", json={"aroundItemId": 999}).status_code == 404


def test_undoing_a_wear_brings_back_the_date_before() -> None:
    from app.db import init_db

    before = utcnow() - timedelta(days=9)
    with session_scope() as session:
        session.add(ClothingItem(id=1, image_path="", cutout_path="", category="top", last_worn_at=before, wear_count=4))
    init_db()  # an item from before the diary gets its first entry
    with session_scope() as session:
        item = session.get(ClothingItem, 1)
        assert item is not None
        mark_worn(session, item, today())
        mark_worn(session, item, today())  # once a day, however often it's pressed
        session.flush()
        assert item.wear_count == 5 and item.last_worn_at and item.last_worn_at > before + timedelta(days=8)
        unmark_worn(session, item, today())
        assert item.wear_count == 4 and item.last_worn_at.astimezone().date() == before.astimezone().date()
        unmark_worn(session, item, today())  # an older wear stays
        assert item.wear_count == 4
        mark_worn(session, item, today() - timedelta(days=20))  # added later for a day long ago
        assert item.wear_count == 5 and item.last_worn_at.astimezone().date() == before.astimezone().date()


def test_parse_tags_repairs_common_mistakes() -> None:
    tags = parse_tags({"category": "Dress", "season": "all seasons", "warmthScore": "9", "formality": "Smart Casual"})
    assert (tags.category, tags.warmth_score, tags.formality) == ("top", 5, "smart-casual")
    assert len(tags.season) == 4
    with pytest.raises(ValueError):
        parse_tags({"category": "sandwich"})


def test_recut_keeps_the_original_photo(client: TestClient) -> None:
    item = add_item(client, "top", "tee")
    before = client.get(item["imageUrl"]).content
    redone = client.post(f"/api/items/{item['id']}/recut").json()
    assert redone["cutoutUrl"] != item["cutoutUrl"]
    assert client.get(redone["cutoutUrl"]).status_code == client.get(redone["thumbUrl"]).status_code == 200
    assert client.get(redone["imageUrl"]).content == before


def test_label_fills_only_empty_fields(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    item = add_item(client, "top", "tee", brand="My Brand")
    _answer_with(monkeypatch, {"brand": "Other", "size": "M"})
    labelled = client.post(f"/api/items/{item['id']}/label").json()
    assert (labelled["brand"], labelled["size"]) == ("My Brand", "M")


def test_label_closeup_is_read_and_goes_when_the_item_is_saved(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    pictures: list[int] = []

    def answer(raw: Any) -> None:
        async def fake(self: AiRouter, settings: Any, task: AiTask[Any]) -> AiResult[Any]:
            pictures.append(len(task.messages(True)[0]["content"]) - 1)
            return AiResult(task.parse(raw), "gemini", "flash", 12)

        monkeypatch.setattr(AiRouter, "run", fake)

    label = {"file": ("label.jpg", photo("white", (400, 200)), "image/jpeg")}
    draft = client.post("/api/scan", files={"file": ("a.jpg", photo(), "image/jpeg")}).json()
    answer({"category": "top", "size": "M"})
    assert client.post(f"/api/scan/{draft['id']}/tag").json()["tags"]["brand"] == ""
    # After tagging, only the label is read again, and what it doesn't say stays.
    answer({"brand": "Levi's", "size": ""})
    tags = client.post(f"/api/scan/{draft['id']}/label", files=label).json()["tags"]
    assert (tags["brand"], tags["size"], tags["category"]) == ("Levi's", "M", "top")
    # Before tagging, it's kept and used with the photo of the whole item.
    other = client.post("/api/scan", files={"file": ("a.jpg", photo(), "image/jpeg")}).json()
    assert client.post(f"/api/scan/{other['id']}/label", files=label).json()["tags"] is None
    answer({"category": "top", "brand": "Levi's", "size": "M"})
    assert client.post(f"/api/scan/{other['id']}/tag").json()["tags"]["brand"] == "Levi's"
    assert pictures == [1, 1, 2, 2, 2, 2]
    client.post(f"/api/scan/{draft['id']}/save", json=tags)
    client.delete(f"/api/scan/{other['id']}")
    assert not list(config.DRAFTS_DIR.glob(f"*{draft['id']}*")) + list(config.DRAFTS_DIR.glob(f"*{other['id']}*"))
    assert client.post(f"/api/scan/{draft['id']}/label", files=label).status_code == 404


def test_label_needs_two_matching_readings() -> None:
    first = {"brand": "Fairhaven Classics", "size": "Medium"}
    assert agreed_label(first, {"brand": "FAIRHAVEN", "size": "M"}) == {"brand": "FAIRHAVEN", "size": "Medium"}
    assert agreed_label(first, {"brand": "Affliction", "size": "L"}) == {"brand": "", "size": ""}
    assert agreed_label(first, {"brand": "", "size": ""}) == {"brand": "", "size": ""}


def test_unknown_brand_is_left_empty() -> None:
    tags = parse_tags({"category": "top", "brand": "Unknown", "size": "N/A"})
    assert (tags.brand, tags.size) == ("", "")


def test_printed_words_are_cleaned() -> None:
    tags = parse_tags({"category": "top", "printText": ' "Route\n66" ', "printAbout": "No visible graphics or text."})
    assert (tags.print_text, tags.print_about) == ("Route 66", "")
    kept = parse_tags({"category": "top", "printText": "No Fear", "printAbout": "No Fear logo"})
    assert (kept.print_text, kept.print_about) == ("No Fear", "No Fear logo")
    assert parse_tags({"category": "top", "printText": "None", "printAbout": "plain"}).print_text == ""


def test_printed_words_need_two_matching_readings() -> None:
    assert agreed_print("Dr Pepper", "DR. PEPPER") == "Dr Pepper"
    assert agreed_print("Harbor St. Marys Gulls", "St Marys Gulls") == "St. Marys Gulls"
    assert agreed_print("Califorina 1984", "California 1984") == "Califorina 1984"
    assert agreed_print("VS Pink", "VI") == agreed_print("Route 66", "") == agreed_print("Cat", "Car") == ""


def test_printed_words_come_with_the_scan(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    _answer_with(monkeypatch, {"category": "top", "printText": "Route 66", "printAbout": "Road sign"})
    draft = client.post("/api/scan", files={"file": ("a.jpg", photo(), "image/jpeg")}).json()
    tags = client.post(f"/api/scan/{draft['id']}/tag").json()["tags"]
    assert (tags["printText"], tags["printAbout"]) == ("Route 66", "Road sign")
    item = client.post(f"/api/scan/{draft['id']}/save", json=tags).json()
    assert item["printText"] == "Route 66" and item["printRead"]


def test_reading_prints_fills_only_empty_fields(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    plain, typed = add_item(client, "top", "tee"), add_item(client, "top", "tee", printText="My words")
    assert not plain["printRead"] and typed["printRead"]
    _answer_with(monkeypatch, {"printText": "", "printAbout": ""})
    assert client.post(f"/api/items/{plain['id']}/print").json()["printRead"]  # so it isn't offered again
    _answer_with(monkeypatch, {"printText": "Other", "printAbout": "Road sign"})
    read = client.post(f"/api/items/{typed['id']}/print").json()
    assert (read["printText"], read["printAbout"]) == ("My words", "Road sign")
    watch = client.post(f"/api/items/{add_item(client, 'accessory', 'smart watch')['id']}/print").json()
    assert watch["printRead"] and not watch["printText"]  # what its screen shows isn't part of it
    # The label button looks again when nothing was found the first time.
    assert client.post(f"/api/items/{plain['id']}/label").json()["printText"] == "Other"


def test_a_page_from_before_an_update_keeps_newer_details(client: TestClient) -> None:
    item = add_item(client, "top", "tee", printText="Route 66", price=20)
    changed = client.put(f"/api/items/{item['id']}", json={"category": "top", "subCategory": "shirt"}).json()
    assert (changed["subCategory"], changed["printText"], changed["price"]) == ("shirt", "Route 66", 20)


def test_gift_material_and_worth_are_kept(client: TestClient) -> None:
    item = add_item(client, "top", "sweater", material="Cashmere ", isGift=True, giftFrom=" Mom", worth=120)
    assert (item["material"], item["isGift"], item["giftFrom"], item["worth"]) == ("Cashmere", True, "Mom", 120)
    plain = add_item(client, "top", "tee")
    assert (plain["material"], plain["isGift"], plain["giftFrom"], plain["worth"], plain["estimateLow"]) == ("", False, "", 0, 0)
    old_page = client.put(f"/api/items/{item['id']}", json={"category": "top", "subCategory": "cardigan"}).json()
    assert old_page["isGift"] and old_page["worth"] == 120


def test_estimates_from_the_ai(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    tee, coat = add_item(client, "top", "tee", brand="Levi's"), add_item(client, "outerwear", "coat", giftFrom="Mom")
    said = json.dumps(value_task([ClothingItem(id=1, category="top", sub_category="tee", gift_from="Mom", notes="for Ann", wear_count=0)], "EUR").messages(False))
    assert "EUR" in said and "Mom" not in said and "Ann" not in said
    _answer_with(monkeypatch, {"estimates": [{"id": tee["id"], "low": 8, "high": 15}, {"id": coat["id"], "low": 90, "high": 20}, {"id": 999, "low": 1, "high": 2}]})
    items = {i["id"]: i for i in client.post("/api/items/estimate", json={"itemIds": [tee["id"], coat["id"]], "currency": "EUR"}).json()}
    assert (items[tee["id"]]["estimateLow"], items[tee["id"]]["estimateHigh"], items[tee["id"]]["estimateCurrency"]) == (8, 15, "EUR")
    assert items[coat["id"]]["estimateHigh"] == 0  # its range was upside down
    same = client.put(f"/api/items/{tee['id']}", json={"category": "top", "subCategory": "tee", "notes": "Soft"}).json()
    assert same["estimateLow"] == 8
    other = client.put(f"/api/items/{tee['id']}", json={"category": "top", "subCategory": "tee", "brand": "Gucci"}).json()
    assert other["estimateLow"] == other["estimateHigh"] == 0
    assert client.post("/api/items/estimate", json={"itemIds": [999], "currency": "EUR"}).status_code == 404
    assert client.post("/api/items/estimate", json={"itemIds": [tee["id"]], "currency": "euro"}).status_code == 422


def test_older_database_gains_new_columns() -> None:
    from sqlalchemy import inspect, text

    from app.db import engine, init_db

    with engine.begin() as connection:
        for name in ("brand", "printText", "printRead", "material", "isGift", "worth", "estimateLow", "flaws", "leaving", "goneOn"):
            connection.execute(text(f'ALTER TABLE "ClothingItem" DROP COLUMN "{name}"'))
    init_db()
    assert {"brand", "printText", "printRead", "flaws", "goneOn"} <= {c["name"] for c in inspect(engine).get_columns("ClothingItem")}


def _size(client: TestClient, url: str) -> tuple[int, int]:
    return Image.open(io.BytesIO(client.get(url).content)).size


def test_rotating_an_item_survives_a_new_cutout(client: TestClient) -> None:
    item = add_item(client, "top", "tee")
    original, (width, height) = client.get(item["imageUrl"]).content, _size(client, item["cutoutUrl"])
    turned = client.post(f"/api/items/{item['id']}/rotate", json={"degrees": 90}).json()
    assert _size(client, turned["cutoutUrl"]) == (height, width)
    assert client.get(item["cutoutUrl"]).status_code == 404
    redone = client.post(f"/api/items/{item['id']}/recut").json()
    assert _size(client, redone["cutoutUrl"]) == (height, width)
    assert client.get(redone["imageUrl"]).content == original
    assert client.post(f"/api/items/{item['id']}/rotate", json={"degrees": 45}).status_code == 422


def test_sideways_scan_is_turned_upright_unless_turned_by_hand(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    _answer_with(monkeypatch, {"category": "top", "topEdge": "left"})
    draft = client.post("/api/scan", files={"file": ("a.jpg", photo(), "image/jpeg")}).json()
    width, height = _size(client, draft["cutoutUrl"])
    tagged = client.post(f"/api/scan/{draft['id']}/tag").json()
    assert tagged["cutoutUrl"] != draft["cutoutUrl"] and _size(client, tagged["cutoutUrl"]) == (height, width)
    client.post(f"/api/scan/{draft['id']}/rotate", json={"degrees": 270})
    again = client.post(f"/api/scan/{draft['id']}/tag").json()
    assert _size(client, again["cutoutUrl"]) == (width, height)


def test_flattening_keeps_the_photo_and_can_be_switched(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    shirt, shoes = add_item(client, "top", "tee"), add_item(client, "shoes", "boots")
    assert client.post("/api/flatten", json={"itemIds": [shoes["id"]]}).status_code == 409

    async def ready(*_: Any) -> Any:
        return []

    async def draw(*_: Any, **__: Any) -> bytes:
        return photo()

    async def upload(*_: Any) -> str:
        return "garment.png"

    for name, fake in (("ping", ready), ("missing_nodes", ready), ("upload", upload), ("run", draw)):
        monkeypatch.setattr(flatten.ComfyClient, name, fake)
    assert client.post("/api/flatten", json={"itemIds": [shirt["id"], shoes["id"]]}).json()["total"] == 1
    for _ in range(100):
        status = client.get("/api/flatten").json()
        if not status["running"]:
            break
        time.sleep(0.05)
    assert (status["done"], status["error"]) == (1, None)
    flat = next(i for i in client.get("/api/items").json() if i["id"] == shirt["id"])
    assert flat["hasFlat"] and flat["showFlat"] and flat["cutoutUrl"] != shirt["cutoutUrl"]
    mine = client.post(f"/api/items/{shirt['id']}/picture", json={"showFlat": False}).json()
    assert mine["cutoutUrl"] == shirt["cutoutUrl"] and client.get(mine["cutoutUrl"]).status_code == 200
    client.delete(f"/api/items/{shirt['id']}")
    assert client.get(flat["cutoutUrl"]).status_code == 404


def test_flattening_explains_when_comfyui_is_off(client: TestClient) -> None:
    client.patch("/api/settings", json={"comfyUiUrl": "http://127.0.0.1:9"})
    item = add_item(client, "top", "tee")
    response = client.post("/api/flatten", json={"itemIds": [item["id"]]})
    assert response.status_code == 503 and "ComfyUI" in response.json()["detail"]


# --- The back of an item ---


def _scan(client: TestClient, color: str = "navy") -> dict:
    return client.post("/api/scan", files={"file": ("a.jpg", photo(color), "image/jpeg")}).json()


def _files() -> set[str]:
    return {path.name for path in config.ITEMS_DIR.iterdir()}


def test_a_back_is_optional_and_is_cut_out_after_saving(client: TestClient) -> None:
    assert add_item(client, "top", "tee")["backUrl"] == ""
    before, draft = _files(), _scan(client)
    assert draft["backUrl"] is None
    with_back = client.post(f"/api/scan/{draft['id']}/back", files={"file": ("b.jpg", photo("red"), "image/jpeg")}).json()
    assert client.get(with_back["backUrl"]).status_code == 200
    assert client.get("/api/scan").json()[0]["backUrl"] == with_back["backUrl"]  # it survives a reload
    saved = client.post(f"/api/scan/{draft['id']}/save", json={"category": "top", "subCategory": "tee"}).json()
    assert saved["backUrl"].endswith(".jpg") and not saved["backReady"]  # the answer doesn't wait for the background
    item = client.get("/api/items").json()[0]
    assert item["backReady"] and item["backUrl"].endswith(".png") and client.get(item["backUrl"]).status_code == 200
    assert client.get(f"/api/items/{item['id']}/listing.jpg?side=back").status_code == 200
    assert not list(config.DRAFTS_DIR.iterdir())
    client.delete(f"/api/items/{item['id']}")
    assert _files() == before


def test_another_scan_can_be_the_back(client: TestClient) -> None:
    front, back = _scan(client), _scan(client, "red")
    url, body = f"/api/scan/{front['id']}/save", {"category": "top", "subCategory": "tee"}
    assert client.post(f"{url}?back={front['id']}", json=body).status_code == 422
    assert client.post(f"{url}?back={'0' * 32}", json=body).status_code == 404
    item = client.post(f"{url}?back={back['id']}", json=body).json()
    assert item["backReady"] and client.get(item["backUrl"]).status_code == 200
    assert client.get("/api/scan").json() == [] and len(client.get("/api/items").json()) == 1


def test_a_back_can_be_added_turned_replaced_and_removed_later(client: TestClient) -> None:
    item = add_item(client, "top", "tee")
    before, url = _files(), f"/api/items/{item['id']}"
    assert client.post(f"{url}/rotate", json={"degrees": 90, "side": "back"}).status_code == 409
    assert client.get(f"{url}/listing.jpg?side=back").status_code == 404
    client.post(f"{url}/back", files={"file": ("b.jpg", photo("red"), "image/jpeg")})
    first = client.get("/api/items").json()[0]
    width, height = _size(client, first["backUrl"])
    turned = client.post(f"{url}/rotate", json={"degrees": 90, "side": "back"}).json()
    assert _size(client, turned["backUrl"]) == (height, width) and turned["cutoutUrl"] == item["cutoutUrl"]
    client.post(f"{url}/back", files={"file": ("b.jpg", photo("green"), "image/jpeg")})
    assert client.get(turned["backUrl"]).status_code == 404
    assert client.delete(f"{url}/back").json()["backUrl"] == ""
    assert _files() == before


def test_a_sideways_back_is_turned_like_the_front(client: TestClient) -> None:
    draft = _scan(client)
    client.post(f"/api/scan/{draft['id']}/back", files={"file": ("b.jpg", photo("red"), "image/jpeg")})
    client.post(f"/api/scan/{draft['id']}/rotate", json={"degrees": 90})
    client.post(f"/api/scan/{draft['id']}/save", json={"category": "top", "subCategory": "tee"})
    item = client.get("/api/items").json()[0]
    assert _size(client, item["backUrl"]) == _size(client, item["cutoutUrl"]) == (400, 300)


@pytest.mark.parametrize(("name", "whole"), [
    ("midi dress", True), ("dress", True), ("shirt dress", True), ("t-shirt dress", True), ("sundress", True), ("jumpsuit", True), ("overalls", True),
    ("one piece", True), ("dress shirt", False), ("dress top", False), ("dressy blouse", False), ("bodysuit", False), ("", False),
])
def test_what_needs_nothing_below_it(name: str, whole: bool) -> None:
    from app.models import ClothingItem
    from app.wardrobe import is_one_piece

    assert is_one_piece(ClothingItem(category="top", sub_category=name)) is whole


def test_a_dress_keeps_its_name_when_ai_makes_it_a_category() -> None:
    tags = parse_tags({"category": "dress", "subCategory": "maxi"})
    assert (tags.category, tags.sub_category) == ("top", "maxi dress")
    assert parse_tags({"category": "Bodysuit", "subCategory": ""}).sub_category == "bodysuit"
    assert parse_tags({"category": "dresses", "subCategory": "midi dress"}).sub_category == "midi dress"
