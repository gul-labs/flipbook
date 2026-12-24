/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Whatever a page's own code does while the engine writes to it, and whatever
 * the host does next, a book at rest shows the pages it says it shows, and no
 * page outside a book is left with the engine's `--shown`.
 *
 * Random books, random requests, and pages that make requests of their own from
 * every callback a custom element has. A failure names its seed: put that seed in
 * `FIRST` with `SEEDS = 1` and no `RARE` to run it alone.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { PageFlip, PageFlipError } from '@gullabs/flipbook-core';

const FIRST = 0;
const SEEDS = 2000;
/** Defects that only a longer run found. */
const RARE = [14122, 125333, 125999, 142989, 155108, 176425];

/** What a page does when one of its callbacks runs. */
let react: (() => void) | null = null;
/** Every page made for this seed. */
let made: HTMLElement[] = [];

beforeAll(() => {
  customElements.define(
    'wild-page',
    class extends HTMLElement {
      static observedAttributes = ['class', 'style'];
      connectedCallback(): void {
        react?.();
      }
      disconnectedCallback(): void {
        react?.();
      }
      attributeChangedCallback(): void {
        react?.();
      }
    },
  );
});

let frames = new Map<number, (time: number) => void>();
let nextFrame = 1;
let now = 0;
const uncaught: unknown[] = [];
const onError = (event: ErrorEvent): void => {
  event.preventDefault();
  uncaught.push(event.error);
};

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (run: (time: number) => void) => {
    frames.set(nextFrame, run);
    return nextFrame++;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  window.addEventListener('error', onError);
});

afterEach(() => {
  react = null;
  window.removeEventListener('error', onError);
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

/** Mulberry32: small, and the same everywhere. */
const randomFrom = (seed: number) => (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

/** Run one seed, and say what is wrong. */
function wrongWith(seed: number): string | null {
  const random = randomFrom(seed);
  const below = (n: number): number => Math.floor(random() * n);
  const chance = (p: number): boolean => random() < p;
  const shuffled = <T>(list: T[]): T[] => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = below(i + 1);
      [list[i], list[j]] = [list[j] as T, list[i] as T];
    }
    return list;
  };

  frames = new Map();
  now = 0;
  made = [];
  react = null;
  uncaught.length = 0;
  document.body.replaceChildren();
  const log: string[] = [];
  const wrong: string[] = [];

  const fresh = (count: number): HTMLElement[] =>
    Array.from({ length: count }, () => {
      const page = document.createElement(chance(0.7) ? 'wild-page' : 'div');
      page.id = `p${made.length}`;
      made.push(page);
      return page;
    });
  const books = [0, 1].map(() => {
    const host = document.createElement('div');
    document.body.append(host);
    const book = new PageFlip(host, {
      width: 200,
      height: 300,
      sizing: 'fixed',
      flippingTime: chance(0.3) ? 0 : 48,
      respectReducedMotion: false,
      usePortrait: chance(0.5),
      hardCovers: chance(0.3),
      readingDirection: chance(0.3) ? 'rtl' : 'ltr',
    });
    book.loadFromHTML(fresh(2 + below(7)));
    return book;
  }) as [PageFlip, PageFlip];

  const pagesOf = (book: PageFlip): HTMLElement[] =>
    book.isDestroyed()
      ? []
      : Array.from(
          { length: book.getPageCount() },
          (_, i) => book.getPageElement(i) as HTMLElement,
        );
  /** Pages for `book` to have next: its own, some of them, others, or a mixture. */
  const choose = (book: PageFlip): HTMLElement[] => {
    const own = pagesOf(book);
    const kind = below(5);
    if (kind === 0) return own;
    if (kind === 1) return own.filter(() => chance(0.6));
    if (kind === 2) return shuffled(own);
    if (kind === 3) return shuffled([...own.slice(below(own.length + 1)), ...fresh(1 + below(3))]);
    return fresh(2 + below(7));
  };

  const operate = (): void => {
    const which = below(2);
    const book = books[which] as PageFlip;
    const other = books[1 - which] as PageFlip;
    const kind = below(20);
    const count = book.isDestroyed() ? 0 : book.getPageCount();
    const say = (what: string): void => void log.push(`${'>'.repeat(depth)}${which}.${what}`);
    try {
      if (kind < 7) {
        const pages = choose(book);
        say(`update(${pages.map((page) => page.id).join()})`);
        book.updateFromHtml(pages);
      } else if (kind < 9) {
        const pages = choose(book);
        say(`load(${pages.map((page) => page.id).join()})`);
        book.loadFromHTML(pages);
      } else if (kind < 12) {
        const page = below(Math.max(count, 1));
        say(`turnToPage(${page})`);
        book.turnToPage(page);
      } else if (kind < 14) {
        say('flipNext');
        book.flipNext();
      } else if (kind < 15) {
        say('flipPrev');
        book.flipPrev();
      } else if (kind < 16) {
        say('update()');
        book.update();
      } else if (kind < 17) {
        say('clear');
        book.clear();
      } else if (kind < 18 && chance(0.3)) {
        say('destroy');
        book.destroy();
      } else if (count > 0 && !other.isDestroyed()) {
        // Out of one book, and into the other if nobody put it back meanwhile.
        const page = book.getPageElement(below(count)) as HTMLElement;
        say(`hands over ${page.id}`);
        book.updateFromHtml(pagesOf(book).filter((one) => one !== page));
        if (pagesOf(book).includes(page) || other.isDestroyed()) return;
        other.updateFromHtml([page, ...pagesOf(other).filter((one) => one !== page)]);
      }
    } catch (error: unknown) {
      // An answer to a request made at the wrong moment. Anything else is a defect.
      if (error instanceof PageFlipError && error.kind !== 'internal') return;
      wrong.push(`threw ${String(error)}`);
    }
  };

  let depth = 0;
  let left = 12;
  const wild = (): void => {
    if (depth >= 2 || left === 0 || !chance(0.08)) return;
    left--;
    depth++;
    operate();
    depth--;
  };

  const drain = (): void => {
    for (let i = 0; frames.size > 0; i++) {
      if (i === 300) {
        wrong.push('a render loop does not park');
        return;
      }
      now += 16;
      // The frames of the two books in either order, and sometimes not all of them.
      for (const id of shuffled(Array.from(frames.keys()))) {
        const run = frames.get(id);
        if (run === undefined || chance(0.2)) continue;
        frames.delete(id);
        try {
          run(now);
        } catch (error: unknown) {
          wrong.push(`a frame threw ${String(error)}`);
        }
      }
    }
  };

  const check = (): void => {
    if (uncaught.length > 0) wrong.push(`uncaught ${uncaught.map(String).join()}`);
    const live = books.filter((book) => !book.isDestroyed());
    const blocks = live.map((book) => book.getBlockElement());
    live.forEach((book, i) => {
      const shown = Array.from((blocks[i] as HTMLElement).querySelectorAll('.--shown'));
      const says = book.getVisiblePages().map((page) => book.getPageElement(page) as Element);
      const names = (list: Element[]): string =>
        list
          .map((page) => page.id)
          .sort()
          .join();
      if (names(shown) !== names(says) || !says.every((page) => shown.includes(page))) {
        wrong.push(`book ${books.indexOf(book)} says ${names(says)}, shows ${names(shown)}`);
      }
    });
    for (const page of made) {
      if (!page.classList.contains('--shown')) continue;
      if (!blocks.some((block) => block.contains(page))) wrong.push(`${page.id} left --shown`);
    }
  };

  for (let step = 0; step < 6 && wrong.length === 0; step++) {
    react = wild;
    operate();
    if (chance(0.3)) continue;
    drain();
    react = null;
    check();
  }
  react = null;
  drain();
  if (wrong.length === 0) check();
  for (const book of books) book.destroy();
  if (wrong.length === 0) check();
  return wrong.length > 0 ? `seed ${seed}: ${wrong.join('; ')}\n  ${log.join('\n  ')}` : null;
}

test('a book at rest shows the pages it says, whatever its pages do', () => {
  const failed: string[] = [];
  const seeds = [...Array.from({ length: SEEDS }, (_, i) => FIRST + i), ...RARE];
  for (const seed of seeds) {
    const wrong = wrongWith(seed);
    if (wrong !== null) failed.push(wrong);
  }
  expect(`${failed.length} of ${seeds.length}\n${failed.slice(0, 5).join('\n')}`).toBe(
    `0 of ${seeds.length}\n`,
  );
}, 60_000);
