from __future__ import annotations

import io
import json
import sqlite3
import subprocess
import sys
import zipfile
from typing import Any

import pytest
from conftest import add_item
from fastapi.testclient import TestClient

from app import backup, config, phone, settings_store
from app.routes import device


def restore(client: TestClient, data: bytes) -> int:
    """Send it in parts, as the app does."""
    upload, size = "", len(data) // 3 + 1
    for start in range(0, len(data), size):
        part = client.post(f"/api/restore/parts?start={start}{upload and '&upload=' + upload}", content=data[start:start + size])
        if part.status_code != 200:
            return part.status_code
        upload = part.json()["upload"]
    status = client.post("/api/restore", json={"upload": upload}).status_code
    assert not list(backup.BACKUPS_DIR.glob("upload-*"))
    return status


def test_backup_brings_everything_back(client: TestClient) -> None:
    secret = "AIzaKeyThatMustStayHere"
    client.post("/api/settings/keys/gemini", json={"keys": secret})
    settings_store.save({"weatherLat": 1.5, "weatherLon": 2.5, "weatherLocationName": "Somewhere"})
    tee, jeans = add_item(client, "top", "tee"), add_item(client, "bottom", "jeans")
    look = client.post("/api/outfits", json={"itemIds": [tee["id"], jeans["id"]], "name": "Kept"}).json()
    client.post(f"/api/outfits/{look['id']}/wear")
    answer = client.get("/api/backup")
    assert answer.status_code == 200 and "wardrobe-backup-" in answer.headers["content-disposition"]
    saved = answer.content
    assert not list(backup.BACKUPS_DIR.glob("download-*"))

    with zipfile.ZipFile(io.BytesIO(saved)) as archive:
        assert config.SECRET_KEY_PATH.name not in archive.namelist()
        database = archive.read("wardrobe.db")
    assert b"geminiApiKeys" not in database and b"gAAAA" not in database  # Fernet tokens start like this

    client.delete(f"/api/items/{tee['id']}")
    client.patch("/api/people/1", json={"name": "Changed"})
    add_item(client, "shoes", "boots")
    settings_store.save({"weatherLocationName": "Elsewhere"})
    assert restore(client, saved) == 204
    items = client.get("/api/items").json()
    assert {i["subCategory"] for i in items} == {"tee", "jeans"} and all(i["wearCount"] == 1 for i in items)
    assert all(client.get(i["cutoutUrl"]).status_code == client.get(i["imageUrl"]).status_code == 200 for i in items)
    assert client.get("/api/outfits?favorites=true").json()[0]["name"] == "Kept"
    assert client.get("/api/session").json()["person"]["name"] == "Me"
    loaded = settings_store.load()
    assert loaded.geminiApiKeys == [secret] and loaded.weatherLocationName == "Somewhere"
    assert list(backup.BACKUPS_DIR.glob("before-restore-*.db"))


def zipped(files: dict[str, bytes]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    return buffer.getvalue()


def test_wrong_files_change_nothing(client: TestClient) -> None:
    add_item(client, "top", "tee")
    about = json.dumps({"app": "virtual-wardrobe", "format": 1}).encode()
    good = zipfile.ZipFile(io.BytesIO(client.get("/api/backup").content)).read("wardrobe.db")
    wrong = [
        b"not a zip",
        zipped({"holiday.jpg": b"x"}),
        zipped({"backup.json": about, "wardrobe.db": b"not a database" * 100}),
        zipped({"backup.json": about, "wardrobe.db": good, "storage/../data/secret.key": b"x"}),
        zipped({"backup.json": about, "wardrobe.db": good, "storage/items/../../evil.txt": b"x"}),
        zipped({"backup.json": json.dumps({"app": "virtual-wardrobe", "format": 99}).encode(), "wardrobe.db": good}),
    ]
    for data in wrong:
        assert restore(client, data) == 422
    assert [i["subCategory"] for i in client.get("/api/items").json()] == ["tee"]


def test_parts_must_follow_each_other(client: TestClient) -> None:
    saved = client.get("/api/backup").content
    upload = client.post("/api/restore/parts", content=saved[:100]).json()["upload"]
    assert client.post(f"/api/restore/parts?start=200&upload={upload}", content=saved[200:]).status_code == 422
    assert client.post("/api/restore/parts?start=0&upload=../wardrobe", content=b"PK").status_code == 422
    assert client.post("/api/restore", json={"upload": upload}).status_code == 422  # only part of it came in
    assert client.post("/api/restore", json={"upload": upload}).status_code == 422
    assert client.get("/api/items").json() == []


def test_backup_from_an_earlier_version(client: TestClient) -> None:
    add_item(client, "top", "tee")
    archive = zipfile.ZipFile(io.BytesIO(client.get("/api/backup").content))
    old = backup.BACKUPS_DIR / "old.db"
    old.write_bytes(archive.read("wardrobe.db"))
    with sqlite3.connect(old) as connection:
        connection.execute('ALTER TABLE "ClothingItem" DROP COLUMN "inWash"')
        connection.execute('DROP TABLE "Trip"')
        connection.execute("UPDATE ClothingItem SET lastWornAt = '2026-01-05 18:00:00', wearCount = 3")
    connection.close()
    files = {name: archive.read(name) for name in archive.namelist()}
    assert restore(client, zipped({**files, "wardrobe.db": old.read_bytes()})) == 204
    item = client.get("/api/items").json()[0]
    assert item["wearCount"] == 3 and item["inWash"] is False
    assert len(client.get("/api/diary?start=2026-01-01&end=2026-01-31").json()) == 1


def test_phone_addresses_have_codes(client: TestClient) -> None:
    for address in client.get("/api/phone?port=3000").json():
        size = len(address["code"])
        assert address["url"].endswith(":3000") or address["kind"] == "secure"
        assert size >= 21 and all(len(row) == size for row in address["code"])
        assert address["code"][0].startswith("1111111")


def test_qr_code_reads_back() -> None:
    import cv2
    import numpy as np

    rows = phone.qr_rows("http://192.168.1.20:3000")
    grid = np.array([[0 if c == "1" else 255 for c in row] for row in rows], np.uint8)
    picture = cv2.resize(np.pad(grid, 4, constant_values=255), None, fx=10, fy=10, interpolation=cv2.INTER_NEAREST)
    assert cv2.QRCodeDetector().detectAndDecode(picture)[0] == "http://192.168.1.20:3000"


TAKEN = {"TCP": {"443": {"HTTPS": True}, "8443": {"HTTPS": True}}, "Web": {"pc.example.ts.net:443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:3200"}}}}}


@pytest.fixture
def tailscale(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    """Stands in for the real one, which no test may change."""
    state: dict[str, Any] = {"config": json.loads(json.dumps(TAKEN)), "calls": [], "says": None}

    def run(command: list[str], **_: Any) -> subprocess.CompletedProcess[bytes]:
        arguments = command[1:]
        if arguments == ["serve", "status", "--json"]:
            return subprocess.CompletedProcess(command, 0, json.dumps(state["config"]).encode(), b"")
        state["calls"].append(arguments)
        if state["says"]:
            raise subprocess.TimeoutExpired(command, 20, output=state["says"])
        port, target = arguments[2].removeprefix("--https="), arguments[3]
        state["config"]["TCP"][port] = {"HTTPS": True}
        state["config"]["Web"][f"pc.example.ts.net:{port}"] = {"Handlers": {"/": {"Proxy": target}}}
        return subprocess.CompletedProcess(command, 0, b"Available within your tailnet", b"")

    async def this_app(port: int) -> bool:
        return port == 3000

    monkeypatch.setattr(phone.subprocess, "run", run)
    monkeypatch.setattr(phone.shutil, "which", lambda _name: sys.executable)
    monkeypatch.setattr(device, "_is_this_app", this_app)
    return state


def test_secure_address_takes_a_free_port_and_leaves_other_apps_alone(client: TestClient, tailscale: dict[str, Any]) -> None:
    assert not [a for a in client.get("/api/phone").json() if a["kind"] == "secure"]
    assert client.post("/api/phone/secure").json() == {"ok": True, "message": "", "link": None}
    assert tailscale["calls"] == [["serve", "--bg", "--https=10000", "http://127.0.0.1:3000"]]
    assert [a["url"] for a in client.get("/api/phone").json() if a["kind"] == "secure"] == ["https://pc.example.ts.net:10000"]
    assert tailscale["config"]["Web"]["pc.example.ts.net:443"] == TAKEN["Web"]["pc.example.ts.net:443"]
    client.post("/api/phone/secure")  # a second press changes nothing
    assert len(tailscale["calls"]) == 1


def test_secure_address_says_what_is_in_the_way(client: TestClient, tailscale: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    tailscale["says"] = b"Serve is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/serve?node=abc\n"
    answer = client.post("/api/phone/secure").json()
    assert answer["ok"] is False and answer["link"] == "https://login.tailscale.com/f/serve?node=abc"
    tailscale["says"] = b"access denied"
    assert client.post("/api/phone/secure").json()["message"] == "Tailscale said: access denied"
    assert client.post("/api/phone/secure?port=1234").status_code == 422  # another program on this PC
    tailscale["config"]["TCP"].update({"10000": {}, "10443": {}})
    assert "already use" in client.post("/api/phone/secure").json()["message"]
    monkeypatch.setattr(phone.shutil, "which", lambda _name: "C:/nowhere/tailscale.exe")
    assert "isn't installed" in client.post("/api/phone/secure").json()["message"]
    assert client.get("/api/phone").status_code == 200
