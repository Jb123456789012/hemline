from __future__ import annotations

import os
import tempfile

# Point the app at a throwaway folder before it is imported, so tests never touch real data.
os.environ["WARDROBE_ROOT"] = tempfile.mkdtemp(prefix="wardrobe-test-")
for name in ("GEMINI_API_KEY", "GEMINI_API_KEYS", "OPENROUTER_API_KEY", "OPENROUTER_API_KEYS"):
    os.environ.pop(name, None)

import io  # noqa: E402
from collections.abc import Iterator  # noqa: E402

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

from app import comfy_process, comfy_setup, config, gpu, imaging, settings_store  # noqa: E402
from app.db import Base, engine, init_db  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture(autouse=True)
def clean_database() -> None:
    init_db()
    with engine.begin() as connection:
        for table in Base.metadata.sorted_tables:
            connection.execute(table.delete())
    for photo_of_an_earlier_test in config.DRAFTS_DIR.glob("*"):
        photo_of_an_earlier_test.unlink()
    # Nothing listens here, so no test can reach the real LM Studio or ComfyUI.
    settings_store.save({"lmStudioUrl": "http://127.0.0.1:9/v1", "comfyUiUrl": "http://127.0.0.1:9", "autoFlatten": False})
    gpu.comfy_models_loaded = False  # a render in an earlier test sets it


@pytest.fixture(autouse=True)
def no_real_comfyui(monkeypatch: pytest.MonkeyPatch) -> None:
    """Tests must never find, start or change a ComfyUI that is installed on this PC."""
    for module in (comfy_process, comfy_setup):
        monkeypatch.setattr(module, "find_install", lambda _settings: None)


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    def fake_cutout(image: Image.Image) -> imaging.Cutout:
        return imaging.Cutout(image.convert("RGBA"), True)

    monkeypatch.setattr(imaging, "remove_background", fake_cutout)
    with TestClient(app) as test_client:
        yield test_client


def photo(color: str = "navy", size: tuple[int, int] = (300, 400)) -> bytes:
    image = Image.new("RGB", size, "white")
    ImageDraw.Draw(image).rectangle((60, 60, size[0] - 60, size[1] - 60), fill=color)
    buffer = io.BytesIO()
    image.save(buffer, "JPEG")
    return buffer.getvalue()


def add_item(client: TestClient, category: str, sub: str, **extra: object) -> dict:
    draft = client.post("/api/scan", files={"file": ("a.jpg", photo(), "image/jpeg")}).json()
    body = {"category": category, "subCategory": sub, "primaryColor": "navy", **extra}
    response = client.post(f"/api/scan/{draft['id']}/save", json=body)
    assert response.status_code == 201, response.text
    return response.json()
