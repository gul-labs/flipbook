import { expect, test, type Page } from '@playwright/test';
import { BOOK_ORIGIN, mountBook, type CustomBook } from './custom-book';

/**
 * A press on a page is a click until it moves, then a drag.
 *
 * The engine captured the pointer on every `pointerdown`, and a captured
 * pointer's `click` is dispatched at the capturing element: a word with its own
 * handler never heard a mouse click. Only a browser implements that, so the
 * other half, that a drag still survives leaving the book, is proved here too.
 */

const at = (x: number, y: number): [number, number] => [BOOK_ORIGIN + x, BOOK_ORIGIN + y];

/** Page 1 of 3 is open. It counts the clicks its `#target` hears. */
async function open(page: Page, html: string, options: CustomBook['options'] = {}): Promise<void> {
  await mountBook(page, {
    pages: ['one', html, 'three'],
    options: { flippingTime: 300, initialPage: 1, ...options },
  });
  await page.evaluate(() => {
    document.body.dataset['clicks'] = '0';
    document.querySelector('#target')?.addEventListener('click', () => {
      document.body.dataset['clicks'] = String(Number(document.body.dataset['clicks']) + 1);
    });
  });
}

const book = (page: Page): Promise<{ state: string; index: number }> =>
  page.evaluate(() => {
    const { flipbook } = window as unknown as {
      flipbook: { getState(): string; getCurrentPageIndex(): number };
    };
    return { state: flipbook.getState(), index: flipbook.getCurrentPageIndex() };
  });

const WORD = '<p id="target" style="margin:0;height:380px">word</p>';

test('a word with its own handler hears a mouse click', async ({ page }) => {
  await open(page, WORD, { flipOnClick: 'never' });
  await page.mouse.click(...at(150, 200));
  await expect(page.locator('body')).toHaveAttribute('data-clicks', '1');
  expect(await book(page)).toEqual({ state: 'read', index: 1 });
});

test('a click that turns the page is still heard by the page', async ({ page }) => {
  await open(page, WORD);
  await page.mouse.click(...at(280, 200));
  await expect(page.locator('body')).toHaveAttribute('data-clicks', '1');
  await expect.poll(() => book(page)).toEqual({ state: 'read', index: 2 });
});

test('a real button works with respectInteractiveContent off', async ({ page }) => {
  await open(page, '<button id="target" style="width:280px;height:300px">x</button>', {
    respectInteractiveContent: false,
    flipOnClick: 'never',
  });
  await page.mouse.click(...at(150, 150));
  await expect(page.locator('body')).toHaveAttribute('data-clicks', '1');
});

test('a drag keeps folding outside the book, and a release out there turns the page', async ({
  page,
}) => {
  await open(page, WORD);
  await page.mouse.move(...at(290, 380));
  await page.mouse.down();
  await page.mouse.move(...at(200, 380), { steps: 4 });
  // Below the book, then across: every one of these is off the block.
  await page.mouse.move(...at(200, 520), { steps: 4 });
  const fold = (): Promise<string> =>
    page.evaluate(() => document.querySelector<HTMLElement>('[data-stf-clone]')!.style.transform);
  const before = await fold();
  await page.mouse.move(...at(60, 520), { steps: 4 });
  expect((await book(page)).state).toBe('user_fold');
  await expect.poll(fold).not.toBe(before);

  await page.mouse.move(...at(-15, 520), { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => book(page)).toEqual({ state: 'read', index: 2 });
});

test('a flick whose first move is already outside is a drag, not a lost press', async ({
  page,
}) => {
  await open(page, WORD);
  await page.mouse.move(...at(150, 390));
  await page.mouse.down();
  await page.mouse.move(...at(150, 450));
  await page.mouse.move(...at(60, 450), { steps: 3 });
  expect((await book(page)).state).toBe('user_fold');
  await page.mouse.up();
  await expect.poll(async () => (await book(page)).state).toBe('read');

  // Nothing is left holding the pointer: a hover does not drag the page.
  await page.mouse.move(...at(150, 200), { steps: 3 });
  expect((await book(page)).state).toBe('read');
});

test('a quick mouse swipe turns the page', async ({ page }) => {
  await open(page, WORD);
  await page.mouse.move(...at(200, 200));
  await page.mouse.down();
  await page.mouse.move(...at(100, 200), { steps: 2 });
  await page.mouse.up();
  await expect.poll(() => book(page)).toEqual({ state: 'read', index: 2 });
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true });

  test('a tap is heard by the word under it', async ({ page }) => {
    await open(page, WORD, { flipOnClick: 'never' });
    await page.touchscreen.tap(...at(150, 200));
    await expect(page.locator('body')).toHaveAttribute('data-clicks', '1');
  });

  test('a drag starting on a word is not cancelled by the capture moving to the book', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'only CDP can drag a real touch');
    await open(page, WORD);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: [number, number][]) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points.map(([x, y]) => ({ x, y })),
      });

    await touch('touchStart', [at(280, 200)]);
    for (const x of [260, 230, 200, 160, 120]) {
      await touch('touchMove', [at(x, 200)]);
      await page.waitForTimeout(80);
    }
    expect((await book(page)).state).toBe('user_fold');
    for (const x of [60, 10, -15]) await touch('touchMove', [at(x, 200)]);
    await touch('touchEnd', []);
    await expect.poll(() => book(page)).toEqual({ state: 'read', index: 2 });
  });
});
