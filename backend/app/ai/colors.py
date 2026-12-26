"""The colors clothes are described with, and what is worth knowing about each."""
from __future__ import annotations

import colorsys
import re
from dataclasses import dataclass

COLOR_HEX = {
    "black": "1c1c1e", "white": "ffffff", "gray": "8b9099", "charcoal": "3d434b", "silver": "c2c7cd",
    "navy": "1f2f56", "light blue": "9cc3ea", "blue": "2f66c5", "denim": "4a6b94", "indigo": "37408c",
    "teal": "1f7f82", "turquoise": "3fb8b5", "green": "2f8a4c", "olive": "6b6d34", "khaki": "b7a678",
    "sage": "9caf8b", "mint": "a9dcc0", "brown": "6f4a30", "tan": "c49e73", "camel": "bd8f58",
    "beige": "dccdb2", "cream": "f3ead6", "ivory": "f7f2e4", "red": "c22f35", "burgundy": "6d1f32",
    "maroon": "6a1f2b", "pink": "eba3b7", "coral": "ee7d67", "orange": "e27a2c", "rust": "a8492a",
    "yellow": "ecc53a", "mustard": "c4952b", "gold": "c9a24a", "purple": "6d4aa3", "lavender": "b9a8df",
}
_NEUTRAL = {
    "black", "white", "gray", "charcoal", "silver", "navy", "denim", "khaki", "brown", "tan", "camel",
    "beige", "cream", "ivory",
}


@dataclass(frozen=True)
class Shade:
    name: str
    hue: float  # 0 to 360
    light: float  # 0 to 1
    strong: bool  # a color people notice, rather than a muted one
    neutral: bool


def shade(name: str) -> Shade | None:
    """The known color in a name, so "dark forest green" counts as green."""
    text = name.strip().lower().replace("grey", "gray")
    words = re.split(r"[\s/-]+", text)
    known = text if text in COLOR_HEX else next((w for w in reversed(words) if w in COLOR_HEX), None)
    if known is None:
        return None
    r, g, b = (int(COLOR_HEX[known][i : i + 2], 16) / 255 for i in (0, 2, 4))
    hue, light, saturation = colorsys.rgb_to_hls(r, g, b)
    return Shade(known, hue * 360, light, saturation > 0.45, known in _NEUTRAL)
