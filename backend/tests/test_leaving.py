from __future__ import annotations

import json
import subprocess
import zipfile
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app import backup, leaving, phone


def test_only_a_program_that_knows_how_is_asked_to_remove_the_app(client: TestClient, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    started: list[list[str]] = []
    monkeypatch.setattr(subprocess, "Popen", started.append)
    monkeypatch.delenv("HEMLINE_SETUP", raising=False)
    monkeypatch.delenv("HEMLINE_REMOVER", raising=False)
    assert client.get("/api/status").json()["remover"] is None  # from its source
    assert client.post("/api/remove").status_code == 409
    program = tmp_path / "Hemline.exe"
    program.write_bytes(b"MZ")
    monkeypatch.setenv("HEMLINE_SETUP", str(program))
    assert client.get("/api/status").json()["remover"] == "byHand"  # one from before "--remove"
    assert client.post("/api/remove").status_code == 409 and started == []
    monkeypatch.setenv("HEMLINE_REMOVER", "1")
    assert client.get("/api/status").json()["remover"] == "window"
    assert client.post("/api/remove").status_code == 204
    assert started == [[str(program), "--remove"]]


def test_a_copy_is_saved_whole_before_leaving(client: TestClient, tmp_path: Path) -> None:
    target = tmp_path / "My copy.zip"
    assert leaving.main(["backup", str(target)]) == 0
    with zipfile.ZipFile(target) as archive:
        assert {"backup.json", "wardrobe.db"} <= set(archive.namelist())
    assert [p.name for p in tmp_path.iterdir()] == ["My copy.zip"]
    assert not list(backup.BACKUPS_DIR.glob("download-*"))
    with pytest.raises(OSError):
        leaving.main(["backup", str(tmp_path / "missing" / "copy.zip")])
    assert not list(backup.BACKUPS_DIR.glob("download-*"))


def _serving(*entries: tuple[str, dict[str, Any]]) -> str:
    return json.dumps({"TCP": {}, "Web": {host: {"Handlers": handlers} for host, handlers in entries}})


@pytest.mark.parametrize(
    ("handlers", "taken_back"),
    [
        ({"/": {"Proxy": "http://127.0.0.1:3000"}}, True),
        ({"/": {"Proxy": "http://127.0.0.1:5000"}}, False),  # it leads to another program by now
        ({"/": {"Proxy": "http://127.0.0.1:3000"}, "/files": {"Path": "C:/x"}}, False),  # someone added to it
    ],
)
def test_only_the_address_that_the_app_made_is_taken_back(monkeypatch: pytest.MonkeyPatch, handlers: dict[str, Any], taken_back: bool) -> None:
    asked: list[tuple[str, ...]] = []

    def tailscale(*arguments: str, timeout: float = 4) -> str:
        asked.append(arguments)
        return _serving(("pc.tail.ts.net:443", {"/": {"Proxy": "http://127.0.0.1:3000"}}), ("pc.tail.ts.net:8443", handlers)) if "status" in arguments else ""

    monkeypatch.setattr(phone, "_tailscale", tailscale)
    phone._MADE_HERE.unlink(missing_ok=True)
    phone.turn_off_secure(3000)
    assert asked == []  # the app never made one
    phone._MADE_HERE.write_text("8443", "utf-8")
    phone.turn_off_secure(3000)
    assert (("serve", "--https=8443", "off") in asked) is taken_back
    assert ("serve", "--https=443", "off") not in asked
    assert not phone._MADE_HERE.exists()
