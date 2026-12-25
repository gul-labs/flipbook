/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The FB-D defects of docs/TODO.md that live in the engine. Every test here was
 * seen failing with its fix removed.
 *
 * What jsdom cannot answer (real scrolling, `moveBefore`, stylesheets that
 * apply) is in `e2e/known-defects.spec.ts`.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  FlipCorner,
  FlippingState,
  PageFlip,
  PageFlipError,
  ensureFlipbookStyles,
  isInteractivePointerTarget,
} from '@gullabs/flipbook-core';
import type { BookSnapshot, TurnRejected } from '@gullabs/flipbook-core';

import {
  installPointerCaptureShims,
  makeHtmlBook,
  makePages,
  sizeElement,
} from './html-book-fixture';
import { testCollection, testFlip } from './engine-access';

const cleanups: Array<() => void> = [];

function makeBook(opts?: Parameters<typeof makeHtmlBook>[0]) {
  const made = makeHtmlBook(opts);
  cleanups.push(made.destroy);
  return made;
}

/** A host with an engine that has not loaded anything. */
function unloaded(options: { usePortrait?: boolean } = {}): { host: HTMLElement; book: PageFlip } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const book = new PageFlip(host, {
    width: 200,
    height: 300,
    sizing: 'fixed',
    flippingTime: 0,
    ...options,
  });
  cleanups.push(() => {
    book.destroy();
    host.remove();
  });
  return { host, book };
}

function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

const leavesIn = (book: PageFlip): Element[] =>
  Array.from(book.getBlockElement().children).filter(
    (el) => el.classList.contains('stf__item') && !el.hasAttribute('data-stf-clone'),
  );

beforeEach(() => {
  installPointerCaptureShims();
});

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
  vi.restoreAllMocks();
});

describe('FB-D13 an error a listener throws is not a refused turn', () => {
  for (const turn of ['flipNext', 'flipPrev'] as const) {
    for (const event of ['flip', 'changeState'] as const) {
      test(`${turn}: a PageFlipError from a ${event} listener reaches the caller`, () => {
        const { book } = makeBook({ pageCount: 6 });
        book.turnToPage(2);
        const rejected: TurnRejected[] = [];
        book.on('turnRejected', (e) => rejected.push(e.data));
        const mine = new PageFlipError('mine', 'FLIP_SETUP');
        book.once(event, () => {
          throw mine;
        });

        expect(thrownBy(() => book[turn]())).toBe(mine);
        expect(rejected).toEqual([]);

        // And the book still turns afterwards.
        const before = book.getCurrentPageIndex();
        expect(book.flipNext()).toBe(true);
        expect(book.getCurrentPageIndex()).toBe(before + 1);
      });
    }
  }

  test('a call the listener itself got wrong reaches the caller too', () => {
    const { book } = makeBook({ pageCount: 6 });
    book.once('flip', () => {
      book.turnToPage(99);
    });
    expect(thrownBy(() => book.flipNext())).toMatchObject({ code: 'INVALID_PAGE' });
    expect(book.getCurrentPageIndex()).toBe(1);
  });

  test("the engine's own setup failure is still a rejection", () => {
    const { book, pages } = makeBook({ pageCount: 6 });
    const rejected: TurnRejected[] = [];
    book.on('turnRejected', (e) => rejected.push(e.data));
    // An earlier listener error must not make the next setup failure look like one.
    book.once('flip', () => {
      throw new PageFlipError('mine', 'DETACHED_PAGE');
    });
    expect(thrownBy(() => book.flipNext())).toBeInstanceOf(PageFlipError);

    pages[book.getCurrentPageIndex()]?.remove();
    expect(book.flipNext()).toBe(false);
    expect(rejected).toMatchObject([{ reason: 'setup', code: 'DETACHED_PAGE' }]);
  });
});

describe('FB-D11 destroy() from a listener that runs while the book loads', () => {
  test('changeOrientation', () => {
    const { host, book } = unloaded();
    const pages = makePages(4);
    host.append(...pages);
    const loaded = vi.fn();
    book.on('loaded', loaded);
    book.on('changeOrientation', () => {
      book.destroy();
    });

    expect(thrownBy(() => book.loadFromHTML(pages))).toBeUndefined();
    expect(book.isDestroyed()).toBe(true);
    expect(loaded).not.toHaveBeenCalled();
    expect(host.querySelector('.stf__block')).toBeNull();
    expect(Array.from(host.children)).toEqual(pages);
    expect(pages.map((page) => page.className)).toEqual(['', '', '', '']);
  });

  test('flip, announced by a reload that opens elsewhere', () => {
    const { host, book } = makeBook({ pageCount: 6 });
    book.turnToPage(3);
    book.on('flip', () => {
      book.destroy();
    });
    expect(thrownBy(() => book.loadFromHTML(makePages(4)))).toBeUndefined();
    expect(host.querySelector('.stf__block')).toBeNull();
  });
});

describe('FB-D9 a load made by a page as the engine adopts it', () => {
  let onConnect: (() => void) | null = null;
  let onDisconnect: (() => void) | null = null;

  beforeAll(() => {
    customElements.define(
      'loading-page',
      class extends HTMLElement {
        connectedCallback(): void {
          const run = onConnect;
          onConnect = null;
          run?.();
        }
        disconnectedCallback(): void {
          const run = onDisconnect;
          onDisconnect = null;
          run?.();
        }
      },
    );
  });

  afterEach(() => {
    onConnect = null;
    onDisconnect = null;
  });

  /** `count` detached pages; page `active` is the custom element. */
  const withLoader = (count: number, active = 1): HTMLElement[] => {
    const pages = makePages(count);
    pages[active] = document.createElement('loading-page');
    return pages;
  };

  type Load = 'loadFromHTML' | 'updateFromHtml';
  const loads = ['loadFromHTML', 'updateFromHtml'] as const;

  for (const outer of loads) {
    for (const inner of loads) {
      const pair = `${inner} inside ${outer}`;

      const run = (
        older: HTMLElement[],
        newer: HTMLElement[],
        start: { pages?: HTMLElement[]; page?: number } = {},
      ) => {
        const { host, book } = unloaded();
        book.loadFromHTML(start.pages ?? makePages(6));
        if (start.page !== undefined) book.turnToPage(start.page);
        const events: string[] = [];
        for (const name of ['loaded', 'pagesChanged'] as const) {
          book.on(name, (e) => events.push(`${name} ${e.data.pageCount}`));
        }
        let failure: unknown;
        onConnect = () => {
          failure = thrownBy(() => {
            book[inner as Load](newer);
          });
        };
        book[outer as Load](older);
        expect(failure).toBeUndefined();
        return { host, book, events };
      };

      const expectOnly = (
        { host, book, events }: ReturnType<typeof run>,
        newer: HTMLElement[],
      ): void => {
        expect(leavesIn(book)).toEqual(newer);
        expect(book.getPageCount()).toBe(newer.length);
        expect(newer.map((_, i) => book.getPageElement(i))).toEqual(newer);
        expect(host.querySelectorAll('.stf__block')).toHaveLength(1);
        expect(events).toEqual([
          `${inner === 'loadFromHTML' ? 'loaded' : 'pagesChanged'} ${newer.length}`,
        ]);
        const last = newer.length - 1;
        book.turnToPage(last);
        expect(book.getVisiblePages()).toContain(last);
        expect(newer[last]?.isConnected).toBe(true);
      };

      test(`${pair}: other pages`, () => {
        const older = withLoader(4);
        const newer = makePages(3);
        const result = run(older, newer);
        expectOnly(result, newer);
        for (const page of older) expect(page.className).toBe('');
      });

      test(`${pair}: the same pages`, () => {
        const pages = withLoader(4);
        expectOnly(run(pages, pages), pages);
      });

      test(`${pair}: the same pages, all of them in the book already`, () => {
        const pages = withLoader(4);
        // The loader is new to the book, the others are kept.
        const before = pages.filter((_, i) => i !== 1);
        expectOnly(run(pages, pages, { pages: before }), pages);
      });

      test(`${pair}: fewer of the same pages`, () => {
        const pages = withLoader(5);
        const kept = pages.slice(1, 4);
        const result = run(pages, kept);
        expectOnly(result, kept);
        for (const dropped of [pages[0], pages[4]]) expect(dropped?.className).toBe('');
      });
    }
  }

  test('an update inside an update keeps the page the reader is on', () => {
    const { book } = unloaded();
    book.loadFromHTML(makePages(6));
    book.turnToPage(4);
    const flips: number[] = [];
    book.on('flip', (e) => flips.push(e.data.page));
    const newer = makePages(6);
    onConnect = () => {
      book.updateFromHtml(newer);
    };
    book.updateFromHtml(withLoader(6));
    expect({ page: book.getCurrentPageIndex(), flips }).toEqual({ page: 4, flips: [] });
  });

  /** Ways to make the custom element run its callbacks while pages move. */
  const moves = {
    'an update that adds the page': (book: PageFlip, pages: HTMLElement[]) => {
      const loader = document.createElement('loading-page');
      return () => {
        book.updateFromHtml([...pages.slice(0, 3), loader, ...pages.slice(3)]);
      };
    },
    'a load of other pages': (book: PageFlip) => () => {
      book.loadFromHTML(withLoader(9, 3));
    },
    'a load that hands the page back': (book: PageFlip, pages: HTMLElement[]) => {
      const loader = document.createElement('loading-page');
      book.loadFromHTML([...pages, loader]);
      book.turnToPage(4);
      return () => {
        book.loadFromHTML(makePages(9));
      };
    },
  };
  const turns: Record<string, (book: PageFlip) => unknown> = {
    flipNext: (book) => book.flipNext(),
    flipPrev: (book) => book.flipPrev(),
    flipToPage: (book) => book.flipToPage(6),
    turnToPage: (book) => {
      book.turnToPage(3);
      return false;
    },
    turnToNextPage: (book) => book.turnToNextPage(),
    drag: (book) => {
      book.startUserTouch({ x: 370, y: 200 });
      book.userMove({ x: 300, y: 200 }, true);
      return book.getState() !== FlippingState.READ;
    },
  };

  for (const [moving, prepare] of Object.entries(moves)) {
    for (const [name, turn] of Object.entries(turns)) {
      test(`${name} from a page during ${moving} is refused, and no listener sees an empty book`, () => {
        const { book, pages } = makeBook({ pageCount: 8, flippingTime: 300 });
        book.turnToPage(4);
        const move = prepare(book, pages);
        const counts: number[] = [];
        const rejected: string[] = [];
        for (const event of ['changeState', 'flip', 'loaded', 'pagesChanged'] as const) {
          book.on(event, () => counts.push(book.getPageCount()));
        }
        book.on('turnRejected', (e) => rejected.push(e.data.reason));
        // Throws INVALID_PAGE on a book without pages.
        book.on('changeState', (e) => {
          if (e.data.state === 'read') book.turnToPage(4);
        });
        let turned: unknown;
        onConnect = () => {
          turned = turn(book);
        };
        move();
        expect(turned).toBe(false);
        expect(rejected).toEqual(['superseded']);
        expect(new Set(counts)).toEqual(new Set([9]));
        expect({ count: book.getPageCount(), state: book.getState() }).toEqual({
          count: 9,
          state: 'read',
        });
        expect(leavesIn(book)).toHaveLength(9);
        book.off('changeState');
        expect(book.flipNext()).toBe(true);
      });
    }
  }

  test('a turn in a newer book is not refused because an older load is still moving pages', () => {
    const { book } = unloaded();
    book.loadFromHTML(makePages(4));
    let turned: boolean | undefined;
    book.on('loaded', () => {
      turned = book.turnToNextPage();
    });
    onConnect = () => {
      book.loadFromHTML(makePages(6));
    };
    book.loadFromHTML(withLoader(5));
    expect(turned).toBe(true);
    expect(book.getPageCount()).toBe(6);
  });

  for (const inner of [...loads, 'clear', 'destroy'] as const) {
    test(`${inner} from a page a new load hands back to the host wins`, () => {
      const { book, host } = unloaded();
      book.loadFromHTML(withLoader(4));
      const newer = makePages(3);
      const loaded: number[] = [];
      book.on('loaded', (e) => loaded.push(e.data.pageCount));
      onConnect = () => {
        if (inner === 'clear' || inner === 'destroy') book[inner]();
        else book[inner](newer);
      };
      book.loadFromHTML(makePages(5));
      const gone = inner === 'destroy';
      const kept = inner === 'clear' || gone ? [] : newer;
      expect(host.querySelectorAll('.stf__block')).toHaveLength(gone ? 0 : 1);
      expect(book.getPageCount()).toBe(kept.length);
      expect(gone ? [] : leavesIn(book)).toEqual(kept);
      expect(loaded).toEqual(kept.length > 0 ? [3] : []);
      if (kept.length > 0) {
        expect(book.turnToNextPage()).toBe(true);
        expect(book.getOrientation()).toBe('portrait');
      }
    });
  }

  test('a turn after destroy() from a page is told that the book is gone', () => {
    const { book } = unloaded();
    book.loadFromHTML(makePages(4));
    let error: unknown;
    onConnect = () => {
      book.destroy();
      error = thrownBy(() => {
        book.turnToPage(1);
      });
    };
    book.updateFromHtml(withLoader(5));
    expect(error).toMatchObject({ code: 'DESTROYED' });
  });

  for (const inner of loads) {
    test(`${inner} from a page a new load hands back keeps the pages it reuses`, () => {
      const { book } = unloaded();
      const pages = withLoader(5, 3);
      book.loadFromHTML(pages);
      const newer = pages.slice(0, 2);
      onConnect = () => {
        book[inner](newer);
      };
      book.loadFromHTML(makePages(4));
      expect(leavesIn(book)).toEqual(newer);
      expect(book.getPageCount()).toBe(2);
    });
  }

  for (const inner of loads) {
    test(`${inner} from a page clear() hands back keeps the pages it reuses`, () => {
      const { book } = unloaded();
      const pages = withLoader(5, 3);
      book.loadFromHTML(pages);
      const newer = pages.slice(0, 2);
      onConnect = () => {
        book[inner](newer);
      };
      book.clear();
      expect(leavesIn(book)).toEqual(newer);
      expect(book.getPageCount()).toBe(2);
      expect(newer.every((page) => page.classList.contains('stf__item'))).toBe(true);
    });
  }

  test('a load made by a page as an update removes it may reuse the pages still to be removed', () => {
    const { book } = unloaded();
    const first = withLoader(4);
    book.loadFromHTML(first);
    const newer = first.slice(2);
    onDisconnect = () => {
      book.updateFromHtml(newer);
    };
    book.updateFromHtml(makePages(5));
    expect(leavesIn(book)).toEqual(newer);
    expect(book.getPageCount()).toBe(2);
  });

  test('a load made by a page as an update removes it', () => {
    const { book } = unloaded();
    const first = withLoader(4);
    book.loadFromHTML(first);
    const newer = makePages(3);
    onDisconnect = () => {
      book.updateFromHtml(newer);
    };
    book.updateFromHtml(makePages(5));
    expect(leavesIn(book)).toEqual(newer);
  });

  for (const outer of loads) {
    test(`destroy() inside ${outer} gives every page back undressed`, () => {
      const { host, book } = unloaded();
      book.loadFromHTML(makePages(3));
      const older = withLoader(4);
      host.append(...older);
      let failure: unknown;
      onConnect = () => {
        failure = thrownBy(() => {
          book.destroy();
        });
      };
      expect(thrownBy(() => book[outer](older))).toBeUndefined();
      expect(failure).toBeUndefined();
      expect(host.querySelector('.stf__block')).toBeNull();
      expect(older.map((page) => page.parentElement)).toEqual(older.map(() => host));
      expect(older.map((page) => page.className)).toEqual(older.map(() => ''));
    });
  }
});

describe('FB-D4 undefined is not a construction-time value', () => {
  for (const key of ['hardCovers', 'initialPage', 'injectStyles'] as const) {
    test(`updateSettings({ ${key}: undefined }) changes nothing`, () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { book } = makeBook({
        pageCount: 6,
        hardCovers: true,
        initialPage: 2,
        injectStyles: false,
        hostWidth: 400,
        usePortrait: false,
      });
      const before = book.getSettings();
      book.updateSettings({ [key]: undefined });
      expect(book.getSettings()).toEqual(before);
      // Nor does the next unrelated change bring it back out.
      book.updateSettings({ drawShadow: false });
      expect(book.getSettings()).toEqual({ ...before, drawShadow: false });
      expect(warn).not.toHaveBeenCalled();

      book.turnToPage(0);
      book.updateFromHtml(makePages(6));
      expect(book.getVisiblePages()).toEqual([0]);
      expect(testCollection(book).getPage(0).getDensity()).toBe('hard');
    });
  }

  test('for a live setting undefined still means the default (the React binding relies on it)', () => {
    const { book } = makeBook({ drawShadow: false });
    book.updateSettings({ drawShadow: undefined } as unknown as { drawShadow: boolean });
    expect(book.getSettings().drawShadow).toBe(true);
  });
});

describe('FB-D3 every listener gets its own payload', () => {
  test('a handler that changes the payload changes it for nobody else', () => {
    const { book } = makeBook({ pageCount: 6, hostWidth: 400, usePortrait: false });
    const seen: BookSnapshot[] = [];
    book.on('flip', (e) => {
      e.data.visiblePages.length = 0;
      e.data.page = 99;
    });
    book.on('flip', (e) => seen.push(e.data));
    book.turnToPage(2);
    expect(seen).toEqual([
      { page: 2, pageCount: 6, orientation: 'landscape', visiblePages: [2, 3] },
    ]);
    expect(book.getVisiblePages()).toEqual([2, 3]);
  });
});

describe('FB-D2 a drag over a parked hover peel', () => {
  const landscape = () => {
    const made = makeBook({ pageCount: 8, hostWidth: 400, usePortrait: false });
    made.book.turnToPage(2);
    const directions = new Set<string>();
    made.book.on('turnProgress', (e) => directions.add(e.data.direction));
    return { ...made, directions };
  };
  const hover = (book: PageFlip, x: number, y: number): void => {
    book.userMove({ x, y }, false);
    expect(book.getState()).toBe(FlippingState.FOLD_CORNER);
    expect(book.isAnimating()).toBe(false);
  };

  test('goes the way of its own start point, and commits that way', () => {
    const { book, directions } = landscape();
    hover(book, 395, 5);
    book.startUserTouch({ x: 10, y: 150 });
    book.userMove({ x: 30, y: 150 }, true);
    expect(book.getState()).toBe(FlippingState.USER_FOLD);
    book.userMove({ x: 300, y: 150 }, true);
    expect([...directions]).toEqual(['prev']);
    book.userStop({ x: 300, y: 150 });
    expect(book.getCurrentPageIndex()).toBe(0);
  });

  test('the start point is the press, not where the first move got to', () => {
    const { book, directions } = landscape();
    hover(book, 395, 5);
    // The two halves meet at x = 200.
    book.startUserTouch({ x: 190, y: 150 });
    book.userMove({ x: 215, y: 150 }, true);
    expect([...directions]).toEqual(['prev']);
  });

  test('takes the corner from the press as well', () => {
    const { book } = landscape();
    hover(book, 395, 5);
    book.startUserTouch({ x: 390, y: 290 });
    book.userMove({ x: 370, y: 280 }, true);
    expect(testFlip(book)?.getCalculation()?.getCorner()).toBe(FlipCorner.BOTTOM);
  });

  test('from the hovered corner itself the same fold goes on', () => {
    const { book, directions } = landscape();
    hover(book, 395, 5);
    const flip = testFlip(book);
    const peel = flip?.getCalculation();
    const states: string[] = [];
    book.on('changeState', (e) => states.push(e.data.state));
    book.startUserTouch({ x: 390, y: 8 });
    book.userMove({ x: 380, y: 14 }, false);
    expect(flip?.getCalculation()).toBe(peel);
    expect(states).toEqual(['user_fold']);
    book.userMove({ x: 60, y: 20 }, false);
    book.userStop({ x: 60, y: 20 });
    expect([...directions]).toEqual(['next']);
    expect(book.getCurrentPageIndex()).toBe(4);
  });

  test('portrait: the copy of the dropped peel goes, one copy is left', () => {
    const { book } = makeBook({ pageCount: 6 });
    book.turnToPage(2);
    const { left, pageWidth } = book.getBoundsRect();
    const leaf = left + pageWidth;
    hover(book, leaf + 195, 5);
    const copies = () => book.getBlockElement().querySelectorAll('[data-stf-clone]');
    const peeled = copies()[0];
    expect(copies()).toHaveLength(1);
    book.startUserTouch({ x: leaf + 20, y: 150 });
    book.userMove({ x: leaf + 40, y: 150 }, true);
    expect(copies()).toHaveLength(1);
    expect(copies()[0]).not.toBe(peeled);
  });

  test('a drag that cannot turn drops the peel and leaves the book at rest', () => {
    const { book } = makeBook({ pageCount: 6 });
    const { left, pageWidth } = book.getBoundsRect();
    const leaf = left + pageWidth;
    hover(book, leaf + 195, 5);
    book.startUserTouch({ x: leaf + 20, y: 150 });
    book.userMove({ x: leaf + 40, y: 150 }, true);
    expect(book.getState()).toBe(FlippingState.READ);
    expect(book.getBlockElement().querySelector('[data-stf-clone]')).toBeNull();
    book.userStop({ x: leaf + 40, y: 150 });
    expect(book.getCurrentPageIndex()).toBe(0);
  });
});

describe('FB-D14 a drag goes the way it was pressed, however fast it moves', () => {
  const HEIGHT = 300;
  const open = (readingDirection: 'ltr' | 'rtl', portrait: boolean) => {
    const { book } = makeBook({
      pageCount: 8,
      hostWidth: portrait ? 200 : 400,
      usePortrait: portrait,
      flippingTime: 0,
      readingDirection,
    });
    book.turnToPage(portrait ? 3 : 2);
    expect(book.getOrientation()).toBe(portrait ? 'portrait' : 'landscape');
    const { left, width, pageWidth } = book.getBoundsRect();
    const leaf = portrait ? left + width - pageWidth : left;
    // Where the leaf or the spread splits into its two directions.
    const split = leaf + (portrait ? pageWidth * 0.4 : pageWidth);
    const directions = new Set<string>();
    book.on('turnProgress', (e) => directions.add(e.data.direction));
    return { book, leaf, split, directions };
  };

  for (const portrait of [true, false]) {
    for (const readingDirection of ['ltr', 'rtl'] as const) {
      for (const side of ['left', 'right'] as const) {
        const expected = (side === 'left') === (readingDirection === 'ltr') ? 'prev' : 'next';
        const sign = side === 'left' ? 1 : -1;
        const name = `${portrait ? 'portrait' : 'landscape'} ${readingDirection}, pressed ${side}`;

        test(`${name}: the first move is past the split and past the middle`, () => {
          const { book, split, directions } = open(readingDirection, portrait);
          const finger = { x: split + sign * 25, y: HEIGHT * 0.4 };
          book.startUserTouch({ x: split - sign * 10, y: HEIGHT * 0.6 });
          book.userMove(finger, true);
          const flip = testFlip(book);
          const calc = flip?.getCalculation();
          expect(calc?.getCorner()).toBe(FlipCorner.BOTTOM);
          // Where a slow drag to the same point has it: no jump on the next move.
          const slow = open(readingDirection, portrait).book;
          const press = { x: split - sign * 10, y: HEIGHT * 0.6 };
          slow.startUserTouch(press);
          for (let i = 1; i <= 10; i += 1) {
            slow.userMove(
              {
                x: press.x + ((finger.x - press.x) * i) / 10,
                y: press.y + ((finger.y - press.y) * i) / 10,
              },
              true,
            );
          }
          expect(calc?.getPosition()).toEqual(testFlip(slow)?.getCalculation()?.getPosition());
          book.userMove({ x: finger.x + sign * 10, y: finger.y }, true);
          expect([...directions]).toEqual([expected]);
        });

        test(`${name}: a slow drag, a click and a corner peel go the same way`, () => {
          const { book, split, leaf, directions } = open(readingDirection, portrait);
          const start = book.getCurrentPageIndex();
          const press = { x: split - sign * 30, y: HEIGHT / 2 + 10 };
          book.startUserTouch(press);
          book.userMove({ x: press.x + sign * 6, y: press.y }, true);
          book.userMove({ x: press.x + sign * 12, y: press.y }, true);
          expect([...directions]).toEqual([expected]);
          book.turnToPage(start);
          book.userStop(press);

          const outer = side === 'left' ? leaf + 4 : leaf + (portrait ? 196 : 396);
          book.startUserTouch({ x: outer, y: 4 });
          book.userStop({ x: outer, y: 4 });
          const step = portrait ? 1 : 2;
          const landed = start + (expected === 'next' ? step : -step);
          expect(book.getCurrentPageIndex()).toBe(landed);

          book.turnToPage(start);
          book.userMove({ x: outer, y: 4 }, false);
          expect(book.getState()).toBe(FlippingState.FOLD_CORNER);
          directions.clear();
          book.startUserTouch({ x: outer, y: 4 });
          book.userMove({ x: outer + sign * 40, y: 10 }, false);
          expect([...directions]).toEqual([expected]);
        });
      }
    }
  }

  test('portrait: a drag in from the margin beside the leaf still turns back', () => {
    const { book } = makeBook({ pageCount: 8, hostWidth: 300, flippingTime: 0 });
    book.turnToPage(3);
    const directions = new Set<string>();
    book.on('turnProgress', (e) => directions.add(e.data.direction));
    const { left, width, pageWidth } = book.getBoundsRect();
    const leaf = left + width - pageWidth;
    book.startUserTouch({ x: leaf - 3, y: 200 });
    book.userMove({ x: leaf + 7, y: 200 }, true);
    book.userMove({ x: leaf + 20, y: 200 }, true);
    expect([...directions]).toEqual(['prev']);
  });

  // The leaf of a 390 px host is at 95..295; its left 40% asks for the turn back.
  const pull = (
    page: number,
    readingDirection: 'ltr' | 'rtl',
    path: number[],
  ): { turned: number; corner: string | undefined } => {
    const { book } = makeBook({ pageCount: 8, hostWidth: 390, flippingTime: 0, readingDirection });
    book.turnToPage(page);
    const [press, ...moves] = path as [number, ...number[]];
    book.startUserTouch({ x: press, y: 250 });
    for (const x of moves) book.userMove({ x, y: 40 }, true);
    const corner = testFlip(book)?.getCalculation()?.getCorner();
    book.userStop({ x: path[path.length - 1] as number, y: 40 });
    return { turned: book.getCurrentPageIndex() - page, corner };
  };
  const steps = (from: number, to: number): number[] =>
    Array.from(
      { length: Math.abs(to - from) / 5 + 1 },
      (_, i) => from + Math.sign(to - from) * i * 5,
    );

  test.each([
    ['first page', 0, 'ltr', 1],
    ['last page, rtl', 7, 'rtl', -1],
  ] as const)('portrait, %s: a pull from the part that turns back goes on', (_, page, dir, by) => {
    for (const press of [5, 60, 100, 170]) {
      expect(pull(page, dir, steps(press, -60))).toEqual({ turned: by, corner: FlipCorner.BOTTOM });
    }
    // The other way there is nothing to turn to.
    expect(pull(page, dir, steps(100, 280)).turned).toBe(0);
  });

  test('portrait: a pull away from the leaf that starts in the margin turns the page', () => {
    for (const press of [5, 60, 90]) {
      expect(pull(3, 'ltr', steps(press, -60)).turned).toBe(1);
      expect(pull(3, 'rtl', steps(press, -60)).turned).toBe(-1);
    }
  });

  test('landscape: a press that cannot turn stays at rest wherever the finger goes', () => {
    const { book } = makeBook({ pageCount: 8, hostWidth: 400, usePortrait: false });
    book.startUserTouch({ x: 190, y: 150 });
    book.userMove({ x: 230, y: 150 }, true);
    book.userMove({ x: 330, y: 150 }, true);
    expect(book.getState()).toBe(FlippingState.READ);
    book.userStop({ x: 330, y: 150 });
    expect(book.getCurrentPageIndex()).toBe(0);
  });
});

describe('FB-D6 the portrait fold copy shows what the page shows', () => {
  const copyOf = (html: string, prepare: (page: HTMLElement) => void): HTMLElement => {
    const { book, pages } = makeBook({ pageCount: 4, flippingTime: 400 });
    const page = pages[0] as HTMLElement;
    page.innerHTML = html;
    prepare(page);
    expect(book.flipNext()).toBe(true);
    const copy = book.getBlockElement().querySelector<HTMLElement>('[data-stf-clone]');
    if (copy === null) throw new Error('no fold copy');
    return copy;
  };
  const select = (root: HTMLElement, id: string) =>
    root.querySelector(`#${id}`) as unknown as HTMLSelectElement;

  test('the choice in a <select>, single, multiple and none', () => {
    const options = '<option>a</option><option selected>b</option><option>c</option>';
    const copy = copyOf(
      `<select id="one">${options}</select><select id="many" multiple>${options}</select>` +
        `<select id="none">${options}</select>`,
      (page) => {
        select(page, 'one').selectedIndex = 2;
        for (const [i, on] of [true, false, true].entries()) {
          (select(page, 'many').options[i] as HTMLOptionElement).selected = on;
        }
        select(page, 'none').selectedIndex = -1;
      },
    );
    expect(select(copy, 'one').value).toBe('c');
    expect(Array.from(select(copy, 'many').options, (o) => o.selected)).toEqual([
      true,
      false,
      true,
    ]);
    expect(select(copy, 'none').selectedIndex).toBe(-1);
  });

  test('the scroll offset of the page and of a scroller after a replaced embed', () => {
    // As in a browser, and unlike jsdom: outside the document nothing scrolls.
    for (const side of ['scrollTop', 'scrollLeft'] as const) {
      const native = Object.getOwnPropertyDescriptor(Element.prototype, side);
      if (!native) throw new Error(`no ${side}`);
      Object.defineProperty(Element.prototype, side, {
        ...native,
        set(this: Element, value: number) {
          if (this.isConnected) native.set?.call(this, value);
        },
      });
      cleanups.push(() => Object.defineProperty(Element.prototype, side, native));
    }
    const copy = copyOf(
      '<video><source><track></video><div id="box"><p>x</p></div><p id="still">y</p>',
      (page) => {
        page.scrollTop = 40;
        const box = page.querySelector('#box') as HTMLElement;
        box.scrollTop = 120;
        box.scrollLeft = -30;
      },
    );
    const box = copy.querySelector('#box') as HTMLElement;
    expect([copy.scrollTop, box.scrollTop, box.scrollLeft]).toEqual([40, 120, -30]);
    // `scroll-behavior: smooth` would play the scroll instead of showing it.
    expect(box.style.scrollBehavior).toBe('auto');
    expect(copy.querySelector('#still')?.getAttribute('style')).toBeNull();
  });
});

describe('FB-D6 a page whose copy is built differently', () => {
  test('still turns', () => {
    customElements.define(
      'self-building',
      class extends HTMLElement {
        constructor() {
          super();
          // On an upgrade, so on every copy as well.
          this.replaceChildren(document.createElement('i'));
        }
      },
    );
    const { book, pages } = makeBook({ pageCount: 4, flippingTime: 400 });
    const page = pages[0] as HTMLElement;
    page.innerHTML = '<self-building></self-building><select><option>a<option>b</select><p>x</p>';
    page.querySelector('i')?.remove();
    (page.querySelector('select') as HTMLSelectElement).selectedIndex = 1;
    (page.querySelector('p') as HTMLElement).scrollTop = 9;
    expect(book.flipNext()).toBe(true);
    const copy = book.getBlockElement().querySelector('[data-stf-clone]');
    expect(copy?.querySelector('i')).not.toBeNull();
    // What stands behind it is still paired with itself.
    expect(copy?.querySelector('select')?.selectedIndex).toBe(1);
    expect(copy?.querySelector('p')?.scrollTop).toBe(9);
  });

  test('a control it adds does not get the choice made in another one', () => {
    const options = '<option>a<option>b<option>c';
    let building = false;
    customElements.define(
      'adds-select',
      class extends HTMLElement {
        constructor() {
          super();
          if (building) this.insertAdjacentHTML('afterbegin', `<select>${options}</select>`);
        }
      },
    );
    customElements.define(
      'swaps-select',
      class extends HTMLElement {
        constructor() {
          super();
          if (building) this.innerHTML = `<select name="new">${options}</select>`;
        }
      },
    );
    const { book, pages } = makeBook({ pageCount: 4, flippingTime: 400 });
    const page = pages[0] as HTMLElement;
    const own = `<select>${options}</select>`;
    page.innerHTML = `<adds-select>${own}</adds-select><swaps-select>${own}</swaps-select>${own}`;
    for (const select of page.querySelectorAll('select')) select.selectedIndex = 2;
    building = true;
    expect(book.flipNext()).toBe(true);
    const copy = book.getBlockElement().querySelector('[data-stf-clone]');
    const chosen = (selector: string) =>
      Array.from(copy?.querySelectorAll<HTMLSelectElement>(selector) ?? [], (s) => s.selectedIndex);
    expect(chosen('adds-select select')).toEqual([0, 0]);
    expect(chosen('swaps-select select')).toEqual([0]);
    expect(chosen(':scope > select')).toEqual([2]);
  });
});

test('FB-D15 clone-only players are silenced without shifting the following frames', () => {
  const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  let cloning = false;
  customElements.define(
    'adds-player',
    class extends HTMLElement {
      constructor() {
        super();
        if (cloning) this.innerHTML = '<video data-id="extra" autoplay></video>';
      }
    },
  );
  const { book, pages } = makeBook({ flippingTime: 400 });
  const page = pages[0] as HTMLElement;
  page.innerHTML =
    '<adds-player></adds-player><video data-id="first"></video><p><video data-id="last"></video></p>';
  // The detached clone has no playback position and would show the poster.
  const last = page.querySelector('p video') as HTMLVideoElement;
  last.poster = 'data:image/png,';
  last.currentTime = 5;
  cloning = true;
  expect(book.flipNext()).toBe(true);
  const copy = book.getBlockElement().querySelector('[data-stf-clone]')!;
  expect(copy.querySelectorAll('video')).toHaveLength(0);
  expect(copy.querySelector(':scope > canvas')?.getAttribute('data-id')).toBe('first');
  expect(copy.querySelector('p canvas')?.getAttribute('data-id')).toBe('last');
  expect(copy.querySelector('p canvas')?.hasAttribute('data-stf-poster')).toBe(false);
  expect(load).toHaveBeenCalledTimes(3);
  expect(page.querySelectorAll('video')).toHaveLength(2);
});

test.each(['text', 'object', 'ancestor', 'xml', 'dataset', 'style'] as const)(
  'FB-D17 a bad update (%s) leaves every old page usable',
  (kind) => {
    const { book, pages, host } = makeBook({ pageCount: 6 });
    const bad = {
      ancestor: host,
      text: document.createTextNode('x'),
      xml: document.createElementNS(null, 'leaf'),
      object: { nodeType: 1 },
      dataset: document.createElement('div'),
      style: document.createElement('div'),
    }[kind];
    if (kind === 'style' || kind === 'dataset') {
      Object.defineProperty(bad, kind, {
        get() {
          throw new Error(kind);
        },
      });
    }
    const added = document.createElement('div');
    expect(() =>
      book.updateFromHtml([pages[0] as HTMLElement, added, bad as HTMLElement]),
    ).toThrow();
    expect(leavesIn(book)).toHaveLength(6);
    expect(added.parentNode).toBeNull();
    expect(pages.every((page) => page.parentNode === book.getBlockElement())).toBe(true);
    book.turnToPage(3);
    expect(book.flipNext()).toBe(true);
    expect(book.getCurrentPageIndex()).toBe(4);
  },
);

describe('FB-D6 no page content stops a turn', () => {
  const turn = (html: string, prepare?: (page: HTMLElement) => void) => {
    const { book, pages } = makeBook({ pageCount: 4, flippingTime: 400 });
    const page = pages[0] as HTMLElement;
    page.innerHTML = html;
    prepare?.(page);
    expect(book.flipNext()).toBe(true);
    const copy = book.getBlockElement().querySelector<HTMLElement>('[data-stf-clone]');
    if (copy === null) throw new Error('no fold copy');
    return copy;
  };

  const embeds = ['select', 'video', 'audio', 'iframe', 'object', 'embed'];
  for (const [language, ns] of [
    ['svg', 'http://www.w3.org/2000/svg'],
    ['math', 'http://www.w3.org/1998/Math/MathML'],
    ['none', null],
    // Ends like the HTML one.
    ['xml', 'urn:custom/xhtml'],
  ] as const) {
    test.each(embeds)(`<%s> of the ${language} namespace is not the HTML element`, (tag) => {
      const copy = turn('<p>x</p>', (page) => {
        const root = document.createElementNS(ns, language);
        root.append(document.createElementNS(ns, tag));
        page.append(root);
      });
      // Copied like any other element: no stand-in, and no HTML member read.
      expect(copy.querySelector(tag)?.namespaceURI).toBe(ns);
      expect(copy.querySelector('[data-stf-embed], canvas')).toBeNull();
    });
  }

  // A booking form: `<select name="adults">`, `<select name="children">`.
  test.each(['children', 'childElementCount', 'parentElement', 'localName'])(
    'a form with a field named %s keeps every choice',
    (name) => {
      const options = '<option>0<option>1<option>2';
      const copy = turn(
        `<form><p><select>${options}</select></p><select name="${name}">${options}</select></form>`,
        (page) => {
          const form = page.querySelector('form') as HTMLFormElement;
          const [adults, children] = Array.from(form.querySelectorAll('select'));
          (adults as HTMLSelectElement).selectedIndex = 2;
          (children as HTMLSelectElement).selectedIndex = 1;
          Object.defineProperty(form, name, { get: () => children });
        },
      );
      expect(Array.from(copy.querySelectorAll('select'), (el) => el.selectedIndex)).toEqual([2, 1]);
    },
  );

  test('the HTML ones beside them are still handled', () => {
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    const copy = turn(
      '<svg><select></select><video></video></svg><select><option>a<option>b</select>' +
        '<video></video><audio></audio>',
      (page) => {
        (page.querySelector(':scope > select') as HTMLSelectElement).selectedIndex = 1;
      },
    );
    expect(copy.querySelector<HTMLSelectElement>(':scope > select')?.selectedIndex).toBe(1);
    expect(copy.querySelectorAll(':scope > canvas, :scope > [data-stf-embed]')).toHaveLength(2);
    expect(copy.querySelector(':scope > video, :scope > audio')).toBeNull();
    // Two copies silenced; neither the originals nor the SVG one were touched.
    expect(load).toHaveBeenCalledTimes(2);
  });

  // As a form's fields do in a browser (`<input name="matches">`), which jsdom does
  // not copy: `e2e/known-defects.spec.ts` has that. Without a setter, a write throws.
  test.each([
    ['matches', null],
    ['parentElement', 5],
    ['scrollTop', 40],
    ['style', null],
  ])('an element whose own %s is something else', (name, value) => {
    const tag = `shadows-${name.toLowerCase()}`;
    customElements.define(
      tag,
      class extends HTMLElement {
        constructor() {
          super();
          Object.defineProperty(this, name, { get: () => value });
        }
      },
    );
    const copy = turn(
      `<${tag}><p>x</p></${tag}><select><option>a<option>b</select><i>y</i>`,
      (page) => {
        (page.querySelector(tag) as HTMLElement).scrollLeft = 7;
        (page.querySelector('p') as HTMLElement).scrollTop = 40;
        (page.querySelector('select') as HTMLSelectElement).selectedIndex = 1;
        (page.querySelector('i') as HTMLElement).scrollTop = 9;
      },
    );
    // That one is skipped if it has to be; what is beside it is not.
    expect(copy.querySelector('select')?.selectedIndex).toBe(1);
    expect(copy.querySelector('i')?.scrollTop).toBe(9);
  });

  // What the engine reads of, or calls on, an embed and its copy.
  test.each([
    ['video', 'played'],
    ['video', 'currentTime'],
    ['video', 'poster'],
    ['video', 'readyState'],
    ['video', 'videoWidth'],
    ['video', 'load'],
    ['video', 'attributes'],
    ['video', 'querySelectorAll'],
    ['video', 'removeAttribute'],
    ['video', 'replaceWith'],
    ['video', 'namespaceURI'],
    ['video', 'matches'],
    ['video', 'scrollLeft'],
    ['audio', 'load'],
    ['audio', 'attributes'],
    ['iframe', 'attributes'],
    ['iframe', 'replaceWith'],
    ['object', 'scrollTop'],
    ['select', 'selectedIndex'],
    ['select', 'removeAttribute'],
  ])('a <%s> whose own %s throws', (tag, name) => {
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    const is = `throws-${tag}-${name.toLowerCase()}`;
    const Base = document.createElement(tag).constructor as typeof HTMLElement;
    const read = vi.fn();
    customElements.define(
      is,
      class extends Base {
        constructor() {
          super();
          Object.defineProperty(this, name, {
            get: () => {
              read();
              throw new Error(name);
            },
          });
        }
      },
      { extends: tag },
    );
    const copy = turn(
      `<${tag} is="${is}" id="odd" poster="p.png"></${tag}><video id="fine"></video><p>x</p>`,
      (page) => {
        (page.querySelector('p') as HTMLElement).scrollTop = 9;
      },
    );
    // Never a second player or document, and what is beside it is as usual.
    if (tag !== 'select') {
      expect(copy.querySelector(tag)).toBeNull();
      expect(copy.querySelectorAll('[data-stf-embed], [data-stf-frame]')).toHaveLength(2);
    }
    expect(copy.querySelector('canvas#fine')).not.toBeNull();
    expect(copy.querySelector('p')?.scrollTop).toBe(9);
    expect(customElements.get(is)).toBeDefined();
    if (['played', 'attributes', 'selectedIndex'].includes(name)) expect(read).toHaveBeenCalled();
  });
});

describe('FB-D6 a page that is itself the odd element', () => {
  // Everything the engine reads of the leaf, or calls on it, to make the copy.
  // `cloneNode`, `style` and `classList` were needed in 3.2.3 too: a page without
  // those is not a page.
  const members = [
    'parentElement',
    'matches',
    'querySelectorAll',
    'removeAttribute',
    'namespaceURI',
    'attributes',
  ];
  const live = ['scrollLeft', 'scrollTop', 'childElementCount', 'children', 'localName'];
  const media = ['played', 'currentTime', 'poster', 'readyState', 'videoWidth', 'load'];
  const rows = [
    ...[...members, ...live].flatMap((name) =>
      ['form', 'video', 'audio', 'select'].map((tag) => [tag, name] as const),
    ),
    ...media.map((name) => ['video', name] as const),
    ['select', 'selectedIndex'] as const,
    ['select', 'selectedOptions'] as const,
    ['select', 'options'] as const,
  ];

  // Every member of a page the engine might use, but for those it says it does:
  // `classList`, `style`, `dataset` and `cloneNode`. On the class, as an author
  // writes them, so the fold copy has them too.
  test.each([
    ...['remove', 'append', 'appendChild', 'prepend', 'insertBefore', 'before', 'after'],
    ...['replaceWith', 'replaceChildren', 'contains', 'isConnected'],
    ...['setAttribute', 'getAttribute', 'removeAttribute', 'hasAttribute', 'attributes'],
    ...['querySelector', 'querySelectorAll', 'matches', 'closest', 'isEqualNode'],
    ...['parentNode', 'parentElement', 'nextSibling', 'previousSibling', 'firstChild'],
    ...['children', 'childNodes', 'childElementCount', 'className', 'id', 'hidden', 'inert'],
    ...['nodeType', 'localName', 'tagName', 'namespaceURI', 'ownerDocument', 'getRootNode'],
    ...['compareDocumentPosition', 'scrollLeft', 'scrollTop', 'offsetWidth', 'offsetHeight'],
    ...['getBoundingClientRect', 'addEventListener', 'removeEventListener', 'focus', 'blur'],
  ])('a page whose own %s throws turns, is dropped and is handed back', (name) => {
    const tag = `own-${name.toLowerCase()}`;
    customElements.define(tag, class extends HTMLElement {});
    Object.defineProperty(customElements.get(tag)?.prototype, name, {
      get: () => {
        throw new Error(name);
      },
      set: () => {
        throw new Error(name);
      },
    });
    const setup = () => {
      const { host, book } = unloaded({ usePortrait: true });
      const pages = [document.createElement(tag), ...makePages(3)];
      host.append(...pages, 'end');
      const before = Array.from(host.childNodes);
      book.loadFromHTML(pages);
      sizeElement(book.getBlockElement(), 300, 400);
      book.update();
      expect(book.getOrientation()).toBe('portrait');
      return { host, book, pages, before };
    };
    const turned = setup();
    expect(turned.book.flipNext()).toBe(true);
    expect(turned.book.getState()).toBe('read');
    expect(turned.book.getCurrentPageIndex()).toBe(1);
    expect(turned.host.querySelector('[data-stf-clone]')).toBeNull();
    turned.book.clear();
    expect(Array.from(turned.host.childNodes).filter((n) => turned.before.includes(n))).toEqual(
      turned.before,
    );

    const dropped = setup();
    const [odd, ...rest] = dropped.pages as [HTMLElement, ...HTMLElement[]];
    dropped.book.updateFromHtml(rest);
    expect(leavesIn(dropped.book)).toEqual(rest);
    expect(document.contains(odd)).toBe(false);

    const destroyed = setup();
    destroyed.book.destroy();
    expect(Array.from(destroyed.host.childNodes)).toEqual(destroyed.before);
  });

  test.each(['removeAttribute', 'querySelectorAll'])(
    'the copy of a video whose own %s throws is silenced all the same',
    (name) => {
      const silenced: boolean[] = [];
      vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function (this: Element) {
        silenced.push(!this.hasAttribute('src') && this.childElementCount === 0);
      });
      const is = `loud-${name.toLowerCase()}`;
      customElements.define(is, class extends HTMLVideoElement {}, { extends: 'video' });
      Object.defineProperty(customElements.get(is)?.prototype, name, {
        get: () => {
          throw new Error(name);
        },
      });
      const { host, book } = unloaded({ usePortrait: true });
      const pages = makePages(3);
      (pages[0] as HTMLElement).innerHTML =
        `<video is="${is}" src="a.mp4"><source src="b.mp4"></video>`;
      host.append(...pages);
      book.loadFromHTML(pages);
      sizeElement(book.getBlockElement(), 300, 400);
      book.update();
      silenced.length = 0;
      expect(book.flipNext()).toBe(true);
      expect(silenced).toEqual([true]);
    },
  );

  test.each(rows)('a <%s> whose own %s throws still turns', (tag, name) => {
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    const is = `leaf-${tag}-${name.toLowerCase()}`;
    const Base = document.createElement(tag).constructor as typeof HTMLElement;
    customElements.define(
      is,
      class extends Base {
        constructor() {
          super();
          Object.defineProperty(this, name, {
            get: () => {
              // As a page would: only once it is in a book.
              if (this.isConnected) throw new Error(name);
              return undefined;
            },
          });
        }
      },
      { extends: tag },
    );
    const { host, book } = unloaded({ usePortrait: true });
    book.destroy();
    const pages = [document.createElement(tag, { is }), ...makePages(3)];
    if (tag === 'form') (pages[0] as HTMLElement).innerHTML = '<p>x</p><video></video>';
    host.append(...pages);
    sizeElement(host, 300, 400);
    const one = new PageFlip(host, {
      width: 200,
      height: 300,
      sizing: 'fixed',
      flippingTime: 400,
      respectReducedMotion: false,
    });
    cleanups.push(() => one.destroy());
    one.loadFromHTML(pages);
    expect(one.getOrientation()).toBe('portrait');
    expect(one.flipNext()).toBe(true);
    const copy = one.getBlockElement().querySelector('[data-stf-clone]');
    expect(copy).not.toBeNull();
    // Never a second player.
    expect(
      Array.from(one.getBlockElement().querySelectorAll('video,audio')).filter((el) =>
        el.closest('[data-stf-clone]'),
      ),
    ).toEqual([]);
  });
});

describe.each(['ltr', 'rtl'] as const)('FB-D16 cover density in %s', (readingDirection) => {
  // makeHtmlBook with hardCovers declares its first page hard. Start empty so
  // both covers below are inferred unless the test explicitly says otherwise.
  const empty = () => makeBook({ pageCount: 0, hardCovers: true, readingDirection }).book;

  function check(book: PageFlip, expected: string[]): void {
    expect(book.getPageCount()).toBe(expected.length);
    expected.forEach((density, index) => {
      const page = testCollection(book).getPage(index);
      expect(page.getDensity()).toBe(density);
      expect(page.getDrawingDensity()).toBe(density);
      const classes = page.getElement().classList;
      expect([...classes].filter((name) => ['--hard', '--soft'].includes(name))).toEqual([
        `--${density}`,
      ]);
    });
  }

  test.each(['adopted', 'portalled'])('%s pages follow both covers through edits', (kind) => {
    const book = empty();
    const [a, b, c, d, e] = makePages(5) as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    if (kind === 'portalled') book.getBlockElement().append(a, b, c, d, e);
    book.updateFromHtml([b, c, d]);
    check(book, ['hard', 'soft', 'hard']);
    book.updateFromHtml([a, b, c, d]);
    check(book, ['hard', 'soft', 'soft', 'hard']);
    book.updateFromHtml([a, b, c, d, e]);
    check(book, ['hard', 'soft', 'soft', 'soft', 'hard']);
    book.updateFromHtml([b, c, d]);
    check(book, ['hard', 'soft', 'hard']);
    book.updateFromHtml([d, b, c]);
    check(book, ['hard', 'soft', 'hard']);
  });

  test('author declarations survive a reorder and still control inner pages', () => {
    const book = empty();
    const soft = document.createElement('div');
    const hard = document.createElement('div');
    soft.dataset.density = 'soft';
    hard.dataset.density = 'hard';
    const inner = makePages(2);
    book.loadFromHTML([soft, ...inner, hard]);
    check(book, ['hard', 'soft', 'soft', 'hard']);
    book.updateFromHtml([inner[0]!, soft, hard, inner[1]!]);
    check(book, ['hard', 'soft', 'hard', 'hard']);
    expect([soft.dataset.density, hard.dataset.density]).toEqual(['soft', 'hard']);
    hard.dataset.density = 'soft';
    soft.dataset.density = 'hard';
    book.updateFromHtml([inner[0]!, soft, hard, inner[1]!]);
    check(book, ['hard', 'hard', 'soft', 'hard']);
  });

  test('a page already taken by another book keeps its new cover density', () => {
    const first = empty();
    const second = empty();
    const page = document.createElement('div');
    const tag = `take-cover-${readingDirection}`;
    customElements.define(
      tag,
      class extends HTMLElement {
        static observedAttributes = ['class'];
        attributeChangedCallback(): void {
          if (!second.getPageCount()) second.updateFromHtml([page, ...makePages(2)]);
        }
      },
    );
    // The trigger runs after adoption but before the first book stamps page.
    first.updateFromHtml([document.createElement(tag), page, ...makePages(2)]);
    expect(page.parentElement).toBe(second.getBlockElement());
    check(second, ['hard', 'soft', 'hard']);
  });

  test('only the engine’s hard class comes off when both covers move inside', () => {
    const book = empty();
    const own = document.createElement('div');
    own.className = 'mine --hard';
    const inferred = document.createElement('div');
    book.updateFromHtml([own, inferred]);
    book.updateFromHtml([...makePages(1), own, inferred, ...makePages(1)]);
    expect(own.classList.contains('--hard')).toBe(true);
    expect(inferred.classList.contains('--hard')).toBe(false);
    book.clear();
    expect([own.className, inferred.className]).toEqual(['mine --hard', '']);
  });

  test('a second book takes over a cover and returns the author’s classes', () => {
    const first = empty();
    const second = empty();
    const cover = document.createElement('div');
    cover.className = 'mine --soft';
    const own = document.createElement('div');
    own.className = 'mine --hard';
    first.getBlockElement().append(cover, own);
    first.updateFromHtml([cover, own]);
    check(first, ['hard', 'hard']);
    second.loadFromHTML([document.createElement('div'), cover, own]);
    first.destroy();
    check(second, ['hard', 'soft', 'hard']);
    second.clear();
    expect([cover.className, own.className]).toEqual(['mine --soft', 'mine --hard']);
  });
});

describe('ordinary pages are written to as in 3.2.3', () => {
  const names = (pages: Iterable<Element>): string[] =>
    Array.from(pages, (page) => [...page.classList].sort().join(' '));

  test('a cover that an update makes of an inner page loses the soft class', () => {
    const { book, pages } = makeBook({ pageCount: 5, hardCovers: true });
    const [a, b, c, d, e] = pages as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    book.updateFromHtml([c, b, a, d, e]);
    expect([c, e].map((page) => page.classList.contains('--soft'))).toEqual([false, false]);
    expect([c, e].map((page) => page.classList.contains('--hard'))).toEqual([true, true]);
  });

  const own = '--hard --left --right --shown --simple --soft stf__item';
  const releases: Record<string, (book: PageFlip, pages: HTMLElement[]) => void> = {
    update: (book, pages) => book.updateFromHtml(pages.slice(0, 2)),
    reload: (book, pages) => book.loadFromHTML(pages.slice(0, 2)),
    clear: (book) => book.clear(),
    destroy: (book) => book.destroy(),
  };
  for (const [name, release] of Object.entries(releases)) {
    test(`${name}: a page that was never on screen keeps the host's class and style`, () => {
      const { host, book } = unloaded();
      for (const engineClass of own.split(' ')) {
        const pages = makePages(8);
        const last = pages[7] as HTMLElement;
        last.className = `mine ${engineClass}`;
        last.style.cssText = 'color: red; z-index: 3; transform: scale(2);';
        const css = last.style.cssText;
        host.append(...pages);
        const one = new PageFlip(host, { width: 200, height: 300, sizing: 'fixed' });
        one.loadFromHTML(pages);
        release(one, pages);
        expect([last.className, last.style.cssText]).toEqual([`mine ${engineClass}`, css]);
        one.destroy();
      }
      expect(book.isDestroyed()).toBe(false);
    });

    test.each([
      ['--soft', '--soft mine'],
      ['--hard', '--hard mine'],
      ['--soft --hard', '--hard --soft mine'],
    ])(`${name}, during a turn that draws a soft page hard: its own %s stays`, (given, back) => {
      const { host, book } = unloaded({ usePortrait: false });
      book.destroy();
      const pages = makePages(6);
      host.append(...pages);
      (pages[2] as HTMLElement).className = `mine ${given}`;
      const one = new PageFlip(host, {
        width: 200,
        height: 300,
        sizing: 'fixed',
        usePortrait: false,
        flippingTime: 400,
        respectReducedMotion: false,
        hardCovers: true,
      });
      cleanups.push(() => one.destroy());
      (pages[3] as HTMLElement).dataset['density'] = 'hard';
      one.loadFromHTML(pages);
      one.turnToPage(1);
      expect(one.flipNext()).toBe(true);
      expect(pages[2]?.className).toContain('--hard');
      const kept = name === 'update' || name === 'reload' ? 2 : 0;
      release(one, pages);
      expect(names(pages.slice(Math.max(kept, 2)))).toEqual([back, '', '', '']);
    });
  }
});

describe('FB-D5 the DOM follows the page order', () => {
  const moves: Element[] = [];

  /** jsdom has no `moveBefore`; this one records, and moves as jsdom can. */
  const withMoveBefore = (): void => {
    moves.length = 0;
    const proto = Element.prototype as unknown as Record<string, unknown>;
    proto['moveBefore'] = function (this: Element, node: Element, child: Node | null) {
      moves.push(node);
      this.insertBefore(node, child === node ? node.nextSibling : child);
    };
    cleanups.push(() => {
      delete proto['moveBefore'];
    });
  };

  const load = (count: number) => {
    const { book } = unloaded();
    const pages = makePages(count);
    book.loadFromHTML(pages);
    return { book, pages: pages as [HTMLElement, HTMLElement, HTMLElement, HTMLElement] };
  };

  for (const native of [true, false]) {
    test(`pages added at the front and in the middle go there, kept ones stay put (moveBefore: ${native})`, () => {
      if (native) withMoveBefore();
      const { book, pages } = load(4);
      const [a, b, c, d] = pages;
      const [x, y] = makePages(2) as [HTMLElement, HTMLElement];
      const connected = vi.spyOn(Node.prototype, 'insertBefore');
      const next = [x, a, b, y, c, d];
      book.updateFromHtml(next);
      expect(leavesIn(book)).toEqual(next);
      expect(moves).toEqual([]);
      expect(connected.mock.calls.map(([node]) => node)).toEqual([x, y]);
    });
  }

  test('a reorder moves kept pages with moveBefore', () => {
    withMoveBefore();
    const { book, pages } = load(4);
    const [a, b, c, d] = pages;
    book.updateFromHtml([a, c, b, d]);
    expect(leavesIn(book)).toEqual([a, c, b, d]);
    expect(moves).toEqual([b]);
  });

  test('pages that stay on screen are shown when the update returns', () => {
    const { book, pages } = load(4);
    const shown = () => pages.filter((page) => page.classList.contains('--shown'));
    book.updateFromHtml(pages);
    expect(shown()).toEqual(book.getVisiblePages().map((i) => pages[i]));
  });

  test('the page with the focus is not the one that moves', () => {
    withMoveBefore();
    const { book, pages } = load(4);
    const [a, b, c, d] = pages;
    const input = b.appendChild(document.createElement('input'));
    input.focus();
    book.updateFromHtml([d, c, b, a]);
    expect(leavesIn(book)).toEqual([d, c, b, a]);
    expect(moves).not.toContain(b);
    expect(document.activeElement).toBe(input);
  });

  /** Whether a press on the book still starts a drag. */
  const canBeDragged = (book: PageFlip): boolean => {
    const press = vi.spyOn(book, 'startUserTouch');
    book.getBlockElement().dispatchEvent(
      Object.assign(new Event('pointerdown', { bubbles: true, cancelable: true }), {
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
        button: 0,
        clientX: 5,
        clientY: 5,
      }),
    );
    return press.mock.calls.length === 1;
  };

  // As a form's fields do in a browser (`<input name="matches">`).
  test.each(['matches', 'compareDocumentPosition', 'parentElement', 'nextSibling', 'nodeType'])(
    'a page whose own %s throws can be moved, and the book still takes input',
    (name) => {
      withMoveBefore();
      const { book, pages } = load(4);
      const [a, b, c, d] = pages;
      for (const page of pages) {
        Object.defineProperty(page, name, {
          get: () => {
            throw new Error(name);
          },
        });
      }
      const added = makePages(1)[0] as HTMLElement;
      book.updateFromHtml([d, c, added, b, a]);
      expect(leavesIn(book)).toEqual([d, c, added, b, a]);
      expect(canBeDragged(book)).toBe(true);
    },
  );

  test('a page that shadows those members before it is loaded loads', () => {
    const { book } = unloaded();
    const pages = makePages(4);
    for (const page of pages) {
      for (const name of ['matches', 'compareDocumentPosition', 'nextSibling', 'nodeType']) {
        Object.defineProperty(page, name, { value: document.createElement('input') });
      }
    }
    book.loadFromHTML(pages);
    expect(leavesIn(book)).toEqual(pages);
  });

  test('pages go back into a parent whose own insertBefore is something else', () => {
    const { book } = unloaded();
    const pages = makePages(3);
    const home = document.createElement('form');
    home.append(...pages, 'end');
    const before = Array.from(home.childNodes);
    book.loadFromHTML(pages);
    Object.defineProperty(home, 'insertBefore', { value: document.createElement('input') });
    book.clear();
    expect(Array.from(home.childNodes)).toEqual(before);
  });

  test('a page like that goes back where it was', () => {
    const { book } = unloaded();
    const pages = makePages(4);
    const home = document.createElement('div');
    home.append(...pages, 'end');
    const before = Array.from(home.childNodes);
    for (const page of pages) {
      for (const name of ['parentNode', 'nextSibling', 'parentElement']) {
        Object.defineProperty(page, name, { value: document.createElement('input') });
      }
    }
    book.loadFromHTML(pages);
    book.clear();
    expect(Array.from(home.childNodes)).toEqual(before);
  });

  test.each(['matches', 'closest', 'nodeType'])(
    'a press on a page or control whose own %s throws is judged like any other',
    (name) => {
      const { book, pages } = load(4);
      const page = pages[0] as HTMLElement;
      const button = page.appendChild(document.createElement('button'));
      for (const element of [page, button]) {
        Object.defineProperty(element, name, {
          get: () => {
            throw new Error(name);
          },
        });
      }
      const press = vi.spyOn(book, 'startUserTouch').mockImplementation(() => undefined);
      const down = (target: HTMLElement): void => {
        target.dispatchEvent(
          Object.assign(new Event('pointerdown', { bubbles: true, cancelable: true }), {
            pointerId: 1,
            pointerType: 'mouse',
            isPrimary: true,
            button: 0,
            clientX: 5,
            clientY: 5,
          }),
        );
      };
      down(button);
      expect(press).not.toHaveBeenCalled();
      down(page);
      expect(press).toHaveBeenCalledTimes(1);
      expect(isInteractivePointerTarget(button)).toBe(true);
      expect(isInteractivePointerTarget(page)).toBe(false);
    },
  );

  test('a host whose own getRootNode throws gets its styles', () => {
    const { book } = unloaded();
    book.destroy();
    const host = document.createElement('div');
    document.body.append(host);
    cleanups.push(() => host.remove());
    Object.defineProperty(host, 'getRootNode', { value: document.createElement('input') });
    const one = new PageFlip(host, { width: 200, height: 300 });
    cleanups.push(() => one.destroy());
    one.loadFromHTML(makePages(2));
    expect(one.getPageCount()).toBe(2);
  });

  // MIGRATION.md, "Turns requested by a page while it is added or handed back".
  test('a turn asked for while the first load adds its pages', () => {
    const { book } = unloaded();
    const answers: unknown[] = [];
    const ask = (turn: () => unknown): unknown => {
      try {
        return turn();
      } catch (error: unknown) {
        return (error as PageFlipError).code;
      }
    };
    const pages = makePages(4);
    // As `connectedCallback` of the first page would.
    const style = vi.spyOn(pages[0] as HTMLElement, 'classList', 'get');
    style.mockImplementationOnce(() => {
      style.mockRestore();
      answers.push(
        ask(() => book.flipNext()),
        ask(() => book.flipPrev()),
        ask(() => book.flipToPage(1)),
        ask(() => book.turnToPage(1)),
      );
      return (pages[0] as HTMLElement).classList;
    });
    const rejected: string[] = [];
    book.on('turnRejected', (e) => rejected.push(e.data.reason));
    book.loadFromHTML(pages);
    expect(answers).toEqual([false, false, 'NOT_LOADED', 'NOT_LOADED']);
    expect(rejected.slice(0, 2)).toEqual(['notReady', 'notReady']);
  });

  test('a page that makes an update throw does not leave the book without input', () => {
    const { book, pages } = load(4);
    const [a, b, c, d] = pages;
    expect(canBeDragged(book)).toBe(true);
    Object.defineProperty(d, 'style', {
      configurable: true,
      get: () => {
        throw new Error('style');
      },
    });
    expect(() => book.updateFromHtml([a, b, c])).toThrow('style');
    vi.restoreAllMocks();
    delete (d as Partial<HTMLElement>).style;
    book.cancelTurn();
    expect(canBeDragged(book)).toBe(true);
  });

  test('without moveBefore a kept page is left where it is, not reloaded', () => {
    const { book, pages } = load(4);
    const [a, b, c, d] = pages;
    const insert = vi.spyOn(Node.prototype, 'insertBefore');
    const append = vi.spyOn(Node.prototype, 'appendChild');
    book.updateFromHtml([d, c, b, a]);
    expect(leavesIn(book)).toEqual([a, b, c, d]);
    expect([...insert.mock.calls, ...append.mock.calls]).toEqual([]);
    expect(book.getPageElement(0)).toBe(d);
  });

  test('without moveBefore a new page goes in behind the page before it (KNOWN-LIMITATIONS)', () => {
    const { book } = unloaded();
    const [a, b, c, added] = makePages(4) as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    book.loadFromHTML([a, b, c]);
    book.updateFromHtml([c, b, added, a]);
    expect(leavesIn(book)).toEqual([a, b, added, c]);
  });

  test('a page the caller put into the block is never moved', () => {
    withMoveBefore();
    const { book } = unloaded();
    book.loadFromHTML([]);
    const [a, b, c] = makePages(3) as [HTMLElement, HTMLElement, HTMLElement];
    book.getBlockElement().append(a, b, c);
    book.updateFromHtml([a, b, c]);
    book.updateFromHtml([c, b, a]);
    expect(moves).toEqual([]);
    expect(leavesIn(book)).toEqual([a, b, c]);
  });
});

describe('FB-D7 books in a shadow root or an iframe', () => {
  const sheets = (root: ParentNode): number =>
    root.querySelectorAll('style[data-gullabs-flipbook]').length;

  const bookIn = (parent: Node, doc: Document = document) => {
    const host = doc.createElement('div');
    parent.appendChild(host);
    const pages = makePages(4).map((page) => doc.importNode(page, true));
    const book = new PageFlip(host, { width: 200, height: 300, sizing: 'fixed', flippingTime: 0 });
    book.loadFromHTML(pages);
    sizeElement(book.getBlockElement(), 380, 300);
    book.update();
    cleanups.push(() => {
      book.destroy();
      host.remove();
    });
    return { book, host, pages };
  };

  const frame = (): Document => {
    const iframe = document.body.appendChild(document.createElement('iframe'));
    cleanups.push(() => iframe.remove());
    const doc = iframe.contentDocument;
    if (doc === null) throw new Error('no document');
    // The whole point: another realm, so `instanceof Element` is false.
    expect(doc.createElement('b') instanceof Element).toBe(false);
    return doc;
  };

  beforeEach(() => {
    for (const style of document.querySelectorAll('style[data-gullabs-flipbook]')) style.remove();
  });

  for (const mode of ['open', 'closed'] as const) {
    test(`${mode} shadow root: one sheet, in that root`, () => {
      const outer = document.body.appendChild(document.createElement('div'));
      cleanups.push(() => outer.remove());
      const root = outer.attachShadow({ mode });
      bookIn(root);
      bookIn(root);
      expect({ root: sheets(root), head: sheets(document.head) }).toEqual({ root: 1, head: 0 });
    });
  }

  test('iframe: one sheet, in its head', () => {
    const doc = frame();
    bookIn(doc.body, doc);
    bookIn(doc.body, doc);
    expect({ frame: sheets(doc.head), head: sheets(document.head) }).toEqual({ frame: 1, head: 0 });
  });

  test('shadow root: the sheet goes ahead of the styles that are there', () => {
    const { book } = unloaded();
    book.destroy();
    const outer = document.createElement('div');
    document.body.append(outer);
    cleanups.push(() => outer.remove());
    const root = outer.attachShadow({ mode: 'open' });
    root.innerHTML =
      '<h1>t</h1><section><style>.own{}</style></section><style>.b{}</style><main></main>';
    const one = new PageFlip(root.querySelector('main') as HTMLElement, {
      width: 200,
      height: 300,
    });
    cleanups.push(() => one.destroy());
    one.loadFromHTML(makePages(2));
    expect(Array.from(root.children, (el) => el.localName)).toEqual([
      'h1',
      'style',
      'section',
      'style',
      'main',
    ]);
    expect(root.querySelector('style')?.hasAttribute('data-gullabs-flipbook')).toBe(true);
  });

  test("a host in a template's content can be loaded", () => {
    const template = document.createElement('template');
    template.innerHTML = '<div></div>';
    const host = template.content.firstElementChild as HTMLElement;
    // As a browser has it; jsdom gives this document a head.
    vi.spyOn(host.ownerDocument, 'head', 'get').mockReturnValue(null as unknown as HTMLHeadElement);
    const book = new PageFlip(host, { width: 200, height: 300 });
    cleanups.push(() => book.destroy());
    book.loadFromHTML(makePages(4));
    expect(book.getPageCount()).toBe(4);
    expect(document.head.querySelectorAll('style[data-gullabs-flipbook]')).toHaveLength(1);
  });

  test('a host that is not in a document, and a call without one, use the head', () => {
    const detached = document.createElement('div');
    bookIn(detached);
    expect({ in: sheets(detached), head: sheets(document.head) }).toEqual({ in: 0, head: 1 });
    ensureFlipbookStyles();
    expect(sheets(document)).toBe(1);
  });

  test('iframe: a press on a control does not start a drag', () => {
    const doc = frame();
    const { book, pages } = bookIn(doc.body, doc);
    const button = doc.createElement('button');
    pages[0]?.append(button);
    const press = vi.spyOn(book, 'startUserTouch');
    const down = (on: Element) =>
      on.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, composed: true, pointerType: 'mouse' }),
      );
    down(button);
    expect(press).not.toHaveBeenCalled();
    down(pages[0] as Element);
    expect(press).toHaveBeenCalledTimes(1);

    const icon = button.appendChild(doc.createElement('i'));
    expect(isInteractivePointerTarget(icon)).toBe(true);
    expect(isInteractivePointerTarget(pages[0] ?? null)).toBe(false);
    expect(isInteractivePointerTarget(doc)).toBe(false);
    expect(isInteractivePointerTarget(window)).toBe(false);
    expect(isInteractivePointerTarget(null)).toBe(false);
  });

  test('iframe: a copied video is a silenced frame, not a second player', () => {
    const doc = frame();
    const { book, pages } = bookIn(doc.body, doc);
    const video = doc.createElement('video');
    video.setAttribute('src', 'clip.mp4');
    pages[0]?.append(video);
    const view = doc.defaultView as unknown as { HTMLMediaElement: typeof HTMLMediaElement };
    const load = vi.spyOn(view.HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    book.updateSettings({ flippingTime: 400, respectReducedMotion: false });
    expect(book.flipNext()).toBe(true);
    const copy = book.getBlockElement().querySelector('[data-stf-clone]');
    expect(copy?.querySelector('canvas[data-stf-frame]')).not.toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
    expect(load.mock.instances[0]).not.toBe(video);
    expect(video.getAttribute('src')).toBe('clip.mp4');
  });
});
