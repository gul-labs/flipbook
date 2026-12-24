/**
 * What the binding owes a consumer whose tree changes under the book: children
 * that arrive, leave or replace their host element, an engine rebuilt or hidden
 * by React, a controlled `page` that moves faster than the turn, and a lazy
 * window that has to have content where the reader is going.
 *
 * Each case drives the shipped binding and the shipped engine. jsdom has no
 * layout, so the block is given a measured size: one leaf wide is portrait,
 * wide enough for two is landscape.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  Activity,
  createRef,
  forwardRef,
  StrictMode,
  useState,
  type CSSProperties,
  type ReactElement,
  type Ref,
} from 'react';
import { flushSync } from 'react-dom';
import { act, cleanup, render } from '@testing-library/react';
import { PageFlipError } from '@gullabs/flipbook-core';
import { HTMLFlipBook } from '@gullabs/react-flipbook';
import type { FlipBookHandle, TurnRejected } from '@gullabs/react-flipbook';

const PORTRAIT = 300;
const LANDSCAPE = 900;
let blockWidth = PORTRAIT;

const realWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')!;
const realHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;

beforeEach(() => {
  blockWidth = PORTRAIT;
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => blockWidth,
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 300,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', realWidth);
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', realHeight);
});

/** Runs `body` with animation frames queued, so a turn can be stopped midway. */
function withFrames(body: (flush: (ticks?: number) => void) => void): void {
  const queued: FrameRequestCallback[] = [];
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => queued.push(cb));
  vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {
    queued.length = 0;
  });
  let clock = 0;
  body((ticks = 200) => {
    for (let i = 0; i < ticks && queued.length > 0; i += 1) {
      const batch = queued.splice(0);
      clock += 20;
      act(() => {
        for (const cb of batch) cb(clock);
      });
    }
  });
}

const base = { width: 200, height: 300, flippingTime: 0, usePortrait: true } as const;

const leaves = (count: number): ReactElement[] =>
  Array.from({ length: count }, (_, i) => <div key={i}>{i}</div>);

const newRef = () => createRef<FlipBookHandle>();
const engineOf = (ref: { current: FlipBookHandle | null }) => ref.current!.pageFlip()!;
const indexOf = (ref: { current: FlipBookHandle | null }) => engineOf(ref).getCurrentPageIndex();

/** One letter per leaf: `x` inert, `o` interactive. */
const inertMap = (container: HTMLElement): string =>
  [...container.querySelectorAll('.stf__item')]
    .map((leaf) => (leaf.hasAttribute('inert') ? 'x' : 'o'))
    .join('');

/** One character per leaf: its text, or `-` for an unmounted one. */
const mounted = (ref: { current: FlipBookHandle | null }): string =>
  Array.from(
    { length: engineOf(ref).getPageCount() },
    (_, i) => engineOf(ref).getPageElement(i)!.textContent || '-',
  ).join('');

const announced = (container: HTMLElement): string | null =>
  container.querySelector('[data-flipbook-live]')!.textContent;

describe('controlled `page` with changing children', () => {
  function mountGrowable(start: { count: number; page: number }, flippingTime = 0) {
    const ref = newRef();
    const seen: number[] = [];
    const rejected: TurnRejected[] = [];
    const api = { page: start.page, set: (_next: { count: number; page: number }) => {} };

    function App() {
      const [state, setState] = useState(start);
      api.page = state.page;
      api.set = setState;
      return (
        <HTMLFlipBook
          {...base}
          flippingTime={flippingTime}
          ref={ref}
          page={state.page}
          onPageChange={(book) => {
            seen.push(book.page);
            setState((previous) => ({ ...previous, page: book.page }));
          }}
          onTurnRejected={(info) => rejected.push(info)}
        >
          {leaves(state.count)}
        </HTMLFlipBook>
      );
    }
    render(<App />);
    return { ref, seen, rejected, api };
  }

  test('`page` and the children that contain it may change in one commit', () => {
    const { ref, rejected, api } = mountGrowable({ count: 4, page: 0 });

    act(() => api.set({ count: 8, page: 6 }));

    expect({ engine: indexOf(ref), state: api.page, rejected }).toEqual({
      engine: 6,
      state: 6,
      rejected: [],
    });
  });

  test('a shrink does not report its clamp when `page` already names a surviving leaf', () => {
    withFrames((flush) => {
      const { ref, seen, api } = mountGrowable({ count: 8, page: 6 }, 400);
      flush();

      act(() => api.set({ count: 4, page: 1 }));
      flush();

      expect({ engine: indexOf(ref), state: api.page, seen }).toEqual({
        engine: 1,
        state: 1,
        seen: [6, 1],
      });
    });
  });

  test('a shrink that drops the controlled page does report where the book went', () => {
    const { ref, seen, api } = mountGrowable({ count: 8, page: 6 });

    act(() => api.set({ count: 4, page: 6 }));

    expect({ engine: indexOf(ref), state: api.page, seen }).toEqual({
      engine: 3,
      state: 3,
      seen: [6, 3],
    });
  });
});

describe('controlled `page` that changes its mind', () => {
  test('returning to the page on screen mid-turn abandons the turn', () => {
    withFrames((flush) => {
      const ref = newRef();
      const seen: number[] = [];
      let set!: (page: number) => void;
      let state = -1;
      function App() {
        const [page, setPage] = useState(0);
        set = setPage;
        state = page;
        return (
          <HTMLFlipBook
            {...base}
            flippingTime={400}
            ref={ref}
            page={page}
            onPageChange={(book) => {
              seen.push(book.page);
              setPage(book.page);
            }}
          >
            {leaves(6)}
          </HTMLFlipBook>
        );
      }
      render(<App />);
      flush();

      act(() => set(1));
      flush(3);
      expect(engineOf(ref).getState()).toBe('flipping');
      act(() => set(0));
      flush();

      expect({ engine: indexOf(ref), state, seen }).toEqual({ engine: 0, state: 0, seen: [] });
    });
  });

  test("a parent re-render does not abandon the reader's own turn", () => {
    withFrames((flush) => {
      const ref = newRef();
      const ui = () => (
        <HTMLFlipBook {...base} flippingTime={400} ref={ref} page={0}>
          {leaves(6)}
        </HTMLFlipBook>
      );
      const view = render(ui());
      flush();

      act(() => {
        ref.current!.flipNext();
      });
      flush(3);
      view.rerender(ui());

      expect(engineOf(ref).isAnimating()).toBe(true);
    });
  });

  test('a refused `page` is reported once, though the report re-renders the parent', () => {
    // The cap is the test's own, so that a regression fails instead of hanging.
    const CAP = 50;
    const rejected: TurnRejected[] = [];
    let set!: (page: number) => void;
    function App() {
      const [page, setPage] = useState(3);
      const [, setProblem] = useState<TurnRejected | null>(null);
      set = setPage;
      return (
        <HTMLFlipBook
          {...base}
          page={page}
          onPageChange={(book) => setPage(book.page)}
          onTurnRejected={(info) => {
            rejected.push(info);
            if (rejected.length < CAP) setProblem(info);
          }}
        >
          {leaves(4)}
        </HTMLFlipBook>
      );
    }
    render(<App />);

    act(() => set(4));
    expect(rejected.map((info) => info.targetPage)).toEqual([4]);

    // A second attempt after a good page is a new refusal, not a repeat.
    act(() => set(3));
    act(() => set(4));
    expect(rejected.map((info) => info.targetPage)).toEqual([4, 4]);
  });
});

describe('controlled `page` when the layout moves instead of the prop', () => {
  test('it is restored after a rebuild that opens elsewhere', () => {
    // Out of range, so the new engine cannot open at it: only the effect can
    // put the book back on its last leaf.
    const ref = newRef();
    const pages = leaves(4);
    const ui = (hardCovers: boolean) => (
      <HTMLFlipBook {...base} ref={ref} page={9} hardCovers={hardCovers}>
        {pages}
      </HTMLFlipBook>
    );
    const view = render(ui(false));
    expect(indexOf(ref)).toBe(3);

    view.rerender(ui(true));

    expect(indexOf(ref)).toBe(3);
  });

  test('a rebuild keeps the second leaf of a spread on screen', () => {
    blockWidth = LANDSCAPE;
    const ref = newRef();
    const pages = leaves(6);
    const ui = (hardCovers: boolean) => (
      <HTMLFlipBook {...base} ref={ref} page={1} hardCovers={hardCovers}>
        {pages}
      </HTMLFlipBook>
    );
    const view = render(ui(false));
    expect(engineOf(ref).getVisiblePages()).toEqual([0, 1]);

    view.rerender(ui(true));

    expect(engineOf(ref).getVisiblePages()).toEqual([1, 2]);
  });

  test('after a rebuild, the next `page` change is a turn again', () => {
    withFrames((flush) => {
      const ref = newRef();
      const pages = leaves(6);
      const ui = (page: number, hardCovers: boolean) => (
        <HTMLFlipBook {...base} flippingTime={400} ref={ref} page={page} hardCovers={hardCovers}>
          {pages}
        </HTMLFlipBook>
      );
      const view = render(ui(0, false));
      flush();
      view.rerender(ui(0, true));
      flush();

      view.rerender(ui(1, true));

      expect(engineOf(ref).isAnimating()).toBe(true);
    });
  });

  test('rotating to portrait restores it at once, without playing a turn', () => {
    withFrames((flush) => {
      blockWidth = LANDSCAPE;
      const ref = newRef();
      render(
        <HTMLFlipBook {...base} flippingTime={400} ref={ref} page={3}>
          {leaves(6)}
        </HTMLFlipBook>,
      );
      flush();
      expect(engineOf(ref).getVisiblePages()).toEqual([2, 3]);

      blockWidth = PORTRAIT;
      act(() => engineOf(ref).update());

      expect(engineOf(ref).getVisiblePages()).toEqual([3]);
      expect(engineOf(ref).isAnimating()).toBe(false);
    });
  });
});

describe('where a book opens', () => {
  const log = () => {
    const events: string[] = [];
    return {
      events,
      handlers: {
        onLoaded: (book: { page: number }) => events.push(`loaded ${book.page}`),
        onPageChange: (book: { page: number }) => events.push(`change ${book.page}`),
        onTurnRejected: (info: TurnRejected) => events.push(`rejected ${info.targetPage}`),
      },
    };
  };

  test('a controlled deep link loads at its page, then reports it as a page change', () => {
    const { events, handlers } = log();
    render(
      <HTMLFlipBook {...base} {...handlers} page={3}>
        {leaves(6)}
      </HTMLFlipBook>,
    );
    expect(events).toEqual(['loaded 3', 'change 3']);
  });

  test('so does one whose children arrive later', () => {
    const { events, handlers } = log();
    const ui = (count: number) => (
      <HTMLFlipBook {...base} {...handlers} page={3}>
        {leaves(count)}
      </HTMLFlipBook>
    );
    const view = render(ui(0));
    view.rerender(ui(6));
    expect(events).toEqual(['loaded 3', 'change 3']);
  });

  test('so does one whose `page` changes while it is still empty', () => {
    const { events, handlers } = log();
    const onReady = vi.fn();
    const ui = (page: number, count: number) => (
      <HTMLFlipBook {...base} {...handlers} onReady={onReady} page={page}>
        {leaves(count)}
      </HTMLFlipBook>
    );
    const view = render(ui(0, 0));
    view.rerender(ui(4, 0));
    view.rerender(ui(4, 6));
    expect(events).toEqual(['loaded 4', 'change 4']);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  test('what is announced when a book opens, is emptied and is refilled', () => {
    const events: string[] = [];
    const ui = (count: number) => (
      <HTMLFlipBook
        {...base}
        page={2}
        onReady={(book) => events.push(`ready ${book.pageCount} at ${book.page}`)}
        onLoaded={(book) => events.push(`loaded ${book.pageCount} at ${book.page}`)}
        onPagesChanged={(book) => events.push(`pages ${book.pageCount} at ${book.page}`)}
        onPageChange={(book) => events.push(`change ${book.page}`)}
      >
        {leaves(count)}
      </HTMLFlipBook>
    );
    const view = render(ui(0));
    expect(events).toEqual([]);
    for (const count of [6, 0, 6]) view.rerender(ui(count));
    expect(events).toEqual([
      'ready 6 at 2',
      'loaded 6 at 2',
      'pages 6 at 2',
      'change 2',
      // Refilled where it was: the page the consumer last heard of.
      'pages 0 at 0',
      'pages 6 at 2',
    ]);
  });

  test.each([
    { name: 'a `page` the engine opens at anyway', props: { page: 0 }, expected: ['loaded 0'] },
    {
      name: 'a `page` equal to `initialPage`',
      props: { page: 3, initialPage: 3 },
      expected: ['loaded 3'],
    },
    {
      name: 'a `page` inside the opening spread',
      props: { page: 1 },
      width: LANDSCAPE,
      expected: ['loaded 0'],
    },
    { name: 'an uncontrolled book', props: { initialPage: 3 }, expected: ['loaded 3'] },
    {
      name: 'a `page` other than `initialPage`, 0 included',
      props: { page: 0, initialPage: 3 },
      expected: ['loaded 0', 'change 0'],
    },
    {
      name: 'the second leaf of a spread, by its head',
      props: { page: 3 },
      width: LANDSCAPE,
      expected: ['loaded 2', 'change 2'],
    },
  ])('what opening reports for $name', ({ props, width, expected }) => {
    blockWidth = width ?? PORTRAIT;
    for (const strict of [false, true]) {
      const { events, handlers } = log();
      const book = (
        <HTMLFlipBook {...base} {...handlers} {...props}>
          {leaves(6)}
        </HTMLFlipBook>
      );
      const view = render(strict ? <StrictMode>{book}</StrictMode> : book);
      expect({ strict, events }).toEqual({ strict, events: expected });
      view.unmount();
    }
  });

  test('a book moved to another `page` while it was empty reports that page, 0 included', () => {
    const { events, handlers } = log();
    const ui = (page: number, count: number) => (
      <HTMLFlipBook {...base} {...handlers} page={page}>
        {leaves(count)}
      </HTMLFlipBook>
    );
    const view = render(ui(2, 6));
    view.rerender(ui(2, 0));
    view.rerender(ui(0, 0));
    events.length = 0;
    view.rerender(ui(0, 6));
    expect(events).toEqual(['change 0']);

    // Emptied at page 0 this time, not 2.
    view.rerender(ui(0, 0));
    view.rerender(ui(2, 6));
    expect(events).toEqual(['change 0', 'change 2']);
  });

  test.each([
    { name: 'portrait', width: PORTRAIT, opened: 3 },
    { name: 'landscape', width: LANDSCAPE, opened: 2 },
  ])('feeding the opening page back into `page` settles, in $name', ({ width, opened }) => {
    blockWidth = width;
    // The cap is the test's own, so that a regression fails instead of hanging.
    const CAP = 20;
    const ref = newRef();
    const seen: number[] = [];
    let state = -1;
    function App() {
      const [page, setPage] = useState(3);
      state = page;
      return (
        <HTMLFlipBook
          {...base}
          ref={ref}
          page={page}
          onPageChange={(book) => {
            seen.push(book.page);
            if (seen.length < CAP) setPage(book.page);
          }}
        >
          {leaves(6)}
        </HTMLFlipBook>
      );
    }
    render(<App />);
    expect({ seen, state, index: indexOf(ref) }).toEqual({
      seen: [opened],
      state: opened,
      index: opened,
    });
  });

  test('the opening page change carries the whole book, as it is by then', () => {
    const snapshots: unknown[] = [];
    render(
      <HTMLFlipBook {...base} page={3} onPageChange={(book) => snapshots.push(book)}>
        {leaves(6)}
      </HTMLFlipBook>,
    );
    expect(snapshots).toEqual([
      { page: 3, pageCount: 6, orientation: 'portrait', visiblePages: [3] },
    ]);
  });

  test('a listener that turns away and back leaves nothing of the opening to report', () => {
    const ref = newRef();
    const { events, handlers } = log();
    render(
      <HTMLFlipBook
        {...base}
        {...handlers}
        ref={ref}
        page={4}
        onReady={() => {
          ref.current!.turnToPage(1);
          ref.current!.turnToPage(4);
        }}
      >
        {leaves(6)}
      </HTMLFlipBook>,
    );
    expect(events).toEqual(['change 1', 'change 4', 'loaded 4']);
  });

  test('a listener told of the opening may turn the book, and the rest reports that', () => {
    const ref = newRef();
    const events: string[] = [];
    render(
      <HTMLFlipBook
        {...base}
        ref={ref}
        page={4}
        onReady={() => ref.current!.turnToPage(1)}
        onLoaded={(book) => events.push(`loaded ${book.page}`)}
        onPageChange={(book) => events.push(`change ${book.page}`)}
      >
        {leaves(6)}
      </HTMLFlipBook>,
    );
    // The locked `page` then takes the book back.
    expect(events).toEqual(['change 1', 'loaded 1', 'change 4']);
  });

  test('a listener told of the opening may load other pages, and the rest is dropped', () => {
    const ref = newRef();
    const events: string[] = [];
    render(
      <HTMLFlipBook
        {...base}
        ref={ref}
        page={4}
        onLoaded={() => engineOf(ref).updateFromHtml([document.createElement('div')])}
        onPagesChanged={(book) => events.push(`pages ${book.pageCount}`)}
        onPageChange={(book) => events.push(`change ${book.page}`)}
      >
        {leaves(6)}
      </HTMLFlipBook>,
    );
    // 'change 0' is that load itself: the only page left is not page 4.
    expect(events).toEqual(['change 0', 'pages 1']);
  });

  test('a book shown again by `<Activity>` is announced again, at the page it was on', () => {
    const ref = newRef();
    const events: string[] = [];
    const ui = (mode: 'visible' | 'hidden') => (
      <Activity mode={mode}>
        <HTMLFlipBook
          {...base}
          ref={ref}
          onReady={(book) => events.push(`ready ${book.page}`)}
          onLoaded={(book) => events.push(`loaded ${book.page}`)}
          onPagesChanged={(book) => events.push(`pages ${book.page}`)}
        >
          {leaves(6)}
        </HTMLFlipBook>
      </Activity>
    );
    const view = render(ui('visible'));
    act(() => {
      ref.current!.turnToPage(3);
    });
    events.length = 0;
    view.rerender(ui('hidden'));
    view.rerender(ui('visible'));
    expect(events).toEqual(['ready 3', 'loaded 3', 'pages 3']);
  });

  test('a controlled book shown again reports its page as on any mount', () => {
    const { events, handlers } = log();
    const ui = (mode: 'visible' | 'hidden') => (
      <Activity mode={mode}>
        <HTMLFlipBook {...base} {...handlers} page={3}>
          {leaves(6)}
        </HTMLFlipBook>
      </Activity>
    );
    const view = render(ui('visible'));
    events.length = 0;
    view.rerender(ui('hidden'));
    view.rerender(ui('visible'));
    expect(events).toEqual(['loaded 3', 'change 3']);
  });

  test('a controlled book emptied before a rebuild reports its page as on any mount', () => {
    const { events, handlers } = log();
    const ui = (count: number, hardCovers: boolean) => (
      <HTMLFlipBook {...base} {...handlers} page={2} hardCovers={hardCovers}>
        {leaves(count)}
      </HTMLFlipBook>
    );
    const view = render(ui(6, false));
    view.rerender(ui(0, false));
    events.length = 0;
    view.rerender(ui(0, true));
    view.rerender(ui(6, true));
    expect(events).toEqual(['loaded 2', 'change 2']);
  });

  test('a listener told of the opening may destroy the book', () => {
    const ref = newRef();
    const events: string[] = [];
    render(
      <HTMLFlipBook
        {...base}
        ref={ref}
        page={4}
        onReady={() => ref.current!.pageFlip()!.destroy()}
        onLoaded={() => events.push('loaded')}
        onPagesChanged={(book) => events.push(`pages ${book.pageCount}`)}
        onPageChange={(book) => events.push(`change ${book.page}`)}
      >
        {leaves(6)}
      </HTMLFlipBook>,
    );
    expect(events).toEqual(['pages 0']);
    expect(ref.current!.pageFlip()).toBeNull();
  });

  test('`page` and `style` changing together on an empty book keep the new style', () => {
    const ui = (page: number, count: number, style: CSSProperties) => (
      <StrictMode>
        <HTMLFlipBook {...base} autoSize={false} page={page} style={style}>
          {leaves(count)}
        </HTMLFlipBook>
      </StrictMode>
    );
    const view = render(ui(0, 0, { width: 350, display: 'block' }));
    const host = view.container.firstElementChild as HTMLElement;
    const next = { width: 550, display: 'grid' };
    for (const count of [0, 6]) {
      view.rerender(ui(4, count, next));
      expect([host.style.width, host.style.display]).toEqual(['550px', 'grid']);
    }
  });

  test.each([
    { name: 'handle.destroy()', destroy: (book: FlipBookHandle) => book.destroy() },
    { name: 'pageFlip().destroy()', destroy: (book: FlipBookHandle) => book.pageFlip()!.destroy() },
  ])('$name from `onChangeOrientation` while the engine is built', ({ destroy }) => {
    const ref = newRef();
    const counts: number[] = [];
    let armed = false;
    const ui = (cover: boolean) => (
      <HTMLFlipBook
        {...base}
        ref={ref}
        hardCovers={cover}
        onChangeOrientation={() => {
          if (armed) destroy(ref.current!);
          armed = false;
        }}
        onPagesChanged={(book) => counts.push(book.pageCount)}
      >
        {leaves(6)}
      </HTMLFlipBook>
    );
    const view = render(ui(false));
    counts.length = 0;
    armed = true;
    view.rerender(ui(true));
    expect(armed).toBe(false);
    expect(ref.current!.pageFlip()).toBeNull();
    expect(counts).toEqual([0]);
    view.unmount();
  });

  test('a `page` change keeps the engine of a book that has pages', () => {
    const ref = newRef();
    const ui = (page: number) => (
      <HTMLFlipBook {...base} ref={ref} page={page}>
        {leaves(6)}
      </HTMLFlipBook>
    );
    const view = render(ui(0));
    const engine = engineOf(ref);
    view.rerender(ui(4));
    expect(engineOf(ref)).toBe(engine);
    expect(indexOf(ref)).toBe(4);
  });

  test('a `page` change does not revive a destroyed book', () => {
    const ref = newRef();
    const ui = (page: number) => (
      <HTMLFlipBook {...base} ref={ref} page={page}>
        {leaves(6)}
      </HTMLFlipBook>
    );
    const view = render(ui(0));
    view.rerender(ui(2));
    act(() => ref.current!.destroy());
    view.rerender(ui(3));
    expect(ref.current!.pageFlip()).toBeNull();
  });

  test.each([9, -1, 1.5])('a controlled page the book cannot show (%s) is refused', (page) => {
    const { events, handlers } = log();
    render(
      <HTMLFlipBook {...base} {...handlers} page={page}>
        {leaves(4)}
      </HTMLFlipBook>,
    );
    expect(events[0]).toBe('loaded 0');
    expect(events.filter((event) => event.startsWith('rejected'))).toEqual([`rejected ${page}`]);
  });

  test.each([false, true])('hiding and showing it keeps the page (StrictMode: %s)', (strict) => {
    const ref = newRef();
    const pages = leaves(6);
    const ui = (mode: 'visible' | 'hidden') => {
      const book = (
        <Activity mode={mode}>
          <HTMLFlipBook {...base} ref={ref}>
            {pages}
          </HTMLFlipBook>
        </Activity>
      );
      return strict ? <StrictMode>{book}</StrictMode> : book;
    };
    const view = render(ui('visible'));
    act(() => {
      ref.current!.turnToPage(3);
    });

    view.rerender(ui('hidden'));
    view.rerender(ui('visible'));

    expect(indexOf(ref)).toBe(3);
  });

  test('a changed remount key opens at `initialPage`, even if it changed while hidden', () => {
    const ref = newRef();
    const pages = leaves(6);
    const ui = (initialPage: number, mode: 'visible' | 'hidden' = 'visible') => (
      <Activity mode={mode}>
        <HTMLFlipBook {...base} ref={ref} initialPage={initialPage}>
          {pages}
        </HTMLFlipBook>
      </Activity>
    );
    const view = render(ui(0));
    act(() => {
      ref.current!.turnToPage(3);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    view.rerender(ui(1));
    expect(indexOf(ref)).toBe(1);

    act(() => {
      ref.current!.turnToPage(4);
    });
    view.rerender(ui(1, 'hidden'));
    view.rerender(ui(2, 'hidden'));
    view.rerender(ui(2));
    expect(indexOf(ref)).toBe(2);
  });

  test('spelling out the default of a remount key is not a change', () => {
    const ref = newRef();
    const pages = leaves(6);
    const view = render(
      <HTMLFlipBook {...base} ref={ref}>
        {pages}
      </HTMLFlipBook>,
    );
    const engine = engineOf(ref);

    view.rerender(
      <HTMLFlipBook {...base} ref={ref} hardCovers={false} initialPage={0} injectStyles>
        {pages}
      </HTMLFlipBook>,
    );
    expect(engineOf(ref)).toBe(engine);

    view.rerender(
      <HTMLFlipBook {...base} ref={ref} hardCovers>
        {pages}
      </HTMLFlipBook>,
    );
    expect(engineOf(ref)).not.toBe(engine);
  });
});

describe('a rebuilt engine at the same page', () => {
  test('a remount at page 0 leaves the visible leaf interactive', () => {
    const ui = (hardCovers: boolean) => (
      <HTMLFlipBook {...base} hardCovers={hardCovers}>
        {leaves(4)}
      </HTMLFlipBook>
    );
    const view = render(ui(false));
    view.rerender(ui(true));
    expect(inertMap(view.container)).toBe('oxxx');
  });

  test('so does hiding and showing the book', () => {
    const ui = (mode: 'visible' | 'hidden') => (
      <Activity mode={mode}>
        <HTMLFlipBook {...base}>{leaves(4)}</HTMLFlipBook>
      </Activity>
    );
    const view = render(ui('visible'));
    view.rerender(ui('hidden'));
    view.rerender(ui('visible'));
    expect(inertMap(view.container)).toBe('oxxx');
  });

  test('gaining a cover makes the leaf behind it inert', () => {
    blockWidth = LANDSCAPE;
    const pages = leaves(6);
    const ui = (hardCovers: boolean) => (
      <HTMLFlipBook {...base} hardCovers={hardCovers}>
        {pages}
      </HTMLFlipBook>
    );
    const view = render(ui(false));
    expect(inertMap(view.container)).toBe('ooxxxx');
    view.rerender(ui(true));
    expect(inertMap(view.container)).toBe('oxxxxx');
  });
});

describe('which children are pages', () => {
  test('removing every child empties the book, and refilling it opens it afresh', () => {
    const ref = newRef();
    const counts: number[] = [];
    const moves: number[] = [];
    const ui = (count: number) => (
      <HTMLFlipBook
        {...base}
        ref={ref}
        onPagesChanged={(book) => counts.push(book.pageCount)}
        onPageChange={(book) => moves.push(book.page)}
      >
        {leaves(count)}
      </HTMLFlipBook>
    );
    const view = render(ui(4));
    act(() => {
      ref.current!.turnToPage(2);
    });

    view.rerender(ui(0));
    const next = view.container.querySelector('[data-flipbook-control=next]')!;
    expect({
      count: engineOf(ref).getPageCount(),
      counts,
      nextDisabled: next.getAttribute('aria-disabled'),
    }).toEqual({ count: 0, counts: [4, 0], nextDisabled: 'true' });

    view.rerender(ui(4));
    expect({ page: indexOf(ref), moves }).toEqual({ page: 0, moves: [2] });
  });

  test.each([
    { when: 'together with the pages', early: false },
    { when: 'before the pages arrive', early: true },
  ])('a refilled controlled book opens at a `page` set $when', ({ early }) => {
    withFrames((flush) => {
      const ref = newRef();
      const events: string[] = [];
      const ui = (count: number, page: number) => (
        <HTMLFlipBook
          {...base}
          flippingTime={400}
          ref={ref}
          page={page}
          onLoaded={(book) => events.push(`loaded ${book.page}`)}
          onPagesChanged={(book) => events.push(`pages ${book.pageCount} at ${book.page}`)}
          onPageChange={(book) => events.push(`change ${book.page}`)}
        >
          {leaves(count)}
        </HTMLFlipBook>
      );
      const view = render(ui(6, 0));
      flush();
      view.rerender(ui(0, 0));
      events.length = 0;

      if (early) view.rerender(ui(0, 4));
      view.rerender(ui(6, 4));

      expect([indexOf(ref), engineOf(ref).isAnimating()]).toEqual([4, false]);
      // The book was announced when it first had pages. This is a change of them.
      expect(events).toEqual(['pages 6 at 4', 'change 4']);
    });
  });

  test('a second refill does not compare with where the first one started', () => {
    const ref = newRef();
    const moves: number[] = [];
    const ui = (page: number, list: ReactElement[]) => (
      <HTMLFlipBook {...base} ref={ref} page={page} onPageChange={(book) => moves.push(book.page)}>
        {list}
      </HTMLFlipBook>
    );
    const fresh = (set: string) =>
      Array.from({ length: 6 }, (_, i) => <div key={`${set}${i}`}>{i}</div>);
    const view = render(ui(3, fresh('a')));
    view.rerender(ui(3, []));
    view.rerender(ui(4, fresh('b')));
    act(() => {
      engineOf(ref).clear();
    });
    view.rerender(ui(3, fresh('c')));

    expect({ page: indexOf(ref), moves }).toEqual({ page: 3, moves: [3, 4, 3] });
  });

  test('a book that never had pages reports no collection change', () => {
    const onPagesChanged = vi.fn();
    const view = render(<HTMLFlipBook {...base} onPagesChanged={onPagesChanged} />);
    view.rerender(<HTMLFlipBook {...base} onPagesChanged={onPagesChanged} />);
    expect(onPagesChanged).not.toHaveBeenCalled();
  });

  test('an empty child holds its place as a blank page', () => {
    const ref = newRef();
    const show = false as boolean;
    render(
      <HTMLFlipBook {...base} ref={ref}>
        <div>a</div>
        {show ? <div>b</div> : false}
        {null}
        text
        <div>c</div>
      </HTMLFlipBook>,
    );
    // The page after them keeps the index a reader may have saved.
    expect(mounted(ref)).toBe('a--textc');
    act(() => {
      ref.current!.turnToPage(4);
    });
    expect(engineOf(ref).getPageElement(indexOf(ref))!.textContent).toBe('c');
  });

  test('an empty child that fills in replaces its blank page, and moves no other', () => {
    const ref = newRef();
    const ui = (extra: boolean) => (
      <HTMLFlipBook {...base} ref={ref}>
        <div>a</div>
        {extra ? <div>b</div> : null}
        <div>c</div>
      </HTMLFlipBook>
    );
    const view = render(ui(false));
    const last = engineOf(ref).getPageElement(2);
    view.rerender(ui(true));
    expect(mounted(ref)).toBe('abc');
    expect(engineOf(ref).getPageElement(2)).toBe(last);
  });

  test.each([
    { child: null, count: 0 },
    { child: undefined, count: 0 },
    { child: false, count: 1 },
  ])('$child as the only child is $count pages', ({ child, count }) => {
    const ref = newRef();
    render(
      <HTMLFlipBook {...base} ref={ref}>
        {child}
      </HTMLFlipBook>,
    );
    expect(engineOf(ref).getPageCount()).toBe(count);
  });

  test('two mapped lists may reuse keys, as in any React parent', () => {
    const ref = newRef();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const list = (prefix: string, keys: number[]) =>
      keys.map((key) => <div key={key}>{`${prefix}${key}`}</div>);
    const ui = (first: number[]) => (
      <HTMLFlipBook {...base} ref={ref}>
        {list('a', first)}
        {list('b', [0, 1])}
      </HTMLFlipBook>
    );
    const view = render(ui([0, 1, 2]));
    const survivor = engineOf(ref).getPageElement(1);

    view.rerender(ui([1, 2]));

    expect(errors).not.toHaveBeenCalled();
    const inDom = [...view.container.querySelectorAll('.stf__item')].map((el) => el.textContent);
    expect(inDom).toEqual(['a1', 'a2', 'b0', 'b1']);
    expect(engineOf(ref).getPageCount()).toBe(4);
    // Matched by key, not by position.
    expect(engineOf(ref).getPageElement(0)).toBe(survivor);
  });

  test('a page component may replace its host element', () => {
    const ref = newRef();
    let load!: () => void;
    const Page = forwardRef<HTMLElement>(function Page(_props, hostRef) {
      const [ready, setReady] = useState(false);
      load = () => setReady(true);
      return ready ? (
        <article ref={hostRef}>ready</article>
      ) : (
        <div ref={hostRef as Ref<HTMLDivElement>}>loading</div>
      );
    });
    const view = render(
      <HTMLFlipBook {...base} ref={ref}>
        <div>a</div>
        <Page />
      </HTMLFlipBook>,
    );

    act(() => load());

    const article = view.container.querySelector('article')!;
    expect(engineOf(ref).getPageElement(1)).toBe(article);
    expect(article.classList.contains('stf__item')).toBe(true);
    // It is behind the current page, so it needs the binding's `inert` too.
    expect(inertMap(view.container)).toBe('ox');
  });

  test('a page component re-attaching the same element does not rebuild the book', () => {
    const ref = newRef();
    const onPagesChanged = vi.fn();
    let update!: () => void;
    const Page = forwardRef<HTMLDivElement>(function Page(_props, hostRef) {
      const [count, setCount] = useState(0);
      update = () => setCount((n) => n + 1);
      return (
        <div
          ref={(el) => {
            if (typeof hostRef === 'function') hostRef(el);
          }}
        >
          {count}
        </div>
      );
    });
    render(
      <HTMLFlipBook {...base} ref={ref} onPagesChanged={onPagesChanged}>
        <Page />
        <div>b</div>
      </HTMLFlipBook>,
    );
    onPagesChanged.mockClear();

    act(() => update());

    expect(engineOf(ref).getPageElement(0)!.textContent).toBe('1');
    expect(onPagesChanged).not.toHaveBeenCalled();
  });
});

describe("a consumer's ref on a page", () => {
  test('a returned cleanup is called instead of `ref(null)`', () => {
    const calls: string[] = [];
    const observe = (el: HTMLElement | null) => {
      calls.push(el ? 'attach' : 'null');
      return () => {
        calls.push('cleanup');
      };
    };
    const view = render(
      <HTMLFlipBook {...base}>
        <div ref={observe}>a</div>
        <div>b</div>
      </HTMLFlipBook>,
    );
    view.unmount();
    expect(calls).toEqual(['attach', 'cleanup']);
  });

  test('a stable ref is attached once, however often the book renders', () => {
    const ref = newRef();
    const calls: string[] = [];
    const stable = (el: HTMLElement | null) => {
      calls.push(el ? 'attach' : 'null');
    };
    const ui = () => (
      <HTMLFlipBook {...base} ref={ref}>
        <div ref={stable}>a</div>
        <div>b</div>
        <div>c</div>
      </HTMLFlipBook>
    );
    const view = render(ui());
    view.rerender(ui());
    act(() => {
      ref.current!.flipNext();
    });
    view.rerender(ui());
    expect(calls).toEqual(['attach']);

    view.unmount();
    expect(calls).toEqual(['attach', 'null']);
  });

  test('a changed ref is honoured', () => {
    const first = createRef<HTMLDivElement>();
    const second = createRef<HTMLDivElement>();
    const ui = (pageRef: Ref<HTMLDivElement>) => (
      <HTMLFlipBook {...base}>
        <div ref={pageRef}>a</div>
        <div>b</div>
      </HTMLFlipBook>
    );
    const view = render(ui(first));
    const leaf = first.current;
    expect(leaf?.textContent).toBe('a');

    view.rerender(ui(second));

    expect(first.current).toBeNull();
    expect(second.current).toBe(leaf);
  });
});

describe('the lazy window', () => {
  test('radius 1 from a cover mounts both leaves of the spread behind it', () => {
    blockWidth = LANDSCAPE;
    const ref = newRef();
    render(
      <HTMLFlipBook {...base} hardCovers lazyRadius={1} ref={ref}>
        {leaves(8)}
      </HTMLFlipBook>,
    );
    expect(mounted(ref)).toBe('012-----');
    act(() => {
      ref.current!.turnToPage(7);
    });
    expect(mounted(ref)).toBe('-----567');
  });

  test('radius 1 in portrait is one leaf', () => {
    const ref = newRef();
    render(
      <HTMLFlipBook {...base} lazyRadius={1} ref={ref}>
        {leaves(6)}
      </HTMLFlipBook>,
    );
    expect(mounted(ref)).toBe('01----');
  });

  test('a hard page stays hard when it was loaded outside the window', () => {
    const ref = newRef();
    render(
      <HTMLFlipBook {...base} lazyRadius={1} ref={ref}>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} data-density={i === 4 ? 'hard' : undefined}>
            {i}
          </div>
        ))}
      </HTMLFlipBook>,
    );
    const hard = () =>
      Array.from({ length: 6 }, (_, i) => engineOf(ref).getPageElement(i)!).map((el) =>
        el.classList.contains('--hard'),
      );
    expect(hard()).toEqual([false, false, false, false, true, false]);

    act(() => {
      ref.current!.turnToPage(3);
    });
    expect(mounted(ref)).toBe('--234-');
    expect(hard()).toEqual([false, false, false, false, true, false]);
  });

  test('a controlled jump has its destination mounted while it animates', () => {
    withFrames((flush) => {
      const ref = newRef();
      const pages = leaves(10);
      const ui = (page: number) => (
        <HTMLFlipBook {...base} flippingTime={400} lazyRadius={1} ref={ref} page={page}>
          {pages}
        </HTMLFlipBook>
      );
      const view = render(ui(0));
      flush();

      view.rerender(ui(6));
      flush(5);
      expect([engineOf(ref).getState(), mounted(ref)]).toEqual(['flipping', '01---567--']);

      flush();
      expect([indexOf(ref), mounted(ref)]).toEqual([6, '-----567--']);
    });
  });

  test.each([
    { cover: false, page: 5, spread: [4, 5] },
    { cover: false, page: 4, spread: [4, 5] },
    { cover: true, page: 5, spread: [5, 6] },
    { cover: true, page: 6, spread: [5, 6] },
  ])(
    'a landscape jump to page $page mounts its whole spread (cover: $cover)',
    ({ cover, page, spread }) => {
      withFrames((flush) => {
        blockWidth = LANDSCAPE;
        const ref = newRef();
        const pages = leaves(10);
        const ui = (at: number) => (
          <HTMLFlipBook
            {...base}
            flippingTime={400}
            hardCovers={cover}
            lazyRadius={0}
            ref={ref}
            page={at}
          >
            {pages}
          </HTMLFlipBook>
        );
        const view = render(ui(0));
        flush();

        view.rerender(ui(page));
        flush(5);
        expect(engineOf(ref).getState()).toBe('flipping');
        for (const leaf of spread) expect(mounted(ref)[leaf]).toBe(String(leaf));

        flush();
        expect(engineOf(ref).getVisiblePages()).toEqual(spread);
        // Only the spread itself once the book is there.
        expect(mounted(ref).replace(/-/g, '')).toBe(spread.join(''));
      });
    },
  );

  test('so does one to component pages, whose nodes the window replaces', () => {
    withFrames((flush) => {
      const ref = newRef();
      const Page = forwardRef<HTMLDivElement, { n: number }>(function Page({ n }, hostRef) {
        return <div ref={hostRef}>{n}</div>;
      });
      const ui = (page: number) => (
        <HTMLFlipBook {...base} flippingTime={400} lazyRadius={1} ref={ref} page={page}>
          {Array.from({ length: 10 }, (_, i) => (
            <Page key={i} n={i} />
          ))}
        </HTMLFlipBook>
      );
      const view = render(ui(0));
      flush();

      view.rerender(ui(6));
      flush(5);
      expect([engineOf(ref).getState(), mounted(ref)]).toEqual(['flipping', '01---567--']);

      flush();
      expect([indexOf(ref), mounted(ref)]).toEqual([6, '-----567--']);
    });
  });
});

describe('what the live region says', () => {
  const text = (page: number, count: number) => `P${page + 1}/${count}`;

  test('an inline `liveRegionText` announces nothing until a turn', () => {
    const ref = newRef();
    const ui = (suffix: string) => (
      <HTMLFlipBook {...base} ref={ref} liveRegionText={(p, n) => `${text(p, n)}${suffix}`}>
        {leaves(4)}
      </HTMLFlipBook>
    );
    const view = render(ui('a'));
    view.rerender(ui('b'));
    expect(announced(view.container)).toBe('');

    act(() => {
      ref.current!.flipNext();
    });
    // The newest function, not the one the book mounted with.
    expect(announced(view.container)).toBe('P2/4b');
  });

  test('a controlled page past the end is never announced', () => {
    const calls: string[] = [];
    const record = (page: number, count: number) => {
      calls.push(text(page, count));
      return text(page, count);
    };
    const pages = leaves(4);
    const ui = (page: number) => (
      <HTMLFlipBook {...base} page={page} liveRegionText={record}>
        {pages}
      </HTMLFlipBook>
    );
    const view = render(ui(0));
    view.rerender(ui(9));
    expect(announced(view.container)).toBe('P4/4');
    expect(calls).not.toContain('P10/4');
  });

  test('a controlled turn is announced when it commits, not when it is asked for', () => {
    withFrames((flush) => {
      const pages = leaves(4);
      const ui = (page: number) => (
        <HTMLFlipBook {...base} flippingTime={400} page={page} liveRegionText={text}>
          {pages}
        </HTMLFlipBook>
      );
      const view = render(ui(0));
      flush();
      view.rerender(ui(1));
      flush(3);
      expect(announced(view.container)).toBe('');
      flush();
      expect(announced(view.container)).toBe('P2/4');
    });
  });
});

/**
 * The engine tells listeners `read` before it swaps pages, and refuses every
 * turn they ask for until it is done.
 */
describe('listeners that act while the engine is busy', () => {
  /** Swaps the leaves mid-turn, with `onRead` run from the `read` it causes. */
  function swapMidTurn(
    onRead: (handle: FlipBookHandle) => void,
    onRejected: (handle: FlipBookHandle) => void = () => {},
    [from, to]: [number, number] = [6, 8],
  ) {
    const ref = newRef();
    const events: string[] = [];
    let armed = false;
    withFrames((flush) => {
      const ui = (count: number) => (
        <HTMLFlipBook
          {...base}
          flippingTime={400}
          ref={ref}
          onChangeState={({ state }) => {
            if (!armed || state !== 'read') return;
            armed = false;
            onRead(ref.current!);
          }}
          onPagesChanged={(book) => events.push(`pages ${book.pageCount}`)}
          onTurnRejected={(info) => {
            events.push(`rejected ${info.reason}`);
            onRejected(ref.current!);
          }}
        >
          {leaves(count)}
        </HTMLFlipBook>
      );
      const view = render(ui(from));
      flush();
      act(() => {
        ref.current!.flipNext();
      });
      flush(3);
      events.length = 0;
      armed = true;
      view.rerender(ui(to));
      expect(armed).toBe(false);
    });
    return { ref, events };
  }

  test.each(['flipToPage', 'turnToPage'] as const)(
    'a refused %s is false, and reported once however often it is retried',
    (method) => {
      const answers: boolean[] = [];
      const { ref, events } = swapMidTurn(
        (handle) => answers.push(handle[method](4)),
        (handle) => {
          // The cap is the test's own, so that a regression fails with a count.
          if (answers.length < 20) answers.push(handle[method](4));
        },
      );
      expect(answers).toEqual([false, false]);
      expect(events.filter((event) => event.startsWith('rejected'))).toEqual([
        'rejected superseded',
      ]);
      expect(events).toContain('pages 8');
      expect(indexOf(ref)).toBe(0);
    },
  );

  test.each([
    { name: 'flipNext into a book left empty', to: 0, ask: (b: FlipBookHandle) => b.flipNext() },
    {
      name: 'flipToPage into a book left empty',
      to: 0,
      ask: (b: FlipBookHandle) => b.flipToPage(1),
    },
    // Refused as a page the old list lacks or as a turn mid-swap: once, either way.
    {
      name: 'flipToPage(6) as 5 pages become 7',
      to: 7,
      ask: (b: FlipBookHandle) => b.flipToPage(6),
    },
    {
      name: 'turnToPage(6) as 5 pages become 7',
      to: 7,
      ask: (b: FlipBookHandle) => b.turnToPage(6),
    },
  ])('retrying a refusal from its own report ends: $name', ({ to, ask }) => {
    const answers: boolean[] = [];
    const { ref, events } = swapMidTurn(
      (handle) => answers.push(ask(handle)),
      (handle) => {
        if (answers.length < 20) answers.push(ask(handle));
      },
      [5, to],
    );
    expect(answers).toEqual([false, false]);
    expect(events.filter((event) => event.startsWith('rejected'))).toHaveLength(1);

    // A request made on its own afterwards is reported again.
    events.length = 0;
    expect(ref.current!.flipToPage(99)).toBe(false);
    expect(events).toHaveLength(1);
  });

  test('a report that throws does not silence the next one', () => {
    const ref = newRef();
    let calls = 0;
    render(
      <HTMLFlipBook
        {...base}
        ref={ref}
        onTurnRejected={() => {
          calls += 1;
          throw new Error('listener');
        }}
      >
        {leaves(6)}
      </HTMLFlipBook>,
    );
    for (let i = 0; i < 2; i += 1) {
      expect(() => ref.current!.turnToPage(99)).toThrow('listener');
    }
    expect(calls).toBe(2);
  });

  // Thrown by a listener, it says nothing about the page that was asked for.
  test.each([
    {
      name: 'onTurnRejected, told by the binding',
      props: (fail: () => never) => ({ onTurnRejected: fail }),
      ask: (book: FlipBookHandle) => book.turnToPage(99),
    },
    {
      name: 'onTurnRejected, told by the engine',
      props: (fail: () => never, ref: { current: FlipBookHandle | null }) => ({
        onPageChange: () => void ref.current!.flipNext(),
        onTurnRejected: fail,
      }),
      ask: (book: FlipBookHandle) => book.turnToPage(3),
    },
    {
      name: 'onPageChange',
      props: (fail: () => never) => ({ onPageChange: fail }),
      ask: (book: FlipBookHandle) => book.turnToPage(3),
    },
  ])('a PageFlipError of the consumer is not a refusal: $name', ({ props, ask }) => {
    const ref = newRef();
    const own = new PageFlipError('mine', 'INVALID_PAGE');
    const fail = vi.fn((): never => {
      throw own;
    });
    const rejected = vi.fn();
    render(
      <HTMLFlipBook {...base} ref={ref} onTurnRejected={rejected} {...props(fail, ref)}>
        {leaves(6)}
      </HTMLFlipBook>,
    );
    expect(() => ask(ref.current!)).toThrow(own);
    expect(fail).toHaveBeenCalledTimes(1);
    expect(rejected).not.toHaveBeenCalled();
  });

  test('nor is one thrown while a controlled `page` is applied', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const own = new PageFlipError('mine', 'INVALID_PAGE');
    const rejected = vi.fn();
    const ui = (page: number) => (
      <HTMLFlipBook
        {...base}
        page={page}
        onPageChange={() => {
          throw own;
        }}
        onTurnRejected={rejected}
      >
        {leaves(6)}
      </HTMLFlipBook>
    );
    const view = render(ui(0));
    expect(() => view.rerender(ui(3))).toThrow(own);
    expect(rejected).not.toHaveBeenCalled();
  });

  test('a turn overtaken by a newer one is still reported', () => {
    withFrames((flush) => {
      const ref = newRef();
      const rejected: TurnRejected[] = [];
      let nested = false;
      render(
        <HTMLFlipBook
          {...base}
          flippingTime={400}
          ref={ref}
          onChangeState={({ state }) => {
            if (state !== 'flipping' || nested) return;
            nested = true;
            ref.current!.flipToPage(2);
          }}
          onTurnRejected={(info) => rejected.push(info)}
        >
          {leaves(6)}
        </HTMLFlipBook>,
      );
      flush();

      let answer: boolean | undefined;
      act(() => {
        answer = ref.current!.flipToPage(4);
      });

      expect(answer).toBe(false);
      expect(rejected.map((info) => [info.reason, info.targetPage])).toEqual([['superseded', 4]]);
      flush();
      expect(indexOf(ref)).toBe(2);
    });
  });

  test.each(['animate', 'instant'] as const)(
    'a controlled page set from inside a jump is reached once the jump is done (%s)',
    (pageTransition) => {
      withFrames((flush) => {
        const ref = newRef();
        const rejected: Array<number | null> = [];
        // Stable, so that the effect does not wait for a new page list.
        const pages = leaves(6);
        function App() {
          const [page, setPage] = useState(0);
          return (
            <HTMLFlipBook
              {...base}
              flippingTime={400}
              pageTransition={pageTransition}
              ref={ref}
              page={page}
              onPageChange={(book) => {
                // `flushSync` runs the controlled effect inside the jump.
                if (book.page === 2) flushSync(() => setPage(5));
                else setPage(book.page);
              }}
              onTurnRejected={(info) => rejected.push(info.targetPage)}
            >
              {pages}
            </HTMLFlipBook>
          );
        }
        render(<App />);
        flush();

        act(() => {
          ref.current!.turnToPage(2);
        });
        flush();

        expect(indexOf(ref)).toBe(5);
        // The engine's own report, which names no page, and not ours as well.
        expect(rejected).toEqual([null]);
      });
    },
  );

  test.each([
    { name: 'ref.destroy()', destroy: (handle: FlipBookHandle) => handle.destroy() },
    {
      name: 'pageFlip().destroy()',
      destroy: (handle: FlipBookHandle) => handle.pageFlip()!.destroy(),
    },
  ])('$name from `read` retires the book instead of throwing', ({ destroy }) => {
    const { ref, events } = swapMidTurn(destroy);
    expect(ref.current!.pageFlip()).toBeNull();
    expect(events).toEqual(['pages 0']);
    expect(ref.current!.flipNext()).toBe(false);
  });

  test("pages a listener loads itself do not replace the consumer's children", () => {
    const { ref, events } = swapMidTurn((handle) =>
      handle.pageFlip()!.updateFromHtml([document.createElement('div')]),
    );
    expect(events).toEqual(['pages 1', 'pages 8']);
    expect(mounted(ref)).toBe('01234567');
  });

  test('pages a listener loads in answer to `onPagesChanged` are left alone', () => {
    const ref = newRef();
    let replaced = false;
    const ui = (count: number) => (
      <HTMLFlipBook
        {...base}
        ref={ref}
        onPagesChanged={(book) => {
          if (book.pageCount !== 8 || replaced) return;
          replaced = true;
          engineOf(ref).updateFromHtml([document.createElement('div')]);
        }}
      >
        {leaves(count)}
      </HTMLFlipBook>
    );
    const view = render(ui(6));
    view.rerender(ui(8));
    expect(engineOf(ref).getPageCount()).toBe(1);
  });
});

/** `loadFromHTML()` on the engine builds a new block; the portal was in the old. */
describe('a full load through `pageFlip()`', () => {
  const fresh = (): HTMLElement[] =>
    Array.from({ length: 3 }, () => document.createElement('section'));
  const own = (ref: { current: FlipBookHandle | null }): HTMLElement[] =>
    Array.from({ length: engineOf(ref).getPageCount() }, (_, i) =>
      engineOf(ref).getPageElement(i)!,
    );
  const kinds = [
    { kind: 'other pages', items: fresh },
    { kind: "React's own pages", items: own },
    { kind: 'no pages', items: () => [] },
  ];
  /** React's pages, connected and in the block the engine draws in. */
  const shown = (ref: { current: FlipBookHandle | null }) => {
    const block = engineOf(ref).getBlockElement();
    expect(block.isConnected).toBe(true);
    expect(own(ref).every((leaf) => leaf.parentElement === block)).toBe(true);
    return mounted(ref);
  };

  test.each(kinds.flatMap((kind) => [false, true].map((strict) => ({ ...kind, strict }))))(
    '$kind, from `read` as the children change (StrictMode: $strict)',
    ({ items, strict }) => {
      withFrames((flush) => {
        const errors = vi.spyOn(console, 'error');
        const ref = newRef();
        let armed = false;
        const ui = (count: number, cover = false) => {
          const book = (
            <HTMLFlipBook
              {...base}
              flippingTime={400}
              hardCovers={cover}
              ref={ref}
              onChangeState={({ state }) => {
                if (!armed || state !== 'read') return;
                armed = false;
                engineOf(ref).loadFromHTML(items(ref));
              }}
            >
              {leaves(count)}
            </HTMLFlipBook>
          );
          return strict ? <StrictMode>{book}</StrictMode> : book;
        };
        const view = render(ui(6));
        flush();
        act(() => {
          ref.current!.flipNext();
        });
        flush(3);
        armed = true;
        view.rerender(ui(8));
        expect(armed).toBe(false);
        expect(shown(ref)).toBe('01234567');

        // React can still take pages out, rebuild the engine and unmount.
        view.rerender(ui(7));
        expect(shown(ref)).toBe('0123456');
        view.rerender(ui(7, true));
        expect(shown(ref)).toBe('0123456');
        view.unmount();
        expect(errors).not.toHaveBeenCalled();
      });
    },
  );

  test.each(kinds.slice(0, 2))('$kind, at any other time', ({ items }) => {
    const ref = newRef();
    const pages = leaves(6);
    const view = render(
      <HTMLFlipBook {...base} ref={ref}>
        {pages}
      </HTMLFlipBook>,
    );
    act(() => engineOf(ref).loadFromHTML(items(ref)));
    expect(shown(ref)).toBe('012345');
    view.unmount();
  });

  test('no pages, at any other time: the next render brings them back', () => {
    const ref = newRef();
    const ui = (label: string) => (
      <HTMLFlipBook {...base} ref={ref} aria-label={label}>
        {leaves(6)}
      </HTMLFlipBook>
    );
    const view = render(ui('a'));
    act(() => engineOf(ref).loadFromHTML([]));
    view.rerender(ui('b'));
    expect(shown(ref)).toBe('012345');
    view.unmount();
  });

  test("React's own pages, then unmounted before it renders again", () => {
    const ref = newRef();
    const view = render(
      <HTMLFlipBook {...base} ref={ref}>
        {leaves(6)}
      </HTMLFlipBook>,
    );
    act(() => {
      engineOf(ref).loadFromHTML(own(ref));
      view.unmount();
    });
    expect(view.container.childElementCount).toBe(0);
  });
});

describe('the handle on an empty book', () => {
  test('every method reports `notReady`, and `DESTROYED` still wins', () => {
    const ref = newRef();
    const refusals: string[] = [];
    render(
      <HTMLFlipBook
        {...base}
        ref={ref}
        onTurnRejected={(info) => refusals.push(`${info.reason} ${info.code}`)}
      />,
    );
    const handle = ref.current!;
    const all = () => [
      handle.turnToPage(0),
      handle.flipToPage(0),
      handle.flipNext(),
      handle.flipPrev(),
    ];

    expect(all()).toEqual([false, false, false, false]);
    expect(refusals).toEqual(Array.from({ length: 4 }, () => 'notReady NOT_LOADED'));

    refusals.length = 0;
    act(() => handle.destroy());
    all();
    expect(refusals).toEqual(Array.from({ length: 4 }, () => 'notReady DESTROYED'));
  });
});
