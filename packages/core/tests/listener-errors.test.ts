/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * An error a host's listener throws reaches whoever made the call, or the
 * browser's error handler, and leaves the book working.
 *
 * Every operation is run once for each event it announces, with a listener that
 * throws at that event only. Input goes through the real pointer handlers.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PageFlip, PageFlipError, type FlipOptions } from '@gullabs/flipbook-core';
import { installPointerCaptureShims, makeHtmlBook, sizeElement } from './html-book-fixture';

let frames: Array<(time: number) => void> = [];
let now = 0;

/** How an error gets out: to the caller, out of a frame, a timer or an event. */
type Way = 'call' | 'frame' | 'timer' | 'event';
const seen: Array<{ error: unknown; way: Way }> = [];
/** What is running now, a new object each time. */
let running: { way: Way } = { way: 'call' };
const during = (way: Way, task: () => void): void => {
  const outer = running;
  running = { way };
  try {
    task();
  } finally {
    running = outer;
  }
};

const settle = (limit = 400): void => {
  for (let i = 0; i < limit && frames.length > 0; i++) {
    const due = frames;
    frames = [];
    now += 16;
    for (const run of due) {
      // A browser reports what a frame throws and goes on.
      try {
        during('frame', () => run(now));
      } catch (error: unknown) {
        seen.push({ error, way: 'frame' });
      }
    }
  }
};

/** Time goes by. A browser reports what a timer throws, too, and goes on. */
const wait = (ms: number): void => {
  const end = Date.now() + ms;
  while (Date.now() < end || vi.getTimerCount() > 0) {
    try {
      during('timer', () => vi.advanceTimersByTime(Math.max(end - Date.now(), 1)));
    } catch (error: unknown) {
      seen.push({ error, way: 'timer' });
    }
  }
};

const onError = (event: ErrorEvent): void => {
  event.preventDefault();
  seen.push({ error: event.error, way: 'event' });
};

beforeEach(() => {
  installPointerCaptureShims();
  frames = [];
  now = 0;
  seen.length = 0;
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.stubGlobal('requestAnimationFrame', (run: (time: number) => void) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });
  window.addEventListener('error', onError);
});

afterEach(() => {
  window.removeEventListener('error', onError);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.replaceChildren();
});

type Layout = Partial<FlipOptions> & { hostWidth?: number };

type Stage = { book: PageFlip; host: HTMLElement; left: number; width: number };

/** Set while the listeners are not to count, or throw at, what they hear. */
let muted = false;

const send = ({ book }: Stage, type: string, x: number, y = 150, kind = 'mouse'): void => {
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
    pointerId: 1,
    pointerType: kind,
    isPrimary: true,
    button: 0,
    clientX: x,
    clientY: y,
  });
  during('event', () => void book.getBlockElement().dispatchEvent(event));
};

/** `at` is a fraction of the book's width. */
const px = (s: Stage, at: number): number => s.left + s.width * at;

const swipe = (s: Stage, from: number, to: number, kind = 'mouse'): void => {
  send(s, 'pointerdown', px(s, from), 150, kind);
  send(s, 'pointermove', px(s, (from + to) / 2), 150, kind);
  send(s, 'pointerup', px(s, to), 150, kind);
};

const drag = (s: Stage, to: number, end: string): void => {
  send(s, 'pointerdown', px(s, 0.9));
  for (const at of [0.8, 0.6, 0.4, to]) {
    send(s, 'pointermove', px(s, at));
    settle(1);
  }
  wait(1000);
  send(s, end, px(s, to));
};

const pagesOf = (book: PageFlip): HTMLElement[] =>
  Array.from({ length: book.getPageCount() }, (_, i) => book.getPageElement(i) as HTMLElement);

const resize = (s: Stage, width: number): void => {
  sizeElement(s.host, width, 300);
  sizeElement(s.book.getBlockElement(), width, 300);
  s.book.update();
};

const operations: Record<string, (s: Stage) => void> = {
  'swipe without a move': (s) => {
    send(s, 'pointerdown', px(s, 0.9));
    send(s, 'pointerup', px(s, 0.3));
  },
  'swipe by mouse': (s) => swipe(s, 0.9, 0.3),
  'swipe by touch, back': (s) => swipe(s, 0.1, 0.7, 'touch'),
  click: (s) => {
    send(s, 'pointerdown', px(s, 0.9));
    send(s, 'pointerup', px(s, 0.9));
  },
  'drag that turns': (s) => drag(s, 0.1, 'pointerup'),
  'drag that returns': (s) => drag(s, 0.85, 'pointerup'),
  'drag that returns, and a late frame': (s) => {
    drag(s, 0.85, 'pointerup');
    settle(2);
    now += 1000;
    settle(1);
  },
  'drag that returns, and a turn': (s) => {
    drag(s, 0.85, 'pointerup');
    settle(2);
    s.book.flipNext();
  },
  'drag the browser takes': (s) => drag(s, 0.3, 'pointercancel'),
  'peel and leave': (s) => {
    send(s, 'pointermove', px(s, 0.98), 5);
    settle(3);
    send(s, 'pointerleave', px(s, 1.1), 5);
  },
  flipNext: ({ book }) => void book.flipNext(),
  'flipNext, and a late frame': ({ book }) => {
    book.flipNext();
    settle(3);
    now += 1000;
    settle(1);
  },
  flipToPage: ({ book }) => void book.flipToPage(0),
  'flipNext twice': ({ book }) => {
    book.flipNext();
    settle(3);
    book.flipNext();
  },
  turnToPage: ({ book }) => book.turnToPage(4),
  'turnToPage during a turn': ({ book }) => {
    book.flipNext();
    settle(3);
    book.turnToPage(0);
  },
  'cancelTurn during a turn': ({ book }) => {
    book.flipNext();
    settle(3);
    book.cancelTurn();
  },
  'resize during a turn': (s) => {
    s.book.flipNext();
    settle(3);
    resize(s, s.book.getOrientation() === 'portrait' ? 360 : 460);
  },
  'other orientation during a turn': (s) => {
    s.book.flipNext();
    settle(3);
    resize(s, s.book.getOrientation() === 'portrait' ? 420 : 300);
  },
  'the same pages during a turn': ({ book }) => {
    book.flipNext();
    settle(3);
    book.updateFromHtml(pagesOf(book));
  },
  'another load during a turn': ({ book }) => {
    const pages = pagesOf(book);
    book.flipNext();
    settle(3);
    book.loadFromHTML(pages);
  },
  'fewer pages': ({ book }) => {
    muted = true;
    book.turnToPage(6);
    muted = false;
    book.updateFromHtml(pagesOf(book).slice(0, 5));
  },
  'the same pages during a drag': (s) => {
    send(s, 'pointerdown', px(s, 0.9));
    send(s, 'pointermove', px(s, 0.4));
    settle(1);
    s.book.updateFromHtml(pagesOf(s.book));
    send(s, 'pointerup', px(s, 0.4));
  },
  'settings during a turn': ({ book }) => {
    book.flipNext();
    settle(3);
    book.updateSettings({ pointerInput: ['mouse'], readingDirection: 'rtl' });
  },
};

const events = [
  'changeState',
  'flip',
  'changeOrientation',
  'turnProgress',
  'turnRejected',
  'loaded',
  'pagesChanged',
] as const;

/** One run, with a listener that throws at announcement number `at`. */
function run(
  operation: (s: Stage) => void,
  options: Layout,
  at: number | readonly number[],
  raise: (book: PageFlip, nth: number) => void,
): {
  orientation: string;
  names: string[];
  page: number;
  visited: number[];
  wrong: string[];
} {
  frames = [];
  seen.length = 0;
  const { book, host, destroy } = makeHtmlBook({
    pageCount: 8,
    hostWidth: options.usePortrait === true ? 380 : 400,
    flippingTime: 128,
    respectReducedMotion: false,
    ...options,
  });
  book.turnToPage(2);
  settle();
  const rect = book.getBoundsRect();
  const orientation = book.getOrientation();
  const portrait = orientation === 'portrait';
  const s = {
    book,
    host,
    left: rect.left + (portrait ? rect.pageWidth : 0),
    width: portrait ? rect.pageWidth : rect.width,
  };
  const start = book.getCurrentPageIndex();
  const names: string[] = [];
  const visited = [start];
  book.on('flip', (e) => visited.push(e.data.page));
  const thrown: Array<{ error: unknown; from: { way: Way } }> = [];
  // What the checks below set off is not part of the operation.
  let over = false;
  for (const name of events) {
    book.on(name, () => {
      if (muted) return;
      names.push(name);
      if (over || ![at].flat().includes(names.length - 1)) return;
      try {
        raise(book, thrown.length);
      } catch (error: unknown) {
        thrown.push({ error, from: running });
        throw error;
      }
    });
  }
  try {
    during('call', () => operation(s));
  } catch (error: unknown) {
    seen.push({ error, way: 'call' });
  }
  settle();
  wait(1);
  const total = names.length;
  over = true;
  const page = book.getCurrentPageIndex();
  const wrong: string[] = [];
  // Inside a jump a turn asked for is refused, not an error: then there is none.
  // The first error of a call, frame or event comes out of it, a later one of the
  // same comes out of a timer, and each is the very one that was thrown.
  if (at !== -1) {
    const expected = thrown.map(({ error, from }, i) => ({
      error,
      way: thrown[i - 1]?.from === from ? 'timer' : from.way,
    }));
    const missing = expected.filter(
      (one) => !seen.some(({ error, way }) => error === one.error && way === one.way),
    );
    if (seen.length !== thrown.length || missing.length > 0 || seen[0]?.error !== thrown[0]?.error)
      wrong.push(`${seen.map(({ error, way }) => `${way}: ${String(error)}`).join()}`);
  }

  const rest = (when: string): void => {
    const block = book.getBlockElement();
    if (book.getState() !== 'read') wrong.push(`${when}: ${book.getState()}`);
    if (book.isAnimating()) wrong.push(`${when}: animating`);
    if (block.querySelector('[data-stf-clone]')) wrong.push(`${when}: fold copy left`);
    const shown = Array.from(block.querySelectorAll('.--shown'));
    const visible = book.getVisiblePages().map((i) => book.getPageElement(i));
    if (shown.length !== visible.length || !shown.every((el) => visible.includes(el as never))) {
      wrong.push(`${when}: other pages shown than it says`);
    }
  };
  rest('after');

  // A mouse with no button held turns nothing.
  for (const x of [0.6, 0.4, 0.2, 0.5]) send(s, 'pointermove', px(s, x));
  settle();
  rest('after a mouse went over it');
  send(s, 'pointerup', px(s, 0.5));
  settle();
  if (book.getCurrentPageIndex() !== page) wrong.push('a bare release turned it');

  book.turnToPage(2);
  settle();
  wait(1000);
  swipe(s, 0.9, 0.3);
  settle();
  if (book.getCurrentPageIndex() === start) wrong.push('no longer turns by swipe');
  rest('after a swipe');
  names.length = total;
  destroy();
  return { orientation, names, page, visited, wrong };
}

test('of two errors in one instant turn the first reaches the caller, and the turn stands', () => {
  for (const turn of ['flipNext', 'flipPrev'] as const) {
    const { book, destroy } = makeHtmlBook({ pageCount: 6, flippingTime: 0 });
    book.turnToPage(2);
    const first = new PageFlipError('mine', 'FLIP_SETUP');
    const second = new TypeError('host');
    const rejected: unknown[] = [];
    book.on('turnRejected', (e) => rejected.push(e.data));
    book.once('flip', () => {
      throw first;
    });
    book.on('changeState', (e) => {
      if (e.data.state === 'read') throw second;
    });
    let caught: unknown;
    try {
      book[turn]();
    } catch (error: unknown) {
      caught = error;
    }
    expect(caught).toBe(first);
    expect(rejected).toEqual([]);
    expect(book.getCurrentPageIndex()).toBe(turn === 'flipNext' ? 3 : 1);
    expect(book.getState()).toBe('read');
    expect(seen).toEqual([]);
    wait(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.error).toBe(second);
    seen.length = 0;
    destroy();
  }
});

describe('whatever is thrown arrives as it is, and is not looked into', () => {
  const nothing = (): never => {
    throw new TypeError('looked into');
  };
  const values: Record<string, () => unknown> = {
    'a revoked proxy': () => {
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();
      return proxy;
    },
    'a proxy of an error': () => new Proxy(new Error('mine'), { getPrototypeOf: nothing }),
    'a function': () => () => undefined,
    'a string': () => 'mine',
    undefined: () => undefined,
    null: () => null,
  };
  const calls: Record<string, ['flip' | 'pagesChanged', (book: PageFlip) => void]> = {
    updateFromHtml: ['pagesChanged', (book) => book.updateFromHtml(pagesOf(book))],
    turnToPage: ['flip', (book) => book.turnToPage(4)],
    flipNext: ['flip', (book) => void book.flipNext()],
    flipToPage: ['flip', (book) => void book.flipToPage(4)],
  };
  const cells = Object.entries(values).flatMap(([what, make]) =>
    Object.entries(calls).map(([name, [event, call]]) => [what, name, make, event, call] as const),
  );
  test.each(cells)('%s, from %s', (_what, _name, make, event, call) => {
    const { book, destroy } = makeHtmlBook({ pageCount: 6, flippingTime: 0 });
    book.turnToPage(2);
    const [first, second] = [make(), new Error('second')];
    const rejected: unknown[] = [];
    book.on('turnRejected', (e) => rejected.push(e.data));
    for (const error of [first, second]) {
      book.once(event, () => {
        throw error;
      });
    }
    const caught: unknown[] = [];
    try {
      call(book);
    } catch (error: unknown) {
      caught.push(error);
    }
    wait(1);
    // `Object.is`: a matcher would look into the proxy.
    expect([caught.length, Object.is(caught[0], first)]).toEqual([1, true]);
    expect([seen.length, Object.is(seen[0]?.error, second)]).toEqual([1, true]);
    expect(rejected).toEqual([]);
    destroy();
  });
});

test('a press is over with its release: another one, on its own, is no swipe', () => {
  const { book, host, destroy } = makeHtmlBook({
    pageCount: 6,
    hostWidth: 400,
    width: 200,
    flipOnClick: 'never',
  });
  const s = { book, host, left: 0, width: 400 };
  send(s, 'pointerdown', 220);
  send(s, 'pointerup', 220);
  // Pressed outside the book, that is.
  send(s, 'pointerup', 60);
  settle();
  expect(book.getCurrentPageIndex()).toBe(0);
  destroy();
});

test('an error from `ready` does not keep `loaded` back', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const pages = Array.from({ length: 4 }, () => document.createElement('div'));
  const book = new PageFlip(host, { width: 200, height: 300 });
  const heard: number[] = [];
  book.on('ready', () => {
    throw new TypeError('host');
  });
  book.on('loaded', (e) => heard.push(e.data.pageCount));
  expect(() => book.loadFromHTML(pages)).toThrow('host');
  expect(heard).toEqual([4]);
  book.updateFromHtml(pages.slice(0, 2));
  expect(heard).toEqual([4]);
  book.destroy();
});

test('a book that cannot have a render loop is not announced', () => {
  vi.stubGlobal('requestAnimationFrame', undefined);
  const host = document.createElement('div');
  document.body.append(host);
  const book = new PageFlip(host, { width: 200, height: 300 });
  const heard: string[] = [];
  book.on('ready', () => heard.push('ready'));
  book.on('loaded', () => heard.push('loaded'));
  expect(() => book.loadFromHTML([document.createElement('div')])).toThrow(
    expect.objectContaining({ code: 'NO_ANIMATION_FRAME' }),
  );
  expect(heard).toEqual([]);
});

test('updateSettings mirrors the pages after an error from the turn it drops', () => {
  const sides = [false, true].map((throws) => {
    const { book, destroy } = makeHtmlBook({
      pageCount: 6,
      hostWidth: 400,
      width: 200,
      flippingTime: 400,
      respectReducedMotion: false,
    });
    book.flipNext();
    settle(3);
    book.on('changeState', () => {
      if (throws) throw new TypeError('host');
    });
    const update = (): unknown => book.updateSettings({ readingDirection: 'rtl' });
    if (throws) expect(update).toThrow('host');
    else update();
    settle();
    const of = pagesOf(book).map((page) => page.classList.contains('--left'));
    destroy();
    return of;
  });
  expect(sides[0]?.slice(0, 2)).toEqual([false, true]);
  expect(sides[1]).toEqual(sides[0]);
});

test('updateSettings puts every setting in force, whatever a listener throws', () => {
  const { book, host, destroy } = makeHtmlBook({ pageCount: 6, hostWidth: 420, width: 200 });
  const press = vi.spyOn(book, 'startUserTouch').mockImplementation(() => undefined);
  const s = { book, host, left: 0, width: 400 };
  book.on('changeOrientation', () => {
    throw new TypeError('host');
  });
  expect(book.getOrientation()).toBe('landscape');
  expect(() => book.updateSettings({ width: 300, pointerInput: ['mouse'] })).toThrow('host');
  expect(book.getOrientation()).toBe('portrait');
  send(s, 'pointerdown', 200, 150, 'touch');
  expect(press).not.toHaveBeenCalled();
  send(s, 'pointerdown', 200, 150, 'mouse');
  expect(press).toHaveBeenCalledTimes(1);
  destroy();
});

const layouts: Record<string, Layout> = {
  portrait: { usePortrait: true },
  landscape: { usePortrait: true, hostWidth: 400 },
  'portrait, instant': { usePortrait: true, flippingTime: 0 },
  'landscape, hard covers': { usePortrait: false, hardCovers: true },
};
type Raise = (book: PageFlip, nth: number) => void;
const raised: Record<string, Raise> = {
  'an engine error': (book) => book.turnToPage(99),
  'an error of its own': () => {
    throw new TypeError('host');
  },
};

for (const [layout, options] of Object.entries(layouts)) {
  describe(`a listener that throws: ${layout}`, () => {
    test.each(Object.entries(operations))('%s', (_name, operation) => {
      const quiet = run(operation, options, -1, () => undefined);
      expect(quiet.wrong).toEqual([]);
      expect(layout).toContain(quiet.orientation);
      const failed: string[] = [];
      const [engine, own] = Object.values(raised) as [Raise, Raise];
      const cases: Array<[string, Raise, number]> = [
        ...Object.entries(raised).map(
          ([kind, raise]) => [kind, raise, 1] as [string, Raise, number],
        ),
        // At this announcement and the next: it is the first that has to arrive.
        ['an engine error, then its own', (book, nth) => (nth === 0 ? engine : own)(book, nth), 2],
        ['its own, then an engine error', (book, nth) => (nth === 0 ? own : engine)(book, nth), 2],
      ];
      for (const [kind, raise, count] of cases) {
        quiet.names.slice(count - 1).forEach((event, at) => {
          const ats = count === 1 ? at : [at, at + 1];
          const { wrong, page, names } = run(operation, options, ats, raise);
          // Once its pages go in, a load ends as it should. An error from the turn
          // it drops (`changeState`) comes before that, and there is no load.
          const inside = at > quiet.names.lastIndexOf('changeState');
          for (const name of inside ? ['loaded', 'pagesChanged'] : []) {
            const times = (list: string[]): number => list.filter((one) => one === name).length;
            if (times(names) !== times(quiet.names)) wrong.push(`${times(names)} ${name}`);
          }
          // Where the turn was going, or where it was stopped: nowhere new.
          if (!quiet.visited.includes(page)) wrong.push(`on page ${page}`);
          if (wrong.length > 0) failed.push(`${kind} from ${event} (${at}): ${wrong.join('; ')}`);
        });
      }
      expect(failed).toEqual([]);
    });
  });
}
