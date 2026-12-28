import assert from 'node:assert/strict';
import { contrast } from '../src/design/color.js';
import bundledThemes from './fixtures/bundled-themes.js';

// The rail and the top bar are drawn over the desktop's picture, and that can be
// any picture at all. Dark words on a light frame are hardest to read over black
// and light words on a dark one over white, so a frame that carries those two
// carries everything between them.
//
// It is measured from what the browser painted, because the picture, the night
// over it, how much of it shows and the frame's own colour only meet there.
const HARDEST = [
  { base: 'light', colour: 'black', dim: 'on' },
  { base: 'dark', colour: 'white', dim: 'on' },
  { base: 'dark', colour: 'white', dim: 'off' },
];

const solid = (colour) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="${colour}"/></svg>`,
  )}`;

/** The colours a screenshot of the page's top left corner has at these points. */
async function coloursAt(page, reader, points) {
  const clip = {
    x: 0,
    y: 0,
    width: Math.max(...points.map(([x]) => x)) + 4,
    height: Math.max(...points.map(([, y]) => y)) + 4,
  };
  const shot = (await page.screenshot({ clip })).toString('base64');
  return reader.evaluate(
    async ([source, places]) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      return places.map(([x, y]) => {
        const [r, g, b] = context.getImageData(x, y, 1, 1).data;
        return `rgb(${r},${g},${b})`;
      });
    },
    [`data:image/png;base64,${shot}`, points],
  );
}

/** What the frame around this page is drawn from, and how much of it shows. */
export const frameOf = (page) =>
  page.evaluate(() => {
    const drawn = getComputedStyle(document.querySelector('.shell'), '::before');
    return {
      picture: drawn.display === 'none' ? 'none' : drawn.backgroundImage,
      shows: Number(drawn.opacity),
    };
  });

/**
 * Everything written on the frame can be read over any picture, in every
 * bundled theme. Leaves the page dressed in the last of them: load it again.
 */
export async function checkFrame(page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // The frame without the words and the icons on it.
  await page.addStyleTag({
    content: `.rail > *, .topbar-lead, .topbar-side, .topbar > .searchbox > * {
      visibility: hidden !important;
    }`,
  });
  const field = await page.locator('.topbar > .searchbox').boundingBox();
  const points = [
    [28, 120],
    [120, 20],
    [Math.round(field.x + field.width / 2), Math.round(field.y + field.height / 2)],
  ];
  const reader = await page.context().newPage();
  for (const theme of bundledThemes) {
    for (const { base, colour, dim } of HARDEST) {
      const tokens = theme.tokens[base];
      if (!tokens) continue;
      await page.evaluate(
        async ([slug, under, values, picture, darken]) => {
          const root = document.documentElement;
          root.dataset.theme = under;
          root.dataset.themeId = slug;
          for (const [name, value] of Object.entries(values)) root.style.setProperty(name, value);
          Object.assign(document.body.dataset, { deskWallpaper: 'custom', deskDim: darken });
          delete document.body.dataset.deskTone;
          document.body.style.setProperty('--desk-wallpaper-custom', `url("${picture}")`);
          // Even with less motion a fade has a first frame, and it is the old one.
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        },
        [theme.slug, base, tokens, solid(colour), dim],
      );
      const [rail, bar, search] = await coloursAt(page, reader, points);
      const name = `${theme.slug}/${base} over ${colour}${dim === 'off' ? ', not darkened' : ''}`;
      // The one built for reading keeps its promise here too.
      const least = theme.slug === 'contraste' ? 7 : 4.5;
      for (const [where, ink, ground, wanted] of [
        ['the rail', '--text', rail, least],
        ['the top bar', '--text', bar, least],
        ['the search field', '--text-dim', search, 4.5],
      ]) {
        const ratio = contrast(tokens[ink], ground);
        assert.ok(ratio >= wanted, `${name}: ${where} measured ${ratio.toFixed(2)}:1`);
      }
    }
  }
  await reader.close();
}
