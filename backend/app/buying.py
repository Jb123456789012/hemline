"""What would add new outfits to a closet, and what someone already has enough of. It needs no AI and no network."""
from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from functools import cached_property

from .language import later, plural, t
from .words import several
from .ai.colors import shade
from .ai.lookbook import piece_kinds
from .ai.rules import Stylist, Taste, asked_for, bare_legs, suits_picks, suits_style
from .models import ClothingItem
from .wardrobe import is_one_piece

GOES_WELL = 0.6  # of go_together
ENOUGH = 3  # as many of the same kind and color as anyone needs
WORTH_IT = 3  # new outfits, before something is worth suggesting

# What to suggest: category, name, warmth, formality and whose clothes they usually are.
_KINDS = (
    ("top", "t-shirt", 1, "casual", ""), ("top", "button-up shirt", 2, "smart-casual", ""), ("top", "polo", 1, "smart-casual", "men"),
    ("top", "blouse", 2, "smart-casual", "women"), ("top", "sweater", 4, "casual", ""), ("top", "hoodie", 4, "casual", ""),
    ("bottom", "jeans", 3, "casual", ""), ("bottom", "chinos", 2, "smart-casual", ""), ("bottom", "dress pants", 2, "formal", ""),
    ("bottom", "shorts", 1, "casual", ""), ("bottom", "skirt", 1, "smart-casual", "women"),
    ("outerwear", "denim jacket", 3, "casual", ""), ("outerwear", "blazer", 3, "formal", ""), ("outerwear", "rain jacket", 3, "casual", ""),
    ("outerwear", "wool coat", 5, "smart-casual", ""), ("outerwear", "puffer jacket", 5, "casual", ""),
    ("shoes", "sneakers", 2, "casual", ""), ("shoes", "boots", 4, "casual", ""), ("shoes", "loafers", 2, "smart-casual", ""),
    ("shoes", "dress shoes", 2, "formal", "men"), ("shoes", "heels", 2, "formal", "women"),
)
_COLORS = {
    "jeans": ("blue", "black", "gray"), "denim jacket": ("blue", "black"), "dress pants": ("black", "gray", "navy"), "chinos": ("beige", "navy", "olive", "gray"),
    "sneakers": ("white", "black", "gray"), "boots": ("brown", "black"), "loafers": ("brown", "black"), "dress shoes": ("brown", "black"), "heels": ("black", "beige"),
}
_ANY_COLOR = ("white", "black", "gray", "navy", "beige", "brown", "light blue", "green", "olive", "burgundy")


def imagined(category: str, name: str, color: str, warmth: int, formality: str, words: str = "", other_colors: Sequence[str] = ()) -> ClothingItem:
    """An item nobody has yet. It's never saved."""
    return ClothingItem(
        category=category, sub_category=name.strip().lower(), primary_color=color.strip().lower(), secondary_colors=list(other_colors), warmth_score=warmth,
        formality=formality, season=[], print_text=words, print_about="", wear_count=0,
    )


def _kind(item: ClothingItem) -> str:
    kinds = piece_kinds(item.sub_category)
    return kinds[0] if kinds else item.sub_category.lower() or item.category


def is_plain(item: ClothingItem) -> bool:
    """One color all over. Stripes, flowers and prints make an item one of a kind, even when most of it is black."""
    others = item.secondary_colors or []
    if item.category == "shoes":  # a white sole doesn't make black sneakers special
        others = [c for c in others if not ((known := shade(c)) and known.neutral)]
    return not (others or item.print_text or item.print_about)


def likeness(item: ClothingItem) -> tuple[str, str, str]:
    """Two plain items with the same likeness do the same job."""
    color = shade(item.primary_color)
    return item.category, _kind(item), color.name if color else item.primary_color.lower()


_CALLED = {"tees": "t-shirts", "outerwear": "jackets", "top": "tops", "bottom": "bottoms", "accessory": "accessories"}


def called(item: ClothingItem) -> str:
    """Several of an item, such as "black t-shirts"."""
    _, kind, color = likeness(item)
    name = _CALLED.get(kind, kind)
    many = name if name.endswith("s") and not name.endswith("ss") else f"{name}es" if name.endswith(("ch", "sh", "ss", "x")) else f"{name}s"
    return several(many, color)


@dataclass
class Addition:
    item: ClothingItem
    outfits: int


@dataclass
class Opinion:
    """Whether one more item is worth having."""

    verdict: str  # "buy", "maybe" or "skip"
    title: str
    text: str
    outfits: int
    alike: list[ClothingItem]
    goes_with: list[ClothingItem]


_NUMBERS = tuple(map(later, ("no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine")))


def _number(n: int) -> str:
    return t(_NUMBERS[n]) if n < 10 else str(n)


class Closet:
    """The clothes someone could wear, and which of them go well together. An outfit here is a top with a bottom, or a dress."""

    def __init__(self, items: Sequence[ClothingItem], taste: Taste, who: str = "") -> None:
        self.items = list(items)
        self.taste, self.who = taste, who
        self.stylist = Stylist(None, "", "", taste)
        self._known: dict[tuple[object, ...], bool] = {}
        self.of = {c: [i for i in self.items if i.category == c] for c in ("top", "bottom", "outerwear", "shoes")}

    @staticmethod
    def _sort(item: ClothingItem) -> tuple[object, ...]:
        """Everything that decides what an item goes with, so each combination is only looked at once."""
        return item.category, item.primary_color, item.formality, "jean" in item.sub_category or "denim" in item.sub_category, bare_legs(item), item.warmth_score >= 4

    def goes(self, a: ClothingItem, b: ClothingItem) -> bool:
        key = (self._sort(a), self._sort(b))
        if key not in self._known:
            odd = any(bare_legs(x) and y.category == "top" and y.warmth_score >= 4 for x, y in ((a, b), (b, a)))
            self._known[key] = not odd and self.stylist._together(a, b) >= GOES_WELL
        return self._known[key]

    @cached_property
    def cores(self) -> list[tuple[ClothingItem, ...]]:
        pairs = [(top, bottom) for top in self.of["top"] if not is_one_piece(top) for bottom in self.of["bottom"] if self.goes(top, bottom)]
        return [*pairs, *((dress,) for dress in self.of["top"] if is_one_piece(dress))]

    def _goes_with_all(self, item: ClothingItem, core: Iterable[ClothingItem]) -> bool:
        return all(self.goes(item, other) for other in core)

    @cached_property
    def _unfinished(self) -> dict[str, Counter[tuple[tuple[object, ...], ...]]]:
        """Tops with bottoms that nothing in the closet finishes well yet, for shoes and for a layer."""
        found: dict[str, Counter[tuple[tuple[object, ...], ...]]] = {}
        for category in ("shoes", "outerwear"):
            sorts = {self._sort(i): i for i in self.of[category]}.values()
            open_ones: Counter[tuple[tuple[object, ...], ...]] = Counter()
            for core in self.cores:
                key = tuple(self._sort(i) for i in core)
                self._example[key] = core
                open_ones[key] += 1
            found[category] = Counter({key: n for key, n in open_ones.items() if not any(self._goes_with_all(i, self._example[key]) for i in sorts)})
        return found

    @cached_property
    def _example(self) -> dict[tuple[tuple[object, ...], ...], tuple[ClothingItem, ...]]:
        return {}

    def partners(self, item: ClothingItem) -> list[ClothingItem]:
        """What it can be worn with, the best first."""
        if item.category == "top" and not is_one_piece(item):
            others = self.of["bottom"]
        elif item.category == "bottom":
            others = [i for i in self.of["top"] if not is_one_piece(i)]
        elif item.category == "top":
            others = self.of["shoes"]
        else:
            others = [*self.of["top"], *self.of["bottom"]]
        return sorted((o for o in others if self.goes(item, o)), key=lambda o: (-self.stylist._together(item, o), -o.wear_count, o.id))

    def adds(self, item: ClothingItem) -> int:
        """How many new outfits it makes. For shoes and layers, those that have nothing that goes well with them yet."""
        if item.category in ("shoes", "outerwear"):
            return sum(n for key, n in self._unfinished[item.category].items() if self._goes_with_all(item, self._example[key]))
        if is_one_piece(item):
            return 1
        return len(self.partners(item)) if item.category in ("top", "bottom") else 0

    def alike(self, item: ClothingItem) -> list[ClothingItem]:
        kind = likeness(item)
        return [i for i in self.items if is_plain(i) and likeness(i) == kind] if is_plain(item) else []

    def enough(self) -> list[list[ClothingItem]]:
        """Groups of clothes that do the same job, the largest first."""
        groups: dict[tuple[str, str, str], list[ClothingItem]] = {}
        for item in self.items:
            if item.category in self.of and item.primary_color and item.sub_category and is_plain(item):
                groups.setdefault(likeness(item), []).append(item)
        return sorted((g for g in groups.values() if len(g) >= ENOUGH), key=lambda g: (-len(g), g[0].id))

    def _liked(self, item: ClothingItem) -> float:
        picks = suits_picks(item, self.taste.learned) if self.taste.learned else 0.0
        return picks + 0.5 * suits_style(item, self.taste.styles)

    def _for_them(self, kind: str, whose: str) -> bool:
        if not whose or self.who in (whose, "mix"):
            return True
        return any(kind in i.sub_category for i in self.items)  # they own one, so they wear them

    def additions(self) -> list[Addition]:
        """The one item of each category that would add the most, if any does."""
        owned = {likeness(i) for i in self.items if is_plain(i)}
        best: list[Addition] = []
        for category in ("top", "bottom", "shoes", "outerwear"):
            if not self.of[category]:  # they may just not have added any
                continue
            options: list[tuple[float, int, Addition]] = []
            for kind_category, name, warmth, formality, whose in _KINDS:
                if kind_category != category or not self._for_them(name, whose):
                    continue
                for color in _COLORS.get(name, _ANY_COLOR):
                    item = imagined(category, name, color, warmth, formality)
                    liked = self._liked(item)
                    if likeness(item) in owned or liked < -0.2 or asked_for(self.taste.notes, item) < 0:
                        continue
                    outfits = self.adds(item)
                    if outfits >= WORTH_IT:
                        options.append((outfits * (1 + 0.6 * liked), -len(options), Addition(item, outfits)))
            if options:
                best.append(max(options, key=lambda o: o[:2])[2])
        return sorted(best, key=lambda a: -a.outfits)

    def opinion(self, item: ClothingItem) -> Opinion:
        alike, goes_with = self.alike(item), self.partners(item)
        outfits = self.adds(item)
        finishes = item.category in ("shoes", "outerwear")
        if asked_for(self.taste.notes, item) < 0:
            verdict, title, text = "skip", t("You said you don't wear this"), t("It's in your notes under You > My style.")
        elif len(alike) >= ENOUGH:
            verdict, title, text = "skip", t("You already own {number} like this", number=_number(len(alike))), t("You can probably skip it, unless one of yours is worn out.")
        elif alike:
            verdict, title = "maybe", t("You already own {number} like this", number=_number(len(alike)))
            text = t("Get it if you wear yours a lot, or if yours is worn out.") if len(alike) == 1 else t("Get it if you wear yours a lot, or if one is worn out.")
        elif item.category == "accessory":
            verdict, title, text = "maybe", t("You don't own one like this"), t("Accessories go with most outfits, so it's up to you.")
        elif item.category == "pajamas":
            verdict, title, text = "maybe", t("You don't own any like this"), t("Pajamas aren't part of outfits, so it's up to you.")
        elif is_one_piece(item):
            pairs = len(goes_with)
            finished = plural(pairs, "You have one pair of shoes that goes well with it.", "You have {number} pairs of shoes that go well with it.", number=_number(pairs))
            verdict, title, text = "buy" if goes_with else "maybe", t("You don't own one like this"), finished if goes_with or self.of["shoes"] else t("It's an outfit on its own.")
        elif not goes_with:
            verdict, title, text = "skip", t("This doesn't go with much you own"), t("You'd need to buy something else to wear it with.")
        elif outfits == 0:
            verdict, title, text = "maybe", t("You already have what you need"), t("It goes with your clothes, but every outfit it suits already has shoes to go with it.") if item.category == "shoes" else t("It goes with your clothes, but every outfit it suits already has a jacket or coat to go with it.")
        else:
            verdict, title = "buy" if outfits >= WORTH_IT else "maybe", plural(outfits, "This would give you {n} new outfit", "This would give you {n} new outfits")
            if finishes:
                text = t("None of your shoes go well with those yet.") if item.category == "shoes" else t("None of your jackets and coats go well with those yet.")
            else:
                text = t("It goes well with {n} of your bottoms.", n=len(goes_with)) if item.category == "top" else t("It goes well with {n} of your tops.", n=len(goes_with))
        return Opinion(verdict, title, text, outfits, alike, goes_with)
