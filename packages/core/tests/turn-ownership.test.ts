/**
 * Who owns the turn in flight, and who may end it.
 *
 * Every engine event is synchronous, so a listener can start a turn, swap the
 * pages or destroy the book in the middle of an engine method. These tests pin
 * what the interrupted method may still do when it resumes.
 *
 * The frame clock is stubbed so a test can stop a turn at an exact time.
 * Nothing in the engine is stubbed.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { PageFlip } from '@gullabs/flipbook-core';
import { HTMLPageCollection } from '../src/Collection/HTMLPageCollection';
import { REPLACE_PAGES } from '../src/internal';
import { testPage, testRender } from './engine-access';
import { installPointerCaptureShims, makeHtmlBook, makePages } from './html-book-fixture';

let queue: Array<[number, FrameRequestCallback]> = [];
let rafId = 0;
let now = 0;

/** Advance the clock and run exactly one frame. */
const tick = (ms: number): void => {
  now += ms;
  const due = queue;
  queue = [];
  for (const [, callback] of due) callback(now);
};

/** Run long enough for any animation, and one chained from it, to finish. */
const settle = (): void => {
  for (let i = 0; i < 6; i++) tick(1000);
};

const cleanups: Array<() => void> = [];

const makeBook = (options: Parameters<typeof makeHtmlBook>[0] = {}) => {
  const made = makeHtmlBook(options);
  cleanups.push(made.destroy);
  tick(16);
  return made;
};

const pointer = (el: Element, type: string, x: number, y: number): void => {
  el.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: 'mouse',
      clientX: x,
      clientY: y,
      button: 0,
    }),
  );
};

/** The thrown error as a string, or `undefined`, so one assertion covers both. */
const errorOf = (run: () => void): string | undefined => {
  try {
    run();
    return undefined;
  } catch (err: unknown) {
    return String(err);
  }
};

const recordFlips = (book: PageFlip): number[] => {
  const flips: number[] = [];
  book.on('flip', (e) => flips.push(e.data.page));
  return flips;
};

const recordRejections = (book: PageFlip): string[] => {
  const reasons: string[] = [];
  book.on('turnRejected', (e) => reasons.push(e.data.reason));
  return reasons;
};

/** Run `action` on the first `read` only. */
const onFirstRead = (book: PageFlip, action: () => void): void => {
  let done = false;
  book.on('changeState', (e) => {
    if (e.data.state !== 'read' || done) return;
    done = true;
    action();
  });
};

const midTurn = (pageCount = 10) => {
  const made = makeBook({ pageCount, flippingTime: 400 });
  expect(made.book.flipNext()).toBe(true);
  tick(16);
  tick(50);
  expect(made.book.getState()).toBe('flipping');
  return made;
};

/** The internal swap seam, driven the way a future caller would. */
const replacePages = (book: PageFlip, count: number): void => {
  const block = book.getBlockElement();
  const items = makePages(count);
  for (const el of items) block.appendChild(el);
  book[REPLACE_PAGES](new HTMLPageCollection(book, testRender(book), block, items), 0);
};

beforeAll(installPointerCaptureShims);

beforeEach(() => {
  queue = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    queue.push([++rafId, callback]);
    return rafId;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    queue = queue.filter((frame) => frame[0] !== id);
  });
});

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('releasing a drag does not take over a turn started during it', () => {
  /** Press, drag, then an autoplay timer turns the page, then release. */
  const releaseOverProgrammaticTurn = () => {
    const { book } = makeBook({ pageCount: 10, flippingTime: 600 });
    const el = book.getBlockElement();
    const rect = book.getBoundsRect();
    const x = rect.left + rect.width - 5;
    const y = rect.top + 5;

    pointer(el, 'pointerdown', x, y);
    pointer(el, 'pointermove', x - 20, y + 5);
    expect(book.getState()).toBe('user_fold');

    const flips = recordFlips(book);
    expect(book.flipNext()).toBe(true);
    tick(16);
    tick(400); // past the spine, not finished
    expect(flips).toEqual([]);

    pointer(el, 'pointerup', x - 20, y + 5);
    return { book, flips };
  };

  test('the turn keeps running and commits once, when it finishes', () => {
    const { book, flips } = releaseOverProgrammaticTurn();

    expect({ state: book.getState(), animating: book.isAnimating(), flips: [...flips] }).toEqual({
      state: 'flipping',
      animating: true,
      flips: [],
    });

    settle();
    expect({ state: book.getState(), flips }).toEqual({ state: 'read', flips: [1] });
  });

  test('the next flipNext() turns one page', () => {
    const { book, flips } = releaseOverProgrammaticTurn();
    book.flipNext();
    settle();
    expect({ flips, page: book.getCurrentPageIndex() }).toEqual({ flips: [1, 2], page: 2 });
  });

  test('the next flipToPage(6) lands on 6', () => {
    const { book, flips } = releaseOverProgrammaticTurn();
    book.flipToPage(6);
    settle();
    expect({ flips, page: book.getCurrentPageIndex() }).toEqual({ flips: [1, 6], page: 6 });
  });

  test('control: releasing a drag nobody interrupted still settles it', () => {
    const { book } = makeBook({ pageCount: 10, flippingTime: 600 });
    const el = book.getBlockElement();
    const rect = book.getBoundsRect();
    const x = rect.left + rect.width - 5;
    const y = rect.top + 5;

    const clock = vi.spyOn(Date, 'now').mockReturnValue(0);
    pointer(el, 'pointerdown', x, y);
    pointer(el, 'pointermove', x - 20, y + 5);
    clock.mockReturnValue(5000); // a slow drag, not a swipe
    pointer(el, 'pointerup', x - 20, y + 5);
    clock.mockRestore();

    expect(book.isAnimating()).toBe(true);
    tick(16);
    settle();
    expect({ state: book.getState(), page: book.getCurrentPageIndex() }).toEqual({
      state: 'read',
      page: 0,
    });
  });
});

describe('releasing a swipe turns the page the pointer was on, and no other', () => {
  /** Press at the right edge and drag 60 px left; `release` then swipes to next. */
  const swipe = (options: Parameters<typeof makeHtmlBook>[0] = {}) => {
    const { book } = makeBook({ pageCount: 10, flippingTime: 600, ...options });
    const el = book.getBlockElement();
    const rect = book.getBoundsRect();
    const x = rect.left + rect.width - 5;
    const y = rect.top + 5;
    const flips = recordFlips(book);
    const move = (dx: number): void => pointer(el, 'pointermove', x - dx, y + 5);

    pointer(el, 'pointerdown', x, y);
    move(60);
    expect(book.getState()).toBe('user_fold');
    return { book, flips, move, release: () => pointer(el, 'pointerup', x - 60, y + 5) };
  };

  test('released while a programmed turn runs: that turn is the only one', () => {
    const { book, flips, release } = swipe();
    expect(book.flipToPage(3)).toBe(true);
    tick(16);
    tick(300);
    expect({ state: book.getState(), flips: [...flips] }).toEqual({ state: 'flipping', flips: [] });

    release();
    settle();
    expect({ state: book.getState(), flips }).toEqual({ state: 'read', flips: [3] });
  });

  test('released after the programmed turn has landed: still the only one', () => {
    const { book, flips, release } = swipe();
    // No pointer event between the turn and the release.
    book.flipToPage(3);
    settle();
    expect({ state: book.getState(), flips: [...flips] }).toEqual({ state: 'read', flips: [3] });

    release();
    settle();
    expect(flips).toEqual([3]);
  });

  test('a press refused inside an instant jump is no swipe afterwards', () => {
    const { book } = makeBook({ pageCount: 10, flippingTime: 600 });
    const el = book.getBlockElement();
    const rect = book.getBoundsRect();
    const x = rect.left + rect.width - 5;
    const y = rect.top + 5;
    const flips: number[] = [];
    book.on('flip', (e) => {
      flips.push(e.data.page);
      if (e.data.page === 3) pointer(el, 'pointerdown', x, y);
    });

    book.turnToPage(3);
    pointer(el, 'pointermove', x - 60, y + 5);
    pointer(el, 'pointerup', x - 60, y + 5);
    settle();
    expect(flips).toEqual([3]);

    // Only that press was refused. The next one is a swipe like any other.
    pointer(el, 'pointerdown', x, y);
    pointer(el, 'pointermove', x - 60, y + 5);
    pointer(el, 'pointerup', x - 60, y + 5);
    settle();
    expect(flips).toEqual([3, 4]);
  });

  test('control: an uninterrupted swipe turns one page', () => {
    const { flips, release } = swipe();
    release();
    settle();
    expect(flips).toEqual([1]);
  });

  test('control: a drag that goes on after the programmed turn swipes from there', () => {
    const { book, flips, move, release } = swipe();
    book.flipToPage(3);
    settle();
    move(70); // folds the leaf of page 3, under the reader's finger
    expect(book.getState()).toBe('user_fold');

    release();
    settle();
    expect({ state: book.getState(), flips }).toEqual({ state: 'read', flips: [3, 4] });
  });

  test('control: a swipe that caught the leaf of a running turn turns it', () => {
    const { book, flips, move, release } = swipe();
    book.flipNext();
    tick(16);
    tick(100);
    move(70); // the leaf is the pointer's again
    expect(book.getState()).toBe('user_fold');
    release();
    settle();
    expect(flips).toEqual([1]);
  });
});

for (const readingDirection of ['ltr', 'rtl'] as const) {
  describe(`a second swipe, pressed while the first is still turning (${readingDirection})`, () => {
    /** Swipe to the next page, then press again and move 3 px, all by touch. */
    const pressAgain = (options: Parameters<typeof makeHtmlBook>[0] = {}) => {
      const { book } = makeBook({
        pageCount: 10,
        flippingTime: 600,
        readingDirection,
        ...options,
      });
      const el = book.getBlockElement();
      const rect = book.getBoundsRect();
      const flips = recordFlips(book);
      const touch = (type: string, moved: number): void => {
        const x = readingDirection === 'rtl' ? 20 + moved : rect.width - 20 - moved;
        el.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 1,
            pointerType: 'touch',
            clientX: rect.left + x,
            clientY: rect.top + 40,
          }),
        );
      };

      touch('pointerdown', 0);
      touch('pointermove', 60);
      touch('pointerup', 100);
      if (options.flippingTime !== 0) {
        tick(16);
        tick(100);
        expect({ state: book.getState(), flips: [...flips] }).toEqual({
          state: 'flipping',
          flips: [],
        });
      }
      touch('pointerdown', 0);
      touch('pointermove', 3);
      return { book, flips, touch, release: () => touch('pointerup', 100) };
    };

    const result = ({ book, flips }: ReturnType<typeof pressAgain>) => {
      settle();
      return { state: book.getState(), flips };
    };

    test('released while the first still turns: both count', () => {
      const again = pressAgain();
      again.release();
      expect(result(again)).toEqual({ state: 'read', flips: [1, 2] });
    });

    test('the first lands between the last move and the release: both count', () => {
      const again = pressAgain();
      settle();
      expect(again.flips).toEqual([1]);
      again.release();
      expect(result(again)).toEqual({ state: 'read', flips: [1, 2] });
    });

    test('the first lands before the last move: both count', () => {
      const again = pressAgain();
      settle();
      again.touch('pointermove', 4);
      again.release();
      expect(result(again)).toEqual({ state: 'read', flips: [1, 2] });
    });

    test('the first was a programmed turn of several pages', () => {
      const again = pressAgain();
      again.release();
      settle();
      again.book.flipToPage(6);
      tick(16);
      again.touch('pointerdown', 0);
      settle();
      again.release();
      expect(result(again)).toEqual({ state: 'read', flips: [1, 2, 6, 7] });
    });

    for (const [when, wait] of [
      ['still running', () => tick(100)],
      ['landed', settle],
    ] as const) {
      test(`a programmed flipNext() replaced the first, ${when} at the release`, () => {
        const again = pressAgain();
        expect(again.book.flipNext()).toBe(true);
        tick(16);
        wait();
        again.release();
        expect(result(again)).toEqual({ state: 'read', flips: [1, 2] });
      });

      test(`the same, and a small move before the release, ${when}`, () => {
        const again = pressAgain();
        again.book.flipNext();
        tick(16);
        wait();
        again.touch('pointermove', 4);
        again.release();
        expect(result(again)).toEqual({ state: 'read', flips: [1, 2] });
      });
    }

    for (const [name, jump, flips] of [
      ['turnToPage(5)', (book: PageFlip) => book.turnToPage(5), [1, 5]],
      ['turnToNextPage()', (book: PageFlip) => book.turnToNextPage(), [1, 2]],
      ['turnToPrevPage()', (book: PageFlip) => book.turnToPrevPage(), [1, 0]],
    ] as const) {
      test(`${name} during the press is where the book stays`, () => {
        const again = pressAgain();
        jump(again.book);
        again.release();
        expect(result(again)).toEqual({ state: 'read', flips });
      });
    }

    test('a jump refused at the boundary cancels nothing', () => {
      const again = pressAgain({ pageCount: 2 });
      expect(again.book.turnToNextPage()).toBe(false);
      again.touch('pointerup', -100); // back
      expect(result(again)).toEqual({ state: 'read', flips: [1, 0] });
    });

    describe('flippingTime: 0', () => {
      test('two swipes, two pages', () => {
        const again = pressAgain({ flippingTime: 0 });
        again.release();
        expect(result(again)).toEqual({ state: 'read', flips: [1, 2] });
      });

      for (const [name, turn, flips] of [
        ['flipNext()', (book: PageFlip) => book.flipNext(), [1, 2]],
        ['turnToPage(5)', (book: PageFlip) => book.turnToPage(5), [1, 5]],
      ] as const) {
        test(`${name} during the press is where the book stays`, () => {
          const again = pressAgain({ flippingTime: 0 });
          turn(again.book);
          again.release();
          expect(result(again)).toEqual({ state: 'read', flips });
        });
      }
    });

    test('a turn started from the `user_fold` of the drag itself is not added to', () => {
      const again = pressAgain({ flippingTime: 0 });
      let turned = false;
      again.book.on('changeState', (e) => {
        if (e.data.state !== 'user_fold' || turned) return;
        turned = true;
        again.book.flipNext();
      });
      again.touch('pointermove', 60);
      again.release();
      expect(result(again)).toEqual({ state: 'read', flips: [1, 2] });
    });
  });
}

describe('a hover leaving the corner does not finish a turn chained from `read`', () => {
  for (const how of ['pointermove', 'pointerleave']) {
    test(how, () => {
      const { book } = makeBook({ pageCount: 6, flippingTime: 300 });
      const el = book.getBlockElement();
      const rect = book.getBoundsRect();
      const x = rect.left + rect.width;

      pointer(el, 'pointermove', x - 5, rect.top + 5);
      pointer(el, 'pointermove', x - 100, rect.top + 150); // the snap-back starts
      expect(book.getState()).toBe('fold_corner');

      let started: boolean | null = null;
      onFirstRead(book, () => {
        started = book.flipNext();
      });
      pointer(el, how, x - 100, rect.top + 151);

      expect({ started, state: book.getState(), page: book.getCurrentPageIndex() }).toEqual({
        started: true,
        state: 'flipping',
        page: 0,
      });
    });
  }
});

describe('a portrait jump back from a hard leaf shows only its two ends', () => {
  const shownMidJump = (from: number, to: number): number[] => {
    const { book, pages } = makeBook({ pageCount: 6, hardCovers: true, flippingTime: 600 });
    book.turnToPage(from);
    tick(16);
    book.flipToPage(to);
    tick(16);
    tick(300);
    expect(book.getState()).toBe('flipping');
    return pages
      .filter((page) => page.classList.contains('--shown'))
      .map((page) => Number(page.dataset.page));
  };

  test('back cover to front cover', () => {
    // It used to animate page 4, the leaf before the back cover.
    expect(shownMidJump(5, 0)).toEqual([0, 5]);
  });

  test('back cover to an inner page', () => {
    expect(shownMidJump(5, 2)).toEqual([2, 5]);
  });

  test('control: a one-step back turn still moves the previous leaf', () => {
    expect(shownMidJump(5, 4)).toEqual([4, 5]);
  });

  test('control: a jump forward from a hard leaf still moves that leaf', () => {
    const { book } = makeBook({ pageCount: 6, hardCovers: true, flippingTime: 600 });
    book.flipToPage(3);
    tick(16);
    tick(300);
    const { flippingPage } = testRender(book) as unknown as { flippingPage: unknown };
    expect(flippingPage).toBe(testPage(book, 0));
  });

  test('control: a jump back from a soft leaf still moves a copy of that leaf', () => {
    const { book, pages } = makeBook({ pageCount: 6, hardCovers: true, flippingTime: 600 });
    book.turnToPage(4);
    tick(16);
    book.flipToPage(1);
    tick(16);
    tick(300);

    const copies = [...book.getBlockElement().querySelectorAll<HTMLElement>('.stf__item')].filter(
      (el) => !pages.includes(el),
    );
    expect(copies.map((el) => el.textContent)).toEqual(['page-4']);
  });
});

describe('a `read` listener runs before the pages are swapped', () => {
  test('destroy() during updateFromHtml stays destroyed', () => {
    const { book } = midTurn();
    const bound = vi.spyOn(book.getBlockElement(), 'addEventListener');
    const fresh = makePages(6);

    onFirstRead(book, () => {
      book.destroy();
    });
    book.updateFromHtml(fresh);

    expect({
      pages: book.getPageCount(),
      bound: bound.mock.calls.length,
      className: fresh[0]?.className,
    }).toEqual({ pages: 0, bound: 0, className: '' });
  });

  test('destroy() during loadFromHTML neither throws nor revives the engine', () => {
    const { book, host } = midTurn();
    const parent = document.createElement('section');
    const fresh = makePages(6);
    parent.append(...fresh);

    onFirstRead(book, () => {
      book.destroy();
    });
    const error = errorOf(() => {
      book.loadFromHTML(fresh);
    });

    expect({
      error,
      pages: book.getPageCount(),
      shells: host.querySelectorAll('.stf__block').length,
      // A load that never happens must not move the caller's nodes either.
      moved: fresh.filter((el) => el.parentElement !== parent).length,
      // ...nor put the engine's sizing back on a host already handed back.
      minWidth: host.style.minWidth,
    }).toEqual({ error: undefined, pages: 0, shells: 0, moved: 0, minWidth: '' });
  });

  test('destroy() during a replacePages swap stays destroyed', () => {
    const { book } = midTurn();
    onFirstRead(book, () => {
      book.destroy();
    });
    const error = errorOf(() => {
      replacePages(book, 6);
    });
    expect({ error, pages: book.getPageCount() }).toEqual({ error: undefined, pages: 0 });
  });

  test('a nested loadFromHTML wins and leaves one book in the host', () => {
    const { book, host } = midTurn();
    onFirstRead(book, () => {
      book.loadFromHTML(makePages(3));
    });
    book.loadFromHTML(makePages(9));
    tick(16);

    expect({
      shells: host.querySelectorAll('.stf__block').length,
      pages: book.getPageCount(),
    }).toEqual({ shells: 1, pages: 3 });
  });

  for (const [name, swap] of [
    ['updateFromHtml', (book: PageFlip) => book.updateFromHtml(makePages(9))],
    ['replacePages', (book: PageFlip) => replacePages(book, 9)],
  ] as const) {
    test(`a nested updateFromHtml is not overwritten by the outer ${name}`, () => {
      const { book } = midTurn();
      onFirstRead(book, () => {
        book.updateFromHtml(makePages(3));
      });
      swap(book);
      expect(book.getPageCount()).toBe(3);
    });
  }

  for (const [name, swap] of [
    ['updateFromHtml', (book: PageFlip) => book.updateFromHtml(makePages(4))],
    ['loadFromHTML', (book: PageFlip) => book.loadFromHTML(makePages(4))],
    ['replacePages', (book: PageFlip) => replacePages(book, 4)],
  ] as const) {
    test(`a turn chained during ${name} is refused, not run on the new pages`, () => {
      const { book } = midTurn();
      const reasons = recordRejections(book);
      let chained: boolean | null = null;
      onFirstRead(book, () => {
        chained = book.flipToPage(8);
      });

      swap(book);
      const error = errorOf(settle);

      expect({ chained, reasons, error, state: book.getState() }).toEqual({
        chained: false,
        reasons: ['superseded'],
        error: undefined,
        state: 'read',
      });
      // The refusal ends with the swap.
      expect(book.flipNext()).toBe(true);
    });
  }

  test('`read` is still announced, once, and the swap still happens', () => {
    const { book } = midTurn();
    const states: string[] = [];
    book.on('changeState', (e) => states.push(e.data.state));
    book.updateFromHtml(makePages(4));
    expect({ states, pages: book.getPageCount() }).toEqual({ states: ['read'], pages: 4 });
  });

  test('a swap from inside an instant jump leaves the jump refusing turns', () => {
    const { book } = midTurn();
    let chained: boolean | null = null;
    book.once('flip', () => {
      book.updateFromHtml(makePages(6));
      chained = book.flipNext();
    });
    book.turnToPage(5);
    expect({ chained, animating: book.isAnimating() }).toEqual({
      chained: false,
      animating: false,
    });
  });
});

describe('an instant jump refuses flipToPage like every other turn', () => {
  for (const flippingTime of [0, 200]) {
    test(`turnToPage(5) stays on 5, flippingTime ${flippingTime}`, () => {
      const { book } = makeBook({ pageCount: 8, flippingTime });
      const reasons = recordRejections(book);
      let nested: boolean | null = null;
      book.once('flip', () => {
        nested = book.flipToPage(1);
      });
      book.turnToPage(5);
      tick(16);
      settle();
      expect({ page: book.getCurrentPageIndex(), nested, reasons }).toEqual({
        page: 5,
        nested: false,
        reasons: ['superseded'],
      });
    });
  }

  test('control: flipNext in the same place is refused the same way', () => {
    const { book } = makeBook({ pageCount: 8 });
    let nested: boolean | null = null;
    book.once('flip', () => {
      nested = book.flipNext();
    });
    book.turnToPage(5);
    expect({ page: book.getCurrentPageIndex(), nested }).toEqual({ page: 5, nested: false });
  });

  test('a turnRejected listener that throws does not leave turns refused for good', () => {
    const { book } = makeBook({ pageCount: 8 });
    book.once('flip', () => {
      book.flipNext();
    });
    book.once('turnRejected', () => {
      throw new Error('listener');
    });
    expect(() => {
      book.turnToPage(5);
    }).toThrow('listener');
    expect({ turned: book.flipNext(), page: book.getCurrentPageIndex() }).toEqual({
      turned: true,
      page: 6,
    });
  });
});

describe('an instant relative turn judges the boundary after settling', () => {
  test('forward, while a back turn off the last page is in flight', () => {
    const { book } = makeBook({ pageCount: 4, flippingTime: 400 });
    book.turnToPage(3);
    book.flipPrev();
    const flips = recordFlips(book);
    const reasons = recordRejections(book);
    expect({ turned: book.turnToNextPage(), reasons, flips }).toEqual({
      turned: true,
      reasons: [],
      flips: [2, 3],
    });
  });

  test('forward, while the turn onto the last page is in flight', () => {
    const { book } = makeBook({ pageCount: 4, flippingTime: 400 });
    book.turnToPage(2);
    book.flipNext();
    const flips = recordFlips(book);
    const rejected: unknown[] = [];
    book.on('turnRejected', (e) => rejected.push(e.data));
    expect({ turned: book.turnToNextPage(), rejected, flips }).toEqual({
      turned: false,
      rejected: [{ reason: 'boundary', direction: 'next', targetPage: null, landedOn: 3 }],
      flips: [3],
    });
  });

  test('a boundary listener may wrap around to the first page', () => {
    const { book } = makeBook({ pageCount: 4 });
    book.turnToPage(3);
    book.on('turnRejected', (e) => {
      if (e.data.reason === 'boundary') book.turnToPage(0);
    });
    expect(book.turnToNextPage()).toBe(false);
    expect(book.getCurrentPageIndex()).toBe(0);
  });

  test('a book replaced by the settle reports no turn and no boundary', () => {
    const { book } = makeBook({ pageCount: 6, flippingTime: 400 });
    book.flipNext();
    const reasons = recordRejections(book);
    book.once('flip', () => {
      book.updateFromHtml(makePages(6));
    });
    expect({ turned: book.turnToNextPage(), reasons }).toEqual({ turned: false, reasons: [] });
  });
});

describe('a swap that a listener overtook announces nothing', () => {
  /** Every load, swap and page event, in order. */
  const recordEvents = (book: PageFlip): string[] => {
    const events: string[] = [];
    for (const name of ['ready', 'loaded', 'pagesChanged', 'flip'] as const) {
      book.on(name, ({ data }) => {
        events.push(`${name} ${data.page}/${data.pageCount} [${data.visiblePages.join()}]`);
      });
    }
    return events;
  };

  const shrink = [
    ['updateFromHtml', (book: PageFlip) => book.updateFromHtml(makePages(3))],
    ['replacePages', (book: PageFlip) => replacePages(book, 3)],
  ] as const;

  for (const [name, swap] of shrink) {
    const start = () => {
      const { book } = makeBook({ pageCount: 6 });
      book.turnToPage(5);
      return { book, events: recordEvents(book) };
    };
    // `replacePages` is asked for page 0, `updateFromHtml` clamps 5 to 2.
    const landed = name === 'replacePages' ? 0 : 2;

    test(`${name} overtaken by updateFromHtml`, () => {
      const { book, events } = start();
      book.once('flip', () => {
        book.updateFromHtml(makePages(8));
      });
      swap(book);
      expect(events).toEqual([
        `flip ${landed}/3 [${landed}]`,
        `pagesChanged ${landed}/8 [${landed}]`,
      ]);
    });

    test(`${name} overtaken by loadFromHTML`, () => {
      const { book, events } = start();
      book.once('flip', () => {
        book.loadFromHTML(makePages(8));
      });
      swap(book);
      expect(book.getPageCount()).toBe(8);
      expect(events.filter((event) => !event.startsWith('flip'))).toEqual(['loaded 0/8 [0]']);
    });

    test(`${name} overtaken by destroy()`, () => {
      const { book, events } = start();
      book.once('flip', () => {
        book.destroy();
      });
      expect(
        errorOf(() => {
          swap(book);
        }),
      ).toBeUndefined();
      expect(events).toEqual([`flip ${landed}/3 [${landed}]`]);
    });

    test(`control: ${name} that nobody overtook announces itself once`, () => {
      const { book, events } = start();
      swap(book);
      expect(events).toEqual([
        `flip ${landed}/3 [${landed}]`,
        `pagesChanged ${landed}/3 [${landed}]`,
      ]);
    });
  }

  test('clear() overtaken by updateFromHtml', () => {
    const { book } = midTurn();
    const events = recordEvents(book);
    onFirstRead(book, () => {
      book.updateFromHtml(makePages(8));
      book.turnToPage(4);
    });
    book.clear();
    expect(events).toEqual(['pagesChanged 0/8 [0]', 'flip 4/8 [4]']);
  });

  test('a load overtaken from `flip` leaves no `loaded` for a later update', () => {
    const { book } = makeBook({ pageCount: 6 });
    book.turnToPage(5);
    const events = recordEvents(book);
    book.once('flip', () => {
      book.loadFromHTML(makePages(8));
    });
    book.loadFromHTML(makePages(4));
    expect(events.filter((event) => !event.startsWith('flip'))).toEqual(['loaded 0/8 [0]']);

    events.length = 0;
    book.updateFromHtml(makePages(7));
    expect(events).toEqual(['pagesChanged 0/7 [0]']);
  });

  test('a load overtaken by updateFromHtml is announced by the update', () => {
    const { book } = makeBook({ pageCount: 6 });
    book.turnToPage(5);
    const events = recordEvents(book);
    book.once('flip', () => {
      book.updateFromHtml(makePages(8));
    });
    book.loadFromHTML(makePages(4));
    expect(events.filter((event) => !event.startsWith('flip'))).toEqual([
      'loaded 0/8 [0]',
      'pagesChanged 0/8 [0]',
    ]);

    events.length = 0;
    book.updateFromHtml(makePages(7));
    expect(events).toEqual(['pagesChanged 0/7 [0]']);
  });
});

describe('a drag is refused inside a jump or a swap', () => {
  /** A whole drag past the spine, through the public input surface. */
  const drag = (book: PageFlip): void => {
    const { left, top, width } = book.getBoundsRect();
    book.startUserTouch({ x: left + width - 5, y: top + 100 });
    book.userMove({ x: left + width - 60, y: top + 100 }, true);
    book.userMove({ x: left + 5 - width / 2, y: top + 100 }, true);
    book.userStop({ x: left + 5 - width / 2, y: top + 100 });
  };

  const rest = (book: PageFlip) => ({
    state: book.getState(),
    animating: book.isAnimating(),
    page: book.getCurrentPageIndex(),
  });

  test('control: the same drag at rest turns the page', () => {
    const { book } = makeBook({ pageCount: 8, flippingTime: 400 });
    drag(book);
    expect(book.isAnimating()).toBe(true);
    tick(16);
    settle();
    expect(rest(book)).toEqual({ state: 'read', animating: false, page: 1 });
  });

  test('turnToPage(3) stays on 3, with one rejection', () => {
    const { book } = makeBook({ pageCount: 8, flippingTime: 400 });
    const reasons = recordRejections(book);
    book.once('flip', () => {
      drag(book);
    });
    book.turnToPage(3);
    expect(rest(book)).toEqual({ state: 'read', animating: false, page: 3 });
    tick(16);
    settle();
    expect({ ...rest(book), reasons }).toEqual({
      state: 'read',
      animating: false,
      page: 3,
      reasons: ['superseded'],
    });
    drag(book);
    expect(book.isAnimating()).toBe(true);
  });

  for (const [name, swap] of [
    ['updateFromHtml', (book: PageFlip) => book.updateFromHtml(makePages(5))],
    ['loadFromHTML', (book: PageFlip) => book.loadFromHTML(makePages(5))],
    ['replacePages', (book: PageFlip) => replacePages(book, 5)],
  ] as const) {
    test(`a drag from \`read\` during ${name} does not turn the new pages`, () => {
      const { book } = midTurn();
      const reasons = recordRejections(book);
      onFirstRead(book, () => {
        drag(book);
      });
      swap(book);
      tick(16);
      settle();
      expect({ ...rest(book), reasons }).toEqual({
        state: 'read',
        animating: false,
        page: 0,
        reasons: ['superseded'],
      });
    });
  }

  test('a drag released inside the jump leaves the book on the target', () => {
    const { book } = makeBook({ pageCount: 8, flippingTime: 400 });
    const { left, top, width } = book.getBoundsRect();
    const far = { x: left + 5 - width / 2, y: top + 100 };
    book.startUserTouch({ x: left + width - 5, y: top + 100 });
    book.userMove({ x: left + width - 60, y: top + 100 }, true);
    book.userMove(far, true);
    expect(book.getState()).toBe('user_fold');
    book.once('flip', () => {
      book.userStop(far);
    });
    book.turnToPage(3);
    tick(16);
    settle();
    expect(rest(book)).toEqual({ state: 'read', animating: false, page: 3 });
    drag(book);
    expect(book.isAnimating()).toBe(true);
  });

  test('a hover inside the jump does not peel a corner', () => {
    const { book } = makeBook({ pageCount: 8, flippingTime: 400 });
    const reasons = recordRejections(book);
    const { left, top, width } = book.getBoundsRect();
    book.once('flip', () => {
      book.userMove({ x: left + width - 5, y: top + 5 }, false);
    });
    book.turnToPage(3);
    // Nobody asked for a turn, so nothing was refused.
    expect({ state: book.getState(), reasons }).toEqual({ state: 'read', reasons: [] });
  });

  test('a real pointer already down folds again on its next move', () => {
    const { book } = makeBook({ pageCount: 8, flippingTime: 400 });
    const el = book.getBlockElement();
    const { left, top, width } = book.getBoundsRect();
    const x = left + width - 5;
    pointer(el, 'pointerdown', x, top + 5);

    let inside: string | null = null;
    book.once('flip', () => {
      pointer(el, 'pointermove', x - 40, top + 5);
      inside = book.getState();
    });
    book.turnToPage(3);
    expect({ inside, after: book.getState() }).toEqual({ inside: 'read', after: 'read' });

    pointer(el, 'pointermove', x - 60, top + 5);
    expect(book.getState()).toBe('user_fold');
    pointer(el, 'pointercancel', x - 60, top + 5);
    expect(rest(book)).toEqual({ state: 'read', animating: false, page: 3 });
  });

  test('a press made inside the jump does not block the next real one', () => {
    const { book } = makeBook({ pageCount: 8, flippingTime: 400 });
    const el = book.getBlockElement();
    const { left, top, width } = book.getBoundsRect();
    const x = left + width - 5;
    book.once('flip', () => {
      pointer(el, 'pointerdown', x, top + 100);
    });
    book.turnToPage(3);
    pointer(el, 'pointerup', x, top + 100);
    expect(rest(book)).toEqual({ state: 'read', animating: false, page: 3 });

    pointer(el, 'pointerdown', x, top + 100);
    pointer(el, 'pointermove', x - 60, top + 100);
    expect(book.getState()).toBe('user_fold');
  });
});

describe('where the barrier ends', () => {
  test('a `flip` listener may turn the NEW pages of a swap', () => {
    const { book } = makeBook({ pageCount: 6, flippingTime: 400 });
    book.turnToPage(5);
    const reasons = recordRejections(book);
    let started: boolean | null = null;
    book.once('flip', () => {
      started = book.flipPrev();
    });
    book.updateFromHtml(makePages(3));
    expect({ started, reasons }).toEqual({ started: true, reasons: [] });
  });

  for (const [name, run] of [
    ['a jump', (book: PageFlip) => book.turnToPage(3)],
    ['a swap', (book: PageFlip) => book.updateFromHtml(makePages(5))],
  ] as const) {
    test(`a turnRejected listener cannot turn the page after ${name}`, () => {
      const { book } = midTurn();
      const reasons = recordRejections(book);
      const retries: boolean[] = [];
      onFirstRead(book, () => {
        book.flipNext();
      });
      book.on('turnRejected', () => {
        retries.push(book.flipNext());
      });
      run(book);
      expect({ retries, reasons, animating: book.isAnimating() }).toEqual({
        retries: [false],
        reasons: ['superseded'],
        animating: false,
      });
      expect(book.flipNext()).toBe(true);
    });
  }
});

describe('the barrier refuses a request before looking at it', () => {
  const requests = [
    ['turnToPage(6)', (book: PageFlip) => book.turnToPage(6), undefined],
    ['flipToPage(6)', (book: PageFlip) => book.flipToPage(6), false],
    // No page of any book, and still not judged here: outside the barrier both
    // methods throw for these.
    ['turnToPage(-1)', (book: PageFlip) => book.turnToPage(-1), undefined],
    ['turnToPage(NaN)', (book: PageFlip) => book.turnToPage(Number.NaN), undefined],
    ['flipToPage(-1)', (book: PageFlip) => book.flipToPage(-1), false],
    ['flipToPage(1.5)', (book: PageFlip) => book.flipToPage(1.5), false],
    ['flipNext()', (book: PageFlip) => book.flipNext(), false],
    ['flipPrev()', (book: PageFlip) => book.flipPrev(), false],
    ['turnToNextPage()', (book: PageFlip) => book.turnToNextPage(), false],
    ['turnToPrevPage()', (book: PageFlip) => book.turnToPrevPage(), false],
  ] as const;

  for (const [name, request, answer] of requests) {
    test(`${name} from \`read\` while five pages become seven`, () => {
      const { book } = midTurn(5);
      const reasons = recordRejections(book);
      const answers: unknown[] = [];
      onFirstRead(book, () => {
        answers.push(request(book));
      });
      expect(
        errorOf(() => {
          book.updateFromHtml(makePages(7));
        }),
      ).toBeUndefined();
      expect({ answers, reasons, page: book.getCurrentPageIndex() }).toEqual({
        answers: [answer],
        reasons: ['superseded'],
        page: 0,
      });
    });
  }

  test('control: outside the barrier a page the book does not have still throws', () => {
    const { book } = makeBook({ pageCount: 5 });
    for (const page of [6, -1, Number.NaN]) {
      expect(() => book.turnToPage(page)).toThrow(/page/i);
      expect(() => book.flipToPage(page)).toThrow(/page/i);
    }
  });

  test('a click released inside a jump is superseded, not disabled', () => {
    const { book } = makeBook({ pageCount: 8, flipOnClick: 'never' });
    const { left, top } = book.getBoundsRect();
    const at = { x: left + 5, y: top + 100 };
    const reasons = recordRejections(book);
    book.startUserTouch(at);
    book.once('flip', () => {
      book.userStop(at);
    });
    book.turnToPage(3);
    expect(reasons).toEqual(['superseded']);

    book.startUserTouch(at);
    book.userStop(at);
    expect(reasons).toEqual(['superseded', 'disabled']);
  });
});

describe('`ready` and `loaded` each describe the book as it is when they fire', () => {
  for (const [name, open] of [
    ['loadFromHTML', (book: PageFlip) => book.loadFromHTML(makePages(5))],
    [
      'updateFromHtml into an empty shell',
      (book: PageFlip) => {
        book.loadFromHTML([]);
        book.updateFromHtml(makePages(5));
      },
    ],
    [
      'replacePages into an empty shell',
      (book: PageFlip) => {
        book.loadFromHTML([]);
        replacePages(book, 5);
      },
    ],
  ] as const) {
    test(`a ready listener turns to page 2 during ${name}`, () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const book = new PageFlip(host, { width: 200, height: 300, sizing: 'fixed' });
      cleanups.push(() => {
        book.destroy();
        host.remove();
      });
      const seen: unknown[] = [];
      book.on('ready', ({ data }) => {
        seen.push(['ready', data.page, data.visiblePages]);
        book.turnToPage(2);
      });
      book.on('loaded', ({ data }) => seen.push(['loaded', data.page, data.visiblePages]));
      open(book);
      expect(seen).toEqual([
        ['ready', 0, [0]],
        ['loaded', 2, book.getVisiblePages()],
      ]);
      expect(book.getVisiblePages()).toContain(2);
    });
  }
});

describe('a load made while an older load is adopting its pages', () => {
  let onConnect: (() => void) | null = null;

  beforeAll(() => {
    customElements.define(
      'connecting-page',
      class extends HTMLElement {
        connectedCallback(): void {
          const run = onConnect;
          onConnect = null;
          run?.();
        }
      },
    );
  });

  /** Three pages; the middle one runs `action` when it is put into the book. */
  const pagesThat = (action: () => void): HTMLElement[] => {
    const items = makePages(3);
    items[1] = document.createElement('connecting-page');
    onConnect = action;
    return items;
  };

  const inBook = (book: PageFlip): HTMLElement[] =>
    Array.from(book.getBlockElement().children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el.classList.contains('stf__item'),
    );

  for (const [name, nested, announced] of [
    [
      'loadFromHTML',
      (book: PageFlip, items: HTMLElement[]) => book.loadFromHTML(items),
      ['loaded 5'],
    ],
    [
      'updateFromHtml',
      (book: PageFlip, items: HTMLElement[]) => book.updateFromHtml(items),
      ['pagesChanged 5'],
    ],
  ] as const) {
    test(`the newer ${name} wins and the older load leaves nothing behind`, () => {
      const { book, host } = makeBook({ pageCount: 4 });
      const events: string[] = [];
      book.on('loaded', (e) => events.push(`loaded ${e.data.pageCount}`));
      book.on('pagesChanged', (e) => events.push(`pagesChanged ${e.data.pageCount}`));

      const newer = makePages(5);
      const older = pagesThat(() => {
        nested(book, newer);
      });
      book.loadFromHTML(older);

      expect({ events, count: book.getPageCount() }).toEqual({ events: announced, count: 5 });
      expect(inBook(book)).toEqual(newer);
      expect(book.getBlockElement().isConnected).toBe(true);
      expect(host.querySelectorAll('.stf__block')).toHaveLength(1);
      expect(host.querySelectorAll('.stf__wrapper')).toHaveLength(1);
      // Handed back undressed, and not lost with the discarded block. The last one
      // was never taken: the older load ended at the page before it, so it is
      // where it was, in no document.
      expect(older.map((item) => item.parentElement)).toEqual([host, host, null]);
      for (const item of older) expect(item.className).not.toMatch(/stf__|--/);

      book.turnToPage(4);
      expect(book.getCurrentPageIndex()).toBe(4);
      book.destroy();
      expect(host.classList.contains('stf__parent')).toBe(false);
    });
  }

  test('destroy() from there leaves the host clean', () => {
    const { book, host } = makeBook({ pageCount: 4 });
    // Caught here: a throwing `connectedCallback` is reported, not rethrown.
    let thrown: unknown = null;
    const older = pagesThat(() => {
      try {
        book.destroy();
      } catch (error: unknown) {
        thrown = error;
      }
    });
    book.loadFromHTML(older);
    expect(thrown).toBeNull();
    expect(host.querySelector('.stf__block')).toBeNull();
    expect(host.classList.contains('stf__parent')).toBe(false);
    // The last page was never taken, so there is nothing to give back.
    expect(older.map((item) => item.parentElement)).toEqual([host, host, null]);
  });
});

describe('a throwing listener does not decide what the engine finishes', () => {
  const failing = (book: PageFlip, event: 'turnRejected' | 'pagesChanged' | 'flip'): void => {
    book.once(event, () => {
      throw new Error(event);
    });
  };
  const failingRead = (book: PageFlip): void => {
    onFirstRead(book, () => {
      book.flipNext();
      throw new Error('read');
    });
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Errors the engine handed to the host's uncaught handler. */
  const uncaught = (): string | undefined =>
    errorOf(() => {
      vi.runAllTimers();
    });

  for (const [name, swap] of [
    ['updateFromHtml', (book: PageFlip) => book.updateFromHtml(makePages(4))],
    ['loadFromHTML', (book: PageFlip) => book.loadFromHTML(makePages(4))],
    ['replacePages', (book: PageFlip) => replacePages(book, 4)],
  ] as const) {
    test(`turnRejected throws during ${name}: the new pages are in, and the caller hears`, () => {
      const { book } = midTurn();
      onFirstRead(book, () => {
        book.flipNext();
      });
      const seen: unknown[] = [];
      book.on('turnRejected', (e) => seen.push([e.data.reason, book.getPageCount()]));
      failing(book, 'turnRejected');

      const error = errorOf(() => {
        swap(book);
      });
      expect({ error, seen, pages: book.getPageCount() }).toEqual({
        error: 'Error: turnRejected',
        seen: [['superseded', 4]],
        pages: 4,
      });
      expect(book.flipNext()).toBe(true);
    });

    test(`read and turnRejected both throw during ${name}: read wins`, () => {
      const { book } = midTurn();
      failingRead(book);
      failing(book, 'turnRejected');
      const error = errorOf(() => {
        swap(book);
      });
      expect({ error, uncaught: uncaught() }).toEqual({
        error: 'Error: read',
        uncaught: 'Error: turnRejected',
      });
      // As before this fix, an error out of `read` stops the swap itself.
      expect(book.getPageCount()).toBe(10);
      expect(book.flipNext()).toBe(true);
    });
  }

  test('pagesChanged and turnRejected both throw: pagesChanged wins', () => {
    const { book } = midTurn();
    onFirstRead(book, () => {
      book.flipNext();
    });
    failing(book, 'pagesChanged');
    failing(book, 'turnRejected');
    const error = errorOf(() => {
      book.updateFromHtml(makePages(4));
    });
    expect({ error, uncaught: uncaught(), pages: book.getPageCount() }).toEqual({
      error: 'Error: pagesChanged',
      uncaught: 'Error: turnRejected',
      pages: 4,
    });
  });

  test('flip and turnRejected both throw during a jump: flip wins', () => {
    const { book } = makeBook({ pageCount: 8 });
    book.once('flip', () => {
      book.flipNext();
    });
    failing(book, 'flip');
    failing(book, 'turnRejected');
    const error = errorOf(() => {
      book.turnToPage(3);
    });
    expect({ error, uncaught: uncaught(), page: book.getCurrentPageIndex() }).toEqual({
      error: 'Error: flip',
      uncaught: 'Error: turnRejected',
      page: 3,
    });
    expect(book.flipNext()).toBe(true);
  });
});

/**
 * The React binding relies on this to avoid reporting one refusal twice: the
 * engine reports a barrier refusal itself, and stays silent when a newer turn
 * overtook `flipToPage`.
 */
describe('what a `false` from flipToPage looks like from outside', () => {
  const watch = (book: PageFlip) => {
    const seen = { count: 0 };
    book.on('flip', () => (seen.count += 1));
    book.on('changeState', () => (seen.count += 1));
    return seen;
  };

  test('refused by the barrier: no event during the call, one `superseded` later', () => {
    const { book } = makeBook({ pageCount: 8, flippingTime: 400 });
    const reasons = recordRejections(book);
    const seen = watch(book);
    const calls: unknown[] = [];
    book.once('flip', () => {
      for (const page of [1, 2]) {
        const before = seen.count;
        calls.push([book.flipToPage(page), seen.count - before, reasons.length]);
      }
    });
    book.turnToPage(5);
    expect(calls).toEqual([
      [false, 0, 0],
      [false, 0, 0],
    ]);
    expect(reasons).toEqual(['superseded']);
  });

  for (const [name, event] of [
    ['from the outgoing `flip`', 'flip'],
    ['from its own `flipping`', 'changeState'],
  ] as const) {
    test(`overtaken by a newer turn ${name}: an event during the call, no rejection`, () => {
      const { book } = makeBook({ pageCount: 8, flippingTime: 400 });
      if (event === 'flip') {
        book.flipNext();
        tick(16);
      }
      const reasons = recordRejections(book);
      const seen = watch(book);
      book.once(event, () => {
        book.flipNext();
      });
      expect(book.flipToPage(5)).toBe(false);
      expect(seen.count).toBeGreaterThan(0);
      expect(reasons).toEqual([]);
    });
  }
});
