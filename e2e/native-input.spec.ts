import { expect, test, type Page } from '@playwright/test';
import { BOOK_ORIGIN, mountBook, type CustomBook } from './custom-book';

/**
 * The browser's own behaviour inside a page: links, scrollbars, secondary
 * buttons. jsdom has no hit testing, no scrollbars and no default actions, so
 * "the page did not turn" is only half of each claim there. Here the link
 * navigates, the scroller scrolls.
 */

// Playwright hides scrollbars in headless Chromium.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const PAGE_TURN = { flippingTime: 200, initialPage: 1 } as const;

/** Page 1 of 3 is open and holds `html`; the book fills 300×400 at the origin. */
const openWith = (page: Page, html: string, options: CustomBook['options'] = {}): Promise<void> =>
  mountBook(page, { pages: ['one', html, 'three'], options: { ...PAGE_TURN, ...options } });

/** Where the book is once whatever the input started has finished. */
async function settledPage(page: Page): Promise<number> {
  await page.waitForTimeout(PAGE_TURN.flippingTime + 200);
  return page.evaluate(() => {
    const { flipbook } = window as unknown as {
      flipbook: { getCurrentPageIndex(): number; getState(): string };
    };
    if (flipbook.getState() !== 'read') throw new Error(`still ${flipbook.getState()}`);
    return flipbook.getCurrentPageIndex();
  });
}

const at = (x: number, y: number): [number, number] => [BOOK_ORIGIN + x, BOOK_ORIGIN + y];

test.describe('a click on a control does what the control does, and no more', () => {
  const PIXEL =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='280' height='280'/%3E";
  const LINKS = {
    'image map': `<img usemap="#m" width="280" height="280" src="${PIXEL}"><map name="m"><area shape="rect" coords="150,100,280,200" href="#hit"></map>`,
    'svg xlink:href':
      '<svg width="280" height="280"><a xlink:href="#hit"><rect x="150" y="100" width="130" height="100" /></a></svg>',
  };

  for (const [name, html] of Object.entries(LINKS)) {
    test(name, async ({ page }) => {
      await openWith(page, html);
      await page.mouse.click(...at(220, 150));

      expect(await settledPage(page)).toBe(1);
      expect(new URL(page.url()).hash).toBe('#hit');
    });
  }

  test('a button in a shadow root; the text beside it still turns the page', async ({ page }) => {
    await openWith(page, '<my-widget></my-widget>');
    await page.evaluate(() => {
      const root = document.querySelector('my-widget')!.attachShadow({ mode: 'open' });
      root.innerHTML =
        '<button style="display:block;width:280px;height:200px">x</button><p style="height:100px">text</p>';
      root.querySelector('button')!.addEventListener('click', () => {
        document.body.dataset['clicked'] = '1';
      });
    });

    await page.mouse.click(...at(220, 100));
    expect(await settledPage(page)).toBe(1);
    await expect(page.locator('body')).toHaveAttribute('data-clicked', '1');

    await page.mouse.click(...at(220, 260));
    expect(await settledPage(page)).toBe(2);
  });
});

test.describe('a scrollbar scrolls the page it is on, it does not turn it', () => {
  // macOS overlays scrollbars. A styled `::-webkit-scrollbar` is a classic one
  // in both engines: it takes 16 px. `height` is for the horizontal one, which
  // is otherwise as high as the platform likes, or not there at all.
  const scroller = (style = ''): string => `
    <style>
      .scroller { box-sizing: border-box; height: 400px; overflow: auto; ${style} }
      .scroller::-webkit-scrollbar { width: 16px; height: 16px; background: #ccc; }
      .scroller::-webkit-scrollbar-thumb { background: #333; }
    </style>
    <div class="scroller"><div style="height:2000px">text</div></div>`;

  async function drag(page: Page, x: number): Promise<void> {
    await page.mouse.move(...at(x, 40));
    await page.mouse.down();
    await page.mouse.move(...at(x, 100), { steps: 6 });
    await page.mouse.up();
  }

  const gutter = (page: Page): Promise<number> =>
    page.locator('.scroller').evaluate((el) => (el as HTMLElement).offsetWidth - el.clientWidth);

  for (const [side, style, x] of [
    ['right', '', 292],
    ['left, in a right-to-left scroller', 'direction: rtl;', 8],
  ] as const) {
    test(`on the ${side}`, async ({ page, browserName }) => {
      await openWith(page, scroller(style));
      expect(await gutter(page)).toBe(16);

      await drag(page, x);

      expect(await settledPage(page)).toBe(1);
      // WebKit's harness does not deliver mouse input to a scrollbar thumb.
      if (browserName === 'chromium') {
        expect(await page.locator('.scroller').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      }
    });
  }

  test('the horizontal one, along the bottom', async ({ page }) => {
    await openWith(page, scroller().replace('height:2000px', 'height:100px;width:2000px'));
    const bar = await page
      .locator('.scroller')
      .evaluate((el) => (el as HTMLElement).offsetHeight - el.clientHeight);
    expect(bar).toBe(16);

    await page.mouse.click(...at(280, 392));
    expect(await settledPage(page)).toBe(1);
  });

  // Four different borders, so that no one of them can stand in for another, and
  // presses on the first pixel past where a bar ends or would be.
  const FRAME = 'border: solid; border-width: 14px 12px 16px 10px;';

  // Each press lands on the scroller itself, not on the text inside it.
  for (const [name, style, x, y, landsOn] of [
    ['the padding beside the bar', 'border: 4px solid red; padding: 40px;', 270, 100, 2],
    ['the same, bar on the left', 'direction: rtl; border: 8px solid; padding: 40px;', 28, 100, 0],
    ['a frame that could scroll but need not', 'border: 12px solid; height: 2040px;', 294, 100, 2],
    ['its left border, bar on the left', `${FRAME} direction: rtl;`, 6, 100, 0],
    ['its top border', FRAME, 200, 6, 2],
    ['its bottom border', FRAME, 200, 385, 2],
    ['its right border, beyond the bar', FRAME, 289, 200, 2],
  ] as const) {
    test(`a press on ${name} still turns the page`, async ({ page }) => {
      await openWith(page, scroller(style));
      await page.mouse.click(...at(x, y));
      expect(await settledPage(page)).toBe(landsOn);
    });
  }
});
