from __future__ import annotations

import io
import subprocess
import zipfile
from pathlib import Path

import pytest
from conftest import add_item
from fastapi.testclient import TestClient

from app import phone, share


def test_the_setup_program_is_shared_when_there_is_one(client: TestClient, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(share.config, "MAC", False)
    setup = tmp_path / "Hemline.exe"
    monkeypatch.setenv("HEMLINE_SETUP", str(setup))
    assert not client.get("/api/status").json()["hasSetupFile"]
    setup.write_bytes(b"MZ setup")
    assert client.get("/api/status").json()["hasSetupFile"]
    answer = client.get("/api/share")
    assert answer.content == b"MZ setup" and "Hemline-Setup.exe" in answer.headers["content-disposition"]


def test_a_mac_points_to_the_download_page_instead(client: TestClient, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(share.config, "MAC", True)
    program = tmp_path / "Hemline"
    program.write_bytes(b"program")
    monkeypatch.setenv("HEMLINE_SETUP", str(program))
    status = client.get("/api/status").json()
    assert status["mac"] and not status["hasSetupFile"]


def test_phones_stay_out_while_they_are_switched_off(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(phone, "_serve_config", lambda: {})
    monkeypatch.setattr(phone.config, "PHONES_OFF", True)
    assert phone.addresses(3000) == []


def test_the_page_can_ask_the_windows_app_to_let_phones_in(client: TestClient, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    asked: list[list[str]] = []
    monkeypatch.setattr(subprocess, "Popen", asked.append)
    monkeypatch.setattr(phone.config, "PHONES_OFF", True)
    assert client.post("/api/phone/allow").status_code == 409  # not the installed app
    program = tmp_path / "Hemline.exe"
    program.write_bytes(b"MZ")
    monkeypatch.setenv("HEMLINE_SETUP", str(program))
    assert client.post("/api/phone/allow").status_code == 204
    assert asked == [[str(program), "--phones"]]


def test_shared_app_has_everything_it_needs_and_nothing_private(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(share, "setup_file", lambda: None)
    add_item(client, "top", "tee")
    answer = client.get("/api/share")
    assert answer.status_code == 200 and "Hemline.zip" in answer.headers["content-disposition"]
    with zipfile.ZipFile(io.BytesIO(answer.content)) as archive:
        names = [name.removeprefix(f"{share.NAME}/") for name in archive.namelist()]
    for needed in ("start.bat", "install.bat", "scripts/run.mjs", "backend/app/main.py", "backend/requirements.txt", "frontend/src/app/layout.tsx", "frontend/public/sw.js", "frontend/package-lock.json"):
        assert needed in names
    allowed = ("scripts/", "windows/", "mac/", "docs/", "backend/app/", "backend/workflows/", "frontend/src/", "frontend/public/")
    assert all(name in share._FILES or name.startswith(allowed) for name in names)
    assert "frontend/src/lib/releases.json" in names
    names = [name for name in names if not name.startswith(("frontend/public/looks/", "docs/"))]  # pictures that come with the app
    private = (".db", ".key", ".env", ".jpg", ".jpeg", ".heic", ".webp", ".pyc", ".log")
    assert not [name for name in names if name.lower().endswith(private)]
    assert len(answer.content) < 5_000_000
