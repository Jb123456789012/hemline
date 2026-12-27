from __future__ import annotations

import random
from collections import Counter
from typing import Any

import pytest
from fastapi.testclient import TestClient
from test_rules import item

from app import share
from app.ai.lookbook import LOOKBOOK, ROUNDS, STYLES, WEATHER, Pick, Who, has_more, learn, next_round, shown_to
from app.ai.rules import Stylist, Taste, daytime_celsius
from app.ai.tasks import _client


def sit_down(who: Who, style: str, seed: int, rounds: int = ROUNDS, warm: bool = False) -> list[Pick]:
    """Someone who likes one style, and now and then taps something else."""
    chance, picks = random.Random(seed), []
    while now := next_round(who, picks, rounds, seed):
        if now.celsius is not None:
            warmer = next(w.warmer_ids for w in WEATHER if w.celsius == now.celsius)
            choice = "both" if not warm else "a" if now.a.id in warmer else "b"
        else:
            a, b = (LOOKBOOK[p.id].styles.get(style, 0) + chance.gauss(0, 0.25) for p in (now.a, now.b))
            choice = "neither" if max(a, b) < 0.15 else "a" if a > b else "b"
        picks.append(Pick(now.a.id, now.b.id, choice))
    return picks


def test_every_outfit_has_its_picture() -> None:
    folder = share.APP_DIR / "frontend/public/looks"
    pages = [*LOOKBOOK, *(key for w in WEATHER for key in w.lighter_ids | w.warmer_ids)]
    assert not [key for key in pages if not (folder / f"{key}.webp").is_file()]
    assert sum(path.stat().st_size for path in folder.iterdir()) < 4_000_000  # they are sent to phones and friends


@pytest.mark.parametrize("who", ["women", "men", "mix"])
def test_a_sitting_shows_different_outfits_and_ends(who: Who) -> None:
    picks = sit_down(who, "classic", 4)
    assert len(picks) == ROUNDS + len(WEATHER)
    shown = [key for p in picks for key in (p.a, p.b)]
    assert len(set(shown)) == len(shown)
    looks = [LOOKBOOK[key] for key in shown if key in LOOKBOOK]
    if who != "mix":
        assert {look.who for look in looks} == {who}
    styles = {style for look in looks for style in look.styles}
    assert len(styles) >= 8 - (who == "men")
    everything = sit_down(who, "classic", 4, rounds=40)
    assert not has_more(who, everything) and has_more(who, picks)


@pytest.mark.parametrize("who", ["women", "men"])
def test_nobody_sees_clothes_for_someone_else(who: Who) -> None:
    for seed in range(12):
        choices = random.Random(seed)
        picks: list[Pick] = []
        while now := next_round(who, picks, 40, seed):
            assert now.a.who == now.b.who == who
            picks.append(Pick(now.a.id, now.b.id, choices.choice(("a", "b", "both", "neither"))))
        assert len(picks) > 12


def test_picks_from_before_there_were_two_pictures() -> None:
    old = [Pick("s07", "m11", "a"), Pick("s08", "s04", "both"), Pick("t1b", "t1a", "a")]
    learned = learn(old)
    assert learned and dict(learned.warmth)[1] < 0
    assert {shown_to("men", key).id for key in learned.favorites} == {"s07m", "s08m", "s04"}
    assert {shown_to("women", key).id for key in learned.favorites} == {"s07", "s08", "s04w"}
    later = list(old)
    while now := next_round("men", later, 40, 1):
        later.append(Pick(now.a.id, now.b.id, "a"))
    assert not {"s07m", "s08m", "s04"} & {key for p in later[3:] for key in (p.a, p.b)}  # they have seen those clothes


def test_picks_show_what_someone_likes() -> None:
    found, tries = 0, 0
    for who, styles in (("women", STYLES), ("men", STYLES[:-1])):
        for style in styles:
            for seed in range(4):
                learned = learn(sit_down(who, style, seed))  # type: ignore[arg-type]
                assert learned and learned.styles[style] > 0
                found += learned.leans[0][0] == style if learned.leans else 0
                tries += 1
    assert found >= 0.85 * tries


def test_no_picks_and_undecided_people() -> None:
    assert learn([]) is None and learn([Pick("gone", "s01", "a")]) is None
    learned = learn([Pick("s01", "w04", "both"), Pick("s05", "s04", "neither")])
    assert learned and learned.line() and set(learned.favorites) == {"s01", "w04"}
    nothing = learn([Pick("s01", "w04", "neither")])
    assert nothing and nothing.favorites == () and nothing.line() == ""


def test_looks_lean_toward_the_picks() -> None:
    clothes = [
        item(1, "top", "blazer top", "navy", formality="formal"),
        item(2, "top", "hoodie", "gray"),
        item(3, "top", "lace blouse", "pink", formality="smart-casual"),
        item(4, "top", "running tee", "orange", formality="athletic"),
        item(5, "bottom", "jeans", "blue"),
        item(6, "bottom", "pleated skirt", "cream", formality="smart-casual"),
    ]

    def tops(style: str) -> Counter[int]:
        taste = Taste(learned=learn(sit_down("women", style, 2)))
        return Counter(Stylist(None, "", "", taste, random.Random(n)).looks(clothes, 1)[0].ids[0] for n in range(40))

    plain = Counter(Stylist(None, "", "", Taste(), random.Random(n)).looks(clothes, 1)[0].ids[0] for n in range(40))
    assert tops("romantic")[3] > plain[3] + 10 and tops("sporty")[4] > plain[4] + 10


def test_warmth_depends_on_the_day() -> None:
    cold = {"tempUnit": "C", "high": 2, "low": -1, "icon": "cloud"}
    warm = {"tempUnit": "C", "high": 24, "low": 18, "icon": "sun"}
    picks = [Pick("t1a", "t1b", "b"), Pick("t3b", "t3a", "b")]  # bundles up in winter, and dresses light in summer
    taste = Taste(learned=learn(picks), runs="hot")
    assert daytime_celsius(cold, taste) == pytest.approx(1 - 3) and daytime_celsius(warm, taste) == pytest.approx(22 + 3)
    assert daytime_celsius(cold, Taste(runs="cold")) == pytest.approx(1 - 4)  # what people said before still counts
    assert daytime_celsius(cold, Taste(learned=learn([Pick("t1a", "t1b", "both")]))) == pytest.approx(1)
    assert taste.learned and taste.learned.warmth_line() == "dress warmly on cold days and dress lightly on warm days"


def test_the_ai_hears_about_the_picks() -> None:
    said = _client(Taste(learned=learn(sit_down("men", "classic", 1, warm=True))))
    assert "From outfits they picked: Mostly classic" in said and "They like to dress warmly in any weather" in said


def test_picking_outfits_in_the_app(client: TestClient) -> None:
    person = client.get("/api/session").json()["person"]
    assert person["style"] is None and person["taste"]["picks"] == [] and person["taste"]["who"] == ""

    def ask(picks: list[dict[str, Any]], rounds: int = ROUNDS) -> dict[str, Any]:
        answer = client.post("/api/style/round", json={"who": "women", "picks": picks, "rounds": rounds, "seed": 9})
        assert answer.status_code == 200
        return answer.json()

    picks: list[dict[str, Any]] = []
    rounds = [ask(picks)]
    while rounds[-1]["looks"]:
        a, b = rounds[-1]["looks"]
        assert a["picture"] == f"/looks/{a['id']}.webp" and a["alt"]
        picks.append({"a": a["id"], "b": b["id"], "choice": "a"})
        rounds.append(ask(picks))
        assert {look["picture"] for look in rounds[-1]["looks"]} <= set(rounds[-2]["ahead"])  # loaded before they are needed
    assert len(picks) == 13 and [r["celsius"] for r in rounds[9:13]] == [None, 1, 12, 21]
    assert ask(picks[:4])["looks"] == rounds[4]["looks"]  # going back shows the same two again
    assert rounds[-1]["style"]["line"] and rounds[-1]["style"]["more"] is True
    assert ask(picks, rounds=15)["celsius"] is None and ask(picks, rounds=15)["looks"]

    saved = client.patch(f"/api/people/{person['id']}", json={"taste": {"who": "women", "picks": picks, "notes": "No shorts"}}).json()
    assert saved["style"] == rounds[-1]["style"] and client.get("/api/session").json()["person"]["style"] == saved["style"]
    assert client.patch(f"/api/people/{person['id']}", json={"taste": {"picks": [{"a": "s01", "b": "s02", "choice": "c"}]}}).status_code == 422
    assert client.post("/api/style/round", json={"who": "someone", "picks": []}).status_code == 422


def test_version_is_the_one_on_disk(client: TestClient) -> None:
    assert client.get("/api/status").json()["version"] == share.version() != ""
