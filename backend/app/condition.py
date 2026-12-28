"""What is wrong with an item: stains, holes and wear, as the AI helper sees them and as its owner says."""
from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, get_args

from pydantic import ValidationError

from .schemas import Flaw, FlawKind

FLAW_KINDS: tuple[str, ...] = get_args(FlawKind)
GRADES = ("excellent", "good", "fair")
MOST = 20
Flaws = list[dict[str, Any]]

# Kinds that are easily taken for each other, so two looks that differ this way still agree.
_ALIKE = ({"stain", "yellowing"}, {"hole", "tear", "seam"}, {"fading", "scuff"}, {"sole", "scuff"})


@dataclass
class Found:
    flaws: Flaws
    grade: str = ""


def _alike(a: str, b: str) -> bool:
    return a == b or any({a, b} <= group for group in _ALIKE)


def read_flaws(raw: Sequence[Any]) -> Flaws:
    """The usable entries of an answer. The same thing in the same place counts once."""
    found: Flaws = []
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        kind, size = (str(entry.get(name) or "").strip().lower() for name in ("kind", "size"))
        where = " ".join(str(entry.get("where") or "").split()).strip(".")[:80]
        try:
            flaw = Flaw.model_validate({"kind": kind, "where": where, "size": size if size == "large" else "small", "by": "ai"}).model_dump()
        except ValidationError:
            continue
        if all((f["kind"], f["where"].lower()) != (kind, where.lower()) for f in found):
            found.append(flaw)
    return found[:8]


def agreed(first: Found, second: Found) -> Found:
    """Keep what two separate looks both saw. A shadow taken for a stain rarely shows up twice."""
    seen = [flaw["kind"] for flaw in second.flaws]
    flaws = [flaw for flaw in first.flaws if any(_alike(flaw["kind"], kind) for kind in seen)]
    # When nothing is left of the damage, the low grade that came with it goes too.
    return Found(flaws, first.grade if flaws or first.grade != "fair" else second.grade if second.grade != "fair" else "good")


def with_check(before: Sequence[dict[str, Any]], found: Flaws) -> Flaws:
    """The new findings take the place of the AI helper's earlier ones. What the owner said stays, and isn't contradicted."""
    kept = [flaw for flaw in before if flaw["by"] == "you" or flaw["state"] != "open"]
    new = [flaw for flaw in found if not any(_alike(flaw["kind"], known["kind"]) for known in kept)]
    return [*kept, *new][:MOST]


def with_spot(before: Sequence[dict[str, Any]], found: Flaws) -> Flaws:
    """A close-up adds to what is known. It was taken now, so it can show that something is back after a repair."""
    kept = [flaw for flaw in before if flaw["state"] == "open" or not any(_alike(flaw["kind"], new["kind"]) for new in found)]
    known = {(flaw["kind"], flaw["where"].lower()) for flaw in kept}
    # An owner took this picture on purpose, so a later check of the older photo must not drop it.
    return [*kept, *({**flaw, "by": "you"} for flaw in found if (flaw["kind"], flaw["where"].lower()) not in known)][:MOST]


def for_new_photo(before: Sequence[dict[str, Any]]) -> Flaws:
    """Only what the owner noted still counts once the photo is another one."""
    return [flaw for flaw in before if flaw["by"] == "you" and flaw["state"] == "open"]


def overall(grade: str, flaws: Sequence[dict[str, Any]]) -> str:
    """A grade that fits the flaws: something with damage is never excellent, and with a large flaw it's fair."""
    still = [flaw for flaw in flaws if flaw["state"] == "open"]
    if any(flaw["size"] == "large" for flaw in still):
        return "fair"
    if still:
        return "fair" if grade == "fair" else "good"
    # A fair grade came from damage that is repaired or was never there.
    return "good" if grade == "fair" and flaws else grade if grade in GRADES else ""
