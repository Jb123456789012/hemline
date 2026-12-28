"""The language each person reads. The English text in the code is also its key, as in the frontend's lib/i18n.ts.

t("Enter a name.") looks that up in languages/es.json, and says it in English when it isn't there. docs/developers.md
says how to add a language.
"""
from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager
from contextvars import ContextVar
from functools import cache
from pathlib import Path
from typing import Any

HEADER = "x-hemline-language"
_FOLDER = Path(__file__).parent / "languages"
_HOLE = re.compile(r"\{(\w+)\}")
_current: ContextVar[str] = ContextVar("language", default="en")

# What the AI helpers call each language in their instructions.
IN_ENGLISH = {"en": "English", "es": "simple, natural Latin American Spanish, saying tú to the client"}


def use(code: str | None) -> None:
    """For the rest of this request, and any work it starts."""
    _current.set(code if code in IN_ENGLISH else "en")


def current() -> str:
    return _current.get()


@cache
def _load(code: str) -> dict[str, Any]:
    if code == "en":
        return {"words": {}, "names": None}
    return json.loads((_FOLDER / f"{code}.json").read_text(encoding="utf-8"))


def names() -> dict[str, Any] | None:
    """Words for clothes and colors, or None in English, which is how they are stored."""
    return _load(current())["names"]


class Said(str):
    """A message that remembers how it was made, so someone else can read it in another language."""

    make: Callable[[], str]

    def __str__(self) -> str:  # str() of an error made with one gives it back as it is
        return self


def remake(make: Callable[[], str]) -> Said:
    said = Said(make())
    said.make = make
    return said


def t(text: str, /, **values: Any) -> Said:
    """Says something in the language of whoever asked. {name} in the text stands for a value."""

    def make() -> str:
        template = _load(current())["words"].get(text, text)
        return _HOLE.sub(lambda hole: str(again(values.get(hole[1], hole[0]))), template)

    return remake(make)


def plural(n: int, one: str, many: str, /, **values: Any) -> Said:
    return t(one if n == 1 else many, n=n, **values)


def later(text: str) -> str:
    """Marks a text that is said later, with t(). It stays in English until then."""
    return text


def again(message: Any) -> Any:
    """The same message for whoever asks now. Long jobs are started by one person and watched by another."""
    return remake(message.make) if isinstance(message, Said) else message


def together(*messages: str | None) -> Said | None:
    """Several messages after each other."""
    said = [message for message in messages if message]
    return remake(lambda: " ".join(again(message) for message in said)) if said else None


def everywhere(text: str) -> set[str]:
    """A text in every language, to recognize it in what was saved."""
    return {_load(code)["words"].get(text, text) for code in IN_ENGLISH}


@contextmanager
def speaking(code: str) -> Iterator[None]:
    """Says things in one language for a moment."""
    before = _current.set(code)
    try:
        yield
    finally:
        _current.reset(before)


def english() -> AbstractContextManager[None]:
    """For what an AI helper reads instead of a person."""
    return speaking("en")
