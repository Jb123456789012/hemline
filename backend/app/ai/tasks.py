"""The two jobs the app gives an LLM: tag a garment, and put outfits together."""
from __future__ import annotations

import json
import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from difflib import get_close_matches
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from ..condition import FLAW_KINDS, GRADES, Found, read_flaws
from ..imaging import closeup_data_urls, vision_data_url
from ..models import ClothingItem, utcnow
from ..pajamas import NAMED, PAJAMAS
from ..schemas import CATEGORIES, FORMALITIES, SEASONS, ClothingTags
from ..wardrobe import is_one_piece, wear_order, worn_recently
from ..language import IN_ENGLISH, current, english, t
from .router import AiTask, Messages
from .lookbook import Learned
from .rules import Taste

CLOUD_LIMIT = 160
LOCAL_LIMIT = 45  # local models often load with a small context window

# --- Tagging ----------------------------------------------------------------

TAG_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "category": {"type": "string", "enum": list(CATEGORIES)},
        "subCategory": {"type": "string"},
        "primaryColor": {"type": "string"},
        "secondaryColors": {"type": "array", "items": {"type": "string"}},
        "brand": {"type": "string"},
        "size": {"type": "string"},
        "printText": {"type": "string"},
        "printAbout": {"type": "string"},
        "season": {"type": "array", "items": {"type": "string", "enum": list(SEASONS)}},
        "warmthScore": {"type": "integer"},
        "formality": {"type": "string", "enum": list(FORMALITIES)},
        "material": {"type": "string"},
        "notes": {"type": "string"},
        "topEdge": {"type": "string", "enum": ["top", "right", "bottom", "left"]},
    },
    "required": [
        "category", "subCategory", "primaryColor", "secondaryColors",
        "brand", "size", "printText", "printAbout", "season", "warmthScore", "formality", "material", "notes", "topEdge",
    ],
}

LABEL_RULES = """- brand: the maker's name as written on a sewn-in or printed label, tag or maker's logo, such as "Levi's". If part of the name is hidden, complete it only when you are certain which maker it is. A picture, slogan, band, film, show or product is decoration, not the brand, even when it is printed at the collar.
- size: the size on a visible label, such as "M" or "32x30". If several regions are listed, use the US or EUR one.
  Read brand and size letter by letter. If the lettering is ornate, blurred or cut off and you are not sure, use "". Blank is better than wrong. Never guess from the style."""
PRINT_RULES = """- printText: the words, letters or numbers printed, sewn or knitted on the outside of the item, exactly as written and in reading order, such as "Life is good" or "Route 66". Leave out labels inside the collar or waistband, care text, the size and anything on a screen. Copy only letters you can see in the picture. If you recognize the product, never add its name, model or color from memory. Most clothes and shoes have no words on them: use "" then.
- printAbout: what a picture, logo or badge on the item shows, in at most 10 words. A small team or club badge on the chest or the front of a cap counts too. Name the band, film, show, game, team, place or product it belongs to when you are sure, such as "Pink Floyd, prism with a rainbow" or "Chicago Bulls logo". Words at the collar can tell you. Describe a person instead of naming them, unless the item itself names them. Say nothing about the garment itself, its color or its pattern. Use "" if there is no picture, logo or badge on it."""
CLOSEUP_HINT = "If there are several pictures, the first shows the whole item and the others are close-ups of it. Labels are usually inside the collar or waistband and may be sideways."

TAG_PROMPT = f"""You catalogue clothing for a wardrobe app. Look at the main item in the photo and return only a JSON object with these keys:
- category: one of top, bottom, outerwear, shoes, accessory, pajamas. Dresses, jumpsuits, rompers, overalls and bodysuits are "top". Use "pajamas" only for clothes clearly made for sleeping, such as a pajama set, pajama bottoms, a nightgown or a bathrobe. Ordinary T-shirts, sweatpants and shorts are not pajamas. Slippers are "shoes".
- subCategory: the specific garment in 1-3 lowercase words, such as "oxford shirt", "slim jeans", "midi dress". Always say so if it is a dress, jumpsuit, romper, overalls or bodysuit. Name pajamas "pajama set" if the photo shows a top and bottoms, or else "pajama top" or "pajama bottoms".
- primaryColor: one common lowercase color name, such as "navy".
- secondaryColors: other clearly visible colors, or [].
{LABEL_RULES}
{PRINT_RULES}
- season: every suitable season from spring, summer, fall, winter.
- warmthScore: integer from 1 (very light) to 5 (heavy winter wear).
- formality: one of casual, smart-casual, formal, athletic.
- material: the main material in 1-3 lowercase words, such as "cotton", "cashmere", "leather" or "faux leather". Go by a care label if one is readable, or by what it clearly looks like. Use "" if you are not sure. A wrong material leads to wrong care advice.
- notes: one short sentence on material, pattern and fit. Mention any graphic or slogan.
- topEdge: which way up the item is in the first picture: the edge of the picture (top, right, bottom or left) that the top of the garment points toward. The top is the collar or neckline of a shirt, jacket or dress, the waistband of trousers or a skirt, the opening of a shoe or bag.
{CLOSEUP_HINT}"""

_SEASON_ALIASES = {"autumn": "fall"}
_WHOLE = ("dress", "dresses", "jumpsuit", "romper", "overalls", "bodysuit", "playsuit", "one-piece")
_CATEGORY_ALIASES = {
    "tops": "top", "bottoms": "bottom", "shoe": "shoes", "footwear": "shoes",
    "accessories": "accessory", "jacket": "outerwear", "coat": "outerwear",
    **dict.fromkeys(_WHOLE, "top"),
    "pajama": PAJAMAS, "pyjamas": PAJAMAS, "pyjama": PAJAMAS, "sleepwear": PAJAMAS, "nightwear": PAJAMAS, "robe": PAJAMAS,
}


_BLANKS = {"", "none", "n/a", "na", "null", "unknown", "not visible", "unreadable", "illegible", "unbranded"}


def _label_fields(raw: dict[str, Any]) -> dict[str, str]:
    """Models sometimes write "unknown" instead of leaving a field empty."""
    fields = {}
    for name, limit in (("brand", 80), ("size", 40)):
        value = str(raw.get(name) or "").strip()
        fields[name] = "" if value.lower().rstrip(".") in _BLANKS else value[:limit]
    return fields


_NOTHING_THERE = re.compile(
    r"((plain|simple|solid|unknown|unclear)\b.*|(no|without)((,| or| and| visible| printed| readable)*( text| words| graphics?| logos?| prints?))+( visible)?)\.?", re.I
)


def _print_fields(raw: dict[str, Any]) -> dict[str, str]:
    """What is printed on it. Models sometimes add quotation marks, or say that there is nothing."""
    fields = {}
    for name, limit in (("printText", 200), ("printAbout", 120)):
        value = " ".join(str(raw.get(name) or "").split()).strip("\"“”")
        blank = value.lower().rstrip(".") in _BLANKS or _NOTHING_THERE.fullmatch(value)
        fields[name] = "" if blank else value[:limit].strip()
    return fields


def has_screen(sub_category: str) -> bool:
    """A watch shows words that change, which say nothing about it."""
    return "watch" in sub_category.lower()


def parse_tags(raw: Any) -> ClothingTags:
    if isinstance(raw, list) and raw:
        raw = raw[0]
    if not isinstance(raw, dict):
        raise ValueError(t("expected a JSON object"))
    data = dict(raw)
    category = str(data.get("category", "")).strip().lower()
    data["category"] = _CATEGORY_ALIASES.get(category, category)
    formality = str(data.get("formality", "casual")).strip().lower().replace(" ", "-")
    data["formality"] = formality if formality in FORMALITIES else "casual"
    seasons = data.get("season") or []
    if isinstance(seasons, str):
        seasons = [seasons]
    named = [str(s).strip().lower() for s in seasons]
    data["season"] = (
        list(SEASONS)
        if any(s.startswith("all") for s in named)
        else [s for s in (_SEASON_ALIASES.get(s, s) for s in named) if s in SEASONS]
    )
    try:
        data["warmthScore"] = min(5, max(1, round(float(data.get("warmthScore", 3)))))
    except (TypeError, ValueError):
        data["warmthScore"] = 3
    data["subCategory"] = str(data.get("subCategory") or "").lower()[:80]
    if category in _WHOLE and category.removesuffix("es") not in data["subCategory"]:  # "maxi" alone would pass for a top
        data["subCategory"] = f"{data['subCategory']} {'dress' if category == 'dresses' else category}".strip()[:80]
    if data["category"] in ("top", "bottom") and NAMED.search(data["subCategory"]):
        data["category"] = PAJAMAS
    data["primaryColor"] = str(data.get("primaryColor") or "").lower()[:40]
    data.update(_label_fields(data))
    data.update({"printText": "", "printAbout": ""} if has_screen(str(data.get("subCategory") or "")) else _print_fields(data))
    data["secondaryColors"] = [str(c) for c in (data.get("secondaryColors") or [])][:8]
    data["notes"] = str(data.get("notes") or "")[:1000]
    material = str(data.get("material") or "").strip().lower()
    data["material"] = "" if material.rstrip(".") in _BLANKS else material[:60]
    try:
        return ClothingTags.model_validate({k: data[k] for k in TAG_SCHEMA["properties"] if k != "topEdge"})
    except ValidationError as exc:
        raise ValueError(t("'{category}' is not a known category", category=category)) from exc


@dataclass
class ScannedItem:
    tags: ClothingTags
    turn: int  # clockwise degrees that bring the item upright


_UPRIGHT_TURN = {"left": 90, "bottom": 180, "right": 270}


def parse_scan(raw: Any) -> ScannedItem:
    tags = parse_tags(raw)
    first = raw[0] if isinstance(raw, list) else raw
    return ScannedItem(tags, _UPRIGHT_TURN.get(str(first.get("topEdge", "")).strip().lower(), 0))


def _photo_messages(prompt: str, cutout: Path, local: bool, second_look: bool = False, label: Path | None = None) -> Messages:
    # A local model gets only this picture, so its second look is a sharper one.
    urls = [vision_data_url(cutout, 1344 if local and second_look and not label else 1024)]
    if label:
        urls.append(vision_data_url(label, 1100 if second_look else 1600))
    elif not local:  # Local models have too little room for five pictures.
        closeups = closeup_data_urls(cutout)
        urls += reversed(closeups) if second_look else closeups
    pictures = [{"type": "image_url", "image_url": {"url": url}} for url in urls]
    return [{"role": "user", "content": [{"type": "text", "text": prompt}, *pictures]}]


def tag_task(cutout: Path, label: Path | None = None) -> AiTask[ScannedItem]:
    """`label` is a photo of the label itself, when there is one."""
    return AiTask(
        "clothing_tags",
        lambda local: _photo_messages(TAG_PROMPT + _in_their_language("notes"), cutout, local, label=label),
        TAG_SCHEMA,
        parse_scan,
        needs_vision=True,
    )


LABEL_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "properties": {"brand": {"type": "string"}, "size": {"type": "string"}},
    "required": ["brand", "size"],
}
LABEL_PROMPT = f"""Read the labels on the clothing in this photo. Return only a JSON object with these keys:
{LABEL_RULES}
{CLOSEUP_HINT}"""


def parse_label(raw: Any) -> dict[str, str]:
    if not isinstance(raw, dict):
        raise ValueError(t("expected a JSON object"))
    return _label_fields(raw)


def label_task(cutout: Path, second_look: bool = False, label: Path | None = None) -> AiTask[dict[str, str]]:
    """Brand and size only. A second look sees the close-ups in another order or size."""
    return AiTask(
        "clothing_label",
        lambda local: _photo_messages(LABEL_PROMPT, cutout, local, second_look, label),
        LABEL_SCHEMA,
        parse_label,
        needs_vision=True,
    )


PRINT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "properties": {"printText": {"type": "string"}, "printAbout": {"type": "string"}},
    "required": ["printText", "printAbout"],
}
PRINT_PROMPT = f"""Look at what is printed, sewn or knitted on the clothing in this photo. Return only a JSON object with these keys:
{PRINT_RULES}
{CLOSEUP_HINT}"""


def parse_print(raw: Any) -> dict[str, str]:
    if not isinstance(raw, dict):
        raise ValueError(t("expected a JSON object"))
    return _print_fields(raw)


def print_task(cutout: Path, second_look: bool = False) -> AiTask[dict[str, str]]:
    """The words and graphics on the outside."""
    return AiTask(
        "clothing_print",
        lambda local: _photo_messages(PRINT_PROMPT, cutout, local, second_look),
        PRINT_SCHEMA,
        parse_print,
        needs_vision=True,
    )


TEXT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "properties": {**LABEL_SCHEMA["properties"], **PRINT_SCHEMA["properties"]},
    "required": [*LABEL_SCHEMA["required"], *PRINT_SCHEMA["required"]],
}
TEXT_PROMPT = f"""Read the labels and everything printed, sewn or knitted on the clothing in this photo. Return only a JSON object with these keys:
{LABEL_RULES}
{PRINT_RULES}
{CLOSEUP_HINT}"""


def text_task(cutout: Path, second_look: bool = False, label: Path | None = None) -> AiTask[dict[str, str]]:
    """Everything there is to read on an item in one go: brand and size, words and graphics."""
    return AiTask(
        "clothing_text",
        lambda local: _photo_messages(TEXT_PROMPT, cutout, local, second_look, label),
        TEXT_SCHEMA,
        lambda raw: {**parse_label(raw), **parse_print(raw)},
        needs_vision=True,
    )


_SIZE_WORDS = {"extrasmall": "xs", "small": "s", "medium": "m", "large": "l", "extralarge": "xl"}


def _agreed(first: str, second: str) -> str:
    a, b = (re.sub(r"[^\w ]", "", text.casefold()).split() for text in (first, second))
    if not a or not b:
        return ""
    if _SIZE_WORDS.get("".join(a), "".join(a)) == _SIZE_WORDS.get("".join(b), "".join(b)):
        return first
    # "Fairhaven" and "Fairhaven Classics" are the same maker.
    shorter, longer = sorted((a, b), key=len)
    return (first if shorter is a else second) if longer[: len(shorter)] == shorter else ""


def agreed_label(first: dict[str, str], second: dict[str, str]) -> dict[str, str]:
    """Keep only what two separate readings agree on: models misread ornate labels with confidence."""
    return {name: _agreed(first[name], second[name]) for name in ("brand", "size")}


def _letters(word: str) -> str:
    return re.sub(r"[^\w]", "", word.casefold())


def agreed_print(first: str, second: str) -> str:
    """The words of the first reading that the second one has too, give or take a letter in longer ones."""
    others = [_letters(word) for word in second.split()]

    def confirmed(word: str) -> bool:
        letters = _letters(word)
        return letters in others or (len(letters) > 4 and bool(get_close_matches(letters, others, 1, 0.8)))

    return " ".join(word for word in first.split() if _letters(word) and confirmed(word))


# --- Condition ----------------------------------------------------------------

CONDITION_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "flaws": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "kind": {"type": "string", "enum": list(FLAW_KINDS)},
                    "where": {"type": "string"},
                    "size": {"type": "string", "enum": ["small", "large"]},
                },
                "required": ["kind", "where", "size"],
            },
        },
        "condition": {"type": "string", "enum": list(GRADES)},
    },
    "required": ["flaws", "condition"],
}

CONDITION_PROMPT = """You check used clothes for damage before they are worn, repaired, sold or donated. Look at the item in the photo and return only a JSON object with these keys:
- flaws: a list of the damage you can clearly see, or [] if there is none. Most clothes have none. Each entry has:
  - kind: stain (a spot or mark that isn't part of the fabric), yellowing (sweat marks at the underarms or collar), hole, tear (a rip or fraying that wasn't made on purpose), seam (stitching that has come loose), fastener (a missing or broken button, zipper or snap), pilling (small balls of fluff), fading (color that has worn away unevenly), stretched (a collar, cuff or hem that has lost its shape), scuff (scratches or scrapes on leather or shoes), sole (a worn or loose shoe sole), other.
  - where: the place on the item in at most 6 plain words, such as "left cuff" or "front, near the hem". Left and right are as seen in the photo.
  - size: small, or large if you would notice it across a room.
- condition: excellent (looks new or nearly new), good (light signs of wear), fair (clear wear or damage).
These are not flaws: wrinkles, creases, shadows, folds, labels, lint, a hanger, prints, patterns, embroidery, and a design made to look worn, such as ripped or faded jeans, distressed graphics or raw hems. The background was removed by a computer, so rough or missing edges around the outline and white patches where the background shows are not damage either.
Only list what you can really see. If you are not sure, leave it out."""


def parse_condition(raw: Any) -> Found:
    if isinstance(raw, list):
        raw = {"flaws": raw}
    if not isinstance(raw, dict) or not isinstance(raw.get("flaws"), list):
        raise ValueError(t("expected a list of flaws"))
    return Found(read_flaws(raw["flaws"]), str(raw.get("condition") or "").strip().lower())


def condition_task(item: ClothingItem, cutout: Path, spot: str | None = None, second_look: bool = False) -> AiTask[Found]:
    """`spot` is a close-up someone took of one place. It counts for more than the photo of the whole item."""
    known = {"type": item.sub_category or item.category, "color": item.primary_color, "material": item.material, "print": " ".join(filter(None, (item.print_text, item.print_about)))}
    about = json.dumps({name: value for name, value in known.items() if value}, separators=(",", ":"))
    hint = "The first picture shows the whole item. The second is a close-up of the spot they are asking about. List only what is wrong in the close-up." if spot else CLOSEUP_HINT.split(" Labels")[0]

    def messages(local: bool) -> Messages:
        if spot:
            urls = [vision_data_url(cutout, 768), spot]
        else:
            urls = [vision_data_url(cutout, 1344 if local else 1024)]
            if not local:
                closeups = closeup_data_urls(cutout)
                urls += reversed(closeups) if second_look else closeups
        pictures = [{"type": "image_url", "image_url": {"url": url}} for url in urls]
        return [{"role": "user", "content": [{"type": "text", "text": f"{CONDITION_PROMPT}\n{hint}\nThe item: {about}{_in_their_language('where')}"}, *pictures]}]

    return AiTask("clothing_condition", messages, CONDITION_SCHEMA, parse_condition, needs_vision=True)


# --- Value --------------------------------------------------------------------

VALUE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "estimates": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "properties": {"id": {"type": "integer"}, "low": {"type": "number"}, "high": {"type": "number"}},
                "required": ["id", "low", "high"],
            },
        }
    },
    "required": ["estimates"],
}


def parse_values(raw: Any, asked: set[int]) -> dict[int, tuple[float, float]]:
    """A range for each item. An answer that makes no sense is left out instead of guessed at."""
    entries = raw.get("estimates") if isinstance(raw, dict) else raw
    if not isinstance(entries, list):
        raise ValueError(t("expected a list of estimates"))
    found = {}
    for entry in entries:
        try:
            item, low, high = int(entry["id"]), float(entry["low"]), float(entry["high"])
        except (TypeError, ValueError, KeyError, OverflowError):
            continue
        if item in asked and 0 < low <= high <= 1_000_000:
            found[item] = (round(low, 2), round(high, 2))
    if not found:
        raise ValueError(t("no item had a usable estimate"))
    return found


def value_task(items: Sequence[ClothingItem], currency: str) -> AiTask[dict[int, tuple[float, float]]]:
    """What clothes would sell for second-hand. It only sees the details, not the photos, the person or who gave it."""
    listed = []
    for item in items:
        entry = {
            "id": item.id, "type": item.sub_category or item.category, "brand": item.brand, "material": item.material, "size": item.size,
            "print": " ".join(filter(None, (item.print_text, item.print_about))), "paid": item.price, "timesWorn": item.wear_count,
        }
        listed.append({name: value for name, value in entry.items() if value or name == "timesWorn"})
    system = (
        "You estimate what used clothes, shoes and accessories sell for between private people online today. Return only a JSON object with a "
        f'key "estimates": one entry for each item with its id, and low and high, a realistic range in {currency} for good used condition. '
        "Most everyday clothes sell for a small part of their new price. Without a brand, assume an ordinary one. "
        "Go by brand and model where you know them, and make the range wider the less you know."
    )
    messages: Messages = [{"role": "system", "content": system}, {"role": "user", "content": f"Items: {json.dumps(listed, separators=(',', ':'))}"}]
    return AiTask("clothing_values", lambda _local: messages, VALUE_SCHEMA, lambda raw: parse_values(raw, {i.id for i in items}))


# --- Outfits ------------------------------------------------------------------

OUTFIT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "outfits": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "name": {"type": "string"},
                    "itemIds": {"type": "array", "items": {"type": "integer"}},
                    "reasoning": {"type": "string"},
                },
                "required": ["name", "itemIds", "reasoning"],
            },
        }
    },
    "required": ["outfits"],
}


def summarize(items: Sequence[ClothingItem], limit: int) -> list[dict[str, Any]]:
    """Compact inventory, rested items first, shared fairly between categories."""
    now = utcnow()
    never = datetime.min.replace(tzinfo=now.tzinfo)
    queues = {
        category: sorted(
            (i for i in items if i.category == category),
            key=lambda i: (worn_recently(i, now), i.last_worn_at or never, i.wear_count),
        )
        for category in CATEGORIES
    }
    chosen: list[ClothingItem] = []
    while len(chosen) < limit and any(queues.values()):
        for queue in queues.values():
            if queue and len(chosen) < limit:
                chosen.append(queue.pop(0))
    chosen.sort(key=lambda i: (worn_recently(i, now), CATEGORIES.index(i.category)))
    summary = []
    for item in chosen:
        entry: dict[str, Any] = {
            "id": item.id,
            "cat": item.category,
            "type": item.sub_category,
            "color": "/".join([item.primary_color, *item.secondary_colors[:2]]),
            "warmth": item.warmth_score,
            "formality": item.formality,
            "season": item.season,
        }
        if worn_recently(item, now):
            entry["wornRecently"] = True
        summary.append(entry)
    return summary


def _tidy(ids: list[Any], owned: dict[int, ClothingItem]) -> list[int] | None:
    """Keep owned items in a wearable combination, or return None if there isn't one."""
    room = {"top": 2, "bottom": 1, "outerwear": 1, "shoes": 1, "accessory": 3}
    picked: list[ClothingItem] = []
    for raw in ids:
        try:
            item = owned.get(int(raw))
        except (TypeError, ValueError):
            continue
        if item is None or item in picked or room[item.category] == 0:
            continue
        room[item.category] -= 1
        picked.append(item)
    one_piece = any(is_one_piece(i) for i in picked)
    categories = {i.category for i in picked}
    if not one_piece and not {"top", "bottom"} <= categories:
        return None
    return [i.id for i in wear_order(picked)]


def around(items: Sequence[ClothingItem], item: ClothingItem) -> list[ClothingItem]:
    """The clothes to choose from when every outfit has to use this item: nothing that would take its place."""
    return [
        i
        for i in items
        if i is item or (i.category != item.category and not (item.category == "bottom" and is_one_piece(i)))
    ]


def _look(entry: dict[str, Any], ids: list[int]) -> dict[str, Any]:
    return {
        "name": str(entry.get("name") or t("Outfit")).strip()[:120],
        "itemIds": ids,
        "reasoning": str(entry.get("reasoning") or "").strip()[:1500],
    }


def parse_outfits(
    raw: Any, owned: dict[int, ClothingItem], minimum: int, required: ClothingItem | None = None
) -> list[dict[str, Any]]:
    entries = raw.get("outfits") if isinstance(raw, dict) else raw
    if not isinstance(entries, list):
        raise ValueError(t("expected a list of outfits"))
    outfits: list[dict[str, Any]] = []
    seen: set[frozenset[int]] = set()
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        ids = _tidy([*([required.id] if required else []), *(entry.get("itemIds") or [])], owned)
        if ids is None or frozenset(ids) in seen:
            continue
        seen.add(frozenset(ids))
        outfits.append(_look(entry, ids))
    if len(outfits) < minimum:
        raise ValueError(t("only {some} of {all} outfits used items you own", some=len(outfits), all=minimum))
    return outfits[:3]


def expected_outfits(items: Sequence[ClothingItem]) -> int:
    """How many distinct outfits this wardrobe can support, up to three."""
    tops = sum(1 for i in items if i.category == "top" and not is_one_piece(i))
    bottoms = sum(1 for i in items if i.category == "bottom")
    base = tops * bottoms + sum(1 for i in items if is_one_piece(i))
    extras = 1
    for category in ("outerwear", "shoes", "accessory"):
        extras *= 1 + sum(1 for i in items if i.category == category)
    return min(3, base * extras)


def _in_their_language(fields: str) -> str:
    """People read these as they are. Everything else in an answer is matched by its English word."""
    return "" if current() == "en" else f"\nWrite {fields} in {IN_ENGLISH[current()]}. Keep everything else in English."


def _picked(learned: Learned) -> list[str]:
    """What the outfits they picked say about them."""
    said = [learned.line()] if learned.leans else []
    said += [f"{label}: {', '.join(names)}" for label, names in (("Often picked", learned.often), ("Passed on", learned.rarely), ("Colors", learned.liked_colors)) if names]
    lines = [f"From outfits they picked: {'. '.join(said)}. Lean this way without repeating yourself, and never let it overrule the weather"] if said else []
    if learned.warmth_line():
        lines.append(f"They like to {learned.warmth_line()}")
    return lines


def _felt(taste: Taste) -> list[str]:
    """What they said about being too cold or too warm, for the temperatures it was about."""
    said = [(at, taste.felt_shift(at)) for at in sorted({round(at) for at, way in taste.felt if way})]
    lines = []
    for problem, how, days in (("cold", "warmer", [at for at, by in said if by <= -1]), ("warm", "lighter", [at for at, by in said if by >= 1])):
        if days:
            around = ", ".join(f"{at}°C ({round(at * 1.8 + 32)}°F)" for at in days[:6])
            lines.append(f"They said they were too {problem} in what they wore at around {around}, so dress them {how} than usual on days like that")
    return lines


def _client(taste: Taste) -> str:
    """What the stylist knows about the person, for the prompt."""
    with english():
        return _about(taste)


def _about(taste: Taste) -> str:
    lines = []
    if taste.styles:
        lines.append(f"Their style: {', '.join(taste.styles)}")
    if taste.learned:
        lines += _picked(taste.learned)
    elif taste.runs:
        lines.append(f"They often feel {taste.runs}, so dress them a little {'warmer' if taste.runs == 'cold' else 'lighter'}")
    lines += _felt(taste)
    if taste.notes:
        lines.append(f"In their words: {taste.notes}")
    if taste.liked:
        lines.append(f"Item ids of looks they saved or wore: {json.dumps(taste.liked, separators=(',', ':'))}")
    if taste.loved:
        lines.append(f"Item ids of outfits they loved wearing. Combinations like these are welcome again: {json.dumps(taste.loved, separators=(',', ':'))}")
    if taste.rejected:
        lines.append(f"Item ids of looks they turned down. Don't suggest these again: {json.dumps(taste.rejected, separators=(',', ':'))}")
    return "".join(f"\n{line}" for line in lines)


_STYLIST = "You are a thoughtful personal stylist. You only use clothes the client already owns.\n"
_LOOK_FIELDS = (
    "Each has name (2-4 plain words, such as \"Navy Sweater and Jeans\"), itemIds (integer ids from the inventory) and reasoning "
    "(2 short sentences spoken to the client, on why it suits the weather, the mood and the colors).\n"
    "Write the way a friend would say it, in simple, everyday words, and mention the actual clothes. "
    "No fashion-magazine language, metaphors, slogans or exclamation marks, and no words such as effortless, elevate, "
    "timeless, chic, vibe, statement, palette or versatile.\n"
)
_RULES = (
    "Rules:\n"
    "- Use only ids that appear in the inventory. Never invent an item.\n"
    "- Each outfit needs one top and one bottom, or a single one-piece such as a dress.\n"
    "- Add one pair of shoes whenever any are available, and outerwear when it is cold, wet or windy.\n"
    "- Add accessories only when they help. Use at most one bottom, one outerwear and one pair of shoes.\n"
    "- warmth runs from 1 (light) to 5 (heavy). Match it to the temperature.\n"
    "- Avoid items marked wornRecently unless nothing else works.\n"
)


def _outfit_messages(items: Sequence[ClothingItem], local: bool, system: str, user: str) -> Messages:
    inventory = json.dumps(summarize(items, LOCAL_LIMIT if local else CLOUD_LIMIT), separators=(",", ":"))
    return [{"role": "system", "content": system}, {"role": "user", "content": f"{user}\nInventory: {inventory}"}]


def outfit_task(
    items: Sequence[ClothingItem],
    weather: dict[str, Any] | None,
    mood: str,
    note: str,
    required: ClothingItem | None = None,
    taste: Taste | None = None,
) -> AiTask[list[dict[str, Any]]]:
    owned = {i.id: i for i in items}
    count = expected_outfits(items)

    def messages(local: bool) -> Messages:
        system = (
            f"{_STYLIST}Return only a JSON object with a key \"outfits\" holding exactly {count} different outfits. "
            f"{_LOOK_FIELDS}{_RULES}- Make the outfits clearly different from each other."
        )
        system += _in_their_language("each name and reasoning")
        if required:
            system += f"\n- Build every outfit around item {required.id}. It must be in all of them."
        conditions = json.dumps(weather, separators=(",", ":")) if weather else "unknown; choose versatile layers"
        user = f"Weather: {conditions}\nMood: {mood}\nClient's note: {note or 'none'}{_client(taste or Taste())}"
        return _outfit_messages(items, local, system, user)

    return AiTask("outfits", messages, OUTFIT_SCHEMA, lambda raw: parse_outfits(raw, owned, count, required))


def parse_days(raw: Any, owned: dict[int, ClothingItem], count: int) -> list[dict[str, Any] | None]:
    """One look for each day, with None where the answer has nothing wearable."""
    entries = raw.get("outfits") if isinstance(raw, dict) else raw
    if not isinstance(entries, list):
        raise ValueError(t("expected a list of outfits"))
    looks: list[dict[str, Any] | None] = []
    for entry in entries[:count]:
        ids = _tidy(list(entry.get("itemIds") or []), owned) if isinstance(entry, dict) else None
        looks.append(_look(entry, ids) if ids else None)
    if 2 * sum(look is not None for look in looks) < count:
        raise ValueError(t("most days had no wearable outfit"))
    return looks + [None] * (count - len(looks))


def days_task(
    items: Sequence[ClothingItem],
    days: Sequence[tuple[str, dict[str, Any] | None]],
    mood: str,
    note: str,
    taste: Taste,
    light: bool = False,
) -> AiTask[list[dict[str, Any] | None]]:
    """A look for each day: a week at home, or a trip when `light`, which has to fit in a bag."""
    owned = {i.id: i for i in items}

    def messages(local: bool) -> Messages:
        reuse = (
            "- They are travelling with one small bag. Wear the same bottoms, shoes and outerwear on several days, "
            "so that few items are needed. Wear a top on two days at most.\n"
            if light
            else "- Don't repeat a top within the week unless there are too few. Give bottoms a day of rest.\n"
        )
        system = (
            f"{_STYLIST}Return only a JSON object with a key \"outfits\" holding exactly {len(days)} outfits, "
            f"one for each day in the order given. {_LOOK_FIELDS}{_RULES}{reuse}- Dress for each day's own weather."
        )
        system += _in_their_language("each name and reasoning")
        plan = [{"day": name, "weather": weather or "unknown"} for name, weather in days]
        user = f"Days: {json.dumps(plan, separators=(',', ':'))}\nMood: {mood}\nClient's note: {note or 'none'}{_client(taste)}"
        return _outfit_messages(items, local, system, user)

    return AiTask("outfits", messages, OUTFIT_SCHEMA, lambda raw: parse_days(raw, owned, len(days)))
