"""Database-backed settings. API keys are encrypted at rest with a local key file."""
from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from typing import Any

from cryptography.fernet import Fernet, InvalidToken

from . import config
from .db import session_scope
from .models import AppSetting
from .schemas import PROVIDERS, KeyInfo, SettingsOut

SECRET_FIELDS = {"geminiApiKeys", "openrouterApiKeys", "cloudflareTokens"}


@dataclass
class Settings:
    geminiApiKeys: list[str] = field(default_factory=list)
    # gemini-2.5-flash was deprecated in December 2026; Google routes it to this model.
    geminiModel: str = "gemini-3.5-flash-lite"
    openrouterApiKeys: list[str] = field(default_factory=list)
    openrouterFreeModels: list[str] = field(
        default_factory=lambda: [
            "google/gemma-4-31b-it:free",
            "google/gemma-4-26b-a4b-it:free",
            "nvidia/nemotron-3.5-super-vl:free",
        ]
    )
    lmStudioUrl: str = "http://localhost:1234/v1"
    lmStudioModel: str = ""
    providerPriority: list[str] = field(default_factory=lambda: list(PROVIDERS))
    providerEnabled: dict[str, bool] = field(default_factory=lambda: {p: True for p in PROVIDERS})
    comfyUiUrl: str = "http://127.0.0.1:8188"
    # Where the setup found or installed ComfyUI. Never accepted from a request, because the app runs it.
    comfyUiMain: str = ""
    comfyUiPython: str = ""
    comfyUiBase: str = ""
    autoFlatten: bool = True
    vtonMode: str = "mock"
    customWorkflowName: str = ""
    cloudflareAccount: str = ""
    cloudflareTokens: list[str] = field(default_factory=list)  # one at most
    weatherLat: float | None = None
    weatherLon: float | None = None
    weatherLocationName: str = ""
    tempUnit: str = "F"


FIELD_NAMES = tuple(Settings.__dataclass_fields__)

_ENV_NAMES = {
    "geminiApiKeys": ("GEMINI_API_KEYS", "GEMINI_API_KEY"),
    "geminiModel": ("GEMINI_MODEL",),
    "openrouterApiKeys": ("OPENROUTER_API_KEYS", "OPENROUTER_API_KEY"),
    "openrouterFreeModels": ("OPENROUTER_FREE_MODELS",),
    "lmStudioUrl": ("LM_STUDIO_URL",),
    "lmStudioModel": ("LM_STUDIO_MODEL",),
    "comfyUiUrl": ("COMFYUI_URL",),
    "vtonMode": ("VTON_MODE",),
    "weatherLat": ("WEATHER_LAT",),
    "weatherLon": ("WEATHER_LON",),
    "weatherLocationName": ("WEATHER_LOCATION_NAME",),
    "tempUnit": ("TEMP_UNIT",),
}
_LIST_FIELDS = {"geminiApiKeys", "openrouterApiKeys", "openrouterFreeModels"}
_FLOAT_FIELDS = {"weatherLat", "weatherLon"}


def split_values(raw: str) -> list[str]:
    return list(dict.fromkeys(part for part in re.split(r"[\s,;]+", raw.strip()) if part))


def secret_key() -> bytes:
    path = config.SECRET_KEY_PATH
    if not path.exists():
        path.write_bytes(Fernet.generate_key())
    return path.read_bytes().strip()


def _fernet() -> Fernet:
    return Fernet(secret_key())


def _encode(key: str, value: Any) -> tuple[str, bool]:
    text = json.dumps(value)
    if key in SECRET_FIELDS:
        return _fernet().encrypt(text.encode()).decode(), True
    return text, False


def _write(values: dict[str, Any]) -> None:
    with session_scope() as session:
        for key, value in values.items():
            text, encrypted = _encode(key, value)
            session.merge(AppSetting(key=key, value=text, encrypted=encrypted))


def load() -> Settings:
    settings = Settings()
    with session_scope() as session:
        rows = session.query(AppSetting).all()
    for row in rows:
        if row.key not in FIELD_NAMES:
            continue
        text = row.value
        if row.encrypted:
            try:
                text = _fernet().decrypt(text.encode()).decode()
            except InvalidToken:
                # data/secret.key was replaced: the saved keys are unreadable, so ask again.
                continue
        setattr(settings, row.key, json.loads(text))
    return settings


def save(values: dict[str, Any]) -> Settings:
    unknown = set(values) - set(FIELD_NAMES)
    if unknown:
        raise ValueError(f"Unknown settings: {', '.join(sorted(unknown))}")
    _write(values)
    return load()


def seed_from_env() -> None:
    """Fill in settings the database has never stored from .env. Existing values are kept."""
    env = config.read_env_seed()
    with session_scope() as session:
        existing = {key for (key,) in session.query(AppSetting.key).all()}
    seeded: dict[str, Any] = {}
    for name, env_names in _ENV_NAMES.items():
        if name in existing:
            continue
        raw = next((env[e] for e in env_names if env.get(e)), None)
        if raw is None:
            continue
        if name in _LIST_FIELDS:
            seeded[name] = split_values(raw)
        elif name in _FLOAT_FIELDS:
            try:
                seeded[name] = float(raw)
            except ValueError:
                continue
        else:
            seeded[name] = raw.strip()
    if seeded:
        _write(seeded)


def key_id(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()[:12]


def mask(key: str) -> str:
    return f"{key[:4]}••••{key[-4:]}" if len(key) >= 16 else "••••••••"


def to_public(settings: Settings) -> SettingsOut:
    """The only shape that leaves the server. Full keys are never included."""
    values = {name: getattr(settings, name) for name in FIELD_NAMES}
    for name in SECRET_FIELDS:
        values[name] = [KeyInfo(id=key_id(k), masked=mask(k)) for k in values[name]]
    return SettingsOut.model_validate(values)
