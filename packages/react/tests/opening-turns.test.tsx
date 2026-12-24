/**
 * A turn asked for from the `onPageChange` that reports where a controlled book
 * opened (FB-D12). `page` still names the opening page, so the turn could only
 * be undone again, and the listener heard 3, 4, 3 for one opening.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createRef, StrictMode, useLayoutEffect, useState } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { HTMLFlipBook } from '@gullabs/react-flipbook';
import type { BookSnapshot, FlipBookHandle, TurnRejected } from '@gullabs/react-flipbook';

const PORTRAIT = 300;
const LANDSCAPE = 900;
let blockWidth = PORTRAIT;
let clock = 0;
const queued: FrameRequestCallback[] = [];

const realWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')!;
const realHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;

beforeEach(() => {
  blockWidth = PORTRAIT;
  queued.length = 0;
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => blockWidth,
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 300,
  });
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => queued.push(cb));
  vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {
    queued.length = 0;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', realWidth);
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', realHeight);
});

function frames(): void {
  for (let i = 0; i < 200 && queued.length > 0; i += 1) {
    const batch = queued.splice(0);
    clock += 20;
    act(() => {
      for (const cb of batch) cb(clock);
    });
  }
}

type Book = FlipBookHandle;
type State = { page: number; count: number };
interface Options {
  start?: State;
  flippingTime?: number;
  strict?: boolean;
  pageTransition?: 'animate' | 'instant';
  onOpening?: (book: Book, set: (state: State) => void) => void;
  onLoaded?: (book: Book) => void;
  onRejected?: (book: Book) => void;
}

/** A controlled book that follows every page change, and acts on the first one. */
function open({
  start = { page: 3, count: 6 },
  flippingTime = 0,
  pageTransition = 'animate',
  strict,
  ...on
}: Options) {
  const ref = createRef<FlipBookHandle>();
  const events: string[] = [];
  const rejected: TurnRejected[] = [];
  let set!: (state: State) => void;
  let acted = false;
  function App() {
    const [state, setState] = useState(start);
    set = setState;
    return (
      <HTMLFlipBook
        width={200}
        height={300}
        usePortrait
        flippingTime={flippingTime}
        pageTransition={pageTransition}
        ref={ref}
        page={state.page}
        onReady={(book: BookSnapshot) => events.push(`ready ${book.page}`)}
        onLoaded={(book) => {
          events.push(`loaded ${book.page}`);
          on.onLoaded?.(ref.current!);
        }}
        onPageChange={(book) => {
          events.push(`change ${book.page}`);
          setState((previous) => ({ ...previous, page: book.page }));
          if (acted) return;
          acted = true;
          on.onOpening?.(ref.current!, setState);
        }}
        onTurnRejected={(info) => {
          rejected.push(info);
          on.onRejected?.(ref.current!);
        }}
      >
        {Array.from({ length: state.count }, (_, i) => (
          <div key={i}>{i}</div>
        ))}
      </HTMLFlipBook>
    );
  }
  render(
    strict ? (
      <StrictMode>
        <App />
      </StrictMode>
    ) : (
      <App />
    ),
  );
  frames();
  return {
    ref,
    events,
    rejected,
    set: (state: State) => {
      act(() => set(state));
      frames();
    },
    at: () => ref.current!.pageFlip()!.getCurrentPageIndex(),
  };
}

const superseded = (landedOn: number) => ({
  reason: 'superseded',
  direction: null,
  targetPage: null,
  landedOn,
});

const turns: Array<{ name: string; turn: (book: Book) => boolean; instantOnly?: boolean }> = [
  { name: 'flipNext()', turn: (book) => book.flipNext(), instantOnly: true },
  { name: 'flipPrev()', turn: (book) => book.flipPrev(), instantOnly: true },
  { name: 'turnToPage(5)', turn: (book) => book.turnToPage(5) },
  { name: 'flipToPage(5)', turn: (book) => book.flipToPage(5), instantOnly: true },
];

describe.each(turns)('$name from the opening page change', ({ turn, instantOnly }) => {
  test.each([
    { mount: 'portrait', width: PORTRAIT, opened: 3 },
    { mount: 'landscape', width: LANDSCAPE, opened: 2 },
  ])('is refused, and the listener hears of one page, in $mount', ({ width, opened }) => {
    blockWidth = width;
    for (const strict of [false, true]) {
      for (const flippingTime of instantOnly ? [0] : [0, 400]) {
        const results: boolean[] = [];
        const book = open({
          strict,
          flippingTime,
          onOpening: (handle) => results.push(turn(handle)),
        });
        expect({ strict, flippingTime, results, ...book, at: book.at() }).toMatchObject({
          strict,
          flippingTime,
          results: [false],
          events: [`ready ${opened}`, `loaded ${opened}`, `change ${opened}`],
          rejected: [superseded(opened)],
          at: opened,
        });
        cleanup();
      }
    }
  });

  test('is refused on a refill too', () => {
    const results: boolean[] = [];
    const book = open({
      start: { page: 0, count: 6 },
      onOpening: (handle) => results.push(turn(handle)),
    });
    book.set({ page: 0, count: 0 });
    book.events.length = 0;
    book.set({ page: 3, count: 6 });
    expect({ results, ...book, at: book.at() }).toMatchObject({
      results: [false],
      events: ['change 3'],
      rejected: [superseded(3)],
      at: 3,
    });
  });
});

test('reduced motion makes `flipToPage` instant, so it is refused as well', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const results: boolean[] = [];
  const book = open({
    flippingTime: 400,
    onOpening: (handle) => results.push(handle.flipToPage(5)),
  });
  expect({ results, at: book.at() }).toEqual({ results: [false], at: 3 });
});

test.each([
  { name: 'flipNext()', turn: (book: Book) => book.flipNext(), portrait: 4, landscape: 4 },
  { name: 'flipPrev()', turn: (book: Book) => book.flipPrev(), portrait: 2, landscape: 0 },
  { name: 'flipToPage(5)', turn: (book: Book) => book.flipToPage(5), portrait: 5, landscape: 4 },
])('an animated $name turns the book of a consumer who follows it', (row) => {
  for (const strict of [false, true]) {
    for (const [width, opened, end] of [
      [PORTRAIT, 3, row.portrait],
      [LANDSCAPE, 2, row.landscape],
    ] as const) {
      blockWidth = width;
      const results: boolean[] = [];
      const book = open({
        strict,
        flippingTime: 400,
        onOpening: (handle) => results.push(row.turn(handle)),
      });
      expect({ results, at: book.at(), rejected: book.rejected }).toEqual({
        results: [true],
        at: end,
        rejected: [],
      });
      expect(book.events.slice(2)).toEqual([`change ${opened}`, `change ${end}`]);
      cleanup();
    }
  }
});

describe('`turnToPage` on a refill, where `page` answers with an animation', () => {
  const refill = (pageTransition: 'animate' | 'instant') => {
    const results: boolean[] = [];
    const book = open({
      start: { page: 0, count: 6 },
      flippingTime: 400,
      pageTransition,
      onOpening: (handle) => results.push(handle.turnToPage(5)),
    });
    book.set({ page: 0, count: 0 });
    book.set({ page: 3, count: 6 });
    return { results, at: book.at() };
  };

  test('takes a consumer who follows it there', () => {
    expect(refill('animate')).toEqual({ results: [true], at: 5 });
  });

  test('but not when `page` is applied at once', () => {
    expect(refill('instant')).toEqual({ results: [false], at: 3 });
  });
});

test('a request that is no turn is answered as at any other time', () => {
  const results: boolean[] = [];
  const book = open({
    start: { page: 5, count: 6 },
    onOpening: (handle) => results.push(handle.flipNext(), handle.turnToPage(99)),
  });
  expect(results).toEqual([false, false]);
  expect(book.rejected.map((info) => info.reason)).toEqual(['boundary', 'invalidPage']);
});

test('asking for the page the book opened at is not a turn', () => {
  const results: boolean[] = [];
  const book = open({
    onOpening: (handle) => results.push(handle.turnToPage(3), handle.flipToPage(3)),
  });
  expect({ results, rejected: book.rejected }).toEqual({ results: [true, true], rejected: [] });
});

test('several refusals are reported once, and retrying from the report is refused', () => {
  const results: boolean[] = [];
  const book = open({
    onOpening: (handle) => results.push(handle.flipNext(), handle.turnToPage(5)),
    onRejected: (handle) => results.push(handle.flipNext()),
  });
  expect({ results, rejected: book.rejected, at: book.at() }).toEqual({
    results: [false, false, false],
    rejected: [superseded(3)],
    at: 3,
  });
});

test('a consumer that sets `page` there goes to that page', () => {
  for (const flippingTime of [0, 400]) {
    const book = open({
      flippingTime,
      onOpening: (handle, set) => {
        handle.flipNext();
        set({ page: 4, count: 6 });
      },
    });
    expect({ at: book.at(), changes: book.events.slice(2) }).toEqual({
      at: 4,
      changes: ['change 3', 'change 4'],
    });
    cleanup();
  }
});

test('a turn asked for once the opening has been reported is not refused', () => {
  const book = open({});
  const results: boolean[] = [];
  act(() => void results.push(book.ref.current!.flipNext()));
  expect({ results, at: book.at(), rejected: book.rejected }).toEqual({
    results: [true],
    at: 4,
    rejected: [],
  });
});

test('nor is one asked for from a later page change', () => {
  const results: boolean[] = [];
  const ref = createRef<FlipBookHandle>();
  render(
    <HTMLFlipBook
      width={200}
      height={300}
      usePortrait
      flippingTime={400}
      ref={ref}
      page={2}
      onPageChange={(book) => {
        if (book.page === 3) results.push(ref.current!.flipNext());
      }}
    >
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i}>{i}</div>
      ))}
    </HTMLFlipBook>,
  );
  frames();
  act(() => void ref.current!.flipNext());
  frames();
  expect(results).toEqual([true]);
});

test('nor is one asked for from `onLoaded`, before it', () => {
  const results: boolean[] = [];
  const book = open({ onLoaded: (handle) => results.push(handle.flipNext()) });
  expect({ results, rejected: book.rejected }).toEqual({ results: [true], rejected: [] });
  expect(book.events[2]).toBe('change 4');
});

test('a listener that throws ends the opening: its refusal is reported, and later turns run', () => {
  const failure = new Error('from the listener');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const ref = createRef<FlipBookHandle>();
  const rejected: TurnRejected[] = [];
  const results: Record<string, boolean> = {};
  let book: Book | null = null;
  /** React takes the book away for the error. Its pages go first, engine still alive. */
  function Page() {
    useLayoutEffect(
      () => () => {
        if (book !== null) results.later ??= book.flipNext();
      },
      [],
    );
    return null;
  }
  expect(() =>
    render(
      <HTMLFlipBook
        width={200}
        height={300}
        flippingTime={0}
        ref={ref}
        page={3}
        onPageChange={() => {
          if (book !== null) return;
          book = ref.current!;
          results.during = book.flipNext();
          throw failure;
        }}
        onTurnRejected={(info) => rejected.push(info)}
      >
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i}>
            <Page />
          </div>
        ))}
      </HTMLFlipBook>,
    ),
  ).toThrow(failure);
  expect({ results, rejected }).toEqual({
    results: { during: false, later: true },
    rejected: [superseded(3)],
  });
});

describe('the media query for reduced motion', () => {
  const mount = (flippingTime: number, matchMedia: () => unknown) => {
    const ref = createRef<FlipBookHandle>();
    const query = vi.fn(matchMedia);
    render(
      <HTMLFlipBook width={200} height={300} usePortrait flippingTime={flippingTime} ref={ref}>
        {[0, 1, 2].map((n) => (
          <div key={n}>{n}</div>
        ))}
      </HTMLFlipBook>,
    );
    frames();
    vi.stubGlobal('matchMedia', query);
    return { book: ref.current!, query };
  };

  // What a reset `vi.fn()` answers.
  test('may be mocked with nothing where no turn takes time', () => {
    const { book, query } = mount(0, () => undefined);
    let turned: boolean[] = [];
    act(() => {
      turned = [book.flipNext(), book.flipToPage(2), book.flipPrev()];
    });
    expect(turned).toEqual([true, true, true]);
    expect(query).not.toHaveBeenCalled();
  });

  test('is only asked for by the engine once the book is open', () => {
    const { book, query } = mount(400, () => ({ matches: false }));
    act(() => void book.pageFlip()!.flipNext());
    frames();
    const byEngine = query.mock.calls.length;
    query.mockClear();
    act(() => void book.flipPrev());
    frames();
    expect(query).toHaveBeenCalledTimes(byEngine);
  });

  test('may be mocked with nothing during an instant opening', () => {
    vi.stubGlobal('matchMedia', () => undefined);
    const asked = vi.fn((book: Book) => void book.flipNext());
    const { events, rejected } = open({ onOpening: asked });
    expect(asked).toHaveReturned();
    expect(events.filter((event) => event.startsWith('change'))).toEqual(['change 3']);
    expect(rejected.map((info) => info.reason)).toEqual(['superseded']);
  });
});
