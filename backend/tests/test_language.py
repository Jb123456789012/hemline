"""What the backend says, in every language. The frontend has the same check: npm run languages."""
from __future__ import annotations

import ast
import json
import re
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app import config, language, words
from app.language import again, everywhere, plural, remake, t, together

APP = config.BACKEND_DIR / "app"
FRONTEND = APP.parent.parent / "frontend" / "src" / "lib" / "languages"
OTHERS = [code for code in language.IN_ENGLISH if code != "en"]
HOLE = re.compile(r"\{(\w+)\}")


def said() -> dict[str, set[str] | None]:
    """Every text in the code, with the names it gives a value for, or None where that can't be read."""
    found: dict[str, set[str] | None] = {}
    for file in APP.rglob("*.py"):
        for node in ast.walk(ast.parse(file.read_text(encoding="utf-8"))):
            if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Name)):
                continue
            if node.func.id == "map" and isinstance(node.args[0], ast.Name) and node.args[0].id == "later":  # map(later, ("a", "b"))
                found.update({text.value: None for text in ast.walk(node.args[1]) if isinstance(text, ast.Constant)})
            if node.func.id not in ("t", "later", "plural"):
                continue
            texts = node.args[1:3] if node.func.id == "plural" else node.args[:1]
            open_ended = node.func.id == "later" or any(k.arg is None for k in node.keywords)
            given = None if open_ended else {k.arg or "" for k in node.keywords} | ({"n"} if node.func.id == "plural" else set())
            for text in texts:
                if isinstance(text, ast.Constant) and isinstance(text.value, str) and re.search(r"[a-z]", HOLE.sub("", text.value)):
                    found[text.value] = given
    return found


@pytest.mark.parametrize("code", OTHERS)
def test_everything_is_translated(code: str) -> None:
    done, wanted = language._load(code)["words"], said()
    assert [text for text in wanted if text not in done] == []
    assert [text for text in done if text not in wanted] == []


@pytest.mark.parametrize("code", OTHERS)
def test_only_uses_values_it_is_given(code: str) -> None:
    done = language._load(code)["words"]
    for text, given in said().items():
        used, original = set(HOLE.findall(done[text])), set(HOLE.findall(text))
        if given is not None:
            assert used <= given and original <= given, text
        for name in original - used:  # another form of it, such as {the_item} for {item}
            assert any(name.lower() in other.lower() for other in used), text


@pytest.mark.parametrize("code", OTHERS)
def test_clothes_are_called_the_same_on_the_screens(code: str) -> None:
    screens = json.loads((FRONTEND / f"{code}.json").read_text(encoding="utf-8"))
    assert screens["names"] == language._load(code)["names"]


@pytest.fixture(autouse=True)
def back_to_english() -> Iterator[None]:
    language.use("en")
    yield
    language.use("en")


def test_says_clothes_in_spanish() -> None:
    assert words.garment("t-shirt", "white") == "white t-shirt"
    language.use("es")
    assert words.garment("t-shirt", "white") == "camiseta blanca"
    assert words.garment("navy striped t-shirt") == "camiseta a rayas azul marino"
    assert words.garment("dark green jeans") == "jeans verde oscuro"
    assert words.garment("caftan", "red") == "caftan rojo"  # a word it doesn't know
    assert words.color_word("black and white") == "negro y blanco"
    assert words.several("t-shirts", "black") == "camisetas negras"
    assert words.several("leather jackets") == "chaquetas de cuero"
    assert words.said_of("item", "jeans", "blue")["The_item"] == "Los jeans azules"


def test_a_message_can_be_read_in_another_language() -> None:
    language.use("es")
    message = together(t("Ready"), plural(2, "Socks for {n} day", "Socks for {n} days"))
    raised = str(RuntimeError(message))
    language.use("en")
    assert again(raised) == "Ready Socks for 2 days"
    assert again("typed by someone") == "typed by someone"
    assert remake(lambda: "x") == "x" and "Pajamas" in everywhere("Pajamas")


def test_an_unknown_language_is_english() -> None:
    language.use("tlh")
    assert language.current() == "en"


def test_everyone_reads_their_own_language(client: TestClient) -> None:
    spanish = {"X-Hemline-Language": "es"}
    person = client.get("/api/session").json()["people"][0]
    assert person["language"] == ""
    changed = client.patch(f"/api/people/{person['id']}", json={"language": "es"}).json()
    assert changed["language"] == "es"
    assert client.patch(f"/api/people/{person['id']}", json={"language": "tlh"}).status_code == 422
    assert client.post("/api/people", json={"name": " "}, headers=spanish).json()["detail"] == "Escribe un nombre."
    assert client.post("/api/people", json={"name": " "}).json()["detail"] == "Enter a name."


def test_ai_helpers_read_english_and_write_the_other_language() -> None:
    from app.ai import tasks
    from app.ai.lookbook import Learned
    from app.ai.rules import Taste

    language.use("es")
    learned = Learned(leans=(("classic", 1.0),), warmth=((1, -3.0),))
    assert learned.line() == "Sobre todo clásico"
    assert "Mostly classic" in tasks._client(Taste(learned=learned))
    assert "Spanish" in tasks._in_their_language("notes")
    language.use("en")
    assert tasks._in_their_language("notes") == ""


def test_an_outfit_you_made_is_named_in_your_language() -> None:
    from app.models import ClothingItem
    from app.routes.stylist import _name

    clothes = [ClothingItem(category="top", primary_color="navy"), ClothingItem(category="bottom", primary_color="white")]
    assert _name(clothes) == "Navy and White"
    language.use("es")
    assert _name(clothes) == "Azul marino y blanco"
    assert _name([]) == "Mi outfit"
