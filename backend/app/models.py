"""Database tables. Column names follow the camelCase schema in the spec."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import JSON, Boolean, DateTime, Float, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, validates
from sqlalchemy.types import TypeDecorator

from .db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class UtcDateTime(TypeDecorator[datetime]):
    """SQLite drops time zones, so store UTC and put the zone back on read."""

    impl = DateTime
    cache_ok = True

    def process_bind_param(self, value: datetime | None, dialect: Any) -> datetime | None:
        return value.astimezone(timezone.utc).replace(tzinfo=None) if value else None

    def process_result_value(self, value: datetime | None, dialect: Any) -> datetime | None:
        return value.replace(tzinfo=timezone.utc) if value else None


class AppSetting(Base):
    """Key-value settings. Values are JSON; API key lists are encrypted."""

    __tablename__ = "AppSettings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[str] = mapped_column(Text)
    encrypted: Mapped[bool] = mapped_column(Boolean, default=False)
    updated_at: Mapped[datetime] = mapped_column("updatedAt", UtcDateTime, default=utcnow, onupdate=utcnow)


class Person(Base):
    """Someone with their own closet, photos and outfits. Number 1 owns everything made before there were people."""

    __tablename__ = "Person"
    __table_args__ = {"sqlite_autoincrement": True}  # never reuse a removed person's number

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(40))
    # False until they have been through the welcome screens.
    set_up: Mapped[bool] = mapped_column("setUp", Boolean, default=False, server_default="1")
    # False while Today shows them their first steps. Whoever was here before there were any knows the way.
    guided: Mapped[bool] = mapped_column(Boolean, default=False, server_default="1")
    # What the stylist should know, as in TasteIO: {"who": "women", "picks": [{"a": "w01", "b": "s02", "choice": "a"}], "styles": [...], "notes": "..."}
    taste: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, server_default="{}")
    # What they read the app in, such as "es". Empty for the language of each device.
    language: Mapped[str] = mapped_column(String(10), default="", server_default="")
    # Their measurements now, in inches, and what to leave out, as in FitIO, with when that last changed under "since".
    fit: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, server_default="{}")
    created_at: Mapped[datetime] = mapped_column("createdAt", UtcDateTime, default=utcnow)


FLAT_PREFIX = "flat-"  # file names of photos that were straightened, not drawn
BASIC_PREFIX = "basic-"  # file names of pictures that came with the app instead of from a photo


def one_gray(color: str) -> str:
    """AI helpers write both "grey" and "gray", which would split one color in two."""
    return color.replace("grey", "gray").replace("Grey", "Gray")


class ClothingItem(Base):
    __tablename__ = "ClothingItem"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    person_id: Mapped[int] = mapped_column("personId", Integer, default=1, server_default="1", index=True)
    image_path: Mapped[str] = mapped_column("imagePath", String(255))
    cutout_path: Mapped[str] = mapped_column("cutoutPath", String(255))
    category: Mapped[str] = mapped_column(String(20), index=True)
    sub_category: Mapped[str] = mapped_column("subCategory", String(80), default="")
    primary_color: Mapped[str] = mapped_column("primaryColor", String(40), default="")
    secondary_colors: Mapped[list[str]] = mapped_column("secondaryColors", JSON, default=list)
    # Read from a visible label or logo. Empty when nothing is legible.
    brand: Mapped[str] = mapped_column(String(80), default="", server_default="")
    size: Mapped[str] = mapped_column(String(40), default="", server_default="")
    # The words on the item as written, such as "Dr Pepper", and what its graphic or logo shows.
    print_text: Mapped[str] = mapped_column("printText", String(200), default="", server_default="")
    print_about: Mapped[str] = mapped_column("printAbout", String(120), default="", server_default="")
    # Whether anyone has looked for those. False for clothes from before 26 December 2026 and for ones added without AI.
    print_read: Mapped[bool] = mapped_column("printRead", Boolean, default=False, server_default="0")
    # Clockwise turn applied to the original photo, so a new cutout stays upright.
    rotation: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    # The photo straightened into a flat lay. The cutout above always holds the photo as taken.
    flat_path: Mapped[str] = mapped_column("flatPath", String(255), default="", server_default="")
    show_flat: Mapped[bool] = mapped_column("showFlat", Boolean, default=False, server_default="0")
    # "waiting" for its turn, "failed" when it can't be flattened, "" when there is nothing to do.
    # "old" marks clothes from before flattening was automatic.
    flatten_state: Mapped[str] = mapped_column("flattenState", String(10), default="waiting", server_default="old")
    # A photo of its back, if they took one, and the same without its background. "" for the second until that is done.
    back_image_path: Mapped[str] = mapped_column("backImagePath", String(255), default="", server_default="")
    back_cutout_path: Mapped[str] = mapped_column("backCutoutPath", String(255), default="", server_default="")
    season: Mapped[list[str]] = mapped_column(JSON, default=list)
    warmth_score: Mapped[int] = mapped_column("warmthScore", Integer, default=3)
    formality: Mapped[str] = mapped_column(String(20), default="casual")
    notes: Mapped[str] = mapped_column(Text, default="")
    wear_count: Mapped[int] = mapped_column("wearCount", Integer, default=0)
    last_worn_at: Mapped[datetime | None] = mapped_column("lastWornAt", UtcDateTime, nullable=True)
    # From before there was a diary of wears. Kept because older versions of the app expect it.
    worn_before: Mapped[str] = mapped_column("wornBefore", String(40), default="", server_default="")
    in_wash: Mapped[bool] = mapped_column("inWash", Boolean, default=False, server_default="0")
    # What they say about how it fits now: "yes", "no", or "" to go by its size.
    fit_says: Mapped[str] = mapped_column("fitSays", String(4), default="", server_default="")
    # What was paid for it, in whatever currency they use. 0 when they haven't said.
    price: Mapped[float] = mapped_column(Float, default=0, server_default="0")
    # What it is made of, such as "cashmere". Care tips follow from it.
    material: Mapped[str] = mapped_column(String(60), default="", server_default="")
    is_gift: Mapped[bool] = mapped_column("isGift", Boolean, default=False, server_default="0")
    gift_from: Mapped[str] = mapped_column("giftFrom", String(80), default="", server_default="")
    # What they say it is worth today, such as an appraisal. 0 when they haven't said.
    worth: Mapped[float] = mapped_column(Float, default=0, server_default="0")
    # What the AI helper thinks it would sell for, in the currency they had then. 0 when it wasn't asked.
    estimate_low: Mapped[float] = mapped_column("estimateLow", Float, default=0, server_default="0")
    estimate_high: Mapped[float] = mapped_column("estimateHigh", Float, default=0, server_default="0")
    estimate_currency: Mapped[str] = mapped_column("estimateCurrency", String(3), default="", server_default="")
    # Stains, holes and the like, as in condition.Flaw.
    flaws: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, server_default="[]")
    # How it looks as a whole: "excellent", "good", "fair", or "" when nobody has looked. `checked_on` is the day the AI helper did.
    condition: Mapped[str] = mapped_column(String(10), default="", server_default="")
    checked_on: Mapped[str] = mapped_column("checkedOn", String(10), default="", server_default="")
    # What they are going to do with it: "sell", "donate", "recycle", or "" to keep it.
    leaving: Mapped[str] = mapped_column(String(10), default="", server_default="")
    asking: Mapped[float] = mapped_column(Float, default=0, server_default="0")
    # The day it left the closet, and what it sold for. It's kept for the diary, and in case it comes back.
    gone_on: Mapped[str] = mapped_column("goneOn", String(10), default="", server_default="")
    sold_for: Mapped[float] = mapped_column("soldFor", Float, default=0, server_default="0")
    # The day since which they say they haven't worn it, from before Hemline kept track. "" when they haven't said.
    idle_since: Mapped[str] = mapped_column("idleSince", String(10), default="", server_default="")
    # The day they chose to keep it although they hardly wear it, so nobody asks again for a while.
    kept_on: Mapped[str] = mapped_column("keptOn", String(10), default="", server_default="")
    # The day they answered an outfit that brought it back.
    offered_on: Mapped[str] = mapped_column("offeredOn", String(10), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column("createdAt", UtcDateTime, default=utcnow)

    @property
    def flat_is_drawing(self) -> bool:
        """True for a flattened picture from before 24 December 2026, which was drawn by AI."""
        return bool(self.flat_path) and not self.flat_path.startswith(f"items/{FLAT_PREFIX}")

    @property
    def picture_path(self) -> str:
        return self.flat_path if self.show_flat and self.flat_path else self.cutout_path

    @property
    def is_basic(self) -> bool:
        """True for a basic added without a photo."""
        return self.image_path.startswith(f"items/{BASIC_PREFIX}")

    @validates("primary_color")
    def _one_primary(self, _key: str, color: str) -> str:
        return one_gray(color or "")

    @validates("secondary_colors")
    def _one_secondary(self, _key: str, colors: list[str]) -> list[str]:
        return [one_gray(color) for color in colors or []]


class UserAvatar(Base):
    __tablename__ = "UserAvatar"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    person_id: Mapped[int] = mapped_column("personId", Integer, default=1, server_default="1", index=True)
    label: Mapped[str] = mapped_column(String(80), default="")
    image_path: Mapped[str] = mapped_column("imagePath", String(255))
    is_default: Mapped[bool] = mapped_column("isDefault", Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column("createdAt", UtcDateTime, default=utcnow)


class Outfit(Base):
    __tablename__ = "Outfit"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    person_id: Mapped[int] = mapped_column("personId", Integer, default=1, server_default="1", index=True)
    name: Mapped[str] = mapped_column(String(120))
    occasion: Mapped[str] = mapped_column(String(200), default="")
    mood: Mapped[str] = mapped_column(String(60), default="")
    weather_snapshot: Mapped[dict[str, Any] | None] = mapped_column("weatherSnapshot", JSON, nullable=True)
    stylist_reasoning: Mapped[str] = mapped_column("stylistReasoning", Text, default="")
    item_ids: Mapped[list[int]] = mapped_column("itemIds", JSON, default=list)
    try_on_render_path: Mapped[str | None] = mapped_column("tryOnRenderPath", String(255), nullable=True)
    is_favorite: Mapped[bool] = mapped_column("isFavorite", Boolean, default=False)
    # "Not for me": hidden, and the stylist stays away from the combination.
    is_rejected: Mapped[bool] = mapped_column("isRejected", Boolean, default=False, server_default="0")
    # Where it came from: "picks" for the looks on Today, "own", "plan" for the week, "trip".
    kind: Mapped[str] = mapped_column(String(10), default="picks", server_default="picks")
    # Not in the original spec: lets the provider badge survive a reload.
    ai_provider: Mapped[str] = mapped_column("aiProvider", String(20), default="")
    ai_model: Mapped[str] = mapped_column("aiModel", String(120), default="")
    created_at: Mapped[datetime] = mapped_column("createdAt", UtcDateTime, default=utcnow)


class Wear(Base):
    """One item worn on one day. Days are the local calendar date as YYYY-MM-DD."""

    __tablename__ = "Wear"
    __table_args__ = (UniqueConstraint("itemId", "day"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    person_id: Mapped[int] = mapped_column("personId", Integer, index=True)
    item_id: Mapped[int] = mapped_column("itemId", Integer, index=True)
    outfit_id: Mapped[int | None] = mapped_column("outfitId", Integer, nullable=True)
    day: Mapped[str] = mapped_column(String(10), index=True)


class WornDay(Base):
    """What someone says about the clothes they wore on a day."""

    __tablename__ = "WornDay"
    __table_args__ = (UniqueConstraint("personId", "day"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    person_id: Mapped[int] = mapped_column("personId", Integer, index=True)
    day: Mapped[str] = mapped_column(String(10), index=True)
    warmth: Mapped[str] = mapped_column(String(4), default="", server_default="")  # "cold", "good", "warm" or ""
    loved: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    # They closed the question without an answer.
    skipped: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    # What the day was like where they were. Empty when that isn't known.
    celsius: Mapped[float | None] = mapped_column(Float, nullable=True)
    # The day they answered an offer to wear it again.
    offered_on: Mapped[str] = mapped_column("offeredOn", String(10), default="", server_default="")


class PlannedLook(Base):
    """A look chosen for a day."""

    __tablename__ = "PlannedLook"
    __table_args__ = (UniqueConstraint("personId", "day", "outfitId"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    person_id: Mapped[int] = mapped_column("personId", Integer, index=True)
    day: Mapped[str] = mapped_column(String(10), index=True)
    outfit_id: Mapped[int] = mapped_column("outfitId", Integer)


class Trip(Base):
    """Looks for a few days away, and what has gone into the bag so far."""

    __tablename__ = "Trip"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    person_id: Mapped[int] = mapped_column("personId", Integer, index=True)
    name: Mapped[str] = mapped_column(String(60), default="", server_default="")  # what they call it. Without one, it goes by its place
    place: Mapped[str] = mapped_column(String(160))
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)
    start_day: Mapped[str] = mapped_column("startDay", String(10))
    end_day: Mapped[str] = mapped_column("endDay", String(10))
    note: Mapped[str] = mapped_column(String(200), default="")
    # One for each day: {"day", "outfitId", "weather"}
    days: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    # Things that aren't in the closet, such as socks and a charger: [{"name", "packed"}]
    extras: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    packed_ids: Mapped[list[int]] = mapped_column("packedIds", JSON, default=list)
    # What they sleep in. Clothes for the day come from the looks.
    pajama_ids: Mapped[list[int]] = mapped_column("pajamaIds", JSON, default=list, server_default="[]")
    created_at: Mapped[datetime] = mapped_column("createdAt", UtcDateTime, default=utcnow)
