"""What a desk's boards may contain.

Two boards: `desktop` (six columns) and `phone` (two). They are edited and
stored separately and are never reflowed into one another — an arrangement the
user chose for a 1440px screen is not the arrangement they want in their hand.

The boards themselves belong to a desktop and are stored by `vela/desktops/`.
This module is the authority on their geometry, and on nothing else: the
`validate` / `seed` / `repair-on-read` shape below is what both the PUT path and
the read path call.

A board nobody has arranged is not stored at all. It is laid out each time it is
read, from the apps that have something to show at that moment, so a desk fills
up as apps are added. The first save makes it somebody's own arrangement, and
from then on nothing moves unless they move it. `arranged` on a board that was
read says which of the two it is.

The shape follows ServerKit's `dashboard_service.py` (MIT, same owner). The
geometry rules are the same ones `web/src/desk/grid/layout.js` implements in the
browser: a widget is a rectangle on a fixed column grid, it fits inside the
board, and no two overlap. The server is authoritative — a board that reaches
these functions by any other route than the dashboard still has to be
renderable.
"""

from __future__ import annotations

import json
from typing import Any, Iterable
from .errors_http import Unprocessable

BOARD_VERSION = 1
#: Columns per board, and the only board names there are.
BOARD_COLS = {"desktop": 6, "phone": 2}
#: Enough for a busy desk, few enough that a broken writer cannot grow the file
#: without bound.
MAX_WIDGETS_PER_BOARD = 40

#: The widget types Vela itself provides. Kept in step with
#: `web/src/desk/types.jsx`; app-provided types are passed in per request.
CORE_WIDGET_TYPES = (
    "today",
    "clock",
    "apps",
    "running",
    "ask",
    "needs-you",
    "system",
    "volume",
    "flows",
    "backups",
    "health",
)


class DeskError(Unprocessable):
    """A board that cannot be stored, with the reason to show the user."""

    code = "desk.invalid"


#: The board every Vela up to 0.3.1 wrote down on its first start. It was stored
#: whether or not anyone touched it, so a board that is still exactly this was
#: never arranged, and it is laid out like any other board nobody has arranged.
_FIRST_BOARDS = {
    "desktop": (
        ("clock", 0, 0, 2, 1),
        ("apps", 2, 0, 4, 2),
        ("running", 0, 1, 2, 1),
        ("needs-you", 0, 2, 2, 2),
        ("ask", 2, 2, 4, 2),
    ),
    "phone": (
        ("clock", 0, 0, 2, 1),
        ("needs-you", 0, 1, 2, 1),
        ("apps", 0, 2, 2, 3),
        ("ask", 0, 5, 2, 1),
    ),
}

#: Layouts that are a few lines to read, which is what a large card has room for.
_LINES = ("list", "keyvalue")

#: Widgets the Today card reads: an `agenda` is what is coming up, and a `today`
#: is one app's own day. `dayLines` in `web/src/desk/summaries.js` says how.
_DAY = ("agenda", "today")


def default_boards(cards: Iterable[dict[str, str]] = ()) -> dict[str, Any]:
    """The desk before anyone arranges it.

    What today holds, then what a few apps have to say, then a way to the rest.
    `cards` is what installed apps have published, the ones that matter most
    first: `{"type", "app", "widget", "layout"}`. With none of them this is
    `defaultBoards()` in `web/src/desk/boards.js`, which is what the dashboard
    falls back on when it cannot ask.

    Four of the six columns are used. The rest is left to the picture, and a
    window too narrow for six columns gives its cards the whole width.
    """
    cards = list(cards)
    large, small = _choose(cards)
    # The Today card lists what these say. With none of them it is the date, and
    # a tall card holding a date is mostly empty.
    lines = any(card["widget"] in _DAY and card["type"] != large for card in cards)
    stack = [("today", 2 if lines else 1)]
    if large:
        stack.append((large, 2))
    stack += [(kind, 1) for kind in small]

    # Two columns of cards, each going to the shorter one. The apps close the
    # gap that leaves, or make a row of their own when there is none.
    heights = [0, 0]
    desktop: list[tuple[str, int, int, int, int]] = []
    for kind, rows in stack:
        column = 0 if heights[0] <= heights[1] else 1
        desktop.append((kind, 2 * column, heights[column], 2, rows))
        heights[column] += rows
    left, right = heights
    if left == right:
        desktop.append(("apps", 0, left, 4, 1))
    else:
        desktop.append(("apps", 0 if left < right else 2, min(heights), 2, abs(left - right)))

    phone: list[tuple[str, int, int, int, int]] = []
    below = 0
    for kind, rows in [*stack, ("apps", 2)]:
        phone.append((kind, 0, below, 2, rows))
        below += rows

    return {
        "version": BOARD_VERSION,
        "desktop": _laid_out("desktop", desktop),
        "phone": _laid_out("phone", phone),
    }


def _laid_out(board: str, entries: Iterable[tuple[str, int, int, int, int]]) -> dict[str, Any]:
    return {"cols": BOARD_COLS[board], "widgets": _placed(entries), "arranged": False}


def _choose(cards: list[dict[str, str]]) -> tuple[str | None, list[str]]:
    """Which widgets get a card of their own: one large, up to two small.

    One card an app. An app that calls a widget `today` is saying what there is
    to do today, so the first of those with lines to read is the large one. The
    others, and every `agenda`, have their lines on the Today card already, so
    they are not given a second place.
    """
    lists = [card for card in cards if card["layout"] in _LINES and card["widget"] != "agenda"]
    large = next((card for card in lists if card["widget"] == "today"), None) or next(
        iter(lists), None
    )
    taken = {large["app"]} if large else set()
    small: list[str] = []
    for card in cards:
        if len(small) == 2:
            break
        if card["app"] in taken or card["widget"] in _DAY:
            continue
        taken.add(card["app"])
        # A few lines say more than a number does.
        own = [
            other for other in lists if other["app"] == card["app"] and other["widget"] not in _DAY
        ]
        small.append((own[0] if own else card)["type"])
    return (large["type"] if large else None), small


def never_arranged(board: str, widgets: Any) -> bool:
    """Is this stored board the one an earlier Vela wrote by itself?"""
    if not isinstance(widgets, list):
        return False
    return widgets == _placed(_FIRST_BOARDS[board])


def _placed(entries: Iterable[tuple[str, int, int, int, int]]) -> list[dict[str, Any]]:
    return [_widget(f"w{index}", *entry) for index, entry in enumerate(entries, start=1)]


def _widget(i: str, kind: str, x: int, y: int, w: int, h: int) -> dict[str, Any]:
    return {"i": i, "type": kind, "x": x, "y": y, "w": w, "h": h, "cfg": {}}


def overlaps(a: dict[str, Any], b: dict[str, Any]) -> bool:
    """The same rule as `overlaps` in `layout.js`; a widget never overlaps itself."""
    return (
        a["i"] != b["i"]
        and a["x"] < b["x"] + b["w"]
        and a["x"] + a["w"] > b["x"]
        and a["y"] < b["y"] + b["h"]
        and a["y"] + a["h"] > b["y"]
    )


def _is_index(value: Any) -> bool:
    # bool is an int in Python, and `True` as an x coordinate is a bug, not a 1.
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


def validate_widgets(widgets: Any, cols: int, known_types: set[str]) -> list[dict[str, Any]]:
    """Check one board's widgets, raising DeskError with a usable reason.

    This is the PUT path: the dashboard sends what it drew, and anything that
    would not draw again is refused rather than stored. `repair_widgets` is the
    read path, which is allowed to be lenient because the alternative there is a
    blank desk.
    """
    if not isinstance(widgets, list):
        raise DeskError("widgets must be a list")
    if len(widgets) > MAX_WIDGETS_PER_BOARD:
        raise DeskError(f"a board holds at most {MAX_WIDGETS_PER_BOARD} widgets")
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for entry in widgets:
        if not isinstance(entry, dict):
            raise DeskError("each widget is an object")
        i = entry.get("i")
        kind = entry.get("type")
        if not isinstance(i, str) or not i:
            raise DeskError("each widget needs an id")
        if i in seen:
            raise DeskError(f"two widgets share the id {i}")
        seen.add(i)
        if not isinstance(kind, str) or kind not in known_types:
            raise DeskError(f"unknown widget type {kind!r}")
        x, y, w, h = entry.get("x"), entry.get("y"), entry.get("w"), entry.get("h")
        if not _is_index(x) or not _is_index(y):
            raise DeskError(f"{i} needs whole, non-negative coordinates")
        if not _is_index(w) or not _is_index(h) or w < 1 or h < 1:
            raise DeskError(f"{i} must be at least one cell")
        if x + w > cols:
            raise DeskError(f"{i} does not fit in {cols} columns")
        cfg = entry.get("cfg", {})
        if not isinstance(cfg, dict):
            raise DeskError(f"{i} has invalid options")
        if len(json.dumps(cfg)) > 2000:
            raise DeskError(f"{i} has too many options")
        out.append({"i": i, "type": kind, "x": x, "y": y, "w": w, "h": h, "cfg": cfg})
    for index, a in enumerate(out):
        for b in out[index + 1 :]:
            if overlaps(a, b):
                raise DeskError(f"{a['i']} and {b['i']} overlap")
    return out


def repair_widgets(widgets: Any, cols: int, known_types: set[str]) -> list[dict[str, Any]]:
    """Make a stored board renderable, dropping only what cannot be drawn.

    A widget whose type is gone (its app was uninstalled) is removed; one that
    hangs off the right edge is narrowed and pulled back; overlaps are resolved
    by pushing the later widget down. Refusing to load would cost the user their
    whole arrangement over one bad entry.
    """
    kept: list[dict[str, Any]] = []
    seen: set[str] = set()
    for entry in widgets if isinstance(widgets, list) else []:
        if not isinstance(entry, dict):
            continue
        i, kind = entry.get("i"), entry.get("type")
        if not isinstance(i, str) or not i or i in seen:
            continue
        if not isinstance(kind, str) or kind not in known_types:
            continue
        x, y, w, h = entry.get("x"), entry.get("y"), entry.get("w"), entry.get("h")
        if not all(_is_index(value) for value in (x, y, w, h)) or w < 1 or h < 1:
            continue
        seen.add(i)
        w = min(w, cols)
        cfg = entry.get("cfg")
        kept.append(
            {
                "i": i,
                "type": kind,
                "x": max(0, min(x, cols - w)),
                "y": y,
                "w": w,
                "h": h,
                "cfg": cfg if isinstance(cfg, dict) else {},
            }
        )
        if len(kept) >= MAX_WIDGETS_PER_BOARD:
            break
    kept.sort(key=lambda entry: (entry["y"], entry["x"]))
    placed: list[dict[str, Any]] = []
    for entry in kept:
        while any(overlaps(other, entry) for other in placed):
            entry["y"] += 1
        placed.append(entry)
    return placed
