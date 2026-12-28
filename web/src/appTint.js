// Tile and window colours derived from an app's declared colour.
//
// The tile is the app's own colour, solid, with a white mark on it, which is
// what the icons apps ship already look like. Its window is framed in the same
// hue. There lightness is normalised in OKLab, because apps choose colours that
// differ in lightness as much as in hue and every bar has to carry the same
// white text; hue, the part that identifies the app, is untouched. Chroma is
// only capped, never raised, so a deliberately grey app stays grey instead of
// being invented into a colour.

const WHITE = '#ffffff';
// What a mark is drawn in on a tile too pale for white, such as a yellow one.
const DARK_INK = '#241c00';
// A mark is found by its shape as well as its value, so it needs 3:1.
const MARK_CONTRAST = 3.05;

// The window in front, the bar of one behind it, and what is written on that
// bar. `share` is how much of the hue's own chroma is kept.
const FRAME = {
  light: { L: 0.43, max: 0.15, share: 1 },
  dark: { L: 0.37, max: 0.11, share: 1 },
};
const BAR = {
  light: { L: 0.905, max: 0.17, share: 0.4 },
  dark: { L: 0.345, max: 0.17, share: 0.5 },
};
const MARK = {
  light: { L: 0.45, max: 0.17, share: 1 },
  dark: { L: 0.84, max: 0.17, share: 1 },
};

function srgbToLinear(value) {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value) {
  return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
}

// Accepts #rgb, #rrggbb and rgb()/rgba() so a colour that reached the browser
// as a computed value still resolves. Anything else returns null and the
// caller falls back.
export function parseColor(input) {
  const text = String(input || '').trim();
  const hex = text.replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    return [0, 1, 2].map((i) => parseInt(hex[i] + hex[i], 16) / 255);
  }
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  }
  const rgb = text.match(/^rgba?\(([^)]+)\)$/i);
  if (rgb) {
    const parts = rgb[1]
      .split(/[\s,/]+/)
      .filter(Boolean)
      .slice(0, 3);
    if (parts.length === 3) {
      const values = parts.map((part) =>
        part.endsWith('%') ? parseFloat(part) / 100 : parseFloat(part) / 255,
      );
      if (values.every((value) => Number.isFinite(value))) return values;
    }
  }
  return null;
}

export function toOklch([r, g, b]) {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L, C: Math.hypot(A, B), h: Math.atan2(B, A) };
}

function toLinearRgb({ L, C, h }) {
  const A = C * Math.cos(h);
  const B = C * Math.sin(h);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const EPSILON = 1e-4;

function inGamut(rgb) {
  return rgb.every((value) => value >= -EPSILON && value <= 1 + EPSILON);
}

// A pale cyan at the lightness we want does not exist in sRGB, and clipping
// the channels turns it neon. Reduce chroma until the colour fits instead, so
// every wash stays as quiet as it was asked to be.
export function fromOklch({ L, C, h }) {
  let rgb = toLinearRgb({ L, C, h });
  if (!inGamut(rgb)) {
    let low = 0;
    let high = C;
    for (let i = 0; i < 18; i += 1) {
      const mid = (low + high) / 2;
      if (inGamut(toLinearRgb({ L, C: mid, h }))) low = mid;
      else high = mid;
    }
    rgb = toLinearRgb({ L, C: low, h });
  }
  return `#${rgb
    .map((value) => {
      const byte = Math.round(Math.min(1, Math.max(0, linearToSrgb(value))) * 255);
      return byte.toString(16).padStart(2, '0');
    })
    .join('')}`;
}

// An app that declares no colour of its own used to share a single violet
// with every other undeclared app, which made them indistinguishable. Derive a
// stable hue from the id instead. An app that does declare a colour keeps it.
const FALLBACK_HUES = [
  '#7c4dee',
  '#2bb6d8',
  '#21a377',
  '#d08a2e',
  '#d5483a',
  '#4d7ceb',
  '#b4569e',
  '#5f9e35',
];

export function fallbackHue(id) {
  const key = String(id || '');
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return FALLBACK_HUES[hash % FALLBACK_HUES.length];
}

export function tileColor(app) {
  return app?.color || fallbackHue(app?.id);
}

function luminance(rgb) {
  const [r, g, b] = rgb.map(srgbToLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast between two colours, or 0 when either cannot be read. */
export function contrast(a, b) {
  const one = parseColor(a);
  const two = parseColor(b);
  if (!one || !two) return 0;
  const [light, dark] = [luminance(one), luminance(two)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/**
 * An app's tile: its ground, and the ink its mark is drawn in.
 *
 * The declared colour is used as it is wherever white reads on it. A pale one
 * (yellow) takes dark ink; a middling one is deepened just far enough to carry
 * white, so a tile never has a mark nobody can see.
 */
export function tileTones(color) {
  const rgb = parseColor(color);
  if (!rgb) return null;
  const lch = toOklch(rgb);
  let tile = fromOklch(lch);
  if (contrast(tile, WHITE) >= MARK_CONTRAST) return { tile, ink: WHITE };
  if (lch.L > 0.75) return { tile, ink: DARK_INK };
  while (contrast(tile, WHITE) < MARK_CONTRAST) {
    lch.L -= 0.01;
    tile = fromOklch(lch);
  }
  return { tile, ink: WHITE };
}

/**
 * An app's window: the deep frame of the one in front, the pale bar of the ones
 * behind it, and the ink for that bar. Returned for both themes so the
 * stylesheet can switch without recomputing.
 */
export function windowTones(color) {
  const rgb = parseColor(color);
  if (!rgb) return null;
  const { C, h } = toOklch(rgb);
  const tone = ({ L, max, share }) => fromOklch({ L, C: Math.min(C, max) * share, h });
  return {
    frame: tone(FRAME.light),
    bar: tone(BAR.light),
    mark: tone(MARK.light),
    frameDark: tone(FRAME.dark),
    barDark: tone(BAR.dark),
    markDark: tone(MARK.dark),
  };
}

/** The same tones as custom properties, for the element that is the window. */
export function toneStyle(color) {
  const tones = windowTones(color);
  if (!tones) return undefined;
  return Object.fromEntries(
    Object.entries(tones).map(([name, value]) => [
      `--tone-${name.replace('Dark', '-dark')}`,
      value,
    ]),
  );
}
