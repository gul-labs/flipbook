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
  type ReactElement,
  type Ref,
} from 'react';
import { act, cleanup, render } from '@testing-library/react';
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
        seen: [1],
      });
    });
  });

  test('a shrink that drops the controlled page does report where the book went', () => {
    const { ref, seen, api } = mountGrowable({ count: 8, page: 6 });

    act(() => api.set({ count: 4, page: 6 }));

    expect({ engine: indexOf(ref), state: api.page, seen }).toEqual({
      engine: 3,
      state: 3,
      seen: [3],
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

  test('a controlled deep link loads at its page and reports no turn', () => {
    const { events, handlers } = log();
    render(
      <HTMLFlipBook {...base} {...handlers} page={3}>
        {leaves(6)}
      </HTMLFlipBook>,
    );
    expect(events).toEqual(['loaded 3']);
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
    expect(events).toEqual(['loaded 3']);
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

  test('a refilled controlled book opens at `page` without playing a turn', () => {
    withFrames((flush) => {
      const ref = newRef();
      const ui = (count: number, page: number) => (
        <HTMLFlipBook {...base} flippingTime={400} ref={ref} page={page}>
          {leaves(count)}
        </HTMLFlipBook>
      );
      const view = render(ui(6, 0));
      flush();

      view.rerender(ui(0, 0));
      view.rerender(ui(6, 4));

      expect([indexOf(ref), engineOf(ref).isAnimating()]).toEqual([4, false]);
    });
  });

  test('a book that never had pages reports no collection change', () => {
    const onPagesChanged = vi.fn();
    const view = render(<HTMLFlipBook {...base} onPagesChanged={onPagesChanged} />);
    view.rerender(<HTMLFlipBook {...base} onPagesChanged={onPagesChanged} />);
    expect(onPagesChanged).not.toHaveBeenCalled();
  });

  test('`false` and `null` are not pages; text is', () => {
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
    expect(mounted(ref)).toBe('atextc');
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
