"""Names for clothes and colors in the language someone reads, for the sentences the backend writes.

What is stored about an item is always in English, because the rules for matching clothes go by those words. The
frontend does the same in lib/words.ts, with the same names in its own copy of the language file.
"""
from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from typing import Any

from .language import Said, again, names, remake, t

_FORMS = ("m", "f", "mp", "fp")  # masculine or feminine, and p for more than one


def _agree(forms: str, form: str) -> str:
    """"blanco/blanca/blancos/blancas" has a form for each, "azul/azules" one for each number, and "beige" is always the same."""
    words = forms.split("/")
    if len(words) == 4:
        return words[_FORMS.index(form)]
    return words[1] if len(words) == 2 and form.endswith("p") else words[0]


def _known(words: Sequence[str], find: Callable[[str], str | None]) -> list[str]:
    """Splits words into those a dictionary knows, the longest first, and runs of those it doesn't."""
    said: list[str] = []
    strange: list[str] = []
    at = 0
    while at < len(words):
        for end in range(len(words), at, -1):
            if found := find(" ".join(words[at:end])):
                said += [" ".join(strange)] * bool(strange) + [found]
                strange, at = [], end
                break
        else:
            strange.append(words[at])
            at += 1
    return said + [" ".join(strange)] * bool(strange)


def _shade(known: dict[str, Any], color: str, form: str) -> str:
    if color in known["colors"]:
        return _agree(known["colors"][color], form)
    parts = re.split(r"\s*[/&+]\s*|\s+and\s+", color)
    if len(parts) > 1:
        return _joined(known["and"], [_shade(known, part, form) for part in parts])
    first, _, rest = color.partition(" ")
    if rest in known["colors"] and first in known["shades"]:
        return f"{_agree(known['colors'][rest], 'm')} {known['shades'][first]}"
    return color


def _joined(word: str, parts: Sequence[str]) -> str:
    return "".join(parts) if len(parts) < 2 else f"{', '.join(parts[:-1])} {word} {parts[-1]}"


def _noun(known: dict[str, Any], name: str) -> tuple[str, str]:
    words = name.strip().lower().split()
    for start in range(len(words)):
        found = known["clothes"].get(" ".join(words[start:]))
        if not found:
            continue
        noun, form = found.rsplit(" ", 1)

        def describe(text: str, form: str = form) -> str | None:
            forms = known["kinds"].get(text) or known["colors"].get(text)
            if forms:
                return _agree(forms, form)
            shade = _shade(known, text, form)
            return shade if shade != text else None

        return " ".join([noun, *reversed(_known(words[:start], describe))]), form
    # Someone's own word. Most end the way their gender does.
    first = words[0] if words else ""
    return name, "fp" if first.endswith("as") else "mp" if first.endswith("s") else "f" if first.endswith("a") else "m"


def garment(name: str, color: str = "") -> Said:
    """"white t-shirt", or "camiseta blanca"."""

    def make() -> str:
        known, plain = names(), color.strip().lower()
        extra = plain if plain and plain not in name.lower() else ""
        if known is None:
            return f"{extra} {name}".strip()
        text, form = _noun(known, name)
        return f"{text} {_shade(known, extra, form)}".strip()

    return remake(make)


def color_word(color: str) -> Said:
    """A color by itself: "white" or "blanco"."""

    def make() -> str:
        known = names()
        return _shade(known, color.strip().lower(), "m") if known and color else color

    return remake(make)


def said_of(key: str, name: str, color: str = "") -> dict[str, Said]:
    """An item for in a sentence. English only needs {key}, and other languages also have {the_key}, {The_key} and {your_key}."""

    def small(which: str) -> Callable[[], str]:
        def make() -> str:
            known = names()
            return f"{known[which][_noun(known, name)[1]] if known else which} {garment(name, color)}"

        return make

    the = small("the")
    return {
        key: garment(name, color),
        f"the_{key}": remake(the),
        f"The_{key}": remake(lambda: the()[0].upper() + the()[1:]),
        f"your_{key}": remake(small("your")),
    }


def listed(parts: Sequence[str]) -> Said:
    """"a, b and c"."""
    if len(parts) < 2:
        return t("{one}", one=parts[0] if parts else "")
    return t("{most} and {last}", most=remake(lambda: ", ".join(again(part) for part in parts[:-1])), last=parts[-1])


def several(name: str, color: str = "") -> Said:
    """More than one of an item, such as "black t-shirts" or "camisetas negras". `name` is the English plural."""

    def make() -> str:
        known = names()
        if known is None or name in known["clothes"]:
            return garment(name, color)
        one = next((known["clothes"][n] for n in (name.removesuffix("s"), name.removesuffix("es")) if n in known["clothes"]), None)
        if one is None:
            single = name.removesuffix("s")
            noun, form = _noun(known, single)
            if noun == single:
                return garment(name, color)
        else:
            noun, form = one.rsplit(" ", 1)
        first, *rest = noun.split(" ")
        many = " ".join([first if first.endswith("s") else first + ("s" if first[-1] in "aeiouáé" else "es"), *rest])
        return f"{many} {_shade(known, color.lower(), form[0] + 'p')}".strip()

    return remake(make)
