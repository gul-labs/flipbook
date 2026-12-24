/**
 * Mount a purpose-built book in the vanilla example.
 *
 * The example's own four pages cannot express every bug: a hard right-to-left
 * leaf, a page with a scrollbar, a control inside a shadow root. The example
 * exposes its live book as `window.flipbook`, so the same shipped engine is
 * reached through its constructor and given other pages, without adding demo
 * markup nobody but a test would want.
 */
import { expect, type Page } from '@playwright/test';
import type { FlipOptions, PageFlip } from '@gullabs/flipbook-core';

export type CustomBook = {
  /** `innerHTML` of each page; page `i` gets `id="p<i>"`. */
  pages: string[];
  options?: Partial<FlipOptions>;
  /** Width of the box around the host. A page is 300×400. Default: portrait. */
  hostWidth?: number;
  hard?: boolean;
  /** Drive `requestAnimationFrame` by hand through {@link tick}. */
  manualFrames?: boolean;
};

/** Page-side globals the helpers below leave behind. */
type Fixture = { flipbook: PageFlip; tick: (ms: number) => void };

/** Left / top of the book inside the viewport. */
export const BOOK_ORIGIN = 20;

export async function mountBook(page: Page, book: CustomBook): Promise<void> {
  if (book.manualFrames === true) {
    await page.addInitScript(() => {
      let queue: FrameRequestCallback[] = [];
      let now = 1000;
      window.requestAnimationFrame = (callback) => queue.push(callback);
      window.cancelAnimationFrame = () => {
        queue = [];
      };
      (window as unknown as Fixture).tick = (ms) => {
        now += ms;
        const due = queue;
        queue = [];
        for (const callback of due) callback(now);
      };
    });
  }
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto('/?reducedMotion=0');
  await expect(page.locator('body[data-ready="1"]')).toBeAttached();

  await page.evaluate(
    ({ pages, options, hostWidth, hard, origin }) => {
      const w = window as unknown as Fixture;
      const Engine = w.flipbook.constructor as typeof PageFlip;
      w.flipbook.destroy();

      document.body.innerHTML = '';
      document.body.style.cssText = 'margin:0;background:#888';
      const box = document.createElement('div');
      box.style.cssText = `width:${hostWidth}px;margin:${origin}px`;
      const host = box.appendChild(document.createElement('div'));
      document.body.append(box);
      host.append(
        ...pages.map((html, i) => {
          const leaf = document.createElement('div');
          leaf.id = `p${i}`;
          if (hard) leaf.dataset['density'] = 'hard';
          leaf.innerHTML = html;
          return leaf;
        }),
      );

      w.flipbook = new Engine(host, {
        width: 300,
        height: 400,
        sizing: 'fixed',
        respectReducedMotion: false,
        ...options,
      });
      w.flipbook.loadFromHTML([...host.children] as HTMLElement[]);
    },
    {
      pages: book.pages,
      options: book.options ?? {},
      hostWidth: book.hostWidth ?? 300,
      hard: book.hard ?? false,
      origin: BOOK_ORIGIN,
    },
  );

  if (book.manualFrames === true) {
    await tick(page, 16);
    await tick(page, 16);
  }
  await expect(page.locator('.stf__item.--shown').first()).toBeAttached();
}

/** Advance a `manualFrames` book by one frame of `ms`. */
export function tick(page: Page, ms: number): Promise<void> {
  return page.evaluate((step) => {
    (window as unknown as Fixture).tick(step);
  }, ms);
}
