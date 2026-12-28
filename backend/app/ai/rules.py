"""The stylist that comes with the app. It needs no AI and no network, only the details of each item.

It scores every top and bottom together on color, dressiness and warmth, then adds a layer, shoes
and accessories. The same scores explain a look someone put together by hand.
"""
from __future__ import annotations

import random
import re
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from typing import Any

from ..language import later, t
from ..words import color_word, said_of
from ..models import ClothingItem, utcnow
from ..wardrobe import is_one_piece, wear_order, worn_recently
from .colors import COLOR_HEX, Shade, shade
from .lookbook import SHIFT, Learned, color_family, piece_kinds

Weather = dict[str, Any]

# --- What it knows about colors --------------------------------------------------


def item_shade(item: ClothingItem) -> Shade | None:
    found = shade(item.primary_color)
    # Blue jeans go with everything, unlike a blue shirt.
    if found and not found.neutral and "blue" in found.name and re.search("jean|denim", item.sub_category):
        return Shade(found.name, found.hue, found.light, False, True)
    return found


def _match(a: Shade | None, b: Shade | None) -> tuple[float, str]:
    """How well two colors go together, from 0 to 1, and the kind of match it is."""
    if a is None or b is None:
        return 0.6, "unknown"
    if a.name == b.name:
        return (0.72 if a.neutral else 0.6), "same"
    if a.neutral and b.neutral:
        return (0.55 if {a.name, b.name} == {"black", "navy"} else 0.78), "neutral"
    if a.neutral or b.neutral:
        return 0.88, "anchor"
    apart = abs(a.hue - b.hue)
    apart = min(apart, 360 - apart)
    calm = 0.0 if a.strong and b.strong else 0.15
    if apart < 45:
        return 0.68 + calm, "close"
    if apart > 135:
        return 0.5 + calm, "opposite"
    return 0.25 + calm, "clash"


# --- What it knows about occasions and weather -------------------------------------

_DRESSY = {"athletic": 0.5, "casual": 1.0, "smart-casual": 2.0, "formal": 3.0}
_MOOD_DRESSY = {"work": 2.0, "sharp": 2.4, "date night": 2.0, "relaxed": 1.0, "cozy": 1.0, "outdoors": 0.9, "workout": 0.5}
_NAMES = {
    "work": (later("Work {color}"), later("Office {color}"), later("Workday {color}")),
    "sharp": (later("Sharp {color}"), later("Polished {color}"), later("Dressed-Up {color}")),
    "date night": (later("Evening {color}"), later("Date Night {color}"), later("Night Out {color}")),
    "cozy": (later("Cozy {color}"), later("Comfy {color}"), later("Lazy Day {color}")),
    "outdoors": (later("Outdoor {color}"), later("Trail {color}"), later("Walking {color}")),
    "workout": (later("Gym {color}"), later("Training {color}"), later("Workout {color}")),
    "": (later("Easy {color}"), later("Casual {color}"), later("Weekend {color}"), later("Everyday {color}"), later("Relaxed {color}")),
}

_COLD_ONLY = re.compile("scarf|beanie|glove|mitten|earmuff")
_RAIN_ONLY = re.compile("umbrella")
_OPEN_SHOES = re.compile("sandal|flip|slide|espadrille|mule")
_WET_SHOES = re.compile("boot|rain|wellington|waterproof")
_BARE_LEGS = re.compile(r"\bshorts?\b|mini")


def daytime_celsius(weather: Weather | None, taste: Taste | None = None) -> float | None:
    """What to dress for: closer to the day's high than its low, felt rather than measured."""
    if not weather:
        return None
    degrees = (2 * weather["high"] + weather["low"]) / 3
    degrees += weather.get("feelsLike", 0) - weather.get("temperature", weather.get("feelsLike", 0))
    if weather.get("tempUnit", "F") == "F":
        degrees = (degrees - 32) / 1.8
    return degrees + (taste.shift(degrees) if taste else 0)


def is_wet(weather: Weather | None) -> bool:
    if not weather:
        return False
    return (weather.get("precipitationChance") or 0) >= 50 or weather.get("icon") in ("rain", "snow", "storm")


def _top_warmth(celsius: float) -> float:
    steps = ((27, 1.0), (22, 1.5), (17, 2.2), (12, 3.0), (5, 3.5))
    return next((warmth for above, warmth in steps if celsius >= above), 4.0)


def _layer_warmth(celsius: float) -> float:
    return 3.0 if celsius >= 8 else 4.0 if celsius >= 0 else 5.0


# --- What it knows about this person ------------------------------------------------

FELT_REACH = 10  # degrees Celsius. A cold winter day says nothing about July
FELT_MOST = 9.0

@dataclass
class Taste:
    """What someone likes, from their own words and from what they did with earlier looks."""

    styles: list[str] = field(default_factory=list)
    notes: str = ""
    runs: str = ""  # "cold", "hot" or "", from before the weather was part of the picking
    learned: Learned | None = None  # from the outfits they picked
    liked: list[list[int]] = field(default_factory=list)  # item ids of looks they saved or wore
    rejected: list[list[int]] = field(default_factory=list)
    felt: list[tuple[float, int]] = field(default_factory=list)  # how warm days were, and -1 for too cold or 1 for too warm
    loved: list[list[int]] = field(default_factory=list)  # item ids of what they loved wearing

    def felt_shift(self, celsius: float) -> float:
        """Each day that was too cold or too warm moves days like it by a step. Comfortable days leave things as they are."""
        steps = sum(way * max(0.0, 1 - abs(at - celsius) / FELT_REACH) for at, way in self.felt)
        return max(-FELT_MOST, min(FELT_MOST, SHIFT * steps))

    def shift(self, celsius: float) -> float:
        """How much warmer or colder than usual to dress them at a temperature, in degrees."""
        usual = self.learned.shift(celsius) if self.learned and self.learned.warmth else {"cold": -4.0, "hot": 4.0}.get(self.runs, 0.0)
        return usual + self.felt_shift(celsius)


_NEGATIVE = re.compile(r"\b(no|not|nothing|never|without|avoid|avoiding|hate|dislike|skip|except|don'?t|can'?t|won'?t)\b")
_GARMENTS = frozenset(
    "top tee shirt blouse polo henley sweater sweatshirt hoodie cardigan tank dress jumpsuit romper bottom jean pant trouser "
    "chino slack short skirt legging jogger outerwear jacket coat blazer vest parka shoe sneaker boot sandal heel loafer "
    "flat accessory hat cap beanie scarf glove belt watch bag tie sock suit".split()
)


def _words(text: str) -> set[str]:
    """Lowercase words without their plural s."""
    found = re.findall(r"[a-z]+", text.lower().replace("grey", "gray"))
    return {w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w for w in found}


def _mentions(clause: str, item: ClothingItem) -> bool:
    said = _words(clause)
    colors = {w for w in said if w in COLOR_HEX}
    garments = said & _GARMENTS
    if colors and not colors & _words(item.primary_color):
        return False
    if garments:
        kind = item.sub_category.split()[-1:] or [item.category]
        return bool(garments & (_words(kind[0]) | _words(item.category)))
    return bool(colors)


_COLOR = "|".join(sorted((*COLOR_HEX, "grey"), key=len, reverse=True))
# "No black and blue together" and "never brown with black" are about the two together, not about each of them.
_APART = re.compile(rf"\b(?:no|not|never|avoid|hate|dislike|don'?t (?:wear|like|mix|pair)|without)\b[^.,;!\n]*?\b(?:(?P<a>{_COLOR})\s+with\s+(?P<b>{_COLOR})\b|(?P<c>{_COLOR})\s+(?:and|or|&)\s+(?P<d>{_COLOR})\s+together\b)")


def _plain(text: str) -> str:
    return text.lower().replace("\u2019", "'")


def kept_apart(text: str) -> list[tuple[str, str]]:
    """Pairs of colors they don't want to wear together."""
    found = [m.group("a", "b") if m["a"] else m.group("c", "d") for m in _APART.finditer(_plain(text))]
    return [(a.replace("grey", "gray"), b.replace("grey", "gray")) for a, b in found]


def asked_for(text: str, item: ClothingItem) -> int:
    """1 when the words ask for this item, -1 when they rule it out, 0 otherwise."""
    answer = 0
    text = _APART.sub("", _plain(text))
    for clause in re.split(r"[.,;!\n]|\band\b|\bbut\b|\bor\b", text):
        if _mentions(clause, item):
            if _NEGATIVE.search(clause):
                return -1
            answer = 1
    return answer


# The styles offered in the app, as the clothes that belong to each. Enough to tip the balance, never to overrule the weather.
_STYLE_FORMALITY: dict[str, tuple[str, ...]] = {
    "classic": ("smart-casual", "formal"),
    "dressy": ("formal", "smart-casual"),
    "laid-back": ("casual",),
    "streetwear": ("casual", "athletic"),
    "sporty": ("athletic",),
    "romantic": ("smart-casual",),
}
_STYLE_DRESSY = {"classic": 0.4, "dressy": 0.7}
_STYLE_KINDS: dict[str, re.Pattern[str]] = {
    "classic": re.compile("button|oxford|polo|chino|blazer|loafer|trench|cardigan"),
    "laid-back": re.compile("t-shirt|tee|jean|jogger|sweatshirt|flannel|sneaker"),
    "streetwear": re.compile("hoodie|graphic|cargo|jogger|bomber|sneaker|cap|puffer"),
    "sporty": re.compile("jogger|legging|running|track|sneaker|quarter|workout"),
    "edgy": re.compile("leather|boot|ripped|biker|studded"),
    "romantic": re.compile("skirt|dress(?! (shirt|pants|shoe))|blouse|lace|floral|ruffle|cardigan|satin|pleated"),
}


def _fits(item: ClothingItem, style: str, known: Shade | None) -> float:
    """From 0 to 1: how much an item belongs to a style."""
    fit = 0.5 * (item.formality in _STYLE_FORMALITY.get(style, ()))
    if style in _STYLE_KINDS and _STYLE_KINDS[style].search(item.sub_category.lower()):
        fit += 0.5
    if known:
        if style == "colorful":
            fit = 1.0 if known.strong else 0.0
        elif style == "minimal":
            fit = 1.0 if known.neutral and not item.secondary_colors else 0.5 * known.neutral
        elif style == "edgy" and known.name in ("black", "charcoal"):
            fit += 0.5
    return min(1.0, fit)


def suits_style(item: ClothingItem, styles: Iterable[str]) -> float:
    """From 0 to 1: how much an item is what someone says they like."""
    known = item_shade(item)
    return max((_fits(item, style.lower(), known) for style in styles), default=0.0)


def suits_picks(item: ClothingItem, learned: Learned) -> float:
    """From -1 to 1: how much an item is like the outfits someone picked, or like the ones they passed on."""
    known = item_shade(item)
    # A hoodie is laid-back and streetwear. Liking one of them is enough, so the best fit counts most.
    fits = [_fits(item, name, known) * liked for name, liked in learned.styles.items()]
    style = max(0.0, *fits) + 0.5 * min(0.0, *fits) if fits else 0.0
    kinds = [learned.pieces[kind] for kind in piece_kinds(item.sub_category) if kind in learned.pieces]
    color = learned.colors.get(color_family(item.primary_color, item.sub_category) or "", 0.0)
    return max(-1.0, min(1.0, style + 0.7 * (sum(kinds) / len(kinds) if kinds else 0.0) + 0.5 * color))


# --- Putting looks together ----------------------------------------------------------


@dataclass
class Look:
    items: list[ClothingItem]
    score: float
    name: str = ""
    reasoning: str = ""

    @property
    def ids(self) -> list[int]:
        return [i.id for i in self.items]


class Stylist:
    def __init__(self, weather: Weather | None, mood: str, note: str, taste: Taste, chance: random.Random | None = None) -> None:
        self.weather = weather
        self.mood = mood.strip().lower()
        self.words = f"{note}. {taste.notes}"
        self.taste = taste
        self.celsius = daytime_celsius(weather, taste)
        self.wet = is_wet(weather)
        self.dressy = _MOOD_DRESSY.get(self.mood, 1.2)
        if self.mood != "workout":  # everyone's idea of relaxed or sharp is a little different
            self.dressy += max((_STYLE_DRESSY.get(s.lower(), 0.0) for s in taste.styles), default=0.0)
            if taste.learned:
                self.dressy += 0.6 * taste.learned.dressy
        self.liked = Counter(pair for ids in [*taste.liked, *taste.loved, *taste.loved] for pair in _pairs(ids))
        self.apart = kept_apart(self.words)
        self.rejected = [frozenset(ids) for ids in taste.rejected]
        self.chance = chance or random.Random()
        self.now = utcnow()

    # Scores are roughly -1 to 1 for each concern, weighted by how much people notice it.

    def _alone(self, item: ClothingItem) -> float:
        """How well one item suits the mood and the person today, whatever it is worn with."""
        score = -0.35 * abs(_DRESSY.get(item.formality, 1.0) - self.dressy)
        if self.mood == "workout":
            score += 0.8 if item.formality == "athletic" else -0.8
        if self.mood == "cozy" and item.category in ("top", "outerwear"):
            score += 0.08 * item.warmth_score
        if worn_recently(item, self.now):
            score -= 0.45
        elif item.wear_count == 0:
            score += 0.06
        if self.taste.learned:
            score += 0.25 * suits_picks(item, self.taste.learned)
        return score + 0.22 * suits_style(item, self.taste.styles) + 0.9 * asked_for(self.words, item)

    def _warmth(self, item: ClothingItem, extra: float = 0.0) -> float:
        if self.celsius is None:
            return 0.0
        if item.category == "top":
            wanted = _top_warmth(self.celsius) - (0.5 if self.needs_layer else 0)
            return -0.28 * abs(item.warmth_score - wanted)
        if item.category == "bottom":
            bare = bool(_BARE_LEGS.search(item.sub_category.lower()))
            if bare:
                return 0.3 if self.celsius >= 25 else -0.12 * max(0.0, 21 - self.celsius)
            return -0.12 * max(0.0, item.warmth_score - (2 if self.celsius >= 24 else 5))
        if item.category == "outerwear":
            return -0.3 * abs(item.warmth_score - min(5.0, _layer_warmth(self.celsius) + extra))
        return 0.0

    @property
    def needs_layer(self) -> bool:
        return self.celsius is not None and (self.celsius < 14 or (self.wet and self.celsius < 21))

    def _shoes(self, item: ClothingItem) -> float:
        name = item.sub_category.lower()
        score = self._alone(item)
        if self.wet:
            score += 0.35 if _WET_SHOES.search(name) else -0.5 if _OPEN_SHOES.search(name) else 0
        if self.celsius is not None and self.celsius >= 20:
            score -= 0.15 * max(0, item.warmth_score - 2)
        if self.celsius is not None and _OPEN_SHOES.search(name):
            score += 0.2 if self.celsius >= 25 else -1.0 if self.celsius < 17 else 0
        return score

    def _suits(self, item: ClothingItem) -> bool:
        """Whether an accessory has any business in the look today."""
        name = item.sub_category.lower()
        if _COLD_ONLY.search(name):
            return self.celsius is not None and self.celsius < 8
        if _RAIN_ONLY.search(name):
            return self.wet
        if "sunglasses" in name:
            return bool(self.weather) and self.weather.get("icon") in ("sun", "cloud-sun")  # type: ignore[union-attr]
        if re.search(r"\btie\b|cufflink", name):
            return self.dressy >= 2.3
        return self.mood != "workout" or item.formality == "athletic"

    def _together(self, a: ClothingItem, b: ClothingItem) -> float:
        unwanted = any((_is_color(a, one) and _is_color(b, two)) or (_is_color(a, two) and _is_color(b, one)) for one, two in self.apart)
        return go_together(a, b) - (1.0 if unwanted else 0.0)

    def suits_day(self, item: ClothingItem) -> bool:
        """Whether an item has any business in an outfit that day: right for the weather, and not something they rule out."""
        if asked_for(self.words, item) < 0:
            return False
        if self.celsius is None:  # then the time of year has to do
            return not item.season or _SEASONS[self.now.month % 12 // 3] in item.season
        if item.category == "outerwear" and not self.needs_layer:
            return False
        if item.category == "shoes":
            open_shoes = bool(_OPEN_SHOES.search(item.sub_category.lower()))
            return not (open_shoes and (self.wet or self.celsius < 17)) and not (item.warmth_score >= 4 and self.celsius >= 20)
        return self._warmth(item) > -0.45

    def _cores(self, by: dict[str, list[ClothingItem]]) -> list[tuple[float, list[ClothingItem]]]:
        """Every way to cover top and bottom, scored."""
        tops = [i for i in by["top"] if not is_one_piece(i)]
        dresses = [i for i in by["top"] if is_one_piece(i)]
        alone = {i.id: self._alone(i) + self._warmth(i) for i in [*by["top"], *by["bottom"]]}
        cores = []
        for top in tops:
            for bottom in by["bottom"]:
                pair = [top, bottom]
                score = alone[top.id] + alone[bottom.id] + self._together(top, bottom)
                score += 0.12 * min(2, self.liked[_pair(top, bottom)])
                if any({top.id, bottom.id} <= ids for ids in self.rejected):
                    score -= 1.5
                cores.append((score, pair))
        for dress in dresses:
            score = 2 * alone[dress.id] + 0.8
            if any(dress.id in ids for ids in self.rejected):
                score -= 0.6
            cores.append((score, [dress]))
        return cores

    def _finish(self, core: list[ClothingItem], by: dict[str, list[ClothingItem]], fixed: set[int], used: Counter[int], light: bool) -> tuple[float, list[ClothingItem]]:
        """Adds the layer, shoes and accessories that go best with a top and bottom."""
        items, extra = list(core), 0.0

        def best(options: Iterable[ClothingItem], score: Any) -> ClothingItem | None:
            ranked = [
                (score(o) + sum(self._together(o, i) for i in core) / len(core) + self._reuse(used[o.id], light) + self.chance.uniform(0, 0.12), o.id, o)
                for o in options
            ]
            return max(ranked)[2] if ranked else None

        if self.needs_layer or any(i.id in fixed for i in by["outerwear"]):
            thin = 0.0
            if self.celsius is not None:  # a coat makes up for a t-shirt
                thin = max(0.0, _top_warmth(self.celsius) - max(i.warmth_score for i in core if i.category == "top"))
            layer = best(by["outerwear"], lambda i: self._alone(i) + self._warmth(i, 0.6 * thin))
            if layer:
                items.append(layer)
        shoes = best(by["shoes"], self._shoes)
        if shoes:
            items.append(shoes)
        accessories = [i for i in by["accessory"] if i.id in fixed] or [i for i in by["accessory"] if self._suits(i)]
        chosen = [i for i in accessories if i.id in fixed]
        if not chosen and accessories:
            first = best(accessories, self._alone)
            if first:
                chosen = [first]
        items += chosen[:3]
        for ids in self.rejected:
            if ids == frozenset(i.id for i in items):
                extra -= 1
        return extra, items

    @staticmethod
    def _reuse(times: int, light: bool) -> float:
        """Different pieces keep a week interesting. Packing light, the same shoes and layers are the point."""
        if times == 0:
            return 0.0
        return 0.5 if light else -0.12 * times

    def looks(self, items: Sequence[ClothingItem], count: int, locked: Sequence[ClothingItem] = (), used: Counter[int] | None = None, light: bool = False) -> list[Look]:
        """The best looks that differ from each other. `used` counts what earlier days already take."""
        fixed = {i.id for i in locked}
        by: dict[str, list[ClothingItem]] = {c: [i for i in items if i.category == c] for c in ("top", "bottom", "outerwear", "shoes", "accessory")}
        for category, options in by.items():
            held = [i for i in options if i.id in fixed]
            if held and category != "accessory":
                by[category] = held
        if any(i.id in fixed for i in by["bottom"]):  # a dress would leave no room for them
            by["top"] = [i for i in by["top"] if not is_one_piece(i)] or by["top"]
        used = Counter() if used is None else used
        cores = [(score + self.chance.uniform(0, 0.25), core) for score, core in self._cores(by)]
        looks: list[Look] = []
        seen: set[frozenset[int]] = set()
        while cores and len(looks) < count:
            best = max(range(len(cores)), key=lambda n: cores[n][0] - self._repeats(cores[n][1], used, light))
            score, core = cores.pop(best)
            extra, finished = self._finish(core, by, fixed, used, light)
            ids = frozenset(i.id for i in finished)
            if ids in seen:
                continue
            seen.add(ids)
            look = Look(wear_order(finished), score + extra)
            used.update(look.ids)
            looks.append(look)
        self.describe(looks)
        return looks

    @staticmethod
    def _repeats(core: Sequence[ClothingItem], used: Counter[int], light: bool) -> float:
        penalty = 0.0
        for item in core:
            times = used[item.id]
            if item.category == "top":
                penalty += (0.7 if not light else 0.35 if times < 2 else 1.5) * times
            elif light:
                penalty += -0.45 if 0 < times < 4 else 0.6 * (times >= 4)
            else:
                penalty += 0.35 * times
        return penalty

    # --- In words ---

    def describe(self, looks: Sequence[Look]) -> None:
        """Gives each its name and a few sentences on why it works."""
        called = list(_NAMES.get(self.mood, _NAMES[""]))
        self.chance.shuffle(called)
        start = self.chance.randrange(3)
        for n, look in enumerate(looks):
            core = [i for i in look.items if i.category in ("top", "bottom")]
            accent = next((i for i in core if (s := item_shade(i)) and not s.neutral), core[0])
            color = accent.primary_color or accent.sub_category or "outfit"
            # English names are in title case, and other languages start with the color.
            look.name = t(called[n % len(called)], color=color.title(), Color=_start(color_word(color)))[:120]
            lines = (self.weather_line(look.items, start + n), color_line(look.items, start + n), self._rested(look.items))
            look.reasoning = " ".join(line for line in lines if line)

    def weather_line(self, items: Sequence[ClothingItem], turn: int = 0) -> str:
        """What the weather has to do with it. `turn` picks the wording, so looks side by side don't echo."""
        if self.weather is None or self.celsius is None:
            return ""
        high = f"{self.weather['high']}°"
        layer = next((i for i in items if i.category == "outerwear"), None)
        warmest = max((i.warmth_score for i in items if i.category in ("top", "outerwear")), default=3)
        shoes = next((i for i in items if i.category == "shoes"), None)
        if self.wet and shoes and _WET_SHOES.search(shoes.sub_category.lower()):
            return t("It looks wet out, and the {shoes} can handle it.", **said_of("shoes", _noun(shoes)))
        if self.wet and layer:
            return _say(turn, t("It looks wet out, so bring the {layer}.", **said_of("layer", _noun(layer))), t("Take the {layer} in case it rains or snows.", **said_of("layer", _noun(layer))), t("There's a good chance of rain or snow, so wear the {layer}.", **said_of("layer", _noun(layer))))
        if self.needs_layer and layer:
            return _say(turn, t("The high is only {high}, so you'll want the {layer}.", high=high, **said_of("layer", _noun(layer))), t("It only gets up to {high}, so wear the {layer} on top.", high=high, **said_of("layer", _noun(layer))), t("The {layer} will keep you warm, with a high of {high}.", **said_of("layer", _noun(layer)), high=high))
        if self.needs_layer and warmest < 4:
            return t("It only gets up to {high}, so add something warm on top.", high=high)
        if self.celsius >= 24 and warmest > 2:
            return t("This may be too warm for {high} unless you'll be indoors.", high=high)
        if self.celsius >= 24:
            return _say(turn, t("This is light enough for a high of {high}.", high=high), t("It'll get up to {high}, and this should keep you cool.", high=high), t("This is a good one for a {high} day.", high=high))
        if self.celsius < 14:
            return t("This is warm enough for a high of {high}.", high=high)
        return _say(turn, t("This should be comfortable with a high of {high}.", high=high), t("This is about right for a {high} day.", high=high), t("It'll get up to {high}, so you shouldn't need anything warmer.", high=high))

    def _rested(self, items: Sequence[ClothingItem]) -> str:
        rested = [i for i in items if i.last_worn_at is not None and (self.now - i.last_worn_at).days >= 21]
        if rested:
            item = min(rested, key=lambda i: i.last_worn_at)  # type: ignore[arg-type, return-value]
            return t("You haven't worn the {item} in {weeks} weeks.", **said_of("item", _noun(item)), weeks=(self.now - item.last_worn_at).days // 7)  # type: ignore[operator]
        return ""


_SEASONS = ("winter", "spring", "summer", "fall")


def _is_color(item: ClothingItem, color: str) -> bool:
    found = item_shade(item)
    return color == item.primary_color.lower().replace("grey", "gray") or bool(found and found.name == color)


def go_together(a: ClothingItem, b: ClothingItem) -> float:
    """How well two items go together, from about 0 to 0.9, by color and by how dressed up they are."""
    color, _ = _match(item_shade(a), item_shade(b))
    gap = abs(_DRESSY.get(a.formality, 1.0) - _DRESSY.get(b.formality, 1.0))
    return color - 0.3 * max(0.0, gap - 0.5)


def bare_legs(item: ClothingItem) -> bool:
    return item.category == "bottom" and bool(_BARE_LEGS.search(item.sub_category.lower()))


def _pair(a: ClothingItem, b: ClothingItem) -> tuple[int, int]:
    return (min(a.id, b.id), max(a.id, b.id))


def _pairs(ids: Sequence[int]) -> list[tuple[int, int]]:
    return [(min(a, b), max(a, b)) for n, a in enumerate(ids) for b in ids[n + 1 :]]


def _noun(item: ClothingItem) -> str:
    return item.sub_category.lower() or {"outerwear": "jacket", "accessory": "accessory"}.get(item.category, item.category)


def _start(text: str) -> str:
    return text[:1].upper() + text[1:]


def _say(turn: int, *wordings: str) -> str:
    return wordings[turn % len(wordings)]


def color_line(items: Sequence[ClothingItem], turn: int = 0) -> str:
    """What the colors of a look do together."""
    core = [i for i in items if i.category in ("top", "bottom")] or list(items)
    if not core:
        return ""
    if len(core) == 1:
        name = color_word(core[0].primary_color)
        found = item_shade(core[0])
        if not name:
            return ""
        return t("{Name} goes with almost anything.", Name=_start(name)) if found and found.neutral else t("The {name} stands out on its own.", name=name)
    a, b = core[0], core[1]
    first, second = item_shade(a), item_shade(b)
    kind = _match(first, second)[1]
    one, two = color_word(a.primary_color.lower()), color_word(b.primary_color.lower())
    One = _start(one)
    if kind == "unknown" or not first or not second:
        return ""
    if kind == "same":
        return t("Wearing {one} on top and bottom looks put together.", one=one)
    if kind == "neutral":
        if abs(first.light - second.light) > 0.35:
            return _say(turn, t("{One} and {two} always look good together.", One=One, two=two), t("You get a nice contrast with {one} and {two}.", one=one, two=two), t("You can't go wrong with {one} and {two}.", one=one, two=two))
        return _say(turn, t("{One} and {two} are both easy to wear.", One=One, two=two), t("{One} goes well with {two}.", One=One, two=two), t("{One} and {two} are a simple match.", One=One, two=two))
    if kind == "anchor":
        loud, quiet = (two, one) if first.neutral else (one, two)
        return _say(turn, t("The {quiet} keeps it simple, so the {loud} stands out.", quiet=quiet, loud=loud), t("The {loud} adds some color to the {quiet}.", loud=loud, quiet=quiet), t("The {loud} and {quiet} go well together.", loud=loud, quiet=quiet))
    if kind == "close":
        return t("{One} and {two} are similar colors, so they go well together.", One=One, two=two)
    if kind == "opposite":
        return t("{One} and {two} are nearly opposite colors, so they both stand out.", One=One, two=two)
    return t("{One} and {two} can be hard to wear together. Try swapping one for a neutral color.", One=One, two=two)


# --- A second opinion on someone's own look --------------------------------------------


def review(items: Sequence[ClothingItem], weather: Weather | None, taste: Taste) -> dict[str, Any]:
    """Whether a look made by hand works, and why, in a line or two."""
    stylist = Stylist(weather, "", "", taste, random.Random(0))
    categories = {i.category for i in items}
    dressed = any(is_one_piece(i) for i in items) or {"top", "bottom"} <= categories
    if not dressed:
        missing = t("Add a bottom to finish the outfit.") if "top" in categories else t("Add a top to finish the outfit.") if "bottom" in categories else t("Add a top and a bottom to finish the outfit.")
        return {"verdict": "unfinished", "lines": [missing]}
    core = [i for i in items if i.category in ("top", "bottom")]
    color = min((_match(item_shade(a), item_shade(b))[0] for n, a in enumerate(core) for b in core[n + 1 :]), default=0.8)
    lines = [line for line in (color_line(items),) if line]
    levels = [_DRESSY.get(i.formality, 1.0) for i in items if i.category != "accessory"]
    gap = max(levels) - min(levels)
    if gap >= 1.5:
        dressiest = max((i for i in items if i.category != "accessory"), key=lambda i: _DRESSY.get(i.formality, 1.0))
        plainest = min((i for i in items if i.category != "accessory"), key=lambda i: _DRESSY.get(i.formality, 1.0))
        lines.append(t("The {dressiest} is a lot dressier than the {plainest}.", **said_of("dressiest", _noun(dressiest)), **said_of("plainest", _noun(plainest))))
    weather_line = stylist.weather_line(items)
    if weather_line:
        lines.append(weather_line)
    cold = stylist.needs_layer and "outerwear" not in categories and max(i.warmth_score for i in core) < 4
    warm = stylist.celsius is not None and stylist.celsius >= 24 and max(i.warmth_score for i in items if i.category in ("top", "outerwear")) > 2
    trouble = (color < 0.45) + (gap >= 1.5) + cold + warm
    return {"verdict": "great" if trouble == 0 and color >= 0.7 else "good" if trouble == 0 else "mixed", "lines": lines[:3]}
