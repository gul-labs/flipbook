/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Whatever a page's own code does while the engine writes to it, and whatever
 * the host does next, a book at rest shows the pages it says it shows, and no
 * page outside a book is left with the engine's `--shown`, or in the box of a book
 * that does not have it.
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
const RARE = [
  5531, 7287, 10344, 11524, 1100240, 1303616, 1404182, 1602247, 1905681, 2005456, 2348272, 2411697,
  3132087,
];

/** What a destroyed book refuses with an error. The rest does nothing, or says no. */
const REFUSED = ['jump', 'flip', 'clear'];

/** How often each request is made. */
const weights = {
  update: 7,
  load: 2,
  jump: 3,
  flip: 2,
  next: 4,
  prev: 1,
  cancel: 1,
  redraw: 1,
  resize: 2,
  reading: 1,
  clear: 1,
  destroy: 0.5,
  transfer: 2,
  claim: 2,
};
/** And from the copy of a page that turns, which is there for a few callbacks only. */
const turns = { next: 4, prev: 1, flip: 1, cancel: 2, jump: 2 };

/** What a page does when one of its callbacks runs. */
let react: ((page: HTMLElement) => void) | null = null;
/** Every page made for this seed. */
let made: HTMLElement[] = [];
/** How wide each book's host is: 500 holds two pages, 390 one. */
const widths = new WeakMap<Element, number>();

/** What the seeds did, so that a run that tests nothing does not pass. */
const did = new Map<string, number>();
const tally = (what: string): void => void did.set(what, (did.get(what) ?? 0) + 1);

const expectAtLeast = (least: Record<string, number>): void => {
  const short = Object.entries(least).filter(([what, n]) => (did.get(what) ?? 0) < n);
  expect(short.map(([what, n]) => `${what}: ${did.get(what) ?? 0} of ${n}`)).toEqual([]);
};

beforeAll(() => {
  customElements.define(
    'wild-page',
    class extends HTMLElement {
      static observedAttributes = ['class', 'style'];
      connectedCallback(): void {
        react?.(this);
      }
      disconnectedCallback(): void {
        react?.(this);
      }
      attributeChangedCallback(): void {
        react?.(this);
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

const own = (['offsetWidth', 'offsetHeight'] as const).map(
  (name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)] as const,
);

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (run: (time: number) => void) => {
    frames.set(nextFrame, run);
    return nextFrame++;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  window.addEventListener('error', onError);
  const width = function (this: HTMLElement): number {
    const host = this.closest('.wild-host');
    return (host && widths.get(host)) ?? 0;
  };
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: width });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 300,
  });
});

afterEach(() => {
  react = null;
  window.removeEventListener('error', onError);
  vi.unstubAllGlobals();
  for (const [name, was] of own) Object.defineProperty(HTMLElement.prototype, name, was ?? {});
  document.body.replaceChildren();
});

/** Mulberry32: small, and the same everywhere. */
const randomFrom = (seed: number) => (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

/** Run one seed, and say what is wrong. `listens`: with listeners that lay the book out. */
function wrongWith(seed: number, listens = false): string | null {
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
  const hosts: HTMLElement[] = [];
  /** Whether a book was asked to go elsewhere, or for other pages, since the last step. */
  const touched = [false, false];
  // Of its own, so that a seed without listeners is not another one for having them.
  const listening = randomFrom(~seed);
  /** A host that lays the book out by the page it is on, whenever it hears something. */
  const listen = (book: PageFlip, host: HTMLElement, which: number): void => {
    const wide = Array.from({ length: 64 }, () => listening() < 0.5);
    const lay = Math.floor(listening() * 3);
    // A few times only: each turn puts it on another page, with another answer.
    let turnsLeft = listening() < 0.5 ? 2 : 0;
    let nested = 0;
    const answer = (event: string): void => {
      const yes = wide[book.getCurrentPageIndex()] === true;
      const before = book.getOrientation();
      const { width, readingDirection } = book.getSettings();
      const room = widths.get(host);
      if (lay === 0) book.updateSettings({ width: yes ? 260 : 200 });
      else if (lay === 1) book.updateSettings({ readingDirection: yes ? 'rtl' : 'ltr' });
      else {
        widths.set(host, yes ? 500 : 390);
        book.update();
      }
      tally(`answer to ${event}`);
      const now = book.getSettings();
      if (now.width !== width) tally('width by a listener');
      if (now.readingDirection !== readingDirection) tally('direction by a listener');
      if (widths.get(host) !== room) tally('room by a listener');
      if (book.isDestroyed()) return;
      if (book.getOrientation() !== before) {
        touched[which] = true;
        tally('orientation by a listener');
      }
      // As one that goes back to where the reader was.
      if (turnsLeft > 0 && event === 'changeOrientation') {
        turnsLeft--;
        const turned = book.flipNext();
        if (turned) touched[which] = true;
        tally(`turn by a listener ${turned ? 'accepted' : 'refused'}`);
      }
    };
    for (const event of ['flip', 'changeState', 'changeOrientation', 'pagesChanged'] as const) {
      const hears = listening() < 0.5;
      if (!hears) continue;
      book.on(event, () => {
        if (book.isDestroyed()) return;
        // Its answer for a page is always the same, so it has nothing to go on about.
        if (nested > 20) {
          if (wrong.length === 0) wrong.push(`book ${which} goes back and forth`);
          return;
        }
        nested++;
        try {
          answer(event);
        } finally {
          nested--;
        }
      });
    }
  };
  const books = [0, 1].map((which) => {
    const host = document.createElement('div');
    host.className = 'wild-host';
    widths.set(host, chance(0.5) ? 500 : 390);
    hosts.push(host);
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
    if (listens) listen(book, host, which);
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

  const pick = (from: Record<string, number>): string => {
    let at = random() * Object.values(from).reduce((sum, weight) => sum + weight);
    return Object.keys(from).find((name) => (at -= from[name] as number) < 0) as string;
  };
  /** The pages each book had before the request that is being answered. */
  let had = books.map(pagesOf);
  /** The pages each book was last asked to have. */
  const wants = books.map(pagesOf);
  /** A page cannot be in two books. */
  const without = (pages: HTMLElement[], theirs: HTMLElement[] = []): HTMLElement[] =>
    pages.filter((page) => !theirs.includes(page));

  /** An update, just now, of a book that nothing else moved. */
  const landed = (which: number, page: number): void => {
    const book = books[which] as PageFlip;
    tally('landing of an update');
    if (book.isAnimating()) wrong.push(`book ${which} turns after an update`);
    if (!book.getVisiblePages().includes(page)) {
      wrong.push(`book ${which} is on ${book.getVisiblePages().join()}, not ${page}`);
    }
  };

  const operate = (name = pick(weights), from = 'step'): void => {
    const which = below(2);
    const book = books[which] as PageFlip;
    const other = books[1 - which] as PageFlip;
    const gone = book.isDestroyed();
    const count = gone ? 0 : book.getPageCount();
    if (depth === 0) had = books.map(pagesOf);
    const say = (what: string): void => void log.push(`${'>'.repeat(depth)}${which}.${what}`);
    const give = (page: HTMLElement): void => {
      // Unless the first is to have it again.
      if (wants[which]?.includes(page) || other.isDestroyed()) return;
      const pages = [page, ...without(pagesOf(other), [page, ...(wants[which] ?? [])])];
      wants[1 - which] = pages;
      const inOther = (): boolean =>
        !other.isDestroyed() &&
        pagesOf(other).includes(page) &&
        page.parentElement === other.getBlockElement();
      const before = inOther();
      const live = !book.isDestroyed() && book.getBlockElement().contains(page);
      touched[1 - which] = true;
      other.updateFromHtml(pages);
      if (before || !inOther()) return;
      tally(`page taken by ${name}`);
      tally(live ? 'page taken out of a live book' : 'page taken from elsewhere');
    };
    // What only lays the book out leaves it on its page. Twice may not: portrait has
    // no way back to the second page of a spread.
    if (depth > 0) {
      if (!['redraw', 'reading', 'cancel'].includes(name)) touched[which] = true;
    }
    const begun = (turn: boolean): void => {
      if (turn) tally(`turn begun from a ${from}`);
    };
    const ask: Record<string, () => void> = {
      update: () => {
        const pages = without(choose(book), wants[1 - which]);
        say(`update(${pages.map((page) => page.id).join()})`);
        wants[which] = pages;
        const page = count === 0 ? 0 : book.getCurrentPageIndex();
        if (depth === 0) touched[which] = false;
        book.updateFromHtml(pages);
        if (depth === 0 && !gone && pages.length > 0 && !touched[which]) {
          landed(which, Math.min(page, pages.length - 1));
        }
      },
      load: () => {
        const pages = without(choose(book), wants[1 - which]);
        say(`load(${pages.map((page) => page.id).join()})`);
        wants[which] = pages;
        book.loadFromHTML(pages);
      },
      jump: () => {
        const page = below(Math.max(count, 1));
        say(`turnToPage(${page})`);
        const before = gone || book.getVisiblePages().includes(page);
        book.turnToPage(page);
        if (!before && !book.isDestroyed() && book.getVisiblePages().includes(page)) {
          tally('jump that moved the book');
        }
      },
      flip: () => {
        const page = below(Math.max(count, 1));
        say(`flipToPage(${page})`);
        book.flipToPage(page);
      },
      next: () => (say('flipNext'), begun(book.flipNext())),
      prev: () => (say('flipPrev'), begun(book.flipPrev())),
      cancel: () => (say('cancelTurn'), void book.cancelTurn()),
      redraw: () => (say('update()'), book.update()),
      resize: () => {
        const host = hosts[which] as HTMLElement;
        widths.set(host, widths.get(host) === 500 ? 390 : 500);
        say(`resize(${widths.get(host)})`);
        const before = gone || book.getOrientation();
        book.update();
        if (!gone && !book.isDestroyed() && book.getOrientation() !== before) {
          tally('resize to the other orientation');
        }
      },
      reading: () => {
        const readingDirection =
          !gone && book.getSettings().readingDirection === 'rtl' ? 'ltr' : 'rtl';
        say(readingDirection);
        book.updateSettings({ readingDirection });
        if (!book.isDestroyed() && book.getSettings().readingDirection === readingDirection) {
          tally('reading direction changed');
        }
      },
      clear: () => (say('clear'), (wants[which] = []), book.clear()),
      destroy: () => (say('destroy'), (wants[which] = []), book.destroy()),
      // Out of one book, and into the other.
      transfer: () => {
        if (count === 0) return;
        const page = book.getPageElement(below(count)) as HTMLElement;
        say(`hands over ${page.id}`);
        const rest = without(pagesOf(book), [page, ...(wants[1 - which] ?? [])]);
        wants[which] = rest;
        book.updateFromHtml(rest);
        give(page);
      },
      // The same, of a page that the book is letting go of, or has already.
      claim: () => {
        const page = had[which]?.[below(had[which].length)];
        if (page === undefined) return;
        say(`loses ${page.id}`);
        give(page);
      },
    };
    try {
      ask[name]?.();
      tally(`${name} at depth ${depth}`);
      tally(`depth ${depth}`);
      tally(`book ${which}`);
      tally(`request from a ${from}`);
    } catch (error: unknown) {
      // What a book says that is gone, or that has no pages. From any other book, or
      // for any other reason, it is a defect.
      const code = error instanceof PageFlipError ? error.code : '';
      if (code === 'DESTROYED' && gone && REFUSED.includes(name)) return;
      const absent = { jump: 'INVALID_PAGE', flip: 'PAGE_NOT_IN_SPREAD' }[name];
      if (absent !== undefined && code === absent && !gone && count === 0) return;
      wrong.push(`${name} threw ${String(error)}`);
    }
  };

  let depth = 0;
  let left = 12;
  const wild = (page: HTMLElement): void => {
    const copy = page.hasAttribute('data-stf-clone');
    if (depth >= 2 || left === 0 || !chance(copy ? 0.3 : 0.08)) return;
    left--;
    depth++;
    const from = copy && chance(0.7) ? turns : weights;
    const asker = copy ? 'copy' : 'page';
    operate(pick(from), asker);
    // As in: drop what is going on, and ask for something else.
    if (chance(0.3)) operate(pick(from), asker);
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
      if (wrong.length === 0) checkTurns();
    }
  };

  const copies = (book: PageFlip): number =>
    book.getBlockElement().querySelectorAll('[data-stf-clone]').length;
  /** A soft page that turns alone does so as a copy. */
  const checkTurns = (): void => {
    books.forEach((book, i) => {
      if (book.isDestroyed() || !book.isAnimating() || book.getSettings().hardCovers) return;
      if (book.getOrientation() !== 'portrait') return;
      tally('turn of a copy');
      if (copies(book) !== 1) wrong.push(`book ${i} turns ${copies(book)} copies`);
    });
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
      const has = pagesOf(book).map((page) => page.id);
      const asked = (wants[books.indexOf(book)] ?? []).map((page) => page.id);
      if (has.join() !== asked.join()) {
        wrong.push(`book ${books.indexOf(book)} has ${has.join()}, asked for ${asked.join()}`);
      }
      const cover = book.getPageElement(0);
      if (book.getSettings().hardCovers && cover) {
        tally('hard cover');
        if (!cover.classList.contains('--hard') || cover.classList.contains('--soft')) {
          wrong.push(`${cover.id}, a cover, has ${cover.className}`);
        }
      }
      // Which side of the spine each is on.
      const { readingDirection } = book.getSettings();
      const sides = says.map((page) => (page.className.match(/--(left|right)/g) ?? []).join());
      const spread = readingDirection === 'rtl' ? '--right --left' : '--left --right';
      const right =
        book.getOrientation() === 'portrait'
          ? sides.every((side) => side === '--right')
          : sides.length === 2
            ? sides.join(' ') === spread
            : sides.every((side) => side === '--left' || side === '--right');
      if (!right) wrong.push(`book ${books.indexOf(book)}: ${names(says)} on ${sides.join(' ')}`);
      if (copies(book) > 0) wrong.push(`book ${books.indexOf(book)} has a fold copy left`);
    });
    for (const page of made) {
      const box = page.closest('.stf__block');
      const keeper = live[blocks.indexOf(box as HTMLElement)];
      if (box && !(keeper && pagesOf(keeper).includes(page))) {
        wrong.push(`${page.id} is in a book that does not have it`);
      }
      if (!page.classList.contains('--shown')) continue;
      if (!blocks.some((block) => block.contains(page))) wrong.push(`${page.id} left --shown`);
    }
  };

  for (let step = 0; step < 6 && wrong.length === 0; step++) {
    react = wild;
    operate();
    checkTurns();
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
  did.clear();
  const seeds = [...Array.from({ length: SEEDS }, (_, i) => FIRST + i), ...RARE];
  for (const seed of seeds) {
    const wrong = wrongWith(seed);
    if (wrong !== null) failed.push(wrong);
  }
  expect(`${failed.length} of ${seeds.length}\n${failed.slice(0, 5).join('\n')}`).toBe(
    `0 of ${seeds.length}\n`,
  );
  if (SEEDS < 2000) return;
  // About half of what they do today. Below that they no longer test what they say.
  const least: Record<string, number> = {
    'book 0': 9000,
    'book 1': 9000,
    'page taken by transfer': 860,
    'page taken by claim': 225,
    'page taken out of a live book': 50,
    'page taken from elsewhere': 1000,
    'request from a page': 12000,
    'request from a copy': 280,
    'turn begun from a copy': 68,
    'turn begun from a page': 700,
    'turn begun from a step': 500,
    'jump that moved the book': 670,
    'resize to the other orientation': 560,
    'reading direction changed': 600,
    'turn of a copy': 290,
    'landing of an update': 590,
    'hard cover': 2300,
  };
  for (const [name, weight] of Object.entries(weights)) {
    for (const depth of [0, 1, 2]) least[`${name} at depth ${depth}`] = 200 * weight;
  }
  expectAtLeast(least);
}, 60_000);

test('and whatever its host does when it hears of it', () => {
  const failed: string[] = [];
  did.clear();
  for (let seed = FIRST; seed < FIRST + SEEDS / 2; seed++) {
    const wrong = wrongWith(seed, true);
    if (wrong !== null) failed.push(wrong);
  }
  expect(`${failed.length}\n${failed.slice(0, 5).join('\n')}`).toBe('0\n');
  if (SEEDS < 2000) return;
  expectAtLeast({
    'answer to flip': 570,
    'answer to changeState': 1100,
    'answer to changeOrientation': 515,
    'answer to pagesChanged': 1500,
    'width by a listener': 230,
    'direction by a listener': 270,
    'room by a listener': 335,
    'orientation by a listener': 245,
    'turn by a listener accepted': 120,
    'turn by a listener refused': 85,
    'landing of an update': 290,
    'hard cover': 1100,
  });
}, 60_000);
