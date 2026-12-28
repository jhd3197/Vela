// How tall a row of each board is, and the space between two of them.
//
// The board draws with these, and a card works out with them how many lines it
// has room for. A list then ends on a whole line rather than through the middle
// of one, and nothing on the desk needs a scrollbar of its own.

export const ROW_HEIGHT = { desktop: 150, phone: 120 };
export const ROW_GAP = { desktop: 16, phone: 12 };

// The header a card wears while the desk is being arranged, and the space under
// it. In step with `.desk-frame-head` in `_desk.scss`.
const ARRANGE_HEAD = 36;

/**
 * How many pixels a card of `rows` rows has to draw in. `ctx` is what every
 * widget is told about the desk it is on.
 */
export function cardHeight(rows, ctx) {
  const board = ctx?.phone ? 'phone' : 'desktop';
  const whole = rows * ROW_HEIGHT[board] + (rows - 1) * ROW_GAP[board];
  return ctx?.arranging ? whole - ARRANGE_HEAD : whole;
}

/**
 * How many lines of `line` pixels fit in a card once `taken` pixels of it are
 * spoken for. Never none: a card with one line cut short still says something.
 */
export function linesThatFit(rows, ctx, { taken, line }) {
  return Math.max(1, Math.floor((cardHeight(rows, ctx) - taken) / line));
}

// The line that says how many more there are, with the space over it.
const MORE = 25;

/**
 * How many of `count` rows to draw, for a list that says how many more there are
 * when it cannot show them all.
 */
export function rowsThatFit(count, rows, ctx, { taken, line }) {
  return count <= linesThatFit(rows, ctx, { taken, line })
    ? count
    : linesThatFit(rows, ctx, { taken: taken + MORE, line });
}
