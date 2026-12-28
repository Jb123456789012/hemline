"""Learns what someone likes from outfits they pick, so nobody has to put their own style into words.

Each round shows two pictures. A pick says that one look was liked better, for everything about it: its style, how
dressed up it is, its colors and its pieces. Many picks together show which of those mattered. The last few rounds do
the same for warmth, at three temperatures, because feeling cold depends on the day.

The pictures are in frontend/public/looks, one for each id. Clothes that both women and men wear have a picture of each,
because the cut and the figure give away whom a picture is for.
"""
from __future__ import annotations

import random
import re
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field, replace
from functools import cache
from typing import Literal

import numpy as np

from ..language import later, t
from ..words import garment, listed
from .colors import shade

Who = Literal["women", "men", "mix", ""]
Answer = Literal["a", "b", "both", "neither"]

ROUNDS = 10  # enough to tell styles apart, and few enough to finish
PIECES = {  # what people call them, and how to find them in a closet
    "dresses": r"\bdress(es)?\b(?! (shirt|pants|shoe))|gown|jumpsuit|romper",
    "skirts": r"skirt|skort",
    "shorts": r"\bshorts?\b(?! sleeve)",
    "jeans": r"\bjeans?\b",
    "chinos": r"chino|khakis|corduroy",
    "tailored pants": r"dress pants|trouser|slacks",
    "cargo pants": r"cargo",
    "joggers": r"jogger|track pants|sweatpants",
    "leggings": r"legging",
    "tees": r"t-shirt|\btee\b",
    "tank tops": r"tank",
    "shirts": r"button|oxford|flannel|dress shirt|linen shirt",
    "blouses": r"blouse",
    "sweaters": r"sweater|turtleneck|cardigan|pullover|knit",
    "hoodies": r"hoodie|sweatshirt",
    "blazers": r"blazer|suit jacket|sport coat",
    "leather jackets": r"leather jacket|biker|moto jacket",
    "sneakers": r"sneaker|trainers|running shoe",
    "boots": r"\bboots?\b",
    "heels": r"heel|pump|stiletto",
    "sandals": r"sandal|slides|flip",
    "loafers": r"loafer|moccasin",
    "flats": r"\bflats?\b",
}
_PIECES = {name: re.compile(pattern) for name, pattern in PIECES.items()}
_FAMILIES = {
    "black": "black", "charcoal": "gray", "gray": "gray", "silver": "gray", "white": "white", "cream": "white", "ivory": "white",
    "navy": "navy", "indigo": "blue", "blue": "blue", "light blue": "blue", "denim": "blue",
    "brown": "tan", "tan": "tan", "camel": "tan", "beige": "tan", "khaki": "tan", "gold": "yellow", "mustard": "yellow", "yellow": "yellow",
    "orange": "orange", "rust": "orange", "coral": "orange", "red": "red", "burgundy": "burgundy", "maroon": "burgundy", "pink": "pink",
    "purple": "purple", "lavender": "purple", "green": "green", "olive": "olive", "sage": "green", "mint": "green", "teal": "teal", "turquoise": "teal",
}
_DRESSY = {
    3: r"blazer|dress pants|dress shoe|heel",
    2: r"button|polo|chino|loafer|flats|blouse|coat|\bdress\b|skirt|cardigan|belt|\bbag\b",
    0: r"workout|quarter-zip|running|track|legging|windbreaker",
}
_DRESSY_LEVELS = {level: re.compile(pattern) for level, pattern in _DRESSY.items()}


def piece_kinds(name: str) -> list[str]:
    name = name.lower()
    return [kind for kind, pattern in _PIECES.items() if pattern.search(name)]


def color_family(color: str, name: str = "") -> str | None:
    """The group a color belongs to. Blue jeans say nothing about liking blue."""
    if re.search("jean|denim", name.lower()):
        return None
    found = shade(color)
    return _FAMILIES.get(found.name) if found else None


def _dressy(name: str) -> int:
    return next((level for level, pattern in _DRESSY_LEVELS.items() if pattern.search(name)), 1)


@dataclass(frozen=True)
class Page:
    """An outfit with a picture. `who` is whose clothes it shows."""

    id: str
    who: str
    styles: dict[str, float]
    pieces: tuple[tuple[str, str], ...]  # color and name, the most visible first

    @property
    def alt(self) -> str:
        text = listed([garment(name, color) for color, name in self.pieces])
        return text[0].upper() + text[1:]


def _page(key: str, who: str, styles: str, pieces: str) -> Page:
    weights = dict(part.rsplit(" ", 1) for part in styles.split(", ") if part)
    split = [part.split("|") for part in pieces.split(", ")]
    return Page(key, who, {name: float(weight) for name, weight in weights.items()}, tuple((color, name) for color, name in split))


_PAGES: dict[str, Page] = {
    page.id: page
    for page in (
        _page("s01", "women", "laid-back 1, streetwear .3", "gray|hoodie, blue|jeans, white|sneakers"),
        _page("s02", "men", "minimal 1, laid-back .4", "white|t-shirt, black|jeans, white|sneakers"),
        _page("s03", "men", "sporty 1", "navy|quarter-zip, black|joggers, white|running shoes"),
        _page("s04", "men", "classic 1", "navy|sweater, beige|chinos, brown|loafers"),
        _page("s05", "men", "edgy 1", "black|leather jacket, charcoal|t-shirt, black|jeans, black|boots"),
        _page("s06", "men", "streetwear 1", "black|hoodie, beige|cargo pants, white|sneakers"),
        _page("s07", "women", "colorful 1, laid-back .4", "yellow|sweater, light blue|jeans, red|sneakers"),
        _page("s08", "women", "minimal .8, classic .6, dressy .3", "camel|wool coat, cream|turtleneck, black|dress pants, black|boots"),
        _page("s09", "men", "laid-back 1", "red|flannel shirt, white|t-shirt, blue|jeans, brown|boots"),
        _page("s10", "men", "streetwear .6, sporty .6, colorful .7", "teal|windbreaker, black|joggers, white|sneakers"),
        _page("m01", "men", "classic 1", "light blue|button-up shirt, navy|chinos, brown|loafers, brown|belt"),
        _page("m02", "men", "classic .7, dressy .8", "navy|blazer, white|dress shirt, gray|dress pants, brown|dress shoes"),
        _page("m03", "men", "dressy 1", "charcoal|blazer, white|dress shirt, burgundy|tie, charcoal|dress pants, black|dress shoes"),
        _page("m04", "men", "minimal 1", "black|t-shirt, gray|dress pants, white|sneakers"),
        _page("m05", "men", "laid-back .9", "olive|henley, blue|jeans, tan|boots"),
        _page("m06", "men", "laid-back .7, classic .3", "white|linen shirt, beige|shorts, tan|sandals"),
        _page("m07", "men", "sporty 1", "gray|workout top, black|workout shorts, blue|running shoes"),
        _page("m08", "men", "sporty .8, streetwear .5", "black|track jacket, black|track pants, white|sneakers"),
        _page("m09", "men", "streetwear 1", "cream|hoodie, blue|jeans, black|sneakers"),
        _page("m10", "men", "streetwear .8, edgy .4", "burgundy|sweatshirt, black|cargo pants, black|boots"),
        _page("m11", "men", "edgy 1", "black|denim jacket, white|t-shirt, black|ripped jeans, black|boots"),
        _page("m12", "men", "dressy .8, edgy .5", "burgundy|blazer, black|dress shirt, black|dress pants, black|boots"),
        _page("m13", "men", "colorful 1, laid-back .4", "teal|patterned button-up shirt, white|chinos, white|sneakers"),
        _page("m14", "men", "colorful .7, classic .4", "green|polo, navy|shorts, white|sneakers"),
        _page("m15", "men", "classic 1", "green|sweater, brown|corduroy chinos, brown|boots"),
        _page("m16", "men", "minimal 1, classic .2", "navy|overshirt, white|t-shirt, navy|chinos, white|sneakers"),
        _page("m17", "men", "dressy .5, minimal .7", "gray|blazer, black|t-shirt, black|dress pants, white|sneakers"),
        _page("m18", "men", "laid-back .9, classic .2", "blue|denim jacket, gray|t-shirt, khaki|chinos, brown|boots"),
        _page("w01", "women", "classic 1", "beige|trench coat, navy|striped top, blue|jeans, black|flats"),
        _page("w02", "women", "classic .8, dressy .5", "black|blazer, white|blouse, gray|dress pants, black|loafers"),
        _page("w03", "women", "dressy 1, colorful .5", "green|satin dress, gold|heels, gold|bag"),
        _page("w04", "women", "dressy 1, minimal .4", "black|dress, black|heels, black|bag"),
        _page("w05", "women", "romantic 1", "cream|lace blouse, pink|pleated skirt, beige|flats"),
        _page("w06", "women", "romantic 1, colorful .3", "pink|floral dress, tan|sandals, tan|bag"),
        _page("w07", "women", "romantic .6, laid-back .4", "lavender|cardigan, cream|satin skirt, white|sneakers"),
        _page("w08", "women", "laid-back 1", "cream|chunky sweater, light blue|jeans, white|sneakers"),
        _page("w09", "women", "laid-back .9", "white|tank top, blue|denim shorts, tan|sandals, tan|bag"),
        _page("w10", "women", "laid-back .4, romantic .7", "white|t-shirt, rust|maxi skirt, brown|boots"),
        _page("w11", "women", "minimal 1, classic .3", "black|turtleneck, cream|wide-leg trousers, black|boots"),
        _page("w12", "women", "minimal .9", "beige|knitted dress, brown|boots"),
        _page("w13", "women", "sporty 1", "sage|workout top, black|leggings, white|running shoes"),
        _page("w14", "women", "sporty .8, streetwear .4", "gray|hoodie, black|leggings, white|sneakers"),
        _page("w15", "women", "streetwear 1", "black|bomber jacket, white|t-shirt, olive|cargo pants, white|sneakers"),
        _page("w16", "women", "edgy 1", "black|leather jacket, black|slip dress, black|boots"),
        _page("w17", "women", "edgy .9", "black|turtleneck, red|plaid skirt, black|boots"),
        _page("w18", "women", "colorful 1, dressy .4", "pink|blazer, white|t-shirt, blue|wide-leg trousers, yellow|heels"),
        _page("w19", "women", "colorful .9, romantic .4", "yellow|dress, blue|sandals, red|bag"),
    )
}


_LETTER = {"men": "m", "women": "w"}


def _for_both(page: Page) -> dict[str, Page]:
    """The same clothes for women and for men. The second picture has the name of the first with a letter behind it."""
    other = "men" if page.who == "women" else "women"
    return {page.who: page, other: replace(page, id=page.id + _LETTER[other], who=other)}


_BOTH = {key: _for_both(page) for key, page in _PAGES.items() if key.startswith("s")}
LOOKBOOK: dict[str, Page] = _PAGES | {page.id: page for pages in _BOTH.values() for page in pages.values()}


def _same_clothes(key: str) -> str:
    """One name for both pictures of an outfit."""
    return key if key in _PAGES else key[:-1]


def shown_to(who: Who, key: str) -> Page:
    """An outfit as this person should see it. Before 1.14 everyone got the same picture of some of them."""
    return _BOTH.get(_same_clothes(key), {}).get(who, LOOKBOOK[key])


@dataclass(frozen=True)
class Weather:
    name: str
    celsius: int
    lighter: dict[str, Page]
    warmer: dict[str, Page]

    @property
    def lighter_ids(self) -> set[str]:
        return {page.id for page in self.lighter.values()}

    @property
    def warmer_ids(self) -> set[str]:
        return {page.id for page in self.warmer.values()}


def _weather(name: str, celsius: int, lighter: Page, warmer: Page) -> Weather:
    return Weather(name, celsius, _for_both(lighter), _for_both(warmer))


WEATHER = (
    _weather(later("cold"), 1, _page("t1a", "men", "", "beige|vest, navy|sweater, blue|jeans, brown|boots"), _page("t1b", "women", "", "navy|puffer coat, cream|scarf, blue|jeans, brown|winter boots")),
    _weather(later("mild"), 12, _page("t2a", "men", "", "white|long-sleeve t-shirt, blue|jeans, white|sneakers"), _page("t2b", "women", "", "olive|quilted jacket, cream|sweater, blue|jeans, brown|boots")),
    _weather(later("warm"), 21, _page("t3a", "men", "", "white|t-shirt, beige|shorts, tan|sandals"), _page("t3b", "men", "", "light blue|button-up shirt, blue|jeans, white|sneakers")),
)
_WEATHER_PAGES = {key: weather for weather in WEATHER for key in weather.lighter_ids | weather.warmer_ids}
_DRESSES_UP = {"dressy": 0.5, "classic": 0.25, "romantic": 0.25, "laid-back": -0.25, "sporty": -0.25}
SHIFT = 3.0  # how many degrees Celsius warmer or colder someone's day is than the average person's
STYLES = tuple(map(later, ("classic", "minimal", "laid-back", "streetwear", "sporty", "dressy", "colorful", "edgy", "romantic")))


@dataclass(frozen=True)
class Pick:
    a: str
    b: str
    choice: Answer


# --- What a look is made of, in numbers ---------------------------------------------

_COLORS = sorted(set(_FAMILIES.values()))
_NAMES = [*(f"style:{s}" for s in STYLES), "dressy", *(f"color:{c}" for c in _COLORS), *(f"piece:{p}" for p in PIECES)]
_AT = {name: n for n, name in enumerate(_NAMES)}
# How far each can move. A single yellow sweater shouldn't decide much, while styles are what the pictures are about.
_ROOM = np.array([1.0 if n.startswith("style") else 0.8 if n == "dressy" else 0.25 if n.startswith("color") else 0.35 for n in _NAMES])
_SMALL = re.compile("belt|bag|scarf|tie")


@cache
def _numbers(key: str) -> np.ndarray:
    page, row = LOOKBOOK[key], np.zeros(len(_NAMES))
    for style, weight in page.styles.items():
        row[_AT[f"style:{style}"]] = weight
    clothes = [(color, name) for color, name in page.pieces if not _SMALL.search(name)]
    row[_AT["dressy"]] = sum(_dressy(name) for _, name in clothes) / len(clothes) / 1.5 - 1
    for color, name in clothes:
        if (family := color_family(color, name)) and not re.search("sneaker|shoe|boot|heel|sandal|loafer|flats", name):
            row[_AT[f"color:{family}"]] = 1
        for kind in piece_kinds(name):
            row[_AT[f"piece:{kind}"]] = 1
    return row


def _pool(who: Who) -> list[str]:
    return [page.id for page in LOOKBOOK.values() if who in ("mix", "", page.who)]


def _looks_only(picks: Iterable[Pick]) -> list[Pick]:
    return [p for p in picks if p.a in LOOKBOOK and p.b in LOOKBOOK]


def _fit(picks: Sequence[Pick]) -> np.ndarray:
    """How much each part of a look counts for this person. More picks move it further from "no idea"."""
    known = _looks_only(picks)
    if not known:
        return np.zeros(len(_NAMES))
    average = np.mean([_numbers(key) for key in _PAGES], axis=0)
    rows, weights = [], []
    for pick in known:
        a, b = _numbers(pick.a), _numbers(pick.b)
        if pick.choice in ("a", "b"):
            rows.append(a - b if pick.choice == "a" else b - a)
            weights.append(1.0)
        else:  # both are better, or worse, than the average look
            sign = 1 if pick.choice == "both" else -1
            rows += [sign * (a - average), sign * (b - average)]
            weights += [0.5, 0.5]
    x, w = np.array(rows) * _ROOM, np.array(weights)
    found = np.zeros(len(_NAMES))
    for _ in range(12):  # Newton's method, which settles within a few steps
        p = 1 / (1 + np.exp(-(x @ found)))
        slope = x.T @ (w * (1 - p)) - 0.5 * found
        curve = (x.T * (w * p * (1 - p))) @ x + 0.5 * np.eye(len(_NAMES))
        found = found + np.linalg.solve(curve, slope)
    return found * _ROOM


# --- What to show next ----------------------------------------------------------------


@dataclass(frozen=True)
class Round:
    a: Page
    b: Page
    celsius: int | None = None


def next_round(who: Who, picks: Sequence[Pick], rounds: int = ROUNDS, seed: int = 0) -> Round | None:
    """The two looks whose comparison says the most, or None once there is nothing left to ask."""
    chance = random.Random(f"{seed}:{len(picks)}")
    known = _looks_only(picks)
    if len(known) < rounds:
        pair = _next_pair(who, known, rounds, chance)
        if pair:
            return pair
    asked = {_WEATHER_PAGES[p.a].name for p in picks if p.a in _WEATHER_PAGES}
    for weather in WEATHER:
        if weather.name not in asked:
            whose = who if who in _LETTER else chance.choice(sorted(_LETTER))
            sides = [weather.lighter[whose], weather.warmer[whose]]
            chance.shuffle(sides)
            return Round(sides[0], sides[1], weather.celsius)
    return None


def has_more(who: Who, picks: Sequence[Pick]) -> bool:
    return _next_pair(who, _looks_only(picks), ROUNDS, random.Random(0)) is not None


def _next_pair(who: Who, picks: Sequence[Pick], rounds: int, chance: random.Random) -> Round | None:
    seen = Counter(key for p in picks for key in (p.a, p.b))
    worn = {_same_clothes(key) for key in seen}
    left = [key for key in _pool(who) if _same_clothes(key) not in worn]
    if len(left) < 2:
        return None
    numbers = np.array([_numbers(key) for key in left])
    styles = numbers[:, : len(STYLES)]
    liking = numbers @ _fit(picks)
    shown = sum((_numbers(key)[: len(STYLES)] * times for key, times in seen.items()), np.zeros(len(STYLES)))
    length = np.linalg.norm(styles, axis=1)
    apart = 1 - (styles @ styles.T) / np.outer(length, length)
    p = 1 / (1 + np.exp(-1.5 * (liking[:, None] - liking[None, :])))
    unsure = 4 * p * (1 - p)
    new = styles @ (1 / (1 + shown)) / styles.sum(axis=1)  # styles that haven't been shown much
    # First a bit of everything, then more and more of what they seem to like, to tell those apart.
    late = min(1.0, len(picks) / max(1, rounds))
    value = apart * unsure + 0.6 * (1 - 0.5 * late) * (new[:, None] + new[None, :]) + 0.35 * late * (liking[:, None] + liking[None, :])
    value += np.array([[chance.uniform(0, 0.2) for _ in left] for _ in left])
    value[np.tril_indices(len(left))] = -np.inf
    value[apart < 0.25] = -np.inf  # two of the same say nothing about style
    best = np.unravel_index(int(np.argmax(value)), value.shape)
    if value[best] == -np.inf:
        return None
    pair = [LOOKBOOK[left[int(n)]] for n in best]
    chance.shuffle(pair)
    return Round(pair[0], pair[1])


# --- What it says about them ------------------------------------------------------------


@dataclass(frozen=True)
class Learned:
    """What the picks say. Everything is a lean, so it tips the balance and rules nothing out."""

    styles: dict[str, float] = field(default_factory=dict)  # -1 to 1
    dressy: float = 0.0  # -1 to 1
    colors: dict[str, float] = field(default_factory=dict)
    pieces: dict[str, float] = field(default_factory=dict)
    often: tuple[str, ...] = ()
    rarely: tuple[str, ...] = ()
    liked_colors: tuple[str, ...] = ()
    favorites: tuple[str, ...] = ()
    leans: tuple[tuple[str, float], ...] = ()  # the styles that stand out, with their share
    warmth: tuple[tuple[int, float], ...] = ()  # at each temperature, by how many degrees their day differs

    def shift(self, celsius: float) -> float:
        """How much warmer or colder than usual to dress at a temperature, in degrees."""
        if not self.warmth:
            return 0.0
        at, by = zip(*sorted(self.warmth), strict=True)
        return float(np.interp(celsius, at, by))

    def line(self) -> str:
        """Their style in a few words."""
        if not self.leans:
            return t("A bit of everything") if self.favorites else ""
        names = [t(name) for name, _ in self.leans]
        if len(names) == 1 or self.leans[0][1] >= 0.62:
            if len(names) == 1:
                return t("Mostly {style}", style=names[0])
            return t("Mostly {style}, with some {others}", style=names[0], others=listed(names[1:]))
        return t("A mix of {styles}", styles=listed(names))

    def warmth_line(self) -> str:
        """Such as "dress warmly on cold days and dress lightly on warm days"."""
        said = {weather.name: by for weather in WEATHER for celsius, by in self.warmth if celsius == weather.celsius and by}
        warmer = [t(name) for name, by in said.items() if by < 0]
        lighter = [t(name) for name, by in said.items() if by > 0]
        parts = []
        for names, some, always in (
            (warmer, later("dress warmly on {weather} days"), later("dress warmly in any weather")),
            (lighter, later("dress lightly on {weather} days"), later("dress lightly in any weather")),
        ):
            if names:
                parts.append(t(some, weather=listed(names)) if len(names) < len(WEATHER) else t(always))
        return listed(parts) if parts else ""


def learn(picks: Sequence[Pick]) -> Learned | None:
    known = _looks_only(picks)
    warmth = {}
    for pick in picks:
        weather = _WEATHER_PAGES.get(pick.a)
        if weather and pick.b in _WEATHER_PAGES:
            chosen = {"a": pick.a, "b": pick.b}.get(pick.choice)
            warmth[weather.celsius] = SHIFT if chosen in weather.lighter_ids else -SHIFT if chosen in weather.warmer_ids else 0.0
    if not known and not warmth:
        return None

    counts = _fit(known)
    # What a style is worth includes the colors and pieces that come with it.
    shown = Counter(key for p in known for key in (p.a, p.b))
    liked = Counter(key for p in known for key, wins in ((p.a, ("a", "both")), (p.b, ("b", "both"))) if p.choice in wins)
    liking = {key: float(_numbers(key) @ counts) for key in shown}
    average = sum(liking.values()) / len(liking) if liking else 0.0
    worth = {}
    for style in STYLES:
        with_it = [(LOOKBOOK[key].styles.get(style, 0.0), value) for key, value in liking.items()]
        total = sum(weight for weight, _ in with_it)
        if total:
            worth[style] = sum(weight * (value - average) for weight, value in with_it) / total * min(1.0, total / 1.5)
    ranked = sorted(((value, style) for style, value in worth.items() if value > 0.12), reverse=True)[:3]
    ranked = [(value, style) for value, style in ranked if value > 0.4 * ranked[0][0]]
    everything = sum(value for value, _ in ranked)

    pieces_shown = Counter(kind for key in shown for kind in _kinds_of(key))
    pieces_liked = Counter(kind for key in liked for kind in _kinds_of(key))
    colors_liked = Counter(family for key in liked for family in _families_of(key))
    colors_shown = Counter(family for key in shown for family in _families_of(key))
    return Learned(
        styles={style: float(np.tanh(1.2 * value)) for style, value in worth.items()},
        dressy=float(np.tanh(counts[_AT["dressy"]] + sum(value * _DRESSES_UP.get(style, 0) for style, value in worth.items()))),
        colors={name: float(np.tanh(3 * counts[_AT[f"color:{name}"]])) for name in _COLORS if colors_shown[name]},
        pieces={name: float(np.tanh(3 * counts[_AT[f"piece:{name}"]])) for name in PIECES if pieces_shown[name]},
        often=tuple(k for k, n in pieces_liked.most_common() if n >= 3 and n >= 0.6 * pieces_shown[k])[:4],
        rarely=tuple(k for k, n in pieces_shown.most_common() if n >= 2 and not pieces_liked[k])[:4],
        liked_colors=tuple(c for c, n in colors_liked.most_common() if n >= 2 and n >= 0.5 * colors_shown[c])[:4],
        favorites=tuple(sorted(liked, key=lambda key: -liking[key]))[:3],
        leans=tuple((style, value / everything) for value, style in ranked),
        warmth=tuple(sorted(warmth.items())),
    )


@cache
def _kinds_of(key: str) -> tuple[str, ...]:
    return tuple(dict.fromkeys(kind for _, name in LOOKBOOK[key].pieces for kind in piece_kinds(name)))


@cache
def _families_of(key: str) -> tuple[str, ...]:
    return tuple(name.removeprefix("color:") for name in _NAMES if name.startswith("color:") and _numbers(key)[_AT[name]])
