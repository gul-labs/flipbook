import { expect, test, type Page } from '@playwright/test';
import { BOOK_ORIGIN, mountBook, tick } from './custom-book';

/**
 * Hard leaves in a right-to-left book, by pixels.
 *
 * A soft fold is re-anchored to the leaf it pulls; a hard leaf turns about an
 * axis, and in portrait that axis was the left edge whatever the reading
 * direction. Turning forward, the leaf stood edge-on and left the page blank;
 * turning back, the CURRENT page swung away and the previous one never came.
 * Every transform on the way was well formed, so only the pixels show it.
 *
 * The claim is one sentence: a right-to-left turn is the left-to-right turn
 * seen in a mirror. The left-to-right side is pinned to literal frames, so the
 * two cannot be wrong together.
 */

const PAGE_COLOURS = ['#d00', '#0c0', '#00d', '#dd0', '#0cc', '#c0c'];
const COLUMNS = 10;

/**
 * Which page each column of the book shows, left to right, as one digit per
 * column; `-` is the backdrop. A column is sampled at its middle.
 */
async function columns(page: Page, width: number): Promise<string> {
  const shot = await page.screenshot({
    clip: { x: BOOK_ORIGIN, y: BOOK_ORIGIN, width, height: 400 },
  });
  return page.evaluate(
    async ({ url, count, colours }) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      const at = (x: number, y: number): number[] => [...context.getImageData(x, y, 1, 1).data];

      const palette = colours.map((colour) => {
        context.fillStyle = colour;
        context.fillRect(0, 0, 1, 1);
        return at(0, 0);
      });
      context.drawImage(image, 0, 0);

      return Array.from({ length: count }, (_, i) => {
        const seen = at(Math.floor(((i + 0.5) * image.width) / count), image.height >> 1);
        const match = palette.findIndex((c) => c.every((v, ch) => Math.abs(v - seen[ch]!) < 40));
        return match < 0 ? '-' : String(match);
      }).join('');
    },
    {
      url: `data:image/png;base64,${shot.toString('base64')}`,
      count: COLUMNS,
      colours: PAGE_COLOURS,
    },
  );
}

type Turn = { layout: 'portrait' | 'landscape'; method: 'flipNext' | 'flipPrev' };

const width = ({ layout }: Turn): number => (layout === 'portrait' ? 300 : 600);

async function open(page: Page, turn: Turn, readingDirection: 'ltr' | 'rtl'): Promise<void> {
  await mountBook(page, {
    pages: PAGE_COLOURS.map((c) => `<div style="height:400px;background:${c}"></div>`),
    hard: true,
    hostWidth: width(turn),
    manualFrames: true,
    options: { readingDirection, initialPage: 2, flippingTime: 1000, drawShadow: false },
  });
}

/** The book at rest, then every 150 ms of a one-second turn, then at rest. */
async function film(page: Page, turn: Turn, readingDirection: 'ltr' | 'rtl'): Promise<string[]> {
  await open(page, turn, readingDirection);
  const frames = [await columns(page, width(turn))];

  await page.evaluate((method) => {
    void (window as unknown as { flipbook: Record<string, () => unknown> }).flipbook[method]!();
  }, turn.method);
  await tick(page, 16);
  for (let i = 0; i < 6; i += 1) {
    await tick(page, 150);
    frames.push(await columns(page, width(turn)));
  }
  for (const ms of [200, 16, 16]) await tick(page, ms);
  frames.push(await columns(page, width(turn)));
  return frames;
}

const mirrored = (frames: string[]): string[] => frames.map((f) => [...f].reverse().join(''));

const TURNS: Array<Turn & { before: string; after: string }> = [
  { layout: 'portrait', method: 'flipNext', before: '2222222222', after: '3333333333' },
  { layout: 'portrait', method: 'flipPrev', before: '2222222222', after: '1111111111' },
  { layout: 'landscape', method: 'flipNext', before: '2222233333', after: '4444455555' },
  { layout: 'landscape', method: 'flipPrev', before: '2222233333', after: '0000011111' },
];

for (const turn of TURNS) {
  test(`${turn.layout} ${turn.method}: right-to-left mirrors left-to-right`, async ({ page }) => {
    const ltr = await film(page, turn, 'ltr');
    const rtl = await film(page, turn, 'rtl');

    expect(ltr[0]).toBe(turn.before);
    expect(ltr[ltr.length - 1]).toBe(turn.after);
    // The turn was really filmed in progress: some frame shows both pages.
    expect(ltr.filter((f) => new Set(f).size > new Set(turn.before).size).length).toBeGreaterThan(
      0,
    );
    // The reader never looks through the book.
    expect(ltr.join('')).not.toContain('-');

    expect(mirrored(rtl)).toEqual(ltr);
  });
}

test('portrait: a hard leaf dragged by hand follows the pointer from its free edge', async ({
  page,
}) => {
  const turn: Turn = { layout: 'portrait', method: 'flipNext' };
  const drag = async (readingDirection: 'ltr' | 'rtl'): Promise<string[]> => {
    await open(page, turn, readingDirection);
    // Distance from the FREE edge: the right one, or the left one under rtl.
    const x = (d: number): number => BOOK_ORIGIN + (readingDirection === 'rtl' ? d : 300 - d);
    const y = BOOK_ORIGIN + 380;
    const frames: string[] = [];
    await page.mouse.move(x(8), y);
    await page.mouse.down();
    for (const d of [70, 130, 200, 250]) {
      await page.mouse.move(x(d), y, { steps: 3 });
      await tick(page, 16);
      frames.push(await columns(page, 300));
    }
    await page.mouse.up();
    return frames;
  };

  const ltr = await drag('ltr');
  const rtl = await drag('rtl');

  // Hinged on the left edge, the leaf uncovers the next page from the right.
  expect(ltr.some((f) => /^2+3+$/.test(f))).toBe(true);
  expect(mirrored(rtl)).toEqual(ltr);
});
