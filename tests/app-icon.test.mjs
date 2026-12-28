import test from "node:test";
import assert from "node:assert/strict";
import {
  artworkKey,
  monogram,
  ID_MARKS,
  CATEGORY_MARKS,
} from "../web/src/appArtworkKey.js";
import {
  contrast,
  parseColor,
  tileColor,
  tileTones,
  toneStyle,
  toOklch,
  windowTones,
} from "../web/src/appTint.js";

test("an app with its own artwork keeps it, whatever its category says", () => {
  for (const id of ID_MARKS) {
    assert.deepEqual(artworkKey({ id, category: "productivity" }), {
      kind: "id",
      key: id,
    });
  }
  // The id wins over a category that would otherwise resolve elsewhere.
  assert.deepEqual(
    artworkKey({ id: "health", category: "connected", name: "Health" }),
    {
      kind: "id",
      key: "health",
    },
  );
});

test("categories resolve however the manifest capitalises them", () => {
  for (const category of CATEGORY_MARKS) {
    assert.deepEqual(artworkKey({ id: "x", category }), {
      kind: "category",
      key: category,
    });
    assert.deepEqual(
      artworkKey({ id: "x", category: category.toUpperCase() }),
      {
        kind: "category",
        key: category,
      },
    );
  }
  // The case that used to fall through to the generic grid.
  assert.deepEqual(artworkKey({ id: "some-tool", category: "Developer" }), {
    kind: "category",
    key: "developer",
  });
});

test("a connected service is identified by its initial, by prefix or category", () => {
  assert.deepEqual(artworkKey({ id: "web--1", name: "GitHub" }), {
    kind: "monogram",
    key: "G",
  });
  assert.deepEqual(
    artworkKey({ id: "anything", category: "connected", name: "jellyfin" }),
    {
      kind: "monogram",
      key: "J",
    },
  );
  // Punctuation and whitespace are skipped; digits count; accents are kept.
  assert.equal(monogram("  ·  home assistant"), "H");
  assert.equal(monogram("1Password"), "1");
  assert.equal(monogram("élan"), "É");
  // A service with no usable name falls back rather than showing an empty tile.
  assert.deepEqual(artworkKey({ id: "web--2", name: "···" }), {
    kind: "unknown",
  });
  assert.deepEqual(artworkKey({ id: "web--3" }), { kind: "unknown" });
});

test("anything unrecognised gets the generic mark", () => {
  for (const app of [
    null,
    undefined,
    {},
    { id: "nope", category: "mystery" },
  ]) {
    assert.deepEqual(artworkKey(app), { kind: "unknown" });
  }
});

test("a declared colour is kept; an app without one gets a stable hue", () => {
  assert.equal(tileColor({ id: "notes", color: "#7c4dee" }), "#7c4dee");

  // Same id, same hue on every render; different ids do not all collapse to one.
  assert.equal(tileColor({ id: "alpha" }), tileColor({ id: "alpha" }));
  const ids = [
    "alpha",
    "beta",
    "gamma",
    "delta",
    "epsilon",
    "zeta",
    "eta",
    "theta",
  ];
  assert.ok(new Set(ids.map((id) => tileColor({ id }))).size > 1);

  // Every derived hue must still be usable as a tile.
  for (const id of [...ids, "", undefined]) {
    assert.ok(tileTones(tileColor({ id })), `${id} should produce tones`);
  }
});

test("colours are read from hex and rgb, and refused otherwise", () => {
  assert.deepEqual(parseColor("#7c4dee"), parseColor("rgb(124, 77, 238)"));
  assert.deepEqual(parseColor("#abc"), parseColor("#aabbcc"));
  assert.deepEqual(parseColor("#7C4DEE"), parseColor("#7c4dee"));
  for (const bad of [
    "",
    null,
    "rebeccapurple",
    "#12345",
    "rgb(1,2)",
    "nonsense",
  ]) {
    assert.equal(parseColor(bad), null);
    assert.equal(tileTones(bad), null, `${bad} should have no tones`);
  }
});

// The colours the first-party apps declare, plus the two a rule has to exist
// for: Travel's yellow, which white cannot be read on, and a grey.
const DECLARED = [
  "#7c4dee",
  "#9184d9",
  "#2bb6d8",
  "#21a377",
  "#f2b705",
  "#75798c",
  "#8b5cf6",
  "#a59c8b",
  "#1f2a5c",
];

test("a tile is the app's own colour, with a mark that can be seen on it", () => {
  // Dark enough for white already: the colour is used exactly as declared.
  assert.deepEqual(tileTones("#7c4dee"), { tile: "#7c4dee", ink: "#ffffff" });
  assert.deepEqual(tileTones("#1f2a5c"), { tile: "#1f2a5c", ink: "#ffffff" });

  // A yellow keeps its colour and takes a dark mark. Darkened until white could
  // be read on it, it would be a brown nobody chose.
  const travel = tileTones("#f2b705");
  assert.equal(travel.tile, "#f2b705");
  assert.notEqual(travel.ink, "#ffffff");

  // A middling one is deepened, and only as far as it takes: same hue, and
  // still recognisably the colour that was declared.
  const health = tileTones("#2bb6d8");
  assert.equal(health.ink, "#ffffff");
  const [before, after] = [toOklch(parseColor("#2bb6d8")), toOklch(parseColor(health.tile))];
  assert.ok(after.L < before.L && before.L - after.L < 0.12, "deepened a little");
  assert.ok(Math.abs(after.h - before.h) < 0.06, "the hue is what identifies the app");

  // A mark is found by its shape, so it is held to 3:1 as graphics are.
  for (const color of DECLARED) {
    const { tile, ink } = tileTones(color);
    assert.ok(contrast(tile, ink) >= 3, `${color}: ${contrast(tile, ink).toFixed(2)}:1`);
  }
});

test("window tones normalise lightness so every bar carries the same text", () => {
  // Apps choose colours that differ in lightness as much as in hue, and one
  // white title has to be readable in all of them.
  const spread = (name) => {
    const all = DECLARED.map((color) => toOklch(parseColor(windowTones(color)[name])).L);
    return Math.max(...all) - Math.min(...all);
  };
  for (const name of ["frame", "bar", "mark", "frameDark", "barDark", "markDark"]) {
    assert.ok(spread(name) < 0.03, `${name} should land together, spread was ${spread(name)}`);
  }
  for (const color of DECLARED) {
    const tones = windowTones(color);
    // In front the title is white on the deep frame, in both themes. Behind it
    // is written in the app's own colour on a quieter bar. All of it is text.
    const pairs = [
      [tones.frame, "#ffffff"],
      [tones.frameDark, "#ffffff"],
      [tones.bar, tones.mark],
      [tones.barDark, tones.markDark],
    ];
    for (const [ground, ink] of pairs) {
      const ratio = contrast(ground, ink);
      assert.ok(ratio >= 4.5, `${color}: ${ink} on ${ground} is ${ratio.toFixed(2)}:1`);
    }
  }
  assert.equal(windowTones("nonsense"), null);
});

test("tones stay inside sRGB instead of clipping to neon", () => {
  // Pale cyan and green at a quiet bar's lightness do not exist in sRGB. Chroma
  // has to come down; clipping the channels instead is what made them glow.
  for (const color of ["#2bb6d8", "#21a377", "#00ff00", "#ff0000"]) {
    for (const tone of [...Object.values(tileTones(color)), ...Object.values(windowTones(color))]) {
      const rgb = parseColor(tone);
      assert.ok(rgb, `${tone} should parse`);
      assert.ok(
        rgb.every((channel) => channel >= 0 && channel <= 1),
        `${color} produced an out-of-range tone ${tone}`,
      );
    }
  }
  // A grey app stays grey: chroma is capped, never invented.
  assert.ok(
    toOklch(parseColor(windowTones("#75798c").frame)).C < 0.04,
    "a grey app must not become colourful",
  );
});

test("a window's tones reach the stylesheet as custom properties", () => {
  const style = toneStyle("#7c4dee");
  assert.deepEqual(Object.keys(style).sort(), [
    "--tone-bar",
    "--tone-bar-dark",
    "--tone-frame",
    "--tone-frame-dark",
    "--tone-mark",
    "--tone-mark-dark",
  ]);
  assert.equal(style["--tone-frame"], windowTones("#7c4dee").frame);
  assert.equal(toneStyle(null), undefined);
});

// The brand palette, checked as numbers rather than trusted as hex. Vela's
// violet is what its own tools and a new project start from, so it has to clear
// the same contrast bar every other tile does.
const DEFAULT_APP_COLOR = "#7b4dff";

test("the default app tint stays readable on its own tile", () => {
  const { tile, ink } = tileTones(DEFAULT_APP_COLOR);
  // 4.5:1 is the bar for text, and a connected service's mark is a letter.
  assert.ok(contrast(tile, ink) >= 4.5, `contrast was ${contrast(tile, ink).toFixed(2)}:1`);
});

test("the accent Vela writes text in clears 4.5:1 on the surface behind it", () => {
  // These mirror `_tokens.scss`. The raw violet clears the bar on white, which
  // is why it can be `--accent`; `--accent-strong` is what tinted grounds use.
  assert.ok(contrast("#7b4dff", "#ffffff") >= 4.5, "light --accent on a card");
  assert.ok(
    contrast("#5b2edb", "#efe6ff") >= 4.5,
    "light --accent-strong on --accent-soft",
  );
  assert.ok(contrast("#a78bff", "#1d2939") >= 4.5, "dark --accent on a card");
  assert.ok(
    contrast("#c9b0ff", "#1d2939") >= 4.5,
    "dark --accent-strong on a card",
  );
  // The running dot is a graphic, not text, so it is held to 3:1 instead.
  assert.ok(contrast("#1595b6", "#ffffff") >= 3, "light --cyan on a card");
  assert.ok(contrast("#2fd3f6", "#1d2939") >= 3, "dark --cyan on a card");
});

test("catalog and installed tiles use distinct developer marks", () => {
  for (const id of ["github", "serverkit"]) {
    for (const installed of [true, false]) {
      assert.deepEqual(artworkKey({ id, category: "developer", installed }), { kind: "id", key: id });
    }
  }
});
