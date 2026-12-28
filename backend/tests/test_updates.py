from __future__ import annotations

import hashlib
import os
import subprocess
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app import share, updates

FILES = b"PK" + b"new version " * 5000


def release(version: str = "99.1", others: tuple[dict[str, Any], ...] = (), **asset: Any) -> dict[str, Any]:
    file = {"name": updates.FILE, "size": len(FILES), "digest": f"sha256:{hashlib.sha256(FILES).hexdigest()}", "browser_download_url": "https://github.com/x/update.zip", **asset}
    return {"tag_name": f"v{version}", "body": "To install, download it.\n\n**What's new**\n\n- A first thing\n- A second thing\n", "assets": [{"name": "notes.txt"}, file, *others]}


@pytest.fixture
def github(client: TestClient, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Iterator[Callable[[Any], list[list[str]]]]:
    """The installed app, with an answer for GitHub to give. Returns what was started."""
    program = tmp_path / "Hemline.exe"
    program.write_bytes(b"MZ")
    monkeypatch.setenv("HEMLINE_SETUP", str(program))
    started: list[list[str]] = []
    monkeypatch.setattr(subprocess, "Popen", started.append)

    def answer(latest: Any) -> list[list[str]]:
        def respond(request: httpx.Request) -> httpx.Response:
            if request.url.path.endswith(".zip"):
                return httpx.Response(200, content=FILES)
            return httpx.Response(latest) if isinstance(latest, int) else httpx.Response(200, json=latest)

        client.app.state.updates = updates.Updates(httpx.AsyncClient(transport=httpx.MockTransport(respond)))  # type: ignore[attr-defined]
        return started

    yield answer
    updates.NOTE.unlink(missing_ok=True)


def wait_for(client: TestClient, phase: str) -> dict[str, Any]:
    for _ in range(100):
        found = client.get("/api/update").json()
        if found["phase"] == phase:
            return found
        time.sleep(0.05)
    raise AssertionError(found)


def test_the_app_from_its_source_does_not_update_itself(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("HEMLINE_SETUP", raising=False)
    assert client.get("/api/update").json()["installed"] is False
    assert client.post("/api/update").status_code == 409


def test_only_a_newer_version_that_can_be_checked_is_offered(client: TestClient, github: Callable[[Any], Any]) -> None:
    github(release())
    found = client.get("/api/update").json()
    assert (found["newest"], found["changes"], found["current"]) == ("99.1", ["A first thing", "A second thing"], share.version())
    for other in (release(share.version()), release("0.9"), release(digest=None), release(name="other.zip"), 404, 500):
        github(other)
        assert client.get("/api/update").json()["newest"] is None
        assert client.post("/api/update").status_code == 409
    assert updates.is_newer("1.10", "1.9") and not updates.is_newer("1.9", "1.9")


def test_a_version_that_needs_the_setup_file_says_so(client: TestClient, github: Callable[[Any], list[list[str]]]) -> None:
    started = github(release(name="Hemline-update-2.zip", others=({"name": updates.SETUP_FILE},)))
    found = client.get("/api/update").json()
    assert (found["newest"], found["setupFile"]) == ("99.1", updates.SETUP_ADDRESS)
    assert "setup file" in client.post("/api/update").json()["detail"] and started == []


def test_a_version_that_is_only_out_for_the_other_computer_is_not_offered(client: TestClient, github: Callable[[Any], list[list[str]]]) -> None:
    others = ({"name": "Hemline-Setup.exe"},) if updates.config.MAC else ({"name": "Hemline.dmg"},)
    started = github(release(name="Hemline-update-1.zip" if updates.config.MAC else "Hemline-update-mac-1.zip", others=others))
    found = client.get("/api/update?now=1").json()
    assert (found["newest"], found["setupFile"]) == (None, None)
    assert client.post("/api/update").status_code == 409 and started == []


def test_asking_by_hand_says_when_there_is_no_connection(client: TestClient, github: Callable[[Any], Any]) -> None:
    github(500)
    answer = client.get("/api/update?now=1")
    assert answer.status_code == 502 and "internet" in answer.json()["detail"]


def test_an_update_is_fetched_checked_and_handed_over(client: TestClient, github: Callable[[Any], list[list[str]]]) -> None:
    started = github(release())
    assert client.post("/api/update").status_code == 202
    wait_for(client, "installing")
    assert started == [[os.environ["HEMLINE_SETUP"], "--update"]]
    assert updates.PACKAGE.read_bytes() == FILES
    updates.NOTE.write_text("0.500\nUnpacking")
    found = client.get("/api/update").json()
    assert (found["phase"], found["message"]) == ("installing", "Unpacking") and 0.5 < found["progress"] < 0.6
    updates.NOTE.write_text("failed\nThere isn't enough free space.")
    assert client.get("/api/update").json()["message"] == "There isn't enough free space."
    updates.NOTE.write_text("0.500\nUnpacking")
    os.utime(updates.NOTE, (time.time() - 600,) * 2)  # the PC was switched off in the middle
    assert client.get("/api/update").json()["phase"] == "failed"
    client.app.state.updates.tidy_up()  # type: ignore[attr-defined]
    assert not updates.FOLDER.exists()


@pytest.mark.parametrize("asset", [{"digest": f"sha256:{'0' * 64}"}, {"size": 100}, {"size": len(FILES) + 1}])
def test_a_wrong_file_is_never_started(client: TestClient, github: Callable[[Any], list[list[str]]], asset: dict[str, Any]) -> None:
    started = github(release(**asset))
    client.post("/api/update")
    assert "incomplete" in wait_for(client, "failed")["message"]
    assert started == [] and not updates.PACKAGE.exists()
