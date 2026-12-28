"""Whether clothes fit someone right now, going by the size on the label and their own measurements.

Brands cut the same size differently, so this only speaks up when a size is clearly off, and what someone says about
an item always counts for more. Without a size or a measurement to go by the answer is "unknown", which never leaves
anything out. The ranges are body measurements in inches, wide enough to cover the charts of several large brands.
"""
from __future__ import annotations

import re
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal

from .language import later, t
from .models import ClothingItem, Person
from .pajamas import PAJAMAS, worn_as
from .wardrobe import is_one_piece

Verdict = Literal["yes", "maybe", "no", "unknown"]
Range = tuple[float, float]
Ranges = dict[str, Range]

PARTS = ("chest", "waist", "hips", "inseam")

# --- What sizes are cut for ----------------------------------------------------------

_LETTERS = ("XXS", "XS", "S", "M", "L", "XL", "XXL", "3XL", "4XL")
_MEN: dict[str, tuple[Range, ...]] = {
    "chest": ((29, 32), (32, 35), (34.5, 37.5), (37.5, 41), (41, 44), (44, 48.5), (48.5, 53.5), (53.5, 58), (58, 63)),
    "waist": ((24, 26), (26, 29), (29, 32), (32, 35), (35, 38), (38, 43), (43, 47.5), (47.5, 52.5), (52.5, 57.5)),
}
_WOMEN: dict[str, tuple[Range, ...]] = {
    "chest": ((28, 31), (30, 34.5), (32.5, 36.5), (35.5, 38.5), (38, 41.5), (41, 45), (44.5, 49), (48.5, 53), (52.5, 57)),
    "waist": ((22, 24), (23.5, 26.5), (26, 29), (29, 31.5), (31.5, 34.5), (34.5, 38.5), (38.5, 42.5), (42.5, 47), (47, 51.5)),
    "hips": ((30.5, 33), (33, 36), (35.5, 38.5), (38.5, 41), (41, 44), (44, 47), (47, 50.5), (50.5, 54.5), (54.5, 58.5)),
}


def _letter(name: str, women: bool) -> Ranges:
    chart = _WOMEN if women else _MEN
    place = _LETTERS.index(name)
    return {part: ranges[place] for part, ranges in chart.items()}


def _dress_size(number: float) -> Ranges:
    """A US women's number. Two of them share a letter: 4 is the smaller half of S, and 6 the larger."""
    slot = min(int(number) // 2, 15)
    found = {}
    for part, ranges in _WOMEN.items():
        low, high = ranges[min(1 + slot // 2, len(ranges) - 1)]
        middle = (low + high) / 2
        found[part] = (middle, high) if slot % 2 else (low, middle)
    return found


def _merged(options: Sequence[Ranges]) -> Ranges:
    """A size such as S/M covers both."""
    parts = set.intersection(*(set(o) for o in options))
    return {part: (min(o[part][0] for o in options), max(o[part][1] for o in options)) for part in parts}


# --- What a label says ------------------------------------------------------------------

_CHILD = re.compile(r"\b(KIDS?|YOUTH|JUNIORS?|TODDLER|INFANT|BABY|BOYS?|GIRLS?|MONTHS?|MOS?)\b|\b\d\s*T\b|\b\d{1,2}\s*Y\b|\bY(XS|S|M|L|XL)\b")
_ANY = re.compile(r"\bONE[ -]?SIZE\b|\bO/?S\b|\bOSF[AM]?\b|\bFREE SIZE\b")
_WORDS = (
    (r"\b(EXTRA|X)[ -]*(EXTRA|X)[ -]*LARGE\b", "XXL"), (r"\b(EXTRA|X)[ -]*(EXTRA|X)[ -]*SMALL\b", "XXS"), (r"\b(EXTRA|X)[ -]*LARGE\b", "XL"),
    (r"\b(EXTRA|X)[ -]*SMALL\b", "XS"), (r"\bSMALL\b", "S"), (r"\bMEDIUM\b|\bMED\b", "M"), (r"\bLARGE\b", "L"),
)
_LETTER = re.compile(r"(?<![A-Z0-9.])P?(\dX[SL]|X{1,4}[SL]|\dX|[SML])[TP]?(?![A-Z0-9])")
_NUMBER = re.compile(r"\d+(?:\.\d+)?")
_WAIST_AND_LEG = re.compile(r"(?<![\d.])W?\s*(\d{2})\s*(?:[X×*/-]|\s)\s*L?\s*(\d{2})(?![\d.])")
_COLLAR_AND_SLEEVE = re.compile(r"(?<![\d.])1[3-9](?:\.\d+)?\D+3\d(?!\d)")


def _tidy(size: str) -> tuple[str, str]:
    """A label in capitals, and the region its number belongs to, if it says. The US size counts where there are several."""
    text = re.sub(r"(?<=\d),(?=\d)", ".", size.upper()).replace("½", ".5").replace("’", "'")
    text = re.sub(r"\b(WO)?MEN('?S)?\b", " ", text)
    text = re.sub(r"\b(USA?|EUR?|UK)(?=\d)", r"\1 ", text)
    for pattern, letter in _WORDS:
        text = re.sub(pattern, letter, text)
    for region, names in (("US", "USA?"), ("EU", "EUR?"), ("UK", "UK")):
        if found := re.search(rf"\b(?:{names})\b[\s:.]*([^/|,;]*)", text):
            return found[1].strip() or re.sub(rf"\b(?:{names})\b", " ", text).strip(), region
    return text.strip(), ""


def _letters(text: str, women: bool) -> list[Ranges]:
    found: list[Ranges] = []
    for match in _LETTER.finditer(text):
        name = match[1]
        if name[0].isdigit():
            count, plus = int(name[0]), len(name) == 2
            if count == 0:
                continue
            place = _LETTERS.index("XS") - count + 1 if name.endswith("S") else _LETTERS.index("XL") + count - 1
            places = [place, place + 1] if plus and women else [place]  # a 1X is roomier than an XL
        elif len(name) > 1:
            step = len(name) - 2
            places = [_LETTERS.index("XS") - step if name.endswith("S") else _LETTERS.index("XL") + step]
        else:
            places = [_LETTERS.index(name)]
        found += [_letter(_LETTERS[max(0, min(p, len(_LETTERS) - 1))], women) for p in places]
    return found


def _point(part: str, value: float) -> Ranges:
    return {part: (value, value)}


def _women_number(number: float, region: str) -> list[Ranges]:
    if region == "UK":
        return [_dress_size(number - 4)] if 4 <= number <= 32 else []
    if number <= 24 and region != "EU":
        return [_dress_size(number)]
    if 32 <= number <= 56 and region != "US":  # countries differ on this, so it covers both ways of counting
        return [_merged([_dress_size(max(0, number - 32)), _dress_size(max(0, number - 30))])]
    return []


def _readings(item: ClothingItem, women: bool) -> list[Ranges]:
    """What the size could mean in women's or in men's clothes. Some labels can be read in more than one way."""
    text, region = _tidy(item.size)
    bottom = worn_as(item) == "bottom"
    if bottom and (pair := _WAIST_AND_LEG.search(text)):
        waist, leg = float(pair[1]), float(pair[2])
        if 23 <= waist <= 60 and 24 <= leg <= 40:
            return [{"waist": (waist, waist), "inseam": (leg, leg)}]
    if not bottom and _COLLAR_AND_SLEEVE.search(text):
        return []
    numbers = [float(n) for n in _NUMBER.findall(text)]
    # In 42L the letter is the length of a jacket, but in "8 (M)" it is the size again.
    jacket = re.fullmatch(r"\d{2}\s*[RSLT]", text)
    letters = [] if jacket else _letters(text, women)
    if letters:
        return [_merged(letters)]
    if not numbers:
        return []
    number = numbers[0]
    found: list[Ranges] = []
    if women:
        if bottom and 23 <= number <= 42 and region != "EU" and region != "UK":
            found.append(_point("waist", number))
        if len(numbers) > 1 and number < numbers[1] <= 24 and region != "EU":  # such as 10-12
            sizes = [r for n in numbers[:2] for r in _women_number(n, region)]
            return [_merged(sizes)] if sizes else []
        return found + _women_number(number, region)
    if bottom:
        if 26 <= number <= 60 and region != "EU":
            found.append(_point("waist", number))
        if 42 <= number <= 66 and region not in ("US", "UK"):
            found.append(_point("waist", number - 16))
    else:
        if 32 <= number <= 60 and region != "EU":
            found.append(_point("chest", number))
        if 42 <= number <= 66 and region not in ("US", "UK"):
            found.append(_point("chest", number - 10))
    return found


def shoe_length(size: str, women: bool) -> float | None:
    """The size in centimeters, which is what the systems have in common. None when it can't be read."""
    if both := re.search(r"\bM\s*(\d+(?:\.\d+)?)\s*/\s*W\s*(\d+(?:\.\d+)?)", size.upper()):
        return float(both[1]) + 18
    text, region = _tidy(size)
    found = _NUMBER.search(text)
    if not found or _CHILD.search(text):
        return None
    number = float(found[0])
    if region == "UK":
        return number + 19 if 1 <= number <= 18 else None
    if region == "EU" or (not region and 34 <= number <= 52):
        return 27 + (number - 42.5) * 0.7 if 33 <= number <= 52 else None
    if 1 <= number <= 18:
        return number + (16.5 if women else 18)
    return number if not region and 20 <= number < 34 else None  # Japanese sizes are the length itself


# --- The person -----------------------------------------------------------------------------


@dataclass
class Body:
    """Someone's measurements as they are now, in inches, and what they want left out."""

    parts: dict[str, float] = field(default_factory=dict)
    shoe: str = ""
    sizes: str = "mix"  # women, men or mix: whose size charts to go by
    leave_out: str = "sure"  # none, sure or doubtful
    metric: bool = False
    since: datetime | None = None  # when any of this last changed

    @property
    def charts(self) -> tuple[bool, ...]:
        """Women's, men's, or both."""
        return {"women": (True,), "men": (False,)}.get(self.sizes, (True, False))


def body_of(person: Person | None) -> Body:
    said: dict[str, Any] = (person.fit or {}) if person else {}
    who = said.get("sizes") or (person.taste.get("who") if person and person.taste else "") or "mix"
    return Body(
        parts={part: float(said[part]) for part in PARTS if said.get(part)},
        shoe=said.get("shoe", ""),
        sizes=who,
        leave_out=said.get("leave_out", "sure"),
        metric=said.get("unit") == "cm",
        since=datetime.fromisoformat(said["since"]) if said.get("since") else None,
    )


# --- The verdict --------------------------------------------------------------------------------


@dataclass(frozen=True)
class Fit:
    verdict: Verdict
    why: str = ""


# How far off a measurement may be before it might not fit, and before it won't: too tight, then too loose. In inches.
_NEVER = 999.0
_Slack = tuple[float, float, float, float]
_TOP: dict[str, _Slack] = {"chest": (1, 3, 3, 7), "waist": (1.5, 3.5, 4, 8)}
_LAYER: dict[str, _Slack] = {"chest": (1, 3, 4, 8), "waist": (1.5, 3.5, 5, 9)}
_DRESS: dict[str, _Slack] = {"chest": (1, 3, 2.5, 5), "waist": (1, 3, 3, 6), "hips": (1.5, 3.5, _NEVER, _NEVER)}
_BOTTOM: dict[str, _Slack] = {"waist": (1, 2.5, 1.5, 3.5), "hips": (1, 2.5, _NEVER, _NEVER), "inseam": (2, _NEVER, 2, _NEVER)}
_SHOE: _Slack = (0.6, 1.1, 0.6, 1.1)  # in centimeters, and a whole US size is about one
_LEVELS: tuple[Verdict, ...] = ("yes", "maybe", "no")


def _level(mine: float, cut: Range, slack: _Slack) -> int:
    tight, loose = mine - cut[1], cut[0] - mine
    off, (fine, bearable) = (tight, slack[:2]) if tight > loose else (loose, slack[2:])
    return 0 if off <= fine else 1 if off <= bearable else 2


def _amount(inches: float, metric: bool) -> str:
    return f"{round(inches * 2.54)}" if metric else f"{round(inches * 2) / 2:g}"


def _reason(item: ClothingItem, part: str, cut: Range, body: Body) -> str:
    unit = "cm" if body.metric else "in"
    low, high = (_amount(edge, body.metric) for edge in cut)
    span = low if low == high else t("{low} to {high}", low=low, high=high)
    mine = _amount(body.parts[part], body.metric)
    if part == "inseam":
        return t("The legs are {span} {unit} long. Your inseam is {mine}.", span=span, unit=unit, mine=mine)
    says = {
        "chest": later("Size {size} usually fits a chest or bust of {span} {unit}. Yours is {mine}."),
        "waist": later("Size {size} usually fits a waist of {span} {unit}. Yours is {mine}."),
        "hips": later("Size {size} usually fits hips of {span} {unit}. Yours are {mine}."),
    }[part]
    return t(says, size=item.size, span=span, unit=unit, mine=mine)


def _clothes(item: ClothingItem, body: Body) -> Iterator[tuple[int, str]]:
    # Pajamas are meant to be loose, like a jacket.
    rules = _BOTTOM if worn_as(item) == "bottom" else _LAYER if item.category in ("outerwear", PAJAMAS) else _DRESS if is_one_piece(item) else _TOP
    for women in body.charts:
        for cut in _readings(item, women):
            known = [part for part in rules if part in cut and part in body.parts]
            if rules in (_TOP, _LAYER) and "chest" in known:
                known = ["chest"]  # the waist only stands in for it
            if known:
                level, part = max(((_level(body.parts[p], cut[p], rules[p]), p) for p in known), key=lambda found: found[0])
                yield level, _reason(item, part, cut[part], body)


def _shoes(item: ClothingItem, body: Body) -> Iterator[tuple[int, str]]:
    for women in body.charts:
        mine, theirs = shoe_length(body.shoe, women), shoe_length(item.size, women)
        if mine is not None and theirs is not None:
            says = later("Size {size} is smaller than your {shoe}.") if theirs < mine else later("Size {size} is larger than your {shoe}.")
            yield _level(mine, (theirs, theirs), _SHOE), t(says, size=item.size, shoe=body.shoe)


def fit_of(item: ClothingItem, body: Body) -> Fit:
    if item.fit_says == "yes":
        return Fit("yes", t("You said it fits."))
    if item.fit_says == "no":
        return Fit("no", t("You said it doesn't fit right now."))
    size = item.size.upper()
    if not size.strip() or item.category == "accessory":
        return Fit("unknown")
    if _ANY.search(size):
        return Fit("yes", t("It comes in one size."))
    if item.category != "shoes" and _CHILD.search(size):
        return Fit("unknown")
    # Where a label can be read in several ways, the one that fits best counts.
    found = min((_shoes if item.category == "shoes" else _clothes)(item, body), key=lambda reading: reading[0], default=None)
    if found is None:
        return Fit("unknown")
    level, why = found
    return Fit(_LEVELS[level], why if level else t("This size should fit you."))


def is_left_out(verdict: Verdict, body: Body) -> bool:
    return verdict in {"none": (), "sure": ("no",)}.get(body.leave_out, ("no", "maybe"))


def left_out(item: ClothingItem, body: Body) -> bool:
    """Whether to keep an item out of searches and looks for now. It stays in the closet."""
    return is_left_out(fit_of(item, body).verdict, body)
