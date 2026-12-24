/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Every write the engine makes to a page can run the page's own code: moving it
 * runs `connectedCallback` / `disconnectedCallback`, a class or a style runs
 * `attributeChangedCallback`, and cloning it for the fold makes a second element
 * with all three. Each operation is run once to record those callbacks, then
 * again for each of them with a request made from inside it. Whatever the
 * request, the book has to end up being the one that was asked for last.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { PageFlip } from '@gullabs/flipbook-core';

import { testCollection } from './engine-access';
import { sizeElement } from './html-book-fixture';

type Callback = (label: string) => void;
let onCallback: Callback | null = null;

beforeAll(() => {
  customElements.define(
    'live-page',
    class extends HTMLElement {
      static observedAttributes = ['class', 'style'];
      // The engine is not to ask the page itself.
      override remove(): void {
        throw new Error('own remove');
      }
      private say(what: string): void {
        const clone = this.hasAttribute('data-stf-clone') ? '(copy)' : '';
        onCallback?.(`${this.dataset['name'] ?? '?'}${clone} ${what}`);
      }
      connectedCallback(): void {
        this.say('connected');
      }
      disconnectedCallback(): void {
        this.say('disconnected');
      }
      adoptedCallback(): void {
        this.say('adopted');
      }
      attributeChangedCallback(name: string): void {
        this.say(name);
      }
    },
  );
});

let frames: Array<(time: number) => void> = [];
let now = 0;

/** Run animation frames until the book is at rest. */
const settle = (limit = 200): void => {
  for (let i = 0; frames.length > 0 && i < limit; i++) {
    const due = frames;
    frames = [];
    now += 16;
    for (const frame of due) frame(now);
  }
};

const live = (prefix: string, count: number): HTMLElement[] =>
  Array.from({ length: count }, (_, i) => {
    const page = document.createElement('live-page');
    page.dataset['name'] = `${prefix}${i}`;
    return page;
  });

const plain = (count: number): HTMLElement[] =>
  Array.from({ length: count }, (_, i) => {
    const page = document.createElement('div');
    page.dataset['name'] = `new${i}`;
    return page;
  });

const elsewhere = document.implementation.createHTMLDocument('');

interface Stage {
  host: HTMLElement;
  book: PageFlip;
  pages: HTMLElement[];
  /** Pages that belong to another document. */
  foreign: HTMLElement[];
  /** Where a turn that was accepted has to end; `null` when none was. */
  lands: number | null;
}

function stage(hardCovers: boolean, usePortrait: boolean, load: boolean, instant = false): Stage {
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  const book = new PageFlip(host, {
    width: 200,
    height: 300,
    sizing: 'fixed',
    flippingTime: instant ? 0 : 64,
    respectReducedMotion: false,
    hardCovers,
    usePortrait,
  });
  const pages = live('old', 6);
  host.append(...pages);
  if (load) {
    book.loadFromHTML(pages);
    book.turnToPage(2);
    settle();
  }
  return { host, book, pages, foreign: [], lands: null };
}

/** The bottom corners. The host has no size in jsdom, so x = 0 is the middle of the book. */
const corner = (book: PageFlip, side: 'left' | 'right') => ({
  x: (book.getOrientation() === 'portrait' ? 98 : 198) * (side === 'right' ? 1 : -1),
  y: 148,
});

/** A fold by hand, from one side, let go past the middle. */
const drag = ({ book }: Stage, side: 'left' | 'right'): void => {
  const to = { x: side === 'right' ? -150 : 150, y: 120 };
  book.startUserTouch(corner(book, side));
  for (const x of [to.x / 2, to.x]) book.userMove({ x, y: to.y }, true);
  settle(2);
  book.userStop(to);
};

/** What the engine is doing when a page's callback runs. */
const operations: Record<
  string,
  // `finger`: more input follows, so a turn the page asks for is not the last request.
  { load?: false; finger?: true; prepare?: (s: Stage) => void; run: (s: Stage) => void }
> = {
  'first load': { load: false, run: ({ book, pages }) => (book.loadFromHTML(pages), settle()) },
  'load of other pages': { run: ({ book }) => (book.loadFromHTML(live('other', 3)), settle()) },
  'load of pages from another document': {
    prepare: (s) => {
      s.foreign = live('other', 3);
      for (const page of s.foreign) elsewhere.adoptNode(page);
    },
    run: ({ book, foreign }) => (book.loadFromHTML(foreign), settle()),
  },
  'load of the same pages': { run: ({ book, pages }) => (book.loadFromHTML(pages), settle()) },
  'update that adds, drops and moves': {
    run: ({ book, pages: [a, b, c, , e, f] }) => (
      book.updateFromHtml([a, c, b, ...live('other', 1), f, e] as HTMLElement[]),
      settle()
    ),
  },
  clear: { run: ({ book }) => (book.clear(), settle()) },
  destroy: { run: ({ book }) => (book.destroy(), settle()) },
  'turn forward': { run: ({ book }) => (book.flipNext(), settle()) },
  'turn back': { run: ({ book }) => (book.flipPrev(), settle()) },
  'drag forward': { finger: true, run: (s) => (drag(s, 'right'), settle()) },
  'drag back': { finger: true, run: (s) => (drag(s, 'left'), settle()) },
  'corner peel': {
    run: ({ book }) => (book.userMove(corner(book, 'right'), false), settle()),
  },
  jump: { run: ({ book }) => (book.turnToPage(4), settle()) },
  'absolute turn forward': { run: ({ book }) => (book.flipToPage(5), settle()) },
  'absolute turn back': {
    prepare: ({ book }) => (book.turnToPage(4), settle()),
    run: ({ book }) => (book.flipToPage(0), settle()),
  },
  'drag elsewhere, over a parked peel': {
    finger: true,
    prepare: ({ book }) => (book.userMove(corner(book, 'right'), false), settle()),
    run: ({ book }) => {
      const { y } = corner(book, 'left');
      const x = corner(book, 'left').x + 20;
      book.startUserTouch({ x, y: y - 148 });
      book.userMove({ x: x + 30, y: y - 148 }, true);
      settle(1);
      // The page may have destroyed the book: the browser goes on sending.
      book.userMove({ x: x + 60, y: y - 148 }, true);
      book.userStop({ x: x + 60, y: y - 148 });
      settle();
    },
  },
  'cancel of a turn forward': {
    prepare: ({ book }) => (book.flipNext(), settle(2)),
    run: ({ book }) => (book.cancelTurn(), settle()),
  },
  'cancel of a turn back': {
    prepare: ({ book }) => (book.flipPrev(), settle(2)),
    run: ({ book }) => (book.cancelTurn(), settle()),
  },
};
for (const name of [
  'load of other pages',
  'update that adds, drops and moves',
  'clear',
  'destroy',
]) {
  const { run } = operations[name] as (typeof operations)[string];
  operations[`${name}, during a turn`] = {
    prepare: ({ book }) => {
      book.flipNext();
      settle(2);
    },
    run,
  };
}

/** The page a turn accepted just now has to end on, or is on if it was instant. */
function landing(book: PageFlip): number {
  const collection = testCollection(book);
  const spread = collection.getCurrentSpreadIndex() + (book.isAnimating() ? 1 : 0);
  let page = 0;
  while (collection.getSpreadIndexByPage(page) !== spread) page++;
  return page;
}

/** What the page asks for, and the pages the book then has to have. */
const requests: Record<string, (s: Stage) => HTMLElement[] | 'gone' | null> = {
  load: ({ book }) => {
    const pages = plain(4);
    book.loadFromHTML(pages);
    return pages;
  },
  update: ({ book }) => {
    const pages = plain(4);
    book.updateFromHtml(pages);
    return pages;
  },
  'update that keeps pages': ({ book, pages }) => {
    const kept = pages.slice(1, 4);
    book.updateFromHtml(kept);
    return kept;
  },
  clear: ({ book }) => {
    book.clear();
    return [];
  },
  destroy: ({ book }) => {
    book.destroy();
    return 'gone';
  },
  turn: (s) => {
    if (s.book.flipNext()) s.lands = landing(s.book);
    return null;
  },
  'load and turn': (s) => {
    const pages = plain(5);
    s.book.loadFromHTML(pages);
    if (s.book.flipNext()) s.lands = 1;
    return pages;
  },
};

const engineClass = /stf__item|--(soft|hard|left|right|simple|shown)/;

/** Everything wrong with the book after `asked` was the last request. */
function faults(
  { host, book, pages, lands }: Stage,
  asked: HTMLElement[] | 'gone' | null,
): string[] {
  const wrong: string[] = [];
  const blocks = host.querySelectorAll('.stf__block');
  // Nothing asked after `destroy()` brings a book back.
  const gone = book.isDestroyed();
  if (asked === 'gone' && !gone) wrong.push('not destroyed');
  if (blocks.length !== (gone ? 0 : 1)) wrong.push(`${blocks.length} blocks`);
  const inBlock = gone ? [] : (Array.from(book.getBlockElement().children) as HTMLElement[]);
  const leaves = inBlock.filter((el) => el.dataset['name'] && !el.hasAttribute('data-stf-clone'));
  if (leaves.length !== book.getPageCount()) {
    wrong.push(`${book.getPageCount()} pages, ${leaves.length} in the block`);
  }
  if (Array.isArray(asked) && !gone) {
    const names = (list: Element[]) => list.map((el) => (el as HTMLElement).dataset['name']).join();
    if (names(leaves) !== names(asked)) wrong.push(`has ${names(leaves)}, not ${names(asked)}`);
  }
  if (inBlock.some((el) => el.hasAttribute('data-stf-clone'))) wrong.push('fold copy left');
  for (const page of pages) {
    if (!leaves.includes(page) && (engineClass.test(page.className) || page.style.length > 0)) {
      wrong.push('released page still dressed');
      break;
    }
  }
  if (gone) return wrong;

  settle();
  const visible = book.getVisiblePages().map((i) => book.getPageElement(i));
  const shownAtRest = leaves.filter((el) => el.classList.contains('--shown'));
  if (shownAtRest.length !== visible.length || shownAtRest.some((el) => !visible.includes(el))) {
    wrong.push('other pages shown than it says');
  }
  if (inBlock.some((el) => /shadow/i.test(el.className) && el.style.display === 'block')) {
    wrong.push('shadow left');
  }
  if (lands !== null && book.getCurrentPageIndex() !== lands) {
    wrong.push(`on page ${book.getCurrentPageIndex()}, not ${lands}`);
  }

  if (book.getState() !== 'read') wrong.push(`state ${book.getState()}`);
  if (book.getPageCount() > 2) {
    book.turnToPage(0);
    settle();
    const shown = leaves.filter((el) => el.classList.contains('--shown'));
    if (!shown.includes(leaves[0] as HTMLElement)) wrong.push('first page not shown');
    if (shown.length > 2) wrong.push(`${shown.length} pages shown`);
    if (!book.flipNext()) wrong.push('does not turn');
    settle();
    if (book.getCurrentPageIndex() < 1) wrong.push('turn did not land');
  }
  return wrong;
}

beforeEach(() => {
  frames = [];
  now = 0;
  vi.stubGlobal('requestAnimationFrame', (run: (time: number) => void) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });
});

afterEach(() => {
  onCallback = null;
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

/** One cell: `request` made from callback number `at` of `operation`. */
function cell(
  operation: (typeof operations)[string],
  request: ((s: Stage) => HTMLElement[] | 'gone' | null) | null,
  at: number,
  [hardCovers, usePortrait, instant]: readonly [boolean, boolean, boolean?],
): { labels: string[]; wrong: string[] } {
  frames = [];
  const s = stage(hardCovers, usePortrait, operation.load !== false, instant);
  operation.prepare?.(s);
  const labels: string[] = [];
  const wrong: string[] = [];
  let asked: HTMLElement[] | 'gone' | null = null;
  const onError = (event: ErrorEvent): void => {
    event.preventDefault();
    wrong.push(`uncaught ${(event.error as Error | null)?.message ?? event.message}`);
  };
  window.addEventListener('error', onError);
  onCallback = (label) => {
    labels.push(label);
    if (labels.length - 1 !== at || !request) return;
    onCallback = null;
    try {
      asked = request(s);
    } catch (error: unknown) {
      // There is no book to ask before the first load is in place, or after the end.
      const { code } = error as { code?: string };
      if (code !== 'NOT_LOADED' && code !== 'DESTROYED') wrong.push(`asked: ${String(error)}`);
    }
  };
  try {
    operation.run(s);
    onCallback = null;
    if (operation.finger && !Array.isArray(asked)) s.lands = null;
    if (request) wrong.push(...faults(s, asked));
  } catch (error: unknown) {
    wrong.push(`threw ${String(error)}`);
  } finally {
    onCallback = null;
    window.removeEventListener('error', onError);
    try {
      s.book.destroy();
    } catch {
      /* reported above */
    }
  }
  return { labels, wrong };
}

const layouts: Record<string, readonly [boolean, boolean, boolean?]> = {
  'soft, portrait': [false, true],
  'hard covers, landscape': [true, false],
  'soft, portrait, instant': [false, true, true],
  'hard covers, landscape, instant': [true, false, true],
};

describe.each(Object.entries(layouts))("a request from a page's own callback: %s", (_, layout) => {
  // An instant turn is over before it can be cancelled.
  const running = Object.entries(operations).filter(
    ([name]) => !layout[2] || !/^cancel/.test(name),
  );
  test.each(running)(
    '%s',
    (_name, operation) => {
      const { labels } = cell(operation, null, -1, layout);
      // An operation that runs no callback would pass without testing anything.
      expect(labels.length).toBeGreaterThan(0);

      const failed: string[] = [];
      labels.forEach((label, at) => {
        for (const [name, request] of Object.entries(requests)) {
          const { wrong } = cell(operation, request, at, layout);
          if (wrong.length > 0) failed.push(`${name} from ${label} (${at}): ${wrong.join('; ')}`);
        }
      });
      expect(failed).toEqual([]);
    },
    60_000,
  );
});

test('the matrix covers every kind of callback a page can have', () => {
  const kinds = new Set<string>();
  for (const layout of Object.values(layouts)) {
    for (const operation of Object.values(operations)) {
      for (const label of cell(operation, null, -1, layout).labels) {
        kinds.add(label.replace(/^[a-z]+\d/, ''));
      }
    }
  }
  expect([...kinds].sort()).toEqual([
    ' adopted',
    ' class',
    ' connected',
    ' disconnected',
    ' style',
    '(copy) class',
    '(copy) connected',
    '(copy) disconnected',
    '(copy) style',
  ]);
});

/** Runs `request` from the first callback whose label is `from`. */
const once = (from: string, request: () => void): void => {
  onCallback = (label) => {
    if (label !== from) return;
    onCallback = null;
    request();
  };
};
const portrait = [false, true] as const;
const landscape = [true, false] as const;

test('an update from the class callback of a page being loaded keeps its six pages', () => {
  const s = stage(...portrait, true);
  const six = plain(6);
  once('other0 class', () => s.book.updateFromHtml(six));
  s.book.loadFromHTML(live('other', 3));
  expect(faults(s, six)).toEqual([]);
});

test('an update from the fold copy that clear() removes keeps all the pages it reuses', () => {
  const s = stage(...portrait, true);
  const kept = s.pages.slice(0, 3);
  expect(s.book.flipNext()).toBe(true);
  settle(2);
  const asked = vi.fn(() => s.book.updateFromHtml(kept));
  once('old2(copy) disconnected', asked);
  s.book.clear();
  expect(asked).toHaveBeenCalledTimes(1);
  expect(faults(s, kept)).toEqual([]);
});

test('a page handed back after another one loaded a newer book cannot turn that book', () => {
  const s = stage(...portrait, true);
  const newer = plain(4);
  const rejected: string[] = [];
  let turned: boolean | undefined;
  let landed: boolean | undefined;
  s.book.on('turnRejected', (e) => rejected.push(e.data.reason));
  s.book.once('loaded', () => {
    // The newer book is whole here, and its own listeners may turn it.
    landed = s.book.turnToNextPage();
  });
  // The last page goes back first.
  once('old5 connected', () => {
    once('old4 connected', () => {
      turned = s.book.flipNext();
    });
    s.book.loadFromHTML(newer);
  });
  s.book.loadFromHTML(live('other', 3));
  expect(landed).toBe(true);
  expect(turned).toBe(false);
  expect(rejected).toEqual(['superseded']);
  expect(s.book.getCurrentPageIndex()).toBe(1);
  expect(faults(s, newer)).toEqual([]);
});

test('a page an update replaces half way is not given the class of a cover', () => {
  const s = stage(...landscape, true);
  const { pages } = s;
  const next = [...live('other', 1), pages[1], pages[5]] as HTMLElement[];
  const newer = plain(4);
  once('other0 class', () => s.book.updateFromHtml(newer));
  s.book.updateFromHtml(next);
  expect(pages.map((page) => page.className)).toEqual(pages.map(() => ''));
  expect(faults(s, newer)).toEqual([]);
});

test('an update leaves alone what a page did to its own style before loading others', () => {
  const s = stage(...portrait, true);
  const [first, second] = s.pages as [HTMLElement, HTMLElement];
  once('old0 class', () => {
    first.style.color = 'red';
    s.book.updateFromHtml([first, second]);
  });
  s.book.updateFromHtml(plain(3));
  expect(first.style.color).toBe('red');
  expect(faults(s, [first, second])).toEqual([]);
});

test.each(['other2 class', 'other2 style'])(
  'an update draws its opening page with turns refused (%s)',
  (from) => {
    const s = stage(...portrait, true);
    const next = live('other', 5);
    const turns: boolean[] = [];
    const rejected: string[] = [];
    s.book.on('turnRejected', (e) => rejected.push(e.data.reason));
    let updating = true;
    onCallback = (label) => {
      // Not the classes it gets as it is loaded.
      const drawn = (next[2] as HTMLElement).classList.contains('--shown');
      // A few: a turn that is let through makes more of them.
      if (updating && drawn && label === from && turns.length < 3) {
        turns.push(s.book.flipNext());
      }
    };
    s.book.updateFromHtml(next);
    updating = false;
    expect(turns.length).toBeGreaterThan(0);
    expect(new Set(turns)).toEqual(new Set([false]));
    expect(rejected).toEqual(['superseded']);
    expect(s.book.getCurrentPageIndex()).toBe(2);
    expect(faults(s, next)).toEqual([]);
  },
);

test('an update that destroys the engine binds no more listeners', () => {
  const s = stage(...portrait, true);
  const bound = vi.spyOn(EventTarget.prototype, 'addEventListener');
  once('other0 connected', () => {
    s.book.destroy();
    bound.mockClear();
  });
  s.book.updateFromHtml(live('other', 3));
  expect(s.book.isDestroyed()).toBe(true);
  expect(bound).not.toHaveBeenCalled();
  bound.mockRestore();
});

test('a turn from the fold copy of another one keeps its own copy', () => {
  const s = stage(...portrait, true);
  let inner: boolean | undefined;
  once('old2(copy) class', () => {
    inner = s.book.flipNext();
  });
  const outer = s.book.flipNext();
  expect([inner, outer]).toEqual([true, false]);
  settle(2);
  expect(s.host.querySelectorAll('[data-stf-clone]')).toHaveLength(1);
  settle();
  expect(s.book.getCurrentPageIndex()).toBe(3);
  expect(faults(s, null)).toEqual([]);
});

test('a turn from the class a page gets beside a cover replaces the one that gave it', () => {
  const s = stage(...landscape, true);
  let inner: boolean | undefined;
  once('old1 class', () => {
    inner = s.book.flipNext();
  });
  const outer = s.book.flipPrev();
  expect([inner, outer]).toEqual([true, false]);
  settle();
  expect(s.book.getCurrentPageIndex()).toBe(3);
  expect(faults(s, null)).toEqual([]);
});

test('a turn in the book that a page handed back by clear() loads goes on', () => {
  const s = stage(...portrait, true);
  const newer = plain(4);
  once('old0 connected', () => {
    s.book.loadFromHTML(newer);
    expect(s.book.flipNext()).toBe(true);
  });
  s.book.clear();
  expect(s.book.getState()).toBe('flipping');
  settle();
  expect(s.book.getCurrentPageIndex()).toBe(1);
  expect(faults(s, newer)).toEqual([]);
});

test('a page that asks while clear() is at work finds the book empty', () => {
  const s = stage(...portrait, true);
  s.book.flipNext();
  settle(2);
  const seen: unknown[] = [];
  once('old2(copy) disconnected', () => {
    seen.push(s.book.getPageCount(), s.book.canTurn('next'), s.book.flipNext());
  });
  s.book.clear();
  expect(seen).toEqual([0, false, false]);
  expect(faults(s, [])).toEqual([]);
});

test.each(['old0', 'old1'])(
  'a turn %s cancels while it is made hard leaves its page soft',
  (from) => {
    const s = stage(...landscape, true);
    // The spread beside the cover, whose other side is hard.
    expect(s.book.getCurrentPageIndex()).toBe(1);
    let cancelled: boolean | undefined;
    once(`${from} class`, () => {
      cancelled = s.book.cancelTurn();
    });
    expect(s.book.flipPrev()).toBe(false);
    expect(cancelled).toBe(true);
    settle();
    expect(s.pages[1]?.className).toContain('--soft');
    expect(s.pages[1]?.className).not.toContain('--hard');
    s.book.updateSettings({ usePortrait: true });
    sizeElement(s.book.getBlockElement(), 300, 300);
    s.book.update();
    settle();
    expect(s.book.getOrientation()).toBe('portrait');
    s.book.turnToPage(1);
    expect(s.book.flipNext()).toBe(true);
    settle(2);
    expect(s.host.querySelectorAll('[data-stf-clone]')).toHaveLength(1);
    expect(s.pages[1]?.style.transform).not.toContain('rotateY');
  },
);

test('pages loaded from the class of a last page that stands alone are all shown', () => {
  const s = stage(...landscape, true);
  const newer = plain(4);
  once('old5 class', () => s.book.loadFromHTML(newer));
  s.book.turnToPage(5);
  settle();
  expect(faults(s, newer)).toEqual([]);
});

test('a turn from the class a page gets back as a turn ends is under way when that one is done', () => {
  const s = stage(...landscape, true);
  s.book.turnToPage(0);
  settle();
  const states: string[] = [];
  let inner: boolean | undefined;
  expect(s.book.flipNext()).toBe(true);
  s.book.on('changeState', (e) => states.push(e.data.state));
  s.book.once('flip', () => {
    // Page 1 turned as hard as the cover on its other side, and is soft again now.
    once('old1 class', () => {
      if (s.pages[1]?.classList.contains('--hard')) return;
      inner = s.book.flipNext();
    });
  });
  while (inner === undefined && frames.length > 0) settle(1);
  expect(inner).toBe(true);
  expect([s.book.isAnimating(), s.book.getState()]).toEqual([true, 'flipping']);
  expect(states).not.toContain('read');
  settle();
  expect(s.book.getCurrentPageIndex()).toBe(3);
  expect(states[states.length - 1]).toBe('read');
  expect(faults(s, null)).toEqual([]);
});

test('a turn made while a cancelled one is undone keeps its hard pages', () => {
  const s = stage(...landscape, true);
  expect(s.book.flipPrev()).toBe(true);
  settle(2);
  const hard = () => s.pages.slice(0, 2).map((page) => page.classList.contains('--hard'));
  expect(hard()).toEqual([true, true]);
  let inner: boolean | undefined;
  onCallback = (label) => {
    // The first of the two gets its own density back.
    if (label !== 'old0 class' || s.pages[0]?.classList.contains('--hard')) return;
    onCallback = null;
    inner = s.book.flipPrev();
  };
  s.book.cancelTurn();
  expect(inner).toBe(true);
  settle(2);
  expect(s.book.getState()).toBe('flipping');
  expect(hard()).toEqual([true, true]);
  settle();
  expect(hard()).toEqual([true, false]);
  expect(faults(s, null)).toEqual([]);
});

/** A press in the middle of the right half, dragged a little, with nothing after it. */
const pull = (book: PageFlip): void => {
  book.startUserTouch({ x: 90, y: 0 });
  book.userMove({ x: 50, y: 0 }, true);
};

test('a turn from the copy of a peel that a drag drops goes on, and lands', () => {
  const s = stage(...portrait, true);
  s.book.userMove(corner(s.book, 'right'), false);
  settle();
  expect(s.host.querySelectorAll('[data-stf-clone]')).toHaveLength(1);
  let turned: boolean | undefined;
  once('old2(copy) disconnected', () => {
    turned = s.book.flipNext();
  });
  s.book.startUserTouch({ x: -80, y: 0 });
  s.book.userMove({ x: -50, y: 0 }, true);
  expect(turned).toBe(true);
  expect([s.book.getState(), s.book.isAnimating()]).toEqual(['flipping', true]);
  settle();
  expect(s.book.getCurrentPageIndex()).toBe(3);
  expect(faults(s, null)).toEqual([]);
});

test('a turn from the copy of a peel that a refused turn drops goes on, and lands', () => {
  const s = stage(...portrait, true);
  const last = s.book.getPageCount() - 1;
  s.book.turnToPage(last);
  settle();
  s.book.userMove(corner(s.book, 'left'), false);
  settle();
  let turned: boolean | undefined;
  once(`old${last}(copy) disconnected`, () => {
    turned = s.book.flipPrev();
  });
  expect(s.book.flipNext()).toBe(false);
  expect(turned).toBe(true);
  expect([s.book.getState(), s.book.isAnimating()]).toEqual(['flipping', true]);
  settle();
  expect(s.book.getCurrentPageIndex()).toBe(last - 1);
  expect(faults(s, null)).toEqual([]);
});

test('a turn from the class a page gets back as a turn drops its peel wins', () => {
  const s = stage(...landscape, true);
  s.book.turnToPage(3);
  settle();
  s.book.userMove(corner(s.book, 'right'), false);
  settle();
  expect(s.book.getState()).toBe('fold_corner');
  const turned: boolean[] = [];
  onCallback = (label) => {
    if (!label.endsWith(' class')) return;
    onCallback = null;
    turned.push(s.book.flipPrev());
  };
  expect(s.book.flipNext()).toBe(false);
  expect(turned).toEqual([true]);
  settle();
  expect(s.book.getCurrentPageIndex()).toBe(1);
  expect(faults(s, null)).toEqual([]);
});

test('a turn from the class a drag gives a page is announced as one until it lands', () => {
  const s = stage(...landscape, true);
  s.book.turnToPage(3);
  settle();
  const turned: boolean[] = [];
  onCallback = (label) => {
    if (!label.endsWith(' class')) return;
    onCallback = null;
    turned.push(s.book.flipPrev());
  };
  pull(s.book);
  expect(turned).toEqual([true]);
  expect([s.book.getState(), s.book.isAnimating()]).toEqual(['flipping', true]);
  settle();
  expect(s.book.getCurrentPageIndex()).toBe(1);
  expect(faults(s, null)).toEqual([]);
});

test('listeners of a load may turn the book, a page may not', () => {
  for (const event of ['changeOrientation', 'flip'] as const) {
    const s = stage(...portrait, true);
    const turned: boolean[] = [];
    s.book.once(event, () => turned.push(s.book.flipNext()));
    s.book.loadFromHTML(live('other', 4));
    expect([event, turned]).toEqual([event, [true]]);
    settle();
    expect(faults(s, null)).toEqual([]);
  }
});

describe('a page that goes from one book to another', () => {
  /** A second book beside the one of `stage`. */
  const beside = (): PageFlip => {
    const host = document.createElement('div');
    document.body.append(host);
    return new PageFlip(host, { width: 200, height: 300, sizing: 'fixed', usePortrait: true });
  };
  const shown = (book: PageFlip): string[] =>
    Array.from(book.getBlockElement().querySelectorAll<HTMLElement>('.--shown'), (page) =>
      String(page.dataset['name']),
    );
  const visible = (book: PageFlip): string[] =>
    book.getVisiblePages().map((i) => String(book.getPageElement(i)?.dataset['name']));
  const settleBy = (order: string): void => {
    for (let i = 0; frames.length > 0 && i < 200; i++) {
      const due = order === 'first' ? frames : frames.reverse();
      frames = [];
      now += 16;
      for (const frame of due) frame(now);
    }
  };

  const cells = ['first', 'last'].flatMap((order) =>
    ['mounted', 'waiting for its first frame'].flatMap((other) =>
      ['update', 'clear'].map((nested) => [order, other, nested] as const),
    ),
  );
  test.each(cells)('drawn %s, the other book %s, by %s', (order, other, nested) => {
    const { book: a } = stage(false, false, false);
    a.loadFromHTML(live('x', 4));
    settle();
    const b = beside();
    const [custom, right, third, fourth] = live('a', 4) as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    b.loadFromHTML(live('b', 3));
    if (other === 'mounted') settle();
    let taken: string[] | undefined;
    onCallback = (label) => {
      if (label !== 'a0 style' || custom.style.width === '') return;
      onCallback = null;
      if (nested === 'clear') a.clear();
      else a.updateFromHtml([third, fourth]);
      b.updateFromHtml([right, ...live('c', 2)]);
      taken = shown(b);
    };
    a.updateFromHtml([custom, right, third, fourth]);
    expect(taken).toEqual(['a1']);
    for (const when of ['at once', 'after the frames']) {
      expect([when, shown(b), visible(b)]).toEqual([when, ['a1'], ['a1']]);
      expect([when, shown(a)]).toEqual([when, nested === 'clear' ? [] : visible(a)]);
      settleBy(order);
    }
    expect(frames).toHaveLength(0);
    a.destroy();
    b.destroy();
  });

  test.each(['first', 'last'])('taken as a frame hides the page before, drawn %s', (order) => {
    const { book: a, pages } = stage(false, false, false);
    a.loadFromHTML(pages);
    settle();
    const b = beside();
    b.loadFromHTML(live('b', 3));
    settle();
    a.flipNext();
    let taken: string[] | undefined;
    onCallback = (label) => {
      if (label !== 'old0 class' || pages[0]?.classList.contains('--shown')) return;
      onCallback = null;
      a.updateFromHtml(pages.slice(4));
      b.updateFromHtml([pages[3] as HTMLElement]);
      taken = shown(b);
    };
    settleBy(order);
    expect(taken).toEqual(['old3']);
    expect(shown(b)).toEqual(['old3']);
    expect(shown(a)).toEqual(['old4', 'old5']);
    a.destroy();
    b.destroy();
  });

  test('taken as the first book lets go of it', () => {
    const { book: a, pages } = stage(...portrait, true);
    const b = beside();
    b.loadFromHTML(live('b', 3));
    settle();
    once('old2 disconnected', () => b.updateFromHtml([pages[2] as HTMLElement]));
    expect(shown(a)).toEqual(['old2']);
    a.updateFromHtml(pages.slice(3));
    expect(shown(b)).toEqual(['old2']);
    settle();
    expect(shown(b)).toEqual(['old2']);
    a.destroy();
    b.destroy();
  });
});

test.each(['destroy', 'clear', 'update'])('a page handed back by %s is not --shown', (by) => {
  // Also one that came with the class, as from markup saved while a book was open.
  const { book, pages } = stage(false, false, false);
  for (const page of pages.slice(1)) page.classList.add('mine', '--shown');
  book.loadFromHTML(pages);
  settle();
  expect(book.getVisiblePages()).toEqual([0, 1]);
  if (by === 'destroy') book.destroy();
  else if (by === 'clear') book.clear();
  else book.updateFromHtml(pages.slice(2));
  settle();
  expect(pages.slice(0, 2).map((page) => page.className)).toEqual(['', 'mine']);
});

describe('a container of the host that the pages go back to', () => {
  const contained = (count: number): { box: HTMLElement; pages: HTMLElement[]; book: PageFlip } => {
    const { book } = stage(false, false, false);
    const box = document.createElement('section');
    box.className = 'stf__block';
    document.body.append(box);
    const pages = live('own', count);
    box.append(...pages);
    return { box, pages, book };
  };

  test('is not asked for its classes', () => {
    const { box, pages, book } = contained(4);
    const heard: string[] = [];
    book.on('turnRejected', (e) => heard.push(e.data.reason));
    book.loadFromHTML(pages);
    settle();
    Object.defineProperty(box, 'classList', {
      get: () => {
        throw new TypeError('own classList');
      },
    });
    book.destroy();
    expect(pages.map((page) => page.className)).toEqual(['', '', '', '']);
    // `destroy()` got as far as its last step.
    book.flipNext();
    expect(heard).toEqual([]);
  });

  test('is not taken for another book', () => {
    const { pages, book } = contained(4);
    for (const page of pages) page.className = 'stf__item --shown';
    book.loadFromHTML(pages);
    settle();
    book.destroy();
    expect(pages.slice(0, 2).map((page) => page.className)).toEqual(['stf__item', 'stf__item']);
  });
});

test('the right page is not hidden again when the left one repeats the update', () => {
  const s = stage(false, false, false);
  s.book.loadFromHTML(live('x', 4));
  settle();
  const pages = live('a', 4);
  const [left, right] = pages as [HTMLElement, HTMLElement];
  let repeated = false;
  let hidden = 0;
  let was = false;
  onCallback = (label) => {
    if (label === 'a0 style' && left.style.width !== '' && !repeated) {
      repeated = true;
      s.book.updateFromHtml(pages);
      was = right.classList.contains('--shown');
      hidden = 0;
    }
    if (label !== 'a1 class') return;
    const is = right.classList.contains('--shown');
    if (was && !is) hidden++;
    was = is;
  };
  s.book.updateFromHtml(pages);
  settle();
  expect([repeated, was, hidden]).toEqual([true, true, 0]);
  expect(faults(s, pages)).toEqual([]);
});

test.each([
  ['landscape', false],
  ['portrait', true],
])('pages an update shows from inside a frame are on record: %s', (_name, usePortrait) => {
  for (const next of [(): HTMLElement[] => plain(6), (s: Stage) => s.pages.slice(1)]) {
    const s = stage(false, usePortrait, false);
    s.book.loadFromHTML(s.pages);
    settle();
    let pages: HTMLElement[] = [];
    s.book.turnToPage(2);
    onCallback = (label) => {
      if (label !== 'old0 class' || s.pages[0]?.classList.contains('--shown')) return;
      onCallback = null;
      pages = next(s);
      s.book.updateFromHtml(pages);
      s.book.turnToPage(0);
    };
    settle();
    s.book.update();
    settle();
    expect(pages.length).toBeGreaterThan(0);
    expect(faults(s, pages)).toEqual([]);
  }
});

describe('an update from a page that an update hides', () => {
  const opened = (): Stage => {
    const s = stage(false, false, false);
    s.book.loadFromHTML(s.pages);
    settle();
    expect(s.book.getVisiblePages()).toEqual([0, 1]);
    return s;
  };
  const shown = ({ pages }: Stage): number[] =>
    pages.flatMap((page, i) => (page.classList.contains('--shown') ? [i] : []));

  test.each([0, 1])('leaves the pages on screen, %i fewer', (fewer) => {
    const s = opened();
    let inner: number[] | undefined;
    onCallback = (label) => {
      if (label !== 'old0 class' || s.pages[0]?.classList.contains('--shown')) return;
      onCallback = null;
      s.book.updateFromHtml(s.pages.slice(fewer));
      inner = shown(s);
    };
    s.book.updateFromHtml(s.pages);
    expect(inner).toEqual([fewer, fewer + 1]);
    expect(shown(s)).toEqual([fewer, fewer + 1]);
    expect(s.book.getVisiblePages()).toEqual([0, 1]);
    settle();
    expect(shown(s)).toEqual([fewer, fewer + 1]);
  });
});
