"""Request and response shapes. JSON uses camelCase."""
from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel

from .language import t

Category = Literal["top", "bottom", "outerwear", "shoes", "accessory", "pajamas"]
Formality = Literal["casual", "smart-casual", "formal", "athletic"]
Season = Literal["spring", "summer", "fall", "winter"]
ProviderName = Literal["gemini", "openrouter", "lmstudio"]
CloudProviderName = Literal["gemini", "openrouter"]
FitSays = Literal["", "yes", "no"]
FlawKind = Literal["stain", "yellowing", "hole", "tear", "seam", "fastener", "pilling", "fading", "stretched", "scuff", "sole", "other"]
Condition = Literal["", "excellent", "good", "fair"]
Side = Literal["front", "back"]
Leaving = Literal["", "sell", "donate", "recycle"]
VtonMode = Literal["mock", "catvton", "leffa", "custom_workflow", "cloudflare"]

CATEGORIES: tuple[str, ...] = ("top", "bottom", "outerwear", "shoes", "accessory", "pajamas")
FORMALITIES: tuple[str, ...] = ("casual", "smart-casual", "formal", "athletic")
SEASONS: tuple[str, ...] = ("spring", "summer", "fall", "winter")
PROVIDERS: tuple[str, ...] = ("gemini", "openrouter", "lmstudio")


class ApiModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, from_attributes=True)


class ClothingTags(ApiModel):
    """Editable clothing metadata: what the vision model fills in and the form saves."""

    category: Category
    sub_category: str = Field(default="", max_length=80)
    primary_color: str = Field(default="", max_length=40)
    secondary_colors: list[str] = Field(default_factory=list, max_length=8)
    brand: str = Field(default="", max_length=80)
    size: str = Field(default="", max_length=40)
    print_text: str = Field(default="", max_length=200, description="The words on it, as written")
    print_about: str = Field(default="", max_length=120, description="What its graphic or logo shows")
    season: list[Season] = Field(default_factory=list)
    warmth_score: int = Field(default=3, ge=1, le=5)
    formality: Formality = "casual"
    notes: str = Field(default="", max_length=1000)
    price: float = Field(default=0, ge=0, le=1_000_000, description="What they paid, or 0 when they haven't said")

    material: str = Field(default="", max_length=60, description="What it is made of, such as cashmere")
    is_gift: bool = False
    gift_from: str = Field(default="", max_length=80)
    worth: float = Field(default=0, ge=0, le=10_000_000, description="What they say it is worth now, or 0")

    @field_validator("sub_category", "primary_color", "brand", "size", "print_text", "print_about", "notes", "material", "gift_from")
    @classmethod
    def _trim(cls, value: str) -> str:
        return value.strip()

    @field_validator("secondary_colors")
    @classmethod
    def _clean_colors(cls, value: list[str]) -> list[str]:
        return list(dict.fromkeys(c.strip().lower()[:40] for c in value if c.strip()))

    @field_validator("season")
    @classmethod
    def _unique_seasons(cls, value: list[Season]) -> list[Season]:
        return sorted(set(value), key=SEASONS.index)


class Flaw(ApiModel):
    """One thing that is wrong with an item."""

    kind: FlawKind
    where: str = Field(default="", max_length=80)
    size: Literal["small", "large"] = "small"
    by: Literal["ai", "you"] = "you"
    # What was repaired, or was never there, is remembered so the same photo doesn't bring it up again.
    state: Literal["open", "fixed", "wrong"] = "open"

    @field_validator("where")
    @classmethod
    def _tidy_where(cls, value: str) -> str:
        return " ".join(value.split())


class ItemOut(ClothingTags):
    id: int
    image_url: str
    cutout_url: str
    thumb_url: str
    even_url: str  # about as large as every other item, see shown.py
    hung_url: str  # the way it hangs on a rail, or stands on a shelf
    back_url: str  # a photo of the back, or "" when there is none
    back_ready: bool  # False while its background is still being removed
    has_flat: bool
    flat_is_drawing: bool
    flatten_failed: bool
    show_flat: bool
    in_wash: bool
    fit: Literal["yes", "maybe", "no", "unknown"]
    fit_why: str
    fit_says: FitSays
    left_out: bool  # of searches and looks for now, because of how it fits
    is_basic: bool
    print_read: bool
    estimate_low: float
    estimate_high: float
    estimate_currency: str
    flaws: list[Flaw]
    condition: Condition
    checked_on: str
    leaving: Leaving
    asking: float
    gone_on: str
    sold_for: float
    idle_since: str
    kept_on: str
    wear_count: int
    last_worn_at: datetime | None
    created_at: datetime


class RotateRequest(ApiModel):
    degrees: Literal[90, 180, 270]  # clockwise
    side: Side = "front"


class EstimateRequest(ApiModel):
    item_ids: list[int] = Field(min_length=1, max_length=40)
    currency: str = Field(pattern="^[A-Z]{3}$")


class PictureRequest(ApiModel):
    show_flat: bool


class FlattenRequest(ApiModel):
    item_ids: list[int] = Field(min_length=1, max_length=1000)


class DraftOut(ApiModel):
    id: str
    image_url: str
    cutout_url: str
    back_url: str | None = None  # the photo of the back as it was taken, if there is one
    cutout_ok: bool
    warning: str | None = None
    tags: ClothingTags | None = None
    guess: ClothingTags | None = None  # from the outline and colors, for when there is no AI
    provider: str | None = None
    model: str | None = None


class AvatarOut(ApiModel):
    id: int
    label: str
    image_url: str
    is_default: bool
    created_at: datetime


class AvatarUpdate(ApiModel):
    label: str | None = Field(default=None, max_length=80)
    is_default: bool | None = None


class OutfitOut(ApiModel):
    id: int
    name: str
    occasion: str
    mood: str
    weather_snapshot: dict[str, Any] | None
    stylist_reasoning: str
    item_ids: list[int]
    items: list[ItemOut]
    try_on_render_url: str | None
    is_favorite: bool
    kind: str
    ai_provider: str
    ai_model: str
    created_at: datetime


class OutfitUpdate(ApiModel):
    is_favorite: bool | None = None
    is_rejected: bool | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    item_ids: list[int] | None = Field(default=None, min_length=1, max_length=8)


class OutfitCreate(ApiModel):
    name: str = Field(default="", max_length=120)
    item_ids: list[int] = Field(min_length=1, max_length=8)


class GenerateRequest(ApiModel):
    mood: str = Field(default="Relaxed", max_length=60)
    note: str = Field(default="", max_length=200)
    around_item_id: int | None = Field(default=None, description="Every outfit has to use this item")


class GenerateResponse(ApiModel):
    outfits: list[OutfitOut]
    provider: str
    model: str
    latency_ms: int
    notice: str | None = None  # why the built-in stylist stepped in, when an AI was meant to answer


class KeyInfo(ApiModel):
    id: str
    masked: str


class SettingsOut(ApiModel):
    gemini_api_keys: list[KeyInfo]
    gemini_model: str
    openrouter_api_keys: list[KeyInfo]
    openrouter_free_models: list[str]
    lm_studio_url: str
    lm_studio_model: str
    provider_priority: list[ProviderName]
    provider_enabled: dict[ProviderName, bool]
    comfy_ui_url: str
    auto_flatten: bool
    vton_mode: VtonMode
    cloudflare_account: str
    cloudflare_tokens: list[KeyInfo]
    custom_workflow_name: str
    weather_lat: float | None
    weather_lon: float | None
    weather_location_name: str
    temp_unit: Literal["F", "C"]


class SettingsUpdate(ApiModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    gemini_model: str | None = Field(default=None, min_length=1, max_length=120)
    openrouter_free_models: list[str] | None = Field(default=None, max_length=20)
    lm_studio_url: str | None = Field(default=None, max_length=300)
    lm_studio_model: str | None = Field(default=None, max_length=200)
    provider_priority: list[ProviderName] | None = None
    provider_enabled: dict[ProviderName, bool] | None = None
    comfy_ui_url: str | None = Field(default=None, max_length=300)
    auto_flatten: bool | None = None
    vton_mode: VtonMode | None = None
    weather_lat: float | None = Field(default=None, ge=-90, le=90)
    weather_lon: float | None = Field(default=None, ge=-180, le=180)
    weather_location_name: str | None = Field(default=None, max_length=160)
    temp_unit: Literal["F", "C"] | None = None

    @field_validator("lm_studio_url", "comfy_ui_url")
    @classmethod
    def _check_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip().rstrip("/")
        if not value.startswith(("http://", "https://")):
            raise ValueError(t("The address must start with http:// or https://"))
        return value

    @field_validator("gemini_model", "lm_studio_model")
    @classmethod
    def _trim(cls, value: str | None) -> str | None:
        return value.strip() if value is not None else None

    @field_validator("openrouter_free_models")
    @classmethod
    def _only_free_models(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        cleaned = list(dict.fromkeys(m.strip() for m in value if m.strip()))
        for model in cleaned:
            # This check is what keeps the app at $0.
            if not model.endswith(":free"):
                raise ValueError(t("'{model}' is not a free model. OpenRouter free models end in ':free'.", model=model))
        return cleaned

    @field_validator("provider_priority")
    @classmethod
    def _complete_priority(cls, value: list[ProviderName] | None) -> list[ProviderName] | None:
        if value is not None and sorted(value) != sorted(PROVIDERS):
            raise ValueError(t("Priority must list every provider exactly once."))
        return value


class AddKeysRequest(ApiModel):
    keys: str = Field(min_length=1, max_length=5000)


class CloudflareConnection(ApiModel):
    account: str = Field(min_length=1, max_length=200)
    token: str = Field(min_length=1, max_length=400)
    agreed: Literal[True]  # to photos of people being sent to Cloudflare

    @field_validator("account")
    @classmethod
    def _find_account(cls, value: str) -> str:
        # People can also paste the address of their dashboard, which has the ID in it.
        found = re.search(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])", value.lower())
        if not found:
            raise ValueError(t("An account ID is 32 letters and numbers."))
        return found.group()

    @field_validator("token")
    @classmethod
    def _check_token(cls, value: str) -> str:
        value = value.strip().removeprefix("Bearer ").strip()
        if not re.fullmatch(r"[\w-]{20,}", value, re.ASCII):
            raise ValueError(t("That doesn't look like a Cloudflare API token."))
        return value


class KeyTestResult(ApiModel):
    masked: str
    ok: bool
    message: str


class ProviderTestResult(ApiModel):
    ok: bool
    latency_ms: int | None = None
    model: str | None = None
    message: str
    keys: list[KeyTestResult] = Field(default_factory=list)
