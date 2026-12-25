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

test('FB-D27 disconnecting a stale copy can put its owner back on screen during clear', () => {
  const { book, pages } = stage(...portrait, true);
  const owner = pages[2] as HTMLElement;
  expect(owner.classList.contains('--shown')).toBe(true);
  testCollection(book).getPage(2).newTemporaryCopy();
  book.turnToPage(3);
  let returned = false;
  let hidden = false;
  onCallback = (label) => {
    if (label === 'old2(copy) disconnected') {
      returned = true;
      book.turnToPage(2);
    }
    if (returned && label === 'old2 class' && !owner.classList.contains('--shown')) hidden = true;
  };
  settle();
  expect(returned).toBe(true);
  expect(book.getVisiblePages()).toEqual([2]);
  expect(hidden).toBe(false);
  onCallback = null;
  book.destroy();
});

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
  const beside = (Engine = PageFlip): PageFlip => {
    const host = document.createElement('div');
    document.body.append(host);
    return new Engine(host, { width: 200, height: 300, sizing: 'fixed', usePortrait: true });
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

  test.each(['the same copy', 'another copy'])('taken as the first lets go, %s', async (engine) => {
    // A page can have both the ESM and the CJS build of the engine.
    if (engine === 'another copy') vi.resetModules();
    const { PageFlip: Engine } = await import('@gullabs/flipbook-core');
    expect(Engine === PageFlip).toBe(engine === 'the same copy');
    const { book: a, pages } = stage(...portrait, true);
    const b = beside(Engine);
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

  // One copy of the engine: docs/KNOWN-LIMITATIONS.md has why not two.
  describe('from a section', () => {
    /** A book for the pages of a section, and another. */
    const pair = (count: number) => {
      const { book: a } = stage(false, false, false);
      const section = document.createElement('section');
      const pages = live('a', count);
      const field = document.createElement('input');
      pages[1]?.append(field);
      section.append(...pages);
      document.body.append(section);
      return { a, b: beside(), section, pages, field };
    };
    const names = (parent: Element): string[] =>
      Array.from(parent.children, (page) => (page as HTMLElement).dataset['name'] ?? '').filter(
        Boolean,
      );

    const gives = {
      update: (book: PageFlip) => book.updateFromHtml([]),
      clear: (book: PageFlip) => book.clear(),
      destroy: (book: PageFlip) => book.destroy(),
    };
    const takes = ['updateFromHtml', 'loadFromHTML'] as const;
    const cases = (Object.keys(gives) as (keyof typeof gives)[]).flatMap((give) =>
      takes.flatMap((take) =>
        // Only an update takes a page out without putting it back.
        ['style', ...(give === 'update' ? ['disconnected'] : [])].map(
          (when) => [give, take, when] as const,
        ),
      ),
    );
    test.each(cases)('all taken at a %s, by %s, from %s', (give, take, when) => {
      const { a, b, section, pages, field } = pair(4);
      a.loadFromHTML(pages);
      b.loadFromHTML(live('b', 2));
      settle();
      once(`a0 ${when}`, () => b[take](pages));
      gives[give](a);
      expect(onCallback).toBeNull();
      settle();
      expect(names(b.getBlockElement())).toEqual(['a0', 'a1', 'a2', 'a3']);
      expect(field.isConnected).toBe(true);
      expect(b.flipNext()).toBe(true);
      settle();
      expect(shown(b)).toEqual(['a1']);
      a.destroy();
      expect(names(b.getBlockElement())).toHaveLength(4);
      b.destroy();
      // One that its first book had let go of came from nowhere.
      const back = ['a0', 'a1', 'a2', 'a3'].slice(when === 'disconnected' ? 1 : 0);
      expect(names(section)).toEqual(back);
      expect(pages.map((page) => page.className + page.style.cssText).join('')).toBe('');
    });

    const ends = ['clear', 'destroy'] as const;
    const early = ends.flatMap((first) =>
      ends.flatMap((second) =>
        ['a3 disconnected', 'a3 connected', 'a3 style', 'a2 disconnected'].flatMap((when) =>
          [[0], [0, 1], [1]].map((given) => [first, second, when, given] as const),
        ),
      ),
    );
    test.each(early)(
      'go back in order at a %s, after a %s of another book, from %s, that had %j',
      (first, second, when, given) => {
        const { a, b, section, pages } = pair(4);
        const button = document.createElement('button');
        button.dataset['name'] = 'button';
        section.append(button);
        a.loadFromHTML(pages);
        settle();
        const some = given.map((i) => pages[i] as HTMLElement);
        b.on('ready', () => b[second]());
        once(when, () => b.loadFromHTML(some));
        a[first]();
        expect(onCallback).toBeNull();
        settle();
        expect(names(section)).toEqual(['a0', 'a1', 'a2', 'a3', 'button']);
      },
    );

    test.each(['a0 class', 'a1 class'])(
      'a handback during the first hide (%s) preserves order',
      (when) => {
        const { a, b, section, pages } = pair(4);
        const button = document.createElement('button');
        button.dataset['name'] = 'button';
        section.append(button);
        a.loadFromHTML(pages);
        settle();
        b.once('ready', () => b.clear());
        once(when, () => b.loadFromHTML(pages.slice(0, 1)));
        a.clear();
        expect(onCallback).toBeNull();
        settle();
        expect(names(section)).toEqual(['a0', 'a1', 'a2', 'a3', 'button']);
      },
    );

    test('a page that another book still has is not taken back', () => {
      const { a, b, section, pages } = pair(4);
      a.loadFromHTML(pages);
      settle();
      once('a3 disconnected', () => b.loadFromHTML(pages.slice(0, 2)));
      a.destroy();
      settle();
      expect(names(b.getBlockElement())).toEqual(['a0', 'a1']);
      b.destroy();
      expect(names(section)).toEqual(['a0', 'a1', 'a2', 'a3']);
    });

    test.each(['an element', 'a fragment'])(
      'a page that was put in %s after another book gave it back stays there',
      (where) => {
        const { a, b, section, pages } = pair(4);
        a.loadFromHTML(pages);
        settle();
        const page = pages[0] as HTMLElement;
        const place =
          where === 'an element'
            ? document.createElement('aside')
            : document.createDocumentFragment();
        if (place instanceof Element) document.body.append(place);
        b.on('ready', () => {
          b.clear();
          place.append(page);
        });
        once('a3 disconnected', () => b.loadFromHTML([page]));
        a.clear();
        expect(onCallback).toBeNull();
        expect(page.parentNode).toBe(place);
        expect(names(section)).toEqual(['a1', 'a2', 'a3']);
      },
    );

    test('a page that another book gave back in its place is not moved again', () => {
      const { a, b, section, pages, field } = pair(4);
      a.loadFromHTML(pages);
      settle();
      b.on('ready', () => {
        b.clear();
        field.focus();
      });
      // By then page 2, which it goes in front of, is back.
      let moved = false;
      onCallback = (label) => {
        if (moved || label !== 'a2 connected') return;
        moved = true;
        b.loadFromHTML([pages[1] as HTMLElement]);
      };
      a.clear();
      expect(moved).toBe(true);
      expect(names(section)).toEqual(['a0', 'a1', 'a2', 'a3']);
      expect(document.activeElement).toBe(field);
    });

    test('a page that a newer update has dropped stays out', () => {
      const { a, section, pages } = pair(4);
      a.loadFromHTML(pages);
      settle();
      once('a3 disconnected', () => a.updateFromHtml(pages.slice(1, 3)));
      a.clear();
      expect(onCallback).toBeNull();
      expect((pages[0] as HTMLElement).isConnected).toBe(false);
      expect(names(a.getBlockElement())).toEqual(['a1', 'a2']);
      expect(names(section)).toEqual(['a3']);
    });

    test('go back in the order they were in', () => {
      const { a, b, section, pages } = pair(6);
      const caption = document.createElement('p');
      caption.dataset['name'] = 'caption';
      section.append(caption);
      a.loadFromHTML(pages.slice(1));
      b.loadFromHTML(pages.slice(0, 1));
      b.updateFromHtml([...pages]);
      a.destroy();
      b.destroy();
      expect(names(section)).toEqual(['a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'caption']);
    });
  });

  /** Two books, the pages of the first from a section of the host, a field on the first page. */
  const twoBooks = () => {
    const { book: a } = stage(false, false, false);
    const section = document.createElement('section');
    document.body.append(section);
    const pages = live('a', 4);
    const page = pages[0] as HTMLElement;
    const field = document.createElement('input');
    page.append(field);
    section.append(...pages);
    a.loadFromHTML(pages);
    const b = beside();
    const own = live('b', 3);
    b.loadFromHTML(own);
    settle();
    return { a, b, section, pages, page, field, own };
  };

  test.each(['clear', 'destroy'])('is taken from the host after a %s meanwhile', (by) => {
    const { a, b, pages, page, own } = twoBooks();
    const other = document.createElement('aside');
    document.body.append(other);
    let asked = 0;
    onCallback = (label) => {
      if (asked === 0 && label === 'a0 style' && page.style.width === '') {
        asked = 1;
        b.updateFromHtml([page, ...own]);
      } else if (asked === 1 && label === 'a0 class' && !page.classList.contains('stf__item')) {
        asked = 2;
        if (by === 'clear') a.clear();
        else a.destroy();
        // Where it is by now is where it goes back to.
        other.append(page);
      }
    };
    a.updateFromHtml(pages.slice(1));
    expect(asked).toBe(2);
    expect(Array.from(b.getBlockElement().children).slice(0, 4)).toEqual([page, ...own]);
    settle();
    expect(shown(b)).toEqual(['a0']);
    b.destroy();
    expect(page.parentElement).toBe(other);
    expect([page.className, page.style.cssText]).toEqual(['', '']);
    a.destroy();
  });

  test.each(['before', 'as'])('keeps its side, taken %s the first book is redrawn', (when) => {
    const { a, b, pages, page, own } = twoBooks();
    const side = (): string[] =>
      ['--left', '--right'].filter((one) => page.classList.contains(one));
    expect([side(), b.getOrientation()]).toEqual([['--left'], 'portrait']);
    const take = (): void => b.updateFromHtml([page, ...own]);
    const redraw = (): void => a.update();
    const steps: Array<[string, () => void]> =
      when === 'before'
        ? [
            ['a0 disconnected', take],
            ['a1 disconnected', redraw],
          ]
        : [
            ['a0 style', redraw],
            ['a0 class', take],
          ];
    onCallback = (label) => {
      if (label === steps[0]?.[0]) steps.shift()?.[1]();
    };
    a.updateFromHtml(pages.slice(2));
    expect(steps).toEqual([]);
    expect(side()).toEqual(['--right']);
    settle();
    expect([side(), shown(b)]).toEqual([['--right'], ['a0']]);
    a.destroy();
    b.destroy();
  });

  describe.each(['destroy', 'update', 'clear'])(
    'and is not wanted any more, given up by %s',
    (by) => {
      test.each(['destroy', 'clear', 'update'])('the other book is asked to %s', (nested) => {
        const { a, b, section, pages, page, field, own } = twoBooks();
        const next = plain(2);
        let asked = 0;
        onCallback = (label) => {
          if (asked === 0 && label === 'a0 style' && page.style.width === '') {
            asked = 1;
            b.updateFromHtml([page, ...own]);
          } else if (asked === 1 && label === 'a0 class' && !page.classList.contains('stf__item')) {
            asked = 2;
            if (nested === 'destroy') b.destroy();
            else if (nested === 'clear') b.clear();
            else b.updateFromHtml(next);
          }
        };
        if (by === 'destroy') a.destroy();
        else if (by === 'clear') a.clear();
        else a.updateFromHtml(pages.slice(1));
        expect(asked).toBe(2);
        settle();
        // A page that an update drops is taken out, as ever.
        const home = by === 'update' ? null : section;
        expect(page.parentElement).toBe(home);
        expect(field.isConnected).toBe(home !== null);
        expect([page.className, page.style.cssText]).toEqual(['', '']);
        if (nested !== 'destroy') {
          const has = nested === 'clear' ? [] : next;
          expect(Array.from(b.getBlockElement().querySelectorAll('[data-name]'))).toEqual(has);
          expect(b.getPageCount()).toBe(has.length);
          b.destroy();
        }
        a.destroy();
        expect(Array.from(section.children)).toEqual(home === null ? pages.slice(1) : pages);
      });
    },
  );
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

  test.each(['this', 'another'])('is not taken for a book of %s copy that it was', async (copy) => {
    let Engine = PageFlip;
    if (copy === 'another') {
      vi.resetModules();
      ({ PageFlip: Engine } = await import('@gullabs/flipbook-core'));
      expect(Engine).not.toBe(PageFlip);
    }
    const before = new Engine(document.createElement('div'), { width: 200, height: 300 });
    before.loadFromHTML(live('x', 2));
    settle();
    const box = before.getBlockElement();
    before.destroy();
    box.className = '';
    document.body.append(box);
    const { book } = stage(false, false, false);
    document.body.append(box);
    const pages = live('own', 4);
    for (const page of pages) page.className = 'stf__item --shown';
    box.append(...pages);
    book.loadFromHTML(pages);
    settle();
    book.destroy();
    expect(pages.map((page) => page.parentElement)).toEqual([box, box, box, box]);
    expect(pages.slice(0, 2).map((page) => page.className)).toEqual(['stf__item', 'stf__item']);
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

/** A book that is `width` wide, which `resize` changes. */
const sized = (
  width: number,
  pages: HTMLElement[],
  hardCovers = false,
): { s: Stage; resize: (to: number) => void } => {
  const s = stage(hardCovers, true, false);
  const resize = (to: number): void => {
    sizeElement(s.host, to, 300);
    if (s.book.isReady()) sizeElement(s.book.getBlockElement(), to, 300);
  };
  s.book.loadFromHTML(pages);
  resize(width);
  s.book.update();
  settle();
  return { s: { ...s, pages }, resize };
};

test('an update draws the right page as the book is by then, not as it began', () => {
  const pages = live('a', 4);
  const [left, right] = pages as [HTMLElement, HTMLElement];
  const { s, resize } = sized(500, live('x', 4));
  expect(s.book.getOrientation()).toBe('landscape');
  let resized = false;
  onCallback = (label) => {
    if (resized || label !== 'a0 style' || left.style.width === '') return;
    resized = true;
    resize(390);
    s.book.update();
  };
  s.book.updateFromHtml(pages);
  // Before any frame, which would put it right.
  expect([resized, s.book.getOrientation()]).toEqual([true, 'portrait']);
  expect([left, right].map((page) => page.classList.contains('--shown'))).toEqual([true, false]);
  expect(left.style.left).toBe('95px');
  settle();
  expect(faults({ ...s, pages }, pages)).toEqual([]);
});

test('an update of a book in another size, from a page it hands back as it is destroyed', () => {
  const { s, resize } = sized(500, live('a', 4));
  let error: unknown = 'not asked';
  once('a0 class', () => {
    resize(390);
    try {
      s.book.update();
      error = null;
    } catch (thrown: unknown) {
      error = thrown;
    }
  });
  s.book.destroy();
  expect(error).toBeNull();
  expect(faults(s, 'gone')).toEqual([]);
});

test('a resize during undressing leaves no side classes either', () => {
  const { s, resize } = sized(390, live('a', 8));
  s.book.turnToPage(3);
  settle();
  onCallback = (label) => {
    if (label !== 'a3 class' || s.pages[3]?.classList.contains('--shown')) return;
    onCallback = null;
    resize(500);
    s.book.update();
  };
  s.book.updateFromHtml([]);
  expect(onCallback).toBeNull();
  settle();
  expect(s.pages.map((p) => p.className).filter(Boolean)).toEqual([]);
});

test.each(['ltr', 'rtl'] as const)(
  'a resize while dropping pages leaves no side classes (%s)',
  (readingDirection) => {
    const { s, resize } = sized(390, live('a', 8));
    s.book.updateSettings({ readingDirection });
    s.book.turnToPage(3);
    settle();
    once('a7 disconnected', () => {
      resize(500);
      s.book.update();
    });
    s.book.updateFromHtml(plain(6));
    expect(onCallback).toBeNull();
    settle();
    expect(s.pages.map((p) => p.className).filter(Boolean)).toEqual([]);
  },
);

test.each([
  [false, 0, 3],
  [true, 7, 2],
] as const)(
  'an absolute turn keeps its leaf during a resize at commit (covers %s, from %i to %i)',
  (covers, from, to) => {
    const { s, resize } = sized(500, live('a', 8), covers);
    s.book.turnToPage(from);
    settle();
    let rotated = false;
    onCallback = (label) => {
      if (rotated || label !== `a${to} class` || !s.book.getVisiblePages().includes(to)) return;
      rotated = true;
      resize(390);
      s.book.update();
    };
    expect(s.book.flipToPage(to)).toBe(true);
    settle();
    expect(rotated).toBe(true);
    expect(s.book.getVisiblePages()).toEqual([to]);
    expect(faults(s, s.pages)).toEqual([]);
  },
);

const jumps = [
  // The second page of a spread in landscape.
  [500, 390, false, 3, [3]],
  [500, 390, true, 2, [2]],
  [390, 500, false, 3, [2, 3]],
  [390, 500, true, 2, [1, 2]],
] as const;
const relayouts: Record<string, (book: PageFlip, resize: () => void) => void> = {
  'a resize': (book, resize) => {
    resize();
    book.update();
  },
  'an update and a resize': (book, resize) => {
    book.update();
    resize();
    book.update();
  },
  'another reading direction and a resize': (book, resize) => {
    book.updateSettings({ readingDirection: 'rtl' });
    resize();
    book.update();
  },
};
describe.each(Object.keys(relayouts))('%s on a jump', (by) => {
  test.each(jumps)(
    'from %i to %i, hard covers %s, shows page %i',
    (from, to, hardCovers, page, spread) => {
      const { s, resize } = sized(from, live('a', 6), hardCovers);
      const flips: number[] = [];
      s.book.on('flip', (e) => flips.push(e.data.page));
      once(`a${page} class`, () => relayouts[by]?.(s.book, () => resize(to)));
      s.book.turnToPage(page);
      expect(onCallback).toBeNull();
      settle();
      expect(s.book.getOrientation()).toBe(to === 500 ? 'landscape' : 'portrait');
      expect(s.book.getVisiblePages()).toEqual(spread);
      expect(flips[flips.length - 1]).toBe(spread[0]);
      expect(faults(s, s.pages)).toEqual([]);
      // And it is over: the next resize is about the page the book is on.
      const next = s.book.getPageCount() - 1;
      s.book.turnToPage(0);
      expect(s.book.flipToPage(next)).toBe(true);
      settle();
      const head = s.book.getCurrentPageIndex();
      resize(from);
      s.book.update();
      settle();
      expect(s.book.getVisiblePages()).toContain(head);
    },
  );
});

describe.each([
  [false, 3, 2],
  [true, 2, 1],
])('a listener that sizes the book by its page, hard covers %s', (hardCovers, asked, head) => {
  test.each(['flip', 'changeState', 'changeOrientation'] as const)('from %s', (event) => {
    // Ordinary pages.
    const { s } = sized(500, plain(6), hardCovers);
    const flips: number[] = [];
    let calls = 0;
    const lay = (): void => {
      if ((calls += 1) > 20) return;
      const on = s.book.getCurrentPageIndex();
      s.book.updateSettings({ width: on === head ? 260 : 200 });
    };
    s.book.on(event, lay);
    s.book.on('flip', (e) => flips.push(e.data.page));
    // A turn only under way tells `changeState`, and only another size the third.
    if (event !== 'flip') s.book.on('flip', lay);
    s.book.turnToPage(asked);
    settle();
    expect(calls).toBeLessThan(5);
    expect(flips).toEqual([head]);
    expect(s.book.getVisiblePages()).toEqual([head]);
    expect(s.book.getOrientation()).toBe('portrait');
  });

  test('another listener hears of one page', () => {
    const { s } = sized(500, plain(6), hardCovers);
    const flips: number[] = [];
    s.book.on('flip', () => s.book.updateSettings({ width: 260 }));
    s.book.on('flip', (e) => flips.push(e.data.page));
    s.book.turnToPage(asked);
    settle();
    expect(flips).toEqual([head]);
    expect(s.book.getVisiblePages()).toEqual([head]);
  });
});

test('what a listener lays out, as a page has the book redrawn, stays', () => {
  const { s } = sized(500, live('a', 8));
  const flips: number[] = [];
  s.book.on('flip', (e) => {
    flips.push(e.data.page);
    s.book.updateSettings({ width: 260 });
  });
  once('a3 class', () => {
    s.book.update();
    expect(flips).toEqual([2]);
    s.book.update();
  });
  s.book.turnToPage(3);
  settle();
  expect(flips).toEqual([2]);
  expect(s.book.getOrientation()).toBe('portrait');
  expect(s.book.getVisiblePages()).toEqual([2]);
  expect(faults(s, s.pages)).toEqual([]);
});

test.each(['loadFromHTML', 'updateFromHtml'] as const)(
  '%s releases its previous collection even when the book is kept after destroy',
  (replace) => {
    const { book } = stage(...portrait, true);
    const previous = testCollection(book);
    book[replace](plain(3));
    // A destroyed collection still holds its source NodeList and its renderer.
    const retained = (): boolean => Object.values(book).includes(previous);
    const afterSwap = retained();
    book.destroy();
    expect([afterSwap, retained()]).toEqual([false, false]);
  },
);

test('a superseded reload lets an orientation listener turn the new book', () => {
  const { s, resize } = sized(390, plain(8));
  s.book.turnToPage(3);
  const turned: boolean[] = [];
  once('b0 connected', () => {
    s.book.updateFromHtml(s.pages);
    s.book.once('changeOrientation', () => turned.push(s.book.flipNext()));
    resize(500);
    s.book.update();
  });
  s.book.loadFromHTML(live('b', 1));
  settle();
  expect(onCallback).toBeNull();
  expect(turned).toEqual([true]);
  expect(s.book.getVisiblePages()).toEqual([4, 5]);
  expect(faults(s, s.pages)).toEqual([]);
});

test('an update superseded during adoption does not suppress a redraw of the new book', () => {
  const { s, resize } = sized(390, plain(8));
  const newer = plain(6);
  once('b0 connected', () => {
    s.book.updateFromHtml(newer);
    resize(500);
    s.book.update();
  });
  s.book.updateFromHtml(live('b', 4));
  expect(onCallback).toBeNull();
  settle();
  expect(s.book.getVisiblePages()).toEqual([0, 1]);
  expect(newer.filter((p) => p.classList.contains('--shown'))).toEqual(newer.slice(0, 2));
});

test.each(['update', 'updateSettings'])(
  'only the installed pages announce a resize from %s',
  (how) => {
    const { s, resize } = sized(390, plain(8));
    s.book.turnToPage(3);
    const moves: number[][] = [];
    s.book.on('flip', ({ data }) => moves.push([data.page, data.pageCount]));
    once('b0 connected', () => {
      resize(500);
      if (how === 'update') s.book.update();
      else s.book.updateSettings({ drawShadow: false });
    });
    s.book.updateFromHtml([...s.pages, ...live('b', 1)]);
    settle();
    expect(onCallback).toBeNull();
    expect(moves).toEqual([[2, 9]]);
    expect(s.book.getVisiblePages()).toEqual([2, 3]);
  },
);

describe('a listener that turns the book, as a page lays it out during an update', () => {
  const copies = (book: PageFlip): number =>
    book.getBlockElement().querySelectorAll('[data-stf-clone]').length;

  test.each(['loadFromHTML', 'updateFromHtml'] as const)(
    'is refused during %s: that is still the old book',
    (replace) => {
      const { s, resize } = sized(390, live('a', 8));
      s.book.turnToPage(3);
      const turned: boolean[] = [];
      const rejected: string[] = [];
      // Only a full reload can still show the old book during adoption.
      s.book.once(replace === 'loadFromHTML' ? 'flip' : 'changeOrientation', () => {
        turned.push(s.book.flipNext());
      });
      s.book.on('turnRejected', (e) => rejected.push(e.data.reason));
      once(replace === 'loadFromHTML' ? 'b0 connected' : 'a7 disconnected', () => {
        resize(500);
        s.book.update();
        expect(turned).toEqual([false]);
      });
      const next = live('b', 6);
      s.book[replace](next);
      // A full reload created a new block. Give it the same measured width.
      resize(500);
      s.book.update();
      expect(onCallback).toBeNull();
      expect(turned).toEqual([false]);
      expect(rejected).toEqual(['superseded']);
      expect(s.book.isAnimating()).toBe(false);
      settle();
      expect(s.book.getVisiblePages()).toEqual(replace === 'loadFromHTML' ? [0, 1] : [2, 3]);
      expect(faults({ ...s, pages: next }, next)).toEqual([]);
    },
  );

  test('may turn the new one', () => {
    const { s, resize } = sized(390, plain(8));
    s.book.turnToPage(3);
    const turned: boolean[] = [];
    s.book.on('changeOrientation', () => turned.push(s.book.flipNext()));
    const next = live('b', 8);
    let shown = false;
    onCallback = (label) => {
      if (shown || !/^b3 class/.test(label) || !next[3]?.classList.contains('--shown')) return;
      shown = true;
      resize(500);
      s.book.update();
    };
    s.book.updateFromHtml(next);
    expect(shown).toBe(true);
    expect(turned).toEqual([true]);
    settle();
    expect(s.book.getVisiblePages()).toEqual([4, 5]);
    expect(faults({ ...s, pages: next }, next)).toEqual([]);
  });

  describe.each(['ltr', 'rtl'] as const)('%s, hard covers', (readingDirection) => {
    test('leaves the new cover hard', () => {
      const { s, resize } = sized(390, live('a', 6), true);
      s.book.updateSettings({ readingDirection });
      const turned: boolean[] = [];
      s.book.on('changeOrientation', () => turned.push(s.book.flipNext()));
      once('a0 disconnected', () => {
        resize(500);
        s.book.update();
      });
      s.book.updateFromHtml(s.pages.slice(1));
      settle();
      expect(turned).toEqual([false]);
      expect(s.pages[1]?.className).toMatch(/--hard/);
      expect(s.pages[1]?.className).not.toMatch(/--soft/);
      expect(s.book.getVisiblePages()).toEqual([0]);
    });

    test('leaves the cover of another book hard', () => {
      const { s, resize } = sized(390, live('a', 6), true);
      s.book.updateSettings({ readingDirection });
      const host = document.createElement('div');
      document.body.append(host);
      const other = new PageFlip(host, { width: 200, height: 300, hardCovers: true });
      const cover = s.pages[1] as HTMLElement;
      s.book.on('changeOrientation', () => s.book.flipNext());
      once('a1 disconnected', () => {
        resize(500);
        s.book.update();
        other.loadFromHTML([cover, ...plain(3)]);
      });
      s.book.updateFromHtml([s.pages[0] as HTMLElement, ...s.pages.slice(2)]);
      expect(onCallback).toBeNull();
      settle();
      expect(other.getPageElement(0)).toBe(cover);
      expect(cover.className).toMatch(/--hard/);
      expect(cover.className).not.toMatch(/--soft/);
      other.destroy();
    });
  });

  test.each(['appends', 'replaces'])('and throws when a turn ends: one that %s is whole', (how) => {
    const { s, resize } = sized(390, plain(6));
    const changed: number[] = [];
    s.book.on('changeOrientation', () => s.book.flipNext());
    const observer = ({ data }: { data: { state: string } }): void => {
      if (data.state === 'read') throw new Error('observer');
    };
    s.book.on('changeState', observer);
    s.book.on('pagesChanged', () => changed.push(s.book.getPageCount()));
    const added = live('b', 1);
    const next = how === 'appends' ? [...s.pages, ...added] : [...plain(6), ...added];
    once('b0 connected', () => {
      resize(500);
      s.book.update();
    });
    expect(() => {
      s.book.updateFromHtml(next);
    }).not.toThrow();
    expect(onCallback).toBeNull();
    settle();
    expect(changed).toEqual([7]);
    expect(s.book.getPageCount()).toBe(7);
    expect(s.book.getVisiblePages()).toEqual([0, 1]);
    // Which turns it.
    s.book.off('changeState', observer);
    expect(faults({ ...s, pages: next }, next)).toEqual([]);
  });

  describe.each([
    ['ltr', false],
    ['rtl', false],
    ['ltr', true],
  ] as const)('%s, hard covers %s, and the other way as that turn ends', (dir, hardCovers) => {
    test.each(['a page replaced, flipNext', 'a page added, flipToPage'])('%s', (how) => {
      const { s, resize } = sized(390, plain(8), hardCovers);
      s.book.updateSettings({ readingDirection: dir });
      s.book.turnToPage(3);
      const adds = how.startsWith('a page added');
      const turned: boolean[] = [];
      s.book.on('changeOrientation', () => {
        turned.push(adds ? s.book.flipToPage(5) : s.book.flipNext());
      });
      let first = true;
      s.book.on('changeState', ({ data }) => {
        if (data.state !== 'read' || !first) return;
        first = false;
        resize(390);
        s.book.update();
      });
      const next = [...s.pages.slice(0, adds ? 8 : 7), ...live('b', 1)];
      once('b0 connected', () => {
        resize(500);
        s.book.update();
      });
      s.book.updateFromHtml(next);
      expect(onCallback).toBeNull();
      expect(turned).toEqual([false]);
      expect(s.book.isAnimating()).toBe(false);
      expect(copies(s.book)).toBe(0);
      settle();
      expect(s.book.getVisiblePages()).toContain(3);
      expect(faults({ ...s, pages: next }, next)).toEqual([]);
    });
  });
});

test.each(['destroyed', 'at rest'])(
  'a turn of a book %s leaves the cover of another hard',
  (how) => {
    const { s } = sized(500, live('a', 6), true);
    const host = document.createElement('div');
    document.body.append(host);
    const other = new PageFlip(host, { width: 200, height: 300, hardCovers: true });
    // It turns with the cover, and is hard for that.
    const page = s.pages[1] as HTMLElement;
    expect(s.book.flipNext()).toBe(true);
    settle(2);
    expect(page.className).toMatch(/--hard/);
    let given = false;
    onCallback = (label) => {
      const now =
        how === 'destroyed'
          ? label === 'a5 disconnected'
          : label === 'a1 class' && !page.classList.contains('--hard');
      if (given || !now) return;
      given = true;
      other.loadFromHTML([page, ...plain(3)]);
      // Ends the turn that is under way.
      if (how === 'destroyed') s.book.flipPrev();
    };
    if (how === 'destroyed') s.book.destroy();
    settle();
    expect(given).toBe(true);
    expect(other.getPageElement(0)).toBe(page);
    expect(page.className).toMatch(/--hard/);
    expect(page.className).not.toMatch(/--soft/);
    other.destroy();
  },
);

test.each([
  ['drawn again', (s: Stage) => s.book.update()],
  ['drawn without shadows', (s: Stage) => s.book.updateSettings({ drawShadow: false })],
])('a jump goes on to its page when a listener has the same spread %s', (_, redraw) => {
  const { s, resize } = sized(500, live('a', 8));
  s.book.on('flip', () => void redraw(s));
  once('a3 class', () => {
    s.book.update();
    resize(390);
    s.book.update();
  });
  s.book.turnToPage(3);
  expect(onCallback).toBeNull();
  settle();
  expect(s.book.getOrientation()).toBe('portrait');
  expect(s.book.getVisiblePages()).toEqual([3]);
  expect(faults(s, s.pages)).toEqual([]);
});

test('an invalid absolute target stays invalid if settling destroys the book', () => {
  const { book } = stage(...portrait, true);
  book.flipNext();
  settle(2);
  book.once('changeState', () => book.destroy());
  expect(() => book.flipToPage(99)).toThrow(
    expect.objectContaining({ code: 'PAGE_NOT_IN_SPREAD' }),
  );
  expect(book.isDestroyed()).toBe(true);
});

test.each([0, 64])(
  'a drag released inside flipping keeps the absolute destination (%i ms)',
  (flippingTime) => {
    const { s } = sized(390, plain(8));
    s.book.updateSettings({ flippingTime });
    s.book.turnToPage(3);
    settle();
    s.book.once('changeState', () => {
      s.book.startUserTouch({ x: 289, y: 70 });
      s.book.userMove({ x: 270, y: 70 }, true);
      s.book.userMove({ x: 50, y: 90 }, true);
      s.book.userStop({ x: 50, y: 90 });
    });
    expect(s.book.flipToPage(6)).toBe(true);
    settle();
    expect(s.book.getVisiblePages()).toEqual([6]);
    expect(s.book.getState()).toBe('read');
  },
);

test('an absolute turn started by a throwing listener keeps its target', () => {
  const { s } = sized(390, plain(8));
  const accepted: boolean[] = [];
  s.book.once('changeState', () => {
    accepted.push(s.book.flipToPage(6));
    throw new Error('observer');
  });
  expect(() => s.book.flipToPage(4)).toThrow('observer');
  settle();
  expect(accepted).toEqual([true]);
  expect(s.book.getVisiblePages()).toEqual([6]);
  expect(s.book.getState()).toBe('read');
});

test('a caught orientation error does not reopen turns for the page still being drawn', () => {
  const { s, resize } = sized(390, plain(8));
  const next = live('b', 8);
  const result: unknown[] = [];
  s.book.once('changeOrientation', () => {
    throw new Error('observer');
  });
  onCallback = (label) => {
    if (label !== 'b0 class' || !next[0]?.classList.contains('--shown')) return;
    onCallback = null;
    resize(500);
    try {
      s.book.update();
    } catch (error: unknown) {
      result.push(String(error));
    }
    result.push(s.book.flipNext());
  };
  s.book.updateFromHtml(next);
  settle();
  expect(result).toEqual(['Error: observer', false]);
  expect(s.book.getVisiblePages()).toEqual([0, 1]);
});

test.each([99, -1, 1.5, NaN])('a turn to page %d throws, whatever overtakes it', (page) => {
  for (const next of [null, plain(100)]) {
    const s = stage(...portrait, true);
    expect(s.book.flipNext()).toBe(true);
    settle(2);
    let replaced = false;
    s.book.on('changeState', ({ data }) => {
      if (replaced || data.state !== 'read') return;
      replaced = true;
      s.book.updateFromHtml(next ?? s.pages);
    });
    expect(() => s.book.flipToPage(page)).toThrow(
      expect.objectContaining({ code: 'PAGE_NOT_IN_SPREAD' }),
    );
    expect(replaced).toBe(true);
    settle();
    expect(faults(s, next ?? s.pages)).toEqual([]);
  }
});

test('a turn to a page of a book that is replaced as the last turn ends is overtaken', () => {
  const s = stage(...portrait, true);
  const next = plain(2);
  expect(s.book.flipNext()).toBe(true);
  settle(2);
  let replaced = false;
  s.book.on('changeState', ({ data }) => {
    if (replaced || data.state !== 'read') return;
    replaced = true;
    s.book.updateFromHtml(next);
  });
  let turned: unknown;
  expect(() => (turned = s.book.flipToPage(5))).not.toThrow();
  expect(turned).toBe(false);
  settle();
  expect(faults(s, next)).toEqual([]);
});

test('a resize after a jump is over goes by the page the book reports', () => {
  const { s, resize } = sized(500, live('a', 6));
  s.book.turnToPage(3);
  settle();
  expect(s.book.getCurrentPageIndex()).toBe(2);
  resize(390);
  s.book.update();
  settle();
  expect(s.book.getVisiblePages()).toEqual([2]);
});

test.each([
  ['flipNext', 'a4', 4],
  ['flipPrev', 'a0', 0],
] as const)('a resize as %s shows its page at once keeps the turn', (turn, name, page) => {
  const { s, resize } = sized(500, live('a', 6));
  s.book.turnToPage(2);
  s.book.updateSettings({ flippingTime: 0 });
  settle();
  once(`${name} class`, () => {
    resize(390);
    s.book.update();
  });
  expect(s.book[turn]()).toBe(true);
  expect(onCallback).toBeNull();
  settle();
  expect(s.book.getVisiblePages()).toEqual([page]);
  expect(faults(s, s.pages)).toEqual([]);
});

const nested = ['a resize', 'another reading direction'] as const;
describe.each(nested)('%s from the class a page gets as it is shown', (by) => {
  test.each([0, 2])('on a jump from page %i', (from) => {
    const { s, resize } = sized(500, live('a', 6));
    const page = s.pages[0] as HTMLElement;
    s.book.turnToPage(from);
    settle();
    const flips: number[] = [];
    s.book.on('flip', (e) => flips.push(e.data.page));
    let done = false;
    onCallback = (label) => {
      if (done || label !== 'a0 class' || page.classList.contains('--left')) return;
      done = true;
      if (by === 'a resize') {
        resize(390);
        s.book.update();
      } else s.book.updateSettings({ readingDirection: 'rtl' });
    };
    s.book.turnToPage(0);
    expect(done).toBe(true);
    for (const when of ['at once', 'at rest']) {
      const sides = ['--left', '--right'].filter((side) => page.classList.contains(side));
      expect([when, sides]).toEqual([when, ['--right']]);
      settle();
    }
    // The jump is the last request there was, and is announced once.
    expect(s.book.getCurrentPageIndex()).toBe(0);
    expect(flips).toEqual(from === 0 ? [] : [0]);
    expect(faults(s, null)).toEqual([]);
  });
});

describe('a turn from the class a page gets as the book is resized', () => {
  test.each([1, 2])('leaves no copy, begun %i times', (times) => {
    const { s, resize } = sized(500, live('a', 6));
    s.book.turnToPage(4);
    settle();
    const turned: boolean[] = [];
    let begun = 0;
    onCallback = (label) => {
      // The resize ends the first turn, which hides pages; that begins the second.
      const from = [
        label === 'a5 class',
        label === 'a4 class' && !s.pages[4]?.classList.contains('--shown'),
      ];
      if (begun === times || !from[begun]) return;
      begun++;
      turned.push(s.book.flipNext());
    };
    resize(390);
    s.book.update();
    expect(turned).toEqual([true, true].slice(0, times));
    settle();
    expect(s.host.querySelectorAll('[data-stf-clone]')).toHaveLength(0);
    onCallback = null;
    expect(faults(s, null)).toEqual([]);
  });
});

test.each(['a cancelled turn', 'a jump'])('a turn from the page that %s hides has a copy', (by) => {
  const s = stage(...portrait, true);
  let turned: boolean | undefined;
  onCallback = (label) => {
    if (label !== 'old2 class' || s.pages[2]?.classList.contains('--shown')) return;
    onCallback = null;
    if (by === 'a jump') s.book.turnToPage(2);
    turned = s.book.flipNext();
  };
  if (by === 'a jump') s.book.turnToPage(4);
  else {
    s.book.flipNext();
    settle(2);
    s.book.cancelTurn();
  }
  settle(2);
  expect([turned, s.book.isAnimating()]).toEqual([true, true]);
  expect(s.host.querySelectorAll('[data-stf-clone]')).toHaveLength(1);
  settle();
  expect(s.book.getCurrentPageIndex()).toBe(3);
  expect(faults(s, null)).toEqual([]);
});

describe('from the class a page gets as the book is resized', () => {
  const resizing = (from: number, to: number, start: number, request: (book: PageFlip) => void) => {
    const { s, resize } = sized(from, live('a', 12));
    s.book.turnToPage(start);
    settle();
    let error: unknown = 'not asked';
    const go = (before: () => void): Stage => {
      before();
      onCallback = (label) => {
        if (!/^a\d+ class$/.test(label)) return;
        onCallback = null;
        try {
          request(s.book);
          error = null;
        } catch (thrown: unknown) {
          error = thrown;
        }
      };
      resize(to);
      s.book.update();
      expect(error).toBeNull();
      settle();
      return s;
    };
    return { book: s.book, go };
  };

  test.each([[500], [390]])('a jump ends the turn under way, from %i wide', (from) => {
    const { book, go } = resizing(from, 890 - from, 8, (b) => b.turnToPage(2));
    const s = go(() => {
      expect(book.flipToPage(11)).toBe(true);
      settle(2);
    });
    expect(book.getCurrentPageIndex()).toBe(2);
    expect(faults(s, null)).toEqual([]);
  });

  test('a turn to a page is made in the spreads there are by then', () => {
    const { go } = resizing(390, 500, 10, (b) => void b.flipToPage(2));
    expect(
      faults(
        go(() => undefined),
        null,
      ),
    ).toEqual([]);
  });
});

test('a turn from the copy that clear() removes finds an empty book', () => {
  const s = stage(...portrait, true);
  expect(s.book.flipToPage(5)).toBe(true);
  settle(2);
  let code: string | undefined;
  once('old2(copy) disconnected', () => {
    try {
      s.book.flipToPage(0);
    } catch (error: unknown) {
      ({ code } = error as { code: string });
    }
  });
  s.book.clear();
  expect(code).toBe('PAGE_NOT_IN_SPREAD');
  settle();
  expect(faults(s, [])).toEqual([]);
});

test('a turn begun and cancelled as the reading direction changes leaves no side behind', () => {
  const { s } = sized(500, live('a', 6));
  s.book.turnToPage(2);
  settle();
  s.book.flipNext();
  settle(2);
  let turned: boolean | undefined;
  s.book.once('changeState', () => {
    turned = s.book.flipNext();
  });
  s.book.updateSettings({ readingDirection: 'rtl' });
  expect(turned).toBe(true);
  const side = (i: number) => /--(left|right)/.exec(s.pages[i]?.className ?? '')?.[0];
  expect([side(2), side(3)]).toEqual(['--right', '--left']);
  s.book.cancelTurn();
  settle();
  expect(s.book.getVisiblePages()).toEqual([2, 3]);
  expect([side(2), side(3)]).toEqual(['--right', '--left']);
});

test.each(['cancel', 'jump'])('a turn from the copy an older one drops keeps its own: %s', (by) => {
  const s = stage(...portrait, true);
  s.book.turnToPage(0);
  settle();
  let turned: boolean | undefined;
  let connected = false;
  let dropped = false;
  onCallback = (label) => {
    if (label === 'old0(copy) connected' && !connected) {
      connected = true;
      s.book.flipNext();
    } else if (label === 'old0(copy) disconnected' && !dropped) {
      dropped = true;
      if (by === 'cancel') s.book.cancelTurn();
      else s.book.turnToPage(0);
      turned = s.book.flipNext();
    }
  };
  s.book.flipNext();
  expect(turned).toBe(true);
  settle(2);
  expect(s.book.isAnimating()).toBe(true);
  expect(s.host.querySelectorAll('[data-stf-clone]')).toHaveLength(1);
  settle();
  expect(s.book.getCurrentPageIndex()).toBe(1);
  expect(faults(s, null)).toEqual([]);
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
