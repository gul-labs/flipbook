/**
 * `lazyRadius` around pages that are components (FB-D8). A placeholder cannot
 * be the node such a page will render, so moving the window changes the nodes
 * the engine has to hold, and handing it other nodes abandons the turn it plays.
 *
 * Each case drives the shipped binding and engine with animation frames queued.
 * jsdom has no layout, so the block is given a measured size.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  createRef,
  forwardRef,
  StrictMode,
  useEffect,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { flushSync } from 'react-dom';
import { act, cleanup, render } from '@testing-library/react';
import { HTMLFlipBook } from '@gullabs/react-flipbook';
import type { FlipBookHandle } from '@gullabs/react-flipbook';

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
  live.clear();
  everLive.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', realWidth);
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', realHeight);
});

function frames(ticks = 200): void {
  for (let i = 0; i < ticks && queued.length > 0; i += 1) {
    const batch = queued.splice(0);
    clock += 20;
    act(() => {
      for (const cb of batch) cb(clock);
    });
  }
}

/** The pages whose content is mounted now, and those that ever were. */
const live = new Set<number>();
const everLive = new Set<number>();

type PageProps = { n: number; className?: string; style?: CSSProperties };
const Page = forwardRef<HTMLDivElement, PageProps>(function Page({ n, className, style }, ref) {
  useEffect(() => {
    live.add(n);
    everLive.add(n);
    return () => void live.delete(n);
  }, [n]);
  return (
    <div ref={ref} className={className} style={style}>
      {n}
    </div>
  );
});

const base = {
  width: 200,
  height: 300,
  flippingTime: 400,
  usePortrait: true,
  lazyRadius: 1,
} as const;
const newRef = () => createRef<FlipBookHandle>();
type BookRef = { current: FlipBookHandle | null };
const engineOf = (ref: BookRef) => ref.current!.pageFlip()!;
const components = (count: number): ReactElement[] =>
  Array.from({ length: count }, (_, i) => <Page key={i} n={i} />);
/** One character per page the engine holds: its text, or `-` for a placeholder. */
const held = (ref: BookRef): string =>
  Array.from(
    { length: engineOf(ref).getPageCount() },
    (_, i) => engineOf(ref).getPageElement(i)!.textContent || '-',
  ).join('');
const sorted = (set: Set<number>): number[] => [...set].sort((a, b) => a - b);
/** Every page element in the document is the engine's: nothing is left behind. */
const strays = (container: HTMLElement, ref: BookRef): number =>
  container.querySelectorAll('.stf__block > :not([class*="hadow"])').length -
  engineOf(ref).getPageCount();

const wrapped = (strict: boolean, book: ReactNode) =>
  strict ? <StrictMode>{book}</StrictMode> : book;

describe.each([{ strict: false }, { strict: true }])('StrictMode: $strict', ({ strict }) => {
  test.each([
    { name: 'portrait', width: PORTRAIT, end: 2, window: '-123----', content: [1, 2, 3] },
    {
      name: 'landscape',
      width: LANDSCAPE,
      end: 4,
      window: '--234567',
      content: [2, 3, 4, 5, 6, 7],
    },
  ])('a second quick turn is not lost, in $name', ({ width, end, window, content }) => {
    blockWidth = width;
    const ref = newRef();
    const loads = vi.fn<(state: string) => void>();
    const moves: number[] = [];
    const view = render(
      wrapped(
        strict,
        <HTMLFlipBook
          {...base}
          ref={ref}
          onPagesChanged={() => loads(engineOf(ref).getState())}
          onPageChange={(book) => moves.push(book.page)}
        >
          {components(8)}
        </HTMLFlipBook>,
      ),
    );
    frames();
    loads.mockClear();

    act(() => void ref.current!.flipNext());
    frames(5);
    act(() => void ref.current!.flipNext());

    expect(engineOf(ref).getState()).toBe('flipping');
    expect(loads).not.toHaveBeenCalled();
    frames(5);
    expect(engineOf(ref).getState()).toBe('flipping');
    frames();

    expect({ at: engineOf(ref).getCurrentPageIndex(), moves }).toEqual({
      at: end,
      moves: [end / 2, end],
    });
    // Handed over once the book was at rest, and the window means what it did.
    expect(loads.mock.calls).toEqual([['read']]);
    expect(held(ref)).toBe(window);
    expect(sorted(live)).toEqual(content);
    expect(strays(view.container, ref)).toBe(0);
  });

  test('a window that comes back before the turn ends leaves the book alone', () => {
    const ref = newRef();
    const loads = vi.fn();
    const view = render(
      wrapped(
        strict,
        <HTMLFlipBook {...base} ref={ref} onPagesChanged={loads}>
          {components(6)}
        </HTMLFlipBook>,
      ),
    );
    frames();
    loads.mockClear();

    act(() => void ref.current!.flipNext());
    frames(5);
    act(() => void ref.current!.flipPrev());
    frames();

    expect(engineOf(ref).getCurrentPageIndex()).toBe(0);
    expect(held(ref)).toBe('01----');
    expect(sorted(live)).toEqual([0, 1]);
    expect(strays(view.container, ref)).toBe(0);
  });
});

test('a drag begun as the window moves keeps hold of the page', () => {
  const ref = newRef();
  render(
    <HTMLFlipBook {...base} ref={ref}>
      {components(6)}
    </HTMLFlipBook>,
  );
  frames();

  act(() => {
    ref.current!.turnToPage(2);
    engineOf(ref).startUserTouch({ x: 240, y: 290 });
    engineOf(ref).userMove({ x: 180, y: 280 }, false);
  });
  expect(engineOf(ref).getState()).toBe('user_fold');
  act(() => {
    engineOf(ref).userMove({ x: 20, y: 280 }, false);
    engineOf(ref).userStop({ x: 20, y: 280 });
  });
  frames();

  expect(engineOf(ref).getCurrentPageIndex()).toBe(3);
  expect(held(ref)).toBe('--234-');
});

describe('a press held as the turn before it ends', () => {
  const POINTER = { pointerId: 7, isPrimary: true, bubbles: true, button: 0 };
  const send = (target: EventTarget, type: string, buttons: number): void => {
    const event = new MouseEvent(type, { ...POINTER, buttons, clientX: 240, clientY: 150 });
    Object.defineProperties(event, {
      pointerId: { value: POINTER.pointerId },
      isPrimary: { value: true },
      pointerType: { value: 'mouse' },
    });
    target.dispatchEvent(event);
  };
  function pressed() {
    const ref = newRef();
    render(
      <HTMLFlipBook {...base} ref={ref}>
        {components(6)}
      </HTMLFlipBook>,
    );
    frames();
    act(() => void ref.current!.flipNext());
    frames(5);
    const leaf = engineOf(ref).getPageElement(1)!;
    act(() => send(leaf, 'pointerdown', 1));
    frames();
    expect(engineOf(ref).getCurrentPageIndex()).toBe(1);
    expect(held(ref)).toBe('01----');
    return { ref, leaf };
  }

  test('still turns the page', async () => {
    const { ref, leaf } = pressed();
    // A browser runs React's queued work between two listeners of one event,
    // so before the release reaches the engine. A dispatched event does not.
    const between = () => flushSync(() => {});
    window.addEventListener('pointerup', between, true);
    await act(async () => {
      send(leaf, 'pointerup', 0);
      await new Promise((done) => setTimeout(done, 5));
    });
    window.removeEventListener('pointerup', between, true);
    expect(engineOf(ref).getState()).toBe('flipping');
    frames();
    expect(engineOf(ref).getCurrentPageIndex()).toBe(2);
    expect(held(ref)).toBe('-123--');
  });

  test('a press the browser cancels does not keep the window waiting', async () => {
    const { ref } = pressed();
    await act(async () => {
      send(document.body, 'pointercancel', 0);
      await new Promise((done) => setTimeout(done, 5));
    });
    expect(held(ref)).toBe('012---');
  });

  describe('with timers under control', () => {
    beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
    afterEach(() => void vi.useRealTimers());

    test('a release nobody hears does not keep the window waiting for good', () => {
      const { ref } = pressed();
      act(() => void vi.advanceTimersByTime(900));
      expect(held(ref)).toBe('01----');
      act(() => void vi.advanceTimersByTime(200));
      expect(held(ref)).toBe('012---');
    });

    test.each([{ released: false }, { released: true }])(
      'unmounting leaves no timer behind (released: $released)',
      ({ released }) => {
        const { leaf } = pressed();
        // Not inside `act`, which would run the timer.
        if (released) send(leaf, 'pointerup', 0);
        expect(vi.getTimerCount()).toBeGreaterThan(0);
        cleanup();
        expect(vi.getTimerCount()).toBe(0);
      },
    );
  });
});

describe('listeners', () => {
  /** What is left on `window` after mounting and unmounting a book in StrictMode. */
  function windowListeners(lazyRadius: number | undefined) {
    const now = new Map<string, number>();
    let most = 0;
    const count = (type: string, by: number): void => {
      if (!type.startsWith('pointer')) return;
      now.set(type, (now.get(type) ?? 0) + by);
      most = Math.max(most, now.get(type)!);
    };
    const add = window.addEventListener.bind(window);
    const remove = window.removeEventListener.bind(window);
    vi.spyOn(window, 'addEventListener').mockImplementation((...args: Parameters<typeof add>) => {
      count(args[0], 1);
      add(...args);
    });
    vi.spyOn(window, 'removeEventListener').mockImplementation(
      (...args: Parameters<typeof remove>) => {
        count(args[0], -1);
        remove(...args);
      },
    );
    const view = render(
      <StrictMode>
        <HTMLFlipBook width={200} height={300} {...(lazyRadius !== undefined && { lazyRadius })}>
          {components(3)}
        </HTMLFlipBook>
      </StrictMode>,
    );
    view.unmount();
    return { most, left: [...now.values()].filter((n) => n !== 0) };
  }

  test('of a lazy book are all taken off', () => {
    expect(windowListeners(1)).toEqual({ most: 1, left: [] });
  });

  test('are not added at all for any other book', () => {
    expect(windowListeners(undefined)).toEqual({ most: 0, left: [] });
  });
});

/**
 * A book rendered from this window into another tree. Each iframe has its own
 * `window`, and its own `Node` and `HTMLElement`.
 */
describe.each(['iframe', 'shadow root'])('a book in an %s', (where) => {
  let container: HTMLElement;
  let view: Window & typeof globalThis;
  let tree: Document | ShadowRoot;
  let outer: HTMLElement;

  beforeEach(() => {
    outer = document.createElement(where === 'iframe' ? 'iframe' : 'div');
    document.body.append(outer);
    if (where === 'iframe') {
      const frame = outer as HTMLIFrameElement;
      view = frame.contentWindow as Window & typeof globalThis;
      tree = frame.contentDocument!;
      container = tree.createElement('div');
      tree.body.append(container);
      for (const [name, value] of [
        ['offsetWidth', () => blockWidth],
        ['offsetHeight', () => 300],
      ] as const) {
        Object.defineProperty(view.HTMLElement.prototype, name, {
          configurable: true,
          get: value,
        });
      }
    } else {
      view = window;
      tree = outer.attachShadow({ mode: 'open' });
      container = document.createElement('div');
      tree.append(container);
    }
  });
  afterEach(() => {
    cleanup();
    outer.remove();
  });

  function mount() {
    const ref = newRef();
    const Button = forwardRef<HTMLDivElement, { n: number }>(function Button({ n }, hostRef) {
      return (
        <div ref={hostRef}>
          <button type="button">{n}</button>
        </div>
      );
    });
    render(
      <HTMLFlipBook {...base} ref={ref}>
        {Array.from({ length: 6 }, (_, i) => (
          <Button key={i} n={i} />
        ))}
      </HTMLFlipBook>,
      { container },
    );
    frames();
    return ref;
  }
  const send = (target: EventTarget, type: string): void => {
    const event = new view.MouseEvent(type, { bubbles: true, composed: true, button: 0 });
    Object.defineProperties(event, {
      pointerId: { value: 1 },
      isPrimary: { value: true },
      pointerType: { value: 'mouse' },
    });
    target.dispatchEvent(event);
  };

  test('hears a click end, so that the window keeps following', async () => {
    const ref = mount();
    const button = container.querySelector('button')!;
    await act(async () => {
      send(button, 'pointerdown');
      send(button, 'pointerup');
      await new Promise((done) => setTimeout(done, 5));
    });
    for (const window of ['012---', '-123--']) {
      act(() => void ref.current!.flipNext());
      frames();
      expect(held(ref)).toBe(window);
    }
  });

  test('keeps the focus in the book when its page turns away', () => {
    const ref = mount();
    act(() => container.querySelector('button')!.focus());
    act(() => void ref.current!.flipNext());
    frames();
    expect(tree.activeElement).toBe(container.firstElementChild);
  });

  test('is turned by the arrow keys from its own controls', () => {
    const ref = mount();
    const control = [...container.querySelectorAll('button')].find(
      (button) => button.closest('.stf__block') === null,
    )!;
    act(() => {
      control.dispatchEvent(
        new view.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, composed: true }),
      );
    });
    frames();
    expect(engineOf(ref).getCurrentPageIndex()).toBe(1);
  });
});

/** Keys a consumer may use, whatever the binding adds for the placeholders. */
describe('page keys', () => {
  const page = (n: number, key?: string | number) =>
    key === undefined ? <Page n={n} /> : <Page key={key} n={n} />;
  const special = ['a', 'a/lazy', 'lazy.$a', 'lazy', '.$a', '$a', '.0', 'a:0', 'a=0', '0', 'null'];
  test.each([
    { name: 'that look like a placeholder', pages: [page(0, 'chapter'), page(1, 'chapter/lazy')] },
    { name: 'with characters React escapes', pages: special.map((key, i) => page(i, key)) },
    { name: 'that are numbers', pages: [page(0, 0), page(1, 1), page(2, 10)] },
    {
      name: 'repeated in two mapped lists',
      pages: [
        [page(0, 'a'), page(1, 'a/lazy')],
        [page(2, 'a'), page(3, 'a/lazy')],
      ],
    },
    {
      // A fragment's children are static to React, so it asks for no keys.
      name: 'left out',
      pages: null,
    },
  ])('$name each keep one page', ({ pages }) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const strict of [false, true]) {
      const ref = newRef();
      const ui = (lazyRadius: number) =>
        wrapped(
          strict,
          pages === null ? (
            <HTMLFlipBook {...base} lazyRadius={lazyRadius} initialPage={1} ref={ref}>
              <Page n={0} />
              <Page n={1} />
              text
              <Page n={3} />
            </HTMLFlipBook>
          ) : (
            <HTMLFlipBook {...base} lazyRadius={lazyRadius} initialPage={1} ref={ref}>
              {pages}
            </HTMLFlipBook>
          ),
        );
      const view = render(ui(0));
      frames();
      const count = engineOf(ref).getPageCount();
      for (const radius of [20, 0, 20, 0, 20]) {
        view.rerender(ui(radius));
        frames();
        expect(engineOf(ref).getPageCount()).toBe(count);
        expect(strays(view.container, ref)).toBe(0);
        expect(sorted(live)).toEqual(radius === 0 ? [1] : sorted(live).filter((n) => n < count));
        if (radius > 0) {
          expect(held(ref)).toBe(
            pages === null ? '01text3' : Array.from({ length: count }, (_, i) => i).join(''),
          );
        }
      }
      view.unmount();
    }
    expect(errors).not.toHaveBeenCalled();
  });
});

test('the window follows a turn that was cancelled after it moved', () => {
  const ref = newRef();
  render(
    <HTMLFlipBook {...base} ref={ref}>
      {components(6)}
    </HTMLFlipBook>,
  );
  frames();
  act(() => void ref.current!.flipNext());
  frames(5);
  act(() => void ref.current!.flipNext());
  frames(5);
  // Back on page 1, whose page change came long ago: nothing else says so.
  act(() => void ref.current!.cancelTurn());
  frames();
  expect(engineOf(ref).getCurrentPageIndex()).toBe(1);
  expect(held(ref)).toBe('012---');
});

test('the pages the engine holds are the inert ones while the window waits', () => {
  const ref = newRef();
  render(
    <HTMLFlipBook {...base} ref={ref}>
      {components(6)}
    </HTMLFlipBook>,
  );
  frames();
  act(() => void ref.current!.flipNext());
  frames(5);
  act(() => void ref.current!.flipNext());
  const inert = () =>
    Array.from({ length: 6 }, (_, i) =>
      engineOf(ref).getPageElement(i)!.hasAttribute('inert') ? 'x' : 'o',
    ).join('');
  expect(engineOf(ref).getState()).toBe('flipping');
  expect(inert()).toBe('xoxxxx');
  frames();
  expect(inert()).toBe('xxoxxx');
});

test('content far from the reader is never mounted on the way', () => {
  const ref = newRef();
  render(
    <HTMLFlipBook {...base} ref={ref}>
      {components(20)}
    </HTMLFlipBook>,
  );
  frames();
  for (let turn = 0; turn < 6; turn += 1) {
    act(() => void ref.current!.flipNext());
    frames(3);
    // The pages around the spread the engine loaded, and around this one.
    expect(live.size).toBeLessThanOrEqual(6);
  }
  frames();
  expect(engineOf(ref).getCurrentPageIndex()).toBe(6);
  expect(sorted(live)).toEqual([5, 6, 7]);
  expect(Math.max(...everLive)).toBe(7);
});

test('a page waiting for the turn to end is out of sight', () => {
  const ref = newRef();
  const view = render(
    <HTMLFlipBook {...base} ref={ref}>
      {components(6)}
    </HTMLFlipBook>,
  );
  frames();
  act(() => void ref.current!.flipNext());
  frames(5);
  act(() => void ref.current!.flipNext());

  const waiting = [...view.container.querySelectorAll('.stf__block > *')].find(
    (el) => el.textContent === '2',
  )!;
  expect(waiting).not.toBe(engineOf(ref).getPageElement(2));
  expect([...waiting.classList]).toEqual(['stf__item']);
});

test('refs, className and style reach the page as they did', () => {
  const ref = newRef();
  const refs = Array.from({ length: 5 }, () => createRef<HTMLDivElement>());
  render(
    <HTMLFlipBook {...base} ref={ref}>
      {refs.map((pageRef, i) => (
        <Page key={i} n={i} ref={pageRef} className={`leaf-${i}`} style={{ color: 'red' }} />
      ))}
    </HTMLFlipBook>,
  );
  frames();
  act(() => void ref.current!.flipNext());
  frames(5);
  act(() => void ref.current!.flipNext());
  frames();

  // A page outside the window has no node, so its ref is empty.
  expect(refs.map((pageRef) => pageRef.current?.textContent ?? null)).toEqual([
    null,
    '1',
    '2',
    '3',
    null,
  ]);
  refs.forEach((pageRef, i) => {
    const leaf = engineOf(ref).getPageElement(i)!;
    if (pageRef.current) expect(leaf).toBe(pageRef.current);
    expect(leaf.classList.contains(`leaf-${i}`)).toBe(true);
    expect(leaf.style.color).toBe('red');
  });
});

describe('what changes while the window waits', () => {
  function midTurn(page?: number) {
    const ref = newRef();
    const ui = (children: ReactNode, props = {}) => (
      <HTMLFlipBook {...base} {...(page === undefined ? {} : { page })} ref={ref} {...props}>
        {children}
      </HTMLFlipBook>
    );
    const view = render(ui(components(6)));
    frames();
    act(() => void ref.current!.flipNext());
    frames(5);
    act(() => void ref.current!.flipNext());
    expect(held(ref)).toBe('01----');
    return { ref, view, ui };
  }

  test('the book unmounts', () => {
    const { view } = midTurn();
    expect(() => view.unmount()).not.toThrow();
    expect(live.size).toBe(0);
  });

  test('the parent renders again', () => {
    const { ref, view, ui } = midTurn();
    view.rerender(ui(components(6)));
    expect(engineOf(ref).getState()).toBe('flipping');
    frames();
    expect(engineOf(ref).getCurrentPageIndex()).toBe(2);
    expect(held(ref)).toBe('-123--');
  });

  test('pages are taken away and reordered', () => {
    const { ref, view, ui } = midTurn();
    view.rerender(ui([2, 1, 0].map((n) => <Page key={n} n={n} />)));
    frames();
    expect(engineOf(ref).getPageCount()).toBe(3);
    expect(strays(view.container, ref)).toBe(0);
    view.rerender(ui([]));
    expect(engineOf(ref).getPageCount()).toBe(0);
    expect(live.size).toBe(0);
  });

  test('the engine is rebuilt', () => {
    const { ref, view, ui } = midTurn();
    view.rerender(ui(components(6), { hardCovers: true }));
    frames();
    expect(held(ref)).toBe('01----');
    expect(sorted(live)).toEqual([0, 1]);
    expect(strays(view.container, ref)).toBe(0);
  });
});

test('a page the engine still holds may replace its host element', () => {
  const ref = newRef();
  let swap!: () => void;
  const Swapping = forwardRef<HTMLElement>(function Swapping(_props, hostRef) {
    const [ready, setReady] = useState(false);
    swap = () => setReady(true);
    return ready ? (
      <article ref={hostRef}>x</article>
    ) : (
      <div ref={hostRef as Ref<HTMLDivElement>}>0</div>
    );
  });
  const view = render(
    <HTMLFlipBook {...base} ref={ref}>
      <Swapping />
      {components(5)}
    </HTMLFlipBook>,
  );
  frames();
  act(() => void ref.current!.flipNext());
  frames(5);
  act(() => void ref.current!.flipNext());
  act(() => swap());
  frames();
  expect(strays(view.container, ref)).toBe(0);
  for (let i = 0; i < 6; i += 1) {
    expect(engineOf(ref).getPageElement(i)!.isConnected).toBe(true);
  }
});

describe('a controlled book', () => {
  test('that follows the reader keeps the second quick turn', () => {
    const ref = newRef();
    const seen: number[] = [];
    function App() {
      const [page, setPage] = useState(0);
      return (
        <HTMLFlipBook
          {...base}
          ref={ref}
          page={page}
          onPageChange={(book) => {
            seen.push(book.page);
            setPage(book.page);
          }}
        >
          {components(6)}
        </HTMLFlipBook>
      );
    }
    render(<App />);
    frames();
    act(() => void ref.current!.flipNext());
    frames(5);
    act(() => void ref.current!.flipNext());
    expect(engineOf(ref).getState()).toBe('flipping');
    frames();
    expect(seen).toEqual([1, 2]);
    expect(held(ref)).toBe('-123--');
  });

  test('sent elsewhere mid-turn turns to a page with its content', () => {
    const ref = newRef();
    const ui = (page: number) => (
      <HTMLFlipBook {...base} ref={ref} page={page}>
        {components(10)}
      </HTMLFlipBook>
    );
    const view = render(ui(0));
    frames();
    view.rerender(ui(1));
    frames(5);
    view.rerender(ui(6));
    frames(5);
    expect(engineOf(ref).getState()).toBe('flipping');
    expect(held(ref)[6]).toBe('6');
    frames();
    expect(engineOf(ref).getCurrentPageIndex()).toBe(6);
    expect(held(ref)).toBe('-----567--');
  });
});
