"""The saved desk: seeding, validation, repair-on-read and revision conflicts.

The geometry rules here are the ones `web/src/desk/grid/layout.js` implements in
the browser and `tests/desk-layout.test.mjs` pins there. The server is
authoritative, so these are the ones that decide what can be stored.

The boards belong to a desktop now, so the storage half of this runs through
`vela/desktops/` — `/api/desk` is the first desktop under its old name.
Everything uses disposable data.
"""
import copy
import json
import shutil
import tempfile
import unittest
from pathlib import Path

import test_app_contract as base
from fastapi.testclient import TestClient
from vela.api import create_app
from vela.config import Config
from vela.desk import (
    CORE_WIDGET_TYPES,
    MAX_WIDGETS_PER_BOARD,
    DeskError,
    default_boards,
    overlaps,
    validate_widgets,
)
from vela.desktops import DesktopConflict, Desktops

ROOT = base.ROOT
KNOWN = set(CORE_WIDGET_TYPES)


def widget(i, kind="clock", x=0, y=0, w=2, h=1, cfg=None):
    return {"i": i, "type": kind, "x": x, "y": y, "w": w, "h": h, "cfg": cfg or {}}


def card(kind, layout="list"):
    app, name = kind.split(":")
    return {"type": kind, "app": app, "widget": name, "layout": layout}


#: What every Vela up to 0.3.1 stored on its first start, arranged or not.
FIRST_BOARDS = {
    "desktop": [
        widget("w1", "clock", 0, 0, 2, 1),
        widget("w2", "apps", 2, 0, 4, 2),
        widget("w3", "running", 0, 1, 2, 1),
        widget("w4", "needs-you", 0, 2, 2, 2),
        widget("w5", "ask", 2, 2, 4, 2),
    ],
    "phone": [
        widget("w1", "clock", 0, 0, 2, 1),
        widget("w2", "needs-you", 0, 1, 2, 1),
        widget("w3", "apps", 0, 2, 2, 3),
        widget("w4", "ask", 0, 5, 2, 1),
    ],
}


def places(board):
    return {w["type"]: (w["x"], w["y"], w["w"], w["h"]) for w in board["widgets"]}


class LayoutTests(unittest.TestCase):
    """The desk Vela lays out until somebody arranges it."""

    def test_the_first_list_about_today_is_large_and_two_other_apps_are_small(self):
        boards = default_boards([
            card("notes:saved", "stat"), card("notes:recent"), card("tasks:today"),
            card("tasks:progress", "progress"), card("calendar:agenda"), card("finance:month"),
            card("garden:today"), card("household:buy"),
        ])
        self.assertEqual(places(boards["desktop"]), {
            "today": (0, 0, 2, 2),
            "tasks:today": (2, 0, 2, 2),
            # A list says more than a count, so Notes shows its latest notes.
            "notes:recent": (0, 2, 2, 1),
            "finance:month": (2, 2, 2, 1),
            "apps": (0, 3, 4, 1),
        })
        self.assertEqual([w["type"] for w in boards["phone"]["widgets"]],
                         ["today", "tasks:today", "notes:recent", "finance:month", "apps"])

    def test_it_fits_together_however_little_there_is_to_show(self):
        offers = {
            "nothing": [],
            "one list": [card("household:buy")],
            "one number": [card("typing:speed", "stat")],
            "two numbers": [card("typing:speed", "stat"), card("focus:now", "stat")],
            "a list and a number": [card("household:buy"), card("focus:now", "stat")],
            "a list and two numbers": [
                card("household:buy"), card("focus:now", "stat"), card("typing:speed", "stat"),
            ],
            # These two have their lines on the Today card already.
            "only what Today shows": [card("calendar:agenda"), card("health:today", "progress")],
        }
        for name, cards in offers.items():
            with self.subTest(name):
                known = KNOWN | {entry["type"] for entry in cards}
                boards = default_boards(cards)
                for key, cols in (("desktop", 6), ("phone", 2)):
                    widgets = boards[key]["widgets"]
                    self.assertEqual(validate_widgets(widgets, cols, known), widgets)
                    self.assertEqual(widgets[0]["type"], "today")
                    self.assertIn("apps", [w["type"] for w in widgets])
                # A date alone does not get a tall card.
                tall = any(entry["widget"] in ("agenda", "today") for entry in cards)
                self.assertEqual(widgets[0]["h"], 2 if tall else 1)
                # No hole in the four columns it uses.
                cells = {(w["x"] + x, w["y"] + y) for w in boards["desktop"]["widgets"]
                         for x in range(w["w"]) for y in range(w["h"])}
                rows = max(y for _, y in cells) + 1
                self.assertEqual(cells, {(x, y) for x in range(4) for y in range(rows)})


class ValidationTests(unittest.TestCase):
    def test_a_valid_board_comes_back_normalised(self):
        board = [widget("w1"), widget("w2", y=1), widget("w3", "apps", x=2, y=0, w=4, h=2)]
        self.assertEqual(validate_widgets(board, 6, KNOWN), board)
        # Unknown extra keys are dropped rather than stored.
        extra = [{**widget("w1"), "colour": "red"}]
        self.assertEqual(validate_widgets(extra, 6, KNOWN), [widget("w1")])

    def test_geometry_and_type_rules_are_refused_with_a_reason(self):
        cases = {
            "must be at least one cell": [widget("w1", w=0)],
            "does not fit in 6 columns": [widget("w1", x=5, w=2)],
            "whole, non-negative": [widget("w1", x=-1)],
            "unknown widget type": [widget("w1", "not-a-widget")],
            "needs an id": [widget("")],
            "share the id": [widget("w1"), widget("w1", y=3)],
            "overlap": [widget("w1", w=4), widget("w2", x=2, w=4)],
            "at most 40 widgets": [widget(f"w{n}", y=n) for n in range(MAX_WIDGETS_PER_BOARD + 1)],
            "invalid options": [{**widget("w1"), "cfg": "nope"}],
        }
        for reason, board in cases.items():
            with self.subTest(reason=reason):
                with self.assertRaises(DeskError) as raised:
                    validate_widgets(board, 6, KNOWN)
                self.assertIn(reason, str(raised.exception))
        # True is not 1: a boolean coordinate is a bug, not a position.
        with self.assertRaises(DeskError):
            validate_widgets([{**widget("w1"), "x": True}], 6, KNOWN)

    def test_touching_widgets_do_not_overlap(self):
        a = widget("w1", w=2, h=2)
        self.assertFalse(overlaps(a, widget("w2", x=2, w=2, h=2)))
        self.assertFalse(overlaps(a, widget("w2", y=2, w=2, h=2)))
        self.assertTrue(overlaps(a, widget("w2", x=1, y=1, w=2, h=2)))


class StoreTests(unittest.TestCase):
    """The same behaviour the desk has always had, now through its desktop."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="vela-desk-")
        self.root = Path(self.temp.name)
        self.desktops = Desktops(self.root, known_types=lambda: KNOWN)
        self.desktops.prepare()
        self.id = self.desktops.default_id()

    def tearDown(self):
        self.temp.cleanup()

    def test_a_first_run_seeds_the_default_desk(self):
        loaded = self.desktops.boards(self.id)
        self.assertEqual(loaded["revision"], 0)
        self.assertEqual(loaded["boards"], default_boards())
        self.assertEqual([w["type"] for w in loaded["boards"]["phone"]["widgets"]],
                         ["today", "apps"])

    def test_a_desk_nobody_arranged_follows_the_apps_until_somebody_does(self):
        cards = []
        known = KNOWN | {"tasks:today", "notes:recent"}
        desk = Desktops(self.root, known_types=lambda: known, desk_cards=lambda: cards)
        cards.append(card("tasks:today"))
        self.assertIn("tasks:today", places(desk.boards(self.id)["boards"]["desktop"]))

        # Arranging the desktop board is not a decision about the phone's, even
        # when an app had its first thing to say since the page read them both.
        boards = {"desktop": {"cols": 6, "widgets": [widget("w1", "ask", w=4, h=2)]},
                  "phone": {"cols": 2, "widgets": None}}
        cards.append(card("notes:recent"))
        saved = desk.save_boards(self.id, boards, 0)
        now = desk.boards(self.id)
        self.assertEqual(now, saved)
        self.assertTrue(now["boards"]["desktop"]["arranged"])
        self.assertFalse(now["boards"]["phone"]["arranged"])
        self.assertEqual(places(now["boards"]["desktop"]), {"ask": (0, 0, 4, 2)})
        self.assertIn("notes:recent", places(now["boards"]["phone"]))

        # Giving a board back lays it out again, with what there is by then.
        boards["desktop"]["widgets"] = None
        saved = desk.save_boards(self.id, boards, 1)
        self.assertEqual(saved["boards"]["desktop"], default_boards(cards)["desktop"])
        self.assertEqual(desk.boards(self.id)["boards"], default_boards(cards))
        self.assertEqual(desk.store.boards(self.id)["widgets"], {})

    def test_the_desk_an_earlier_vela_wrote_by_itself_is_laid_out_again(self):
        self.desktops.store.save_boards(self.id, copy.deepcopy(FIRST_BOARDS), 0)
        self.assertEqual(self.desktops.boards(self.id)["boards"], default_boards())
        # One widget moved is an arrangement, and is kept as it is.
        moved = copy.deepcopy(FIRST_BOARDS)
        moved["desktop"][4]["h"] = 3
        self.desktops.store.save_boards(self.id, moved, 1)
        boards = self.desktops.boards(self.id)["boards"]
        self.assertEqual(boards["desktop"]["widgets"], moved["desktop"])
        self.assertEqual(boards["phone"], default_boards()["phone"])

    def test_saving_bumps_the_revision(self):
        boards = default_boards()
        self.assertEqual(self.desktops.save_boards(self.id, boards, 0)["revision"], 1)
        self.assertEqual(self.desktops.boards(self.id)["revision"], 1)
        self.assertEqual(self.desktops.save_boards(self.id, boards, 1)["revision"], 2)

    def test_a_stale_revision_is_refused_without_changing_anything(self):
        boards = default_boards()
        self.desktops.save_boards(self.id, boards, 0)
        stale = copy.deepcopy(boards)
        stale["desktop"]["widgets"] = [widget("w1")]
        with self.assertRaises(DesktopConflict) as raised:
            self.desktops.save_boards(self.id, stale, 0)
        # The conflict carries the revision the caller should reload from.
        self.assertEqual(raised.exception.revision, 1)
        self.assertEqual(
            len(self.desktops.boards(self.id)["boards"]["desktop"]["widgets"]),
            len(default_boards()["desktop"]["widgets"]),
        )

    def test_a_damaged_board_is_repaired_rather_than_thrown_away(self):
        # Written straight into the store, the way a hand-edited file or an
        # older schema would arrive: the read path has to cope.
        self.desktops.store.save_boards(
            self.id,
            {
                "desktop": [
                    # Too wide for the board.
                    widget("w1", "apps", x=4, w=6, h=2),
                    # Sits on top of w1 once w1 is pulled back.
                    widget("w2", "clock", x=0, y=0),
                    # Its app is gone.
                    widget("w3", "notes:sync"),
                    # Not a widget at all.
                    "rubbish",
                    {"i": "w5"},
                ],
                "phone": [],
            },
            0,
        )
        loaded = self.desktops.boards(self.id)
        self.assertEqual(loaded["revision"], 1)
        desktop = loaded["boards"]["desktop"]["widgets"]
        # w3 named an uninstalled app's widget and the last two are not widgets
        # at all, so only w1 and w2 survive.
        self.assertEqual([w["i"] for w in desktop], ["w1", "w2"])
        self.assertEqual(desktop[0]["w"], 6, "a too-wide widget is narrowed to the board")
        self.assertEqual(desktop[0]["x"], 0)
        self.assertEqual(desktop[1]["y"], 2, "the widget it landed on is pushed clear")
        for a in desktop:
            for b in desktop:
                self.assertFalse(overlaps(a, b))
        # An empty board the user emptied stays empty.
        self.assertEqual(loaded["boards"]["phone"]["widgets"], [])


class DeskApiTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="vela-desk-api-")
        self.root = Path(self.temp.name)
        self.apps = self.root / "catalog"
        shutil.copytree(ROOT / "tests/fixtures/chat-fixture", self.apps / "chat-fixture")
        (self.apps / "chat-fixture" / "app.json").write_text(json.dumps(copy.deepcopy(base.FIXTURE)))
        self.config = Config(self.root / "data", self.apps, ROOT / "web/dist")
        self.config.ensure_dirs()
        self.client = TestClient(create_app(self.config))
        token = self.client.get("/api/session", headers={"X-Vela-Bootstrap": "1"}).json()["token"]
        self.hub = {"Authorization": "Bearer " + token}

    def tearDown(self):
        self.client.close()
        self.temp.cleanup()

    def test_the_desk_needs_a_hub_session(self):
        self.assertEqual(self.client.get("/api/desk").status_code, 401)
        self.assertEqual(self.client.put("/api/desk", json={}).status_code, 401)

    def test_get_seeds_put_saves_and_a_stale_put_is_409(self):
        first = self.client.get("/api/desk", headers=self.hub).json()
        self.assertEqual(first["revision"], 0)
        boards = first["boards"]
        boards["desktop"]["widgets"] = [widget("w1", "system"), widget("w2", "backups", y=1)]
        saved = self.client.put(
            "/api/desk", headers=self.hub, json={"revision": 0, "boards": boards}
        )
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json()["revision"], 1)
        reloaded = self.client.get("/api/desk", headers=self.hub).json()
        self.assertEqual([w["type"] for w in reloaded["boards"]["desktop"]["widgets"]],
                         ["system", "backups"])

        stale = self.client.put(
            "/api/desk", headers=self.hub, json={"revision": 0, "boards": boards}
        )
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(stale.headers["X-Vela-Desk-Revision"], "1")

    def test_an_invalid_board_is_422_and_changes_nothing(self):
        boards = self.client.get("/api/desk", headers=self.hub).json()["boards"]
        broken = copy.deepcopy(boards)
        broken["desktop"]["widgets"] = [widget("w1", "clock", x=5, w=4)]
        response = self.client.put(
            "/api/desk", headers=self.hub, json={"revision": 0, "boards": broken}
        )
        self.assertEqual(response.status_code, 422)
        self.assertIn("does not fit", response.json()["detail"])
        self.assertEqual(self.client.get("/api/desk", headers=self.hub).json()["revision"], 0)

        # A type no installed app provides is not storable either.
        broken["desktop"]["widgets"] = [widget("w1", "chat-fixture:sync")]
        self.assertEqual(
            self.client.put(
                "/api/desk", headers=self.hub, json={"revision": 0, "boards": broken}
            ).status_code,
            422,
        )


if __name__ == "__main__":
    unittest.main()
