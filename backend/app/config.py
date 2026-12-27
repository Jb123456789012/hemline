"""Filesystem locations and startup-only configuration."""
from __future__ import annotations

import os
import sys
from pathlib import Path

import httpx
from dotenv import dotenv_values

MAC = sys.platform == "darwin"
BACKEND_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = Path(os.environ.get("WARDROBE_ROOT", BACKEND_DIR.parent)).resolve()

DATA_DIR = ROOT_DIR / "data"
DB_PATH = DATA_DIR / "wardrobe.db"
SECRET_KEY_PATH = DATA_DIR / "secret.key"
MODELS_DIR = DATA_DIR / "models"
BUILT_IN_WORKFLOW = "Qwen Image Edit 2509 (built in)"
CUSTOM_WORKFLOW_PATH = DATA_DIR / "custom_workflow_api.json"
COMFYUI_LOG = DATA_DIR / "comfyui.log"
SETUP_LOG = DATA_DIR / "comfyui-setup.log"
COMFYUI_DIR = ROOT_DIR / "comfyui"  # used only when the app installs ComfyUI itself

STORAGE_DIR = ROOT_DIR / "storage"
ITEMS_DIR = STORAGE_DIR / "items"
USER_PHOTOS_DIR = STORAGE_DIR / "user_photos"
RENDERS_DIR = STORAGE_DIR / "tryon_renders"
DRAFTS_DIR = STORAGE_DIR / "drafts"
SHOWN_DIR = STORAGE_DIR / "shown"  # made from the pictures in items, see shown.py

WORKFLOWS_DIR = BACKEND_DIR / "workflows"

HEALTHY = {"status": "ok", "app": "virtual-wardrobe"}  # how this app tells itself from others on this PC
# Set by the Windows app (windows/Tray.cs) and the Mac app (mac/App.swift) while phones are switched off there. Then only this PC can open the pages.
PHONES_OFF = os.environ.get("HEMLINE_LOCAL") == "1"
MAX_UPLOAD_BYTES = 40 * 1024 * 1024
REMBG_MODEL = os.environ.get("REMBG_MODEL", "ben3")


def patience(url: str) -> httpx.Timeout:
    """For asking whether another program is there. Windows takes two seconds to say that nothing listens on this PC,
    and a whole screen can be waiting for that answer."""
    on_this_pc = httpx.URL(url).host in ("localhost", "127.0.0.1", "::1")
    return httpx.Timeout(5, connect=0.4 if on_this_pc else 2)


def ensure_directories() -> None:
    for path in (DATA_DIR, MODELS_DIR, ITEMS_DIR, USER_PHOTOS_DIR, RENDERS_DIR, DRAFTS_DIR, SHOWN_DIR):
        path.mkdir(parents=True, exist_ok=True)
    # rembg downloads into <U2NET_HOME>/models, which is MODELS_DIR, not the user profile.
    os.environ.setdefault("U2NET_HOME", str(DATA_DIR))


def read_env_seed() -> dict[str, str]:
    """Values from an optional .env file; real environment variables win."""
    values = {k: v for k, v in dotenv_values(ROOT_DIR / ".env").items() if v}
    values.update({k: v for k, v in os.environ.items() if v})
    return values
