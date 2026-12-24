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
  createElement,
  createRef,
  forwardRef,
  Profiler,
  StrictMode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { flushSync } from 'react-dom';
import { act, cleanup, render } from '@testing-library/react';
import { HTMLFlipBook } from '@gullabs/react-flipbook';
import type { FlipBookHandle } from '@gullabs/react-flipbook';
import { waitingPages } from '../src/waitingPages';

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

  // To a page the engine holds. This used to jump to a placeholder, and the drag
  // then kept the reader on a blank page for as long as it was held.
  act(() => {
    ref.current!.turnToPage(1);
    engineOf(ref).startUserTouch({ x: 240, y: 290 });
    engineOf(ref).userMove({ x: 180, y: 280 }, false);
  });
  expect(engineOf(ref).getState()).toBe('user_fold');
  act(() => {
    engineOf(ref).userMove({ x: 20, y: 280 }, false);
    engineOf(ref).userStop({ x: 20, y: 280 });
  });
  frames();

  expect(engineOf(ref).getCurrentPageIndex()).toBe(2);
  expect(held(ref)).toBe('-123--');
});

/** Whether the reader looks at a placeholder. */
const blank = (ref: BookRef): boolean =>
  engineOf(ref)
    .getVisiblePages()
    .some((page) => engineOf(ref).getPageElement(page)!.textContent === '');

test('a blank page is not kept for a drag begun on it', () => {
  const ref = newRef();
  render(
    <HTMLFlipBook {...base} ref={ref}>
      {components(6)}
    </HTMLFlipBook>,
  );
  frames();
  const drag = (): void => {
    engineOf(ref).startUserTouch({ x: 240, y: 290 });
    engineOf(ref).userMove({ x: 180, y: 280 }, false);
  };
  // Only in one task: React fills the page before a real pointer gets to move.
  act(() => {
    ref.current!.turnToPage(3);
    drag();
  });
  expect(held(ref)).toBe('--234-');
  expect(engineOf(ref).getState()).toBe('read');

  act(drag);
  act(() => engineOf(ref).userMove({ x: 20, y: 280 }, false));
  act(() => engineOf(ref).userStop({ x: 20, y: 280 }));
  frames();
  expect(engineOf(ref).getCurrentPageIndex()).toBe(4);
});

describe.each([
  { orientation: 'portrait', width: PORTRAIT },
  { orientation: 'landscape', width: LANDSCAPE },
])('turning on before the book rests, in $orientation', ({ width }) => {
  test.each([
    { lazyRadius: 1, least: 6 },
    { lazyRadius: 2, least: 7 },
    { lazyRadius: 3, least: 8 },
  ])('never stays on a blank page (radius $lazyRadius)', ({ lazyRadius, least }) => {
    blockWidth = width;
    const ref = newRef();
    const moves: number[] = [];
    render(
      <HTMLFlipBook
        {...base}
        lazyRadius={lazyRadius}
        ref={ref}
        onPageChange={({ page }) => moves.push(page)}
      >
        {components(24)}
      </HTMLFlipBook>,
    );
    frames();
    moves.length = 0;
    for (let turn = 0; turn < 9; turn += 1) {
      act(() => void ref.current!.flipNext());
      expect(blank(ref)).toBe(false);
      frames(5);
      expect(blank(ref)).toBe(false);
    }
    frames();
    expect(blank(ref)).toBe(false);
    // 5 of the 9 in 3.2.3, which swapped the pages under every turn.
    expect(moves.length).toBeGreaterThanOrEqual(least);
  });
});

/**
 * The window waits for a turn, a drag or a press to end. Each of these ends, or
 * is none of them, and the reader is then left with real pages.
 */
describe.each([{ strict: false }, { strict: true }])(
  'the window does not wait for good (StrictMode: $strict)',
  ({ strict }) => {
    const CORNER = { x: 240, y: 290 };
    const point = (
      target: EventTarget,
      type: string,
      at: { x: number; y: number },
      init: { id?: number; kind?: string; buttons?: number } = {},
    ) => {
      const event = new MouseEvent(type, {
        bubbles: type !== 'pointerleave',
        cancelable: true,
        button: type === 'pointermove' ? -1 : 0,
        buttons: init.buttons ?? 0,
        clientX: at.x,
        clientY: at.y,
      });
      Object.defineProperties(event, {
        pointerId: { value: init.id ?? 1 },
        isPrimary: { value: true },
        pointerType: { value: init.kind ?? 'mouse' },
      });
      target.dispatchEvent(event);
    };
    function open(props: Partial<ComponentProps<typeof HTMLFlipBook>> = {}, count = 9) {
      const ref = newRef();
      const states: string[] = [];
      let onLanding: (() => void) | null = null;
      let landed = false;
      const view = render(
        wrapped(
          strict,
          <HTMLFlipBook
            {...base}
            ref={ref}
            {...props}
            onChangeState={({ state }) => {
              states.push(state);
              if (state !== 'read' || onLanding === null) return;
              // After the turn is over, before React has rendered it.
              queued.push(onLanding);
              onLanding = null;
              landed = true;
            }}
          >
            {components(count)}
          </HTMLFlipBook>,
        ),
      );
      frames();
      const block = engineOf(ref).getBlockElement();
      return {
        ref,
        view,
        states,
        block,
        hover: (at = CORNER) => point(block, 'pointermove', at),
        /** Run `then` between the landing of the next turn and React's effects. */
        landing: (then: () => void) => {
          onLanding = then;
        },
        /** Frames. React renders after what `landing` was given, not before. */
        play: () => {
          landed = false;
          act(() => {
            for (let i = 0; i < 200 && queued.length > 0; i += 1) {
              const last = landed;
              const batch = queued.splice(0);
              clock += 20;
              for (const cb of batch) cb(clock);
              if (last) break;
            }
          });
          frames();
        },
      };
    }

    test('for a mouse that stays on a corner', () => {
      const { ref, states, hover, landing, play } = open();
      for (const [turn, window] of ['012------', '-123-----', '--234----'].entries()) {
        landing(() => hover());
        act(() => void ref.current!.flipNext());
        states.length = 0;
        play();
        expect(states).toContain('fold_corner');
        expect(engineOf(ref).getCurrentPageIndex()).toBe(turn + 1);
        expect(held(ref)).toBe(window);
      }

      // The corner still peels, and a click on it turns to a real page.
      act(() => hover());
      expect(engineOf(ref).getState()).toBe('fold_corner');
      frames();
      act(() => {
        point(engineOf(ref).getBlockElement(), 'pointerdown', CORNER, { buttons: 1 });
        point(engineOf(ref).getBlockElement(), 'pointerup', CORNER);
      });
      expect(engineOf(ref).getState()).toBe('flipping');
      play();
      expect(engineOf(ref).getCurrentPageIndex()).toBe(4);
    });

    test('for a mouse that comes to a corner and leaves it', () => {
      const { ref, block, hover, landing, play } = open();
      landing(() => {
        hover();
        hover({ x: 200, y: 150 });
        point(block, 'pointerleave', { x: 400, y: 150 });
      });
      act(() => void ref.current!.flipNext());
      play();
      expect(engineOf(ref).getState()).toBe('read');
      expect(held(ref)).toBe('012------');
    });

    test('for a corner peeled by a mouse after a touch', async () => {
      const { ref, block, hover, landing, play } = open();
      act(() =>
        point(block, 'pointerdown', { x: 230, y: 150 }, { id: 5, kind: 'touch', buttons: 1 }),
      );
      landing(() => hover());
      await act(async () => {
        point(block, 'pointerup', { x: 230, y: 150 }, { id: 5, kind: 'touch' });
        await new Promise((done) => setTimeout(done, 5));
      });
      play();
      expect(engineOf(ref).getCurrentPageIndex()).toBe(1);
      expect(held(ref)).toBe('012------');
    });

    test('for turns made with the keyboard over a hovered corner', () => {
      const { ref, view, hover, landing, play } = open();
      act(() => hover());
      frames();
      const root = view.container.firstElementChild!;
      for (let turn = 1; turn <= 3; turn += 1) {
        landing(() => hover());
        act(() => {
          root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        });
        play();
        expect(engineOf(ref).getCurrentPageIndex()).toBe(turn);
        expect(engineOf(ref).getPageElement(turn)!.textContent).toBe(String(turn));
      }
      expect(held(ref)).toBe('--234----');
    });

    test('for instant turns over a hovered corner', () => {
      const { ref, hover } = open({ flippingTime: 0 });
      for (let turn = 1; turn <= 3; turn += 1) {
        act(() => {
          ref.current!.flipNext();
          hover();
        });
        expect(engineOf(ref).getPageElement(turn)!.textContent).toBe(String(turn));
      }
      expect(held(ref)).toBe('--234----');
    });

    test.each([
      // The page before the last turn is real, so that turn goes on.
      { lazyRadius: 2, at: 3, window: '-12345---' },
      // It is a placeholder. The turn used to go on over it, however long.
      { lazyRadius: 1, at: 2, window: '-123-----' },
    ])('for a turn that a hidden tab suspends (radius $lazyRadius)', (then) => {
      const { ref, play } = open({ lazyRadius: then.lazyRadius });
      act(() => void ref.current!.flipNext());
      frames(5);
      act(() => void ref.current!.flipNext());
      // No frames while hidden; asking for another turn lands the one before it.
      act(() => void ref.current!.flipNext());
      expect(engineOf(ref).getState()).toBe(then.lazyRadius === 2 ? 'flipping' : 'read');
      expect(blank(ref)).toBe(false);
      clock += 60_000;
      play();
      expect(engineOf(ref).getCurrentPageIndex()).toBe(then.at);
      expect(held(ref)).toBe(then.window);
    });

    test.each([
      {
        turn: 'a turn',
        start: (book: FlipBookHandle) => void book.flipNext(),
      },
      {
        turn: 'a drag',
        start: (book: FlipBookHandle) => {
          const engine = book.pageFlip()!;
          engine.startUserTouch({ x: 240, y: 290 });
          engine.userMove({ x: 20, y: 280 }, false);
          engine.userStop({ x: 20, y: 280 });
        },
      },
    ])('for $turn that a throwing `onPageChange` cut short', ({ start }) => {
      const failure = new Error('from the listener');
      let turns = 0;
      const { ref } = open({
        onPageChange: () => {
          turns += 1;
          if (turns === 2) throw failure;
        },
      });
      act(() => {
        ref.current!.turnToPage(1);
        start(ref.current!);
      });
      expect(held(ref)).toBe('01-------');
      expect(() => frames()).toThrow(failure);
      frames();
      expect(engineOf(ref).getCurrentPageIndex()).toBe(2);
      expect(held(ref)).toBe('-123-----');
    });

    test('for a turn cut short on a page with the same window', () => {
      const failure = new Error('from the listener');
      const { ref } = open(
        {
          lazyRadius: 2,
          onPageChange: ({ page }) => {
            if (page === 2) throw failure;
          },
        },
        4,
      );
      act(() => {
        ref.current!.turnToPage(1);
        ref.current!.flipNext();
      });
      expect(held(ref)).toBe('012-');
      expect(() => frames()).toThrow(failure);
      frames();
      expect(held(ref)).toBe('0123');
    });
  },
);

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

describe('a press held as the book is destroyed', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => void vi.useRealTimers());

  /** A lazy book with a press held, and a window move waiting for its release. */
  function pressedBook() {
    // Capturing ones. On the window and the book's root, only the binding's own.
    const open: Array<{ target: EventTarget; type: string; listener: unknown }> = [];
    // jsdom's window has methods of its own.
    for (const owner of [window, EventTarget.prototype]) {
      const { addEventListener: add, removeEventListener: remove } = owner;
      vi.spyOn(owner, 'addEventListener').mockImplementation(function (
        this: EventTarget,
        ...args: Parameters<typeof add>
      ) {
        const [type, listener, options] = args;
        if (type.startsWith('pointer') && options === true) {
          open.push({ target: this, type, listener });
        }
        add.apply(this, args);
      });
      vi.spyOn(owner, 'removeEventListener').mockImplementation(function (
        this: EventTarget,
        ...args: Parameters<typeof remove>
      ) {
        const [type, listener, options] = args;
        const at = open.findIndex(
          (l) => l.target === this && l.type === type && l.listener === listener,
        );
        if (options === true && at >= 0) open.splice(at, 1);
        remove.apply(this, args);
      });
    }
    const ref = newRef();
    let commits = 0;
    const view = render(
      <StrictMode>
        <Profiler id="book" onRender={() => (commits += 1)}>
          <HTMLFlipBook {...base} ref={ref}>
            {components(8)}
          </HTMLFlipBook>
        </Profiler>
      </StrictMode>,
    );
    const root = view.container.firstElementChild!;
    const pointer = (type: string, target: EventTarget = root) => {
      const event = new MouseEvent(type, { bubbles: true });
      Object.defineProperty(event, 'pointerId', { value: 3 });
      target.dispatchEvent(event);
    };
    const left = () => ({
      timers: vi.getTimerCount(),
      listeners: open
        .filter((l) => l.target === window || l.target === root)
        .map((l) => l.type)
        .sort(),
    });
    pointer('pointerdown');
    act(() => void ref.current!.turnToPage(4));
    expect(left()).toEqual({ timers: 1, listeners: all });
    return { ref, view, pointer, left, commits: () => commits };
  }
  const all = ['pointercancel', 'pointerdown', 'pointerup'];
  const nothing = { timers: 0, listeners: [] };

  test('`ref.destroy()` leaves nothing at once', () => {
    const { ref, left } = pressedBook();
    // Not inside `act`: before React has rendered again.
    ref.current!.destroy();
    expect(left()).toEqual(nothing);
    act(() => {});
  });

  test('unmounting leaves nothing at once', () => {
    const { view, left } = pressedBook();
    view.unmount();
    expect(left()).toEqual(nothing);
  });

  test.each([
    { next: 'pointerdown', on: 'the book' },
    { next: 'pointerup', on: 'the window' },
    { next: 'pointercancel', on: 'the window' },
  ])('`pageFlip().destroy()` leaves them until the next $next', ({ next, on }) => {
    const { ref, pointer, left, commits } = pressedBook();
    engineOf(ref).destroy();
    expect(left()).toEqual({ timers: 1, listeners: all });
    const before = commits();
    act(() => pointer(next, on === 'the window' ? window : undefined));
    expect(left()).toEqual(nothing);
    expect(commits()).toBe(before);
  });

  test('a raw destroy clears the press on observer delivery without another event', async () => {
    const { ref, left, commits } = pressedBook();
    const before = commits();
    engineOf(ref).destroy();
    await Promise.resolve();
    expect(left()).toEqual(nothing);
    expect(commits()).toBe(before);
  });

  test('`pageFlip().destroy()` leaves a timer that does nothing but remove them', () => {
    const { ref, left, commits } = pressedBook();
    engineOf(ref).destroy();
    const before = commits();
    act(() => void vi.advanceTimersByTime(1000));
    expect(left()).toEqual(nothing);
    expect(commits()).toBe(before);
  });

  test("the engine's `destroy` is left alone, also when the consumer replaced it", () => {
    const { ref, view } = pressedBook();
    const engine = engineOf(ref);
    expect(Object.prototype.hasOwnProperty.call(engine, 'destroy')).toBe(false);
    const own = vi.fn(engine.destroy.bind(engine));
    engine.destroy = own;
    view.unmount();
    expect(own).toHaveBeenCalled();
    expect(engine.destroy).toBe(own);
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
  // Two of the six turns landed the one before on a placeholder, and gave way to
  // its page. They used to go on, and the reader saw blank pages on the way.
  expect(engineOf(ref).getCurrentPageIndex()).toBe(4);
  expect(sorted(live)).toEqual([3, 4, 5]);
  expect(Math.max(...everLive)).toBe(5);
});

describe.each([{ strict: false }, { strict: true }])(
  'a page waiting for the turn to end (StrictMode: $strict)',
  ({ strict }) => {
    /** Page `n` styles itself from state, which the book never hears about. */
    const restyle = new Map<number, (props: Record<string, unknown>) => void>();
    const Styled = forwardRef<HTMLDivElement, { n: number }>(function Styled({ n }, ref) {
      const [own, setOwn] = useState<Record<string, unknown>>({
        className: 'plain',
        style: { display: 'flex' },
      });
      restyle.set(n, setOwn);
      return (
        <div ref={ref} {...own}>
          {n}
          <button type="button" autoFocus={own.autoFocus === true}>
            go
          </button>
        </div>
      );
    });

    /** A second quick turn is running, and page 3 has just been mounted. */
    function midTurn() {
      const ref = newRef();
      const view = render(
        wrapped(
          strict,
          <HTMLFlipBook {...base} lazyRadius={2} ref={ref}>
            {Array.from({ length: 7 }, (_, i) => (
              <Styled key={i} n={i} />
            ))}
          </HTMLFlipBook>,
        ),
      );
      frames();
      act(() => void ref.current!.flipNext());
      frames(5);
      act(() => void ref.current!.flipNext());
      const page = [...view.container.querySelectorAll<HTMLElement>('.stf__block > *')].find(
        (el) => el.textContent === '3go',
      )!;
      expect(engineOf(ref).getState()).toBe('flipping');
      expect(page).not.toBe(engineOf(ref).getPageElement(3));
      return { ref, view, page };
    }
    const unseen = (page: HTMLElement) => ({
      display: getComputedStyle(page).display,
      inert: page.hasAttribute('inert'),
    });

    test.each([
      { name: 'as it is mounted', own: null },
      { name: 'after changing its class', own: { className: 'other' } },
      { name: 'after changing its style', own: { style: { display: 'grid', color: 'red' } } },
      { name: 'after marking itself visible', own: { style: { visibility: 'visible' } } },
      { name: 'after touching `inert`', own: { inert: undefined, className: 'x' } },
    ])('is out of sight and reach, $name', async ({ own }) => {
      const { ref, page } = midTurn();
      if (own !== null) {
        act(() => restyle.get(3)!({ inert: true }));
        act(() => restyle.get(3)!(own));
        // A microtask later, so before a browser paints.
        await Promise.resolve();
      }
      expect(unseen(page)).toEqual({ display: 'none', inert: true });

      // Then it is the engine's, with what its owner wrote last and nothing of ours.
      frames();
      expect(engineOf(ref).getPageElement(3)).toBe(page);
      expect(page.style.getPropertyPriority('display')).toBe('');
      act(() => void ref.current!.turnToPage(3));
      expect(page.hasAttribute('inert')).toBe(false);
      expect(getComputedStyle(page).display).not.toBe('none');
      act(() => ref.current!.destroy());
      const style = (own as { style?: CSSProperties } | null)?.style;
      expect(page.style.display).toBe(own === null ? 'flex' : (style?.display ?? ''));
    });

    test('a raw destroy releases a waiting page without another render', async () => {
      const { ref, page } = midTurn();
      expect(unseen(page)).toEqual({ display: 'none', inert: true });
      engineOf(ref).destroy();
      await Promise.resolve();
      expect(page.style.display).toBe('flex');
      expect(page.hasAttribute('inert')).toBe(false);
      page.style.display = 'grid';
      await Promise.resolve();
      expect(page.style.display).toBe('grid');
    });

    test('hands its styles back when the book is destroyed under it', () => {
      const { ref, page } = midTurn();
      act(() => ref.current!.destroy());
      expect(page.style.display).toBe('flex');
      expect(page.hasAttribute('inert')).toBe(false);
    });
  },
);

test('a page that takes the focus as it is mounted gives it to the book, not to nobody', () => {
  const ref = newRef();
  const Focusing = forwardRef<HTMLDivElement, { n: number }>(function Focusing({ n }, hostRef) {
    return (
      <div ref={hostRef}>
        <input autoFocus={n === 2} />
      </div>
    );
  });
  const view = render(
    <HTMLFlipBook {...base} ref={ref}>
      {Array.from({ length: 6 }, (_, i) => (
        <Focusing key={i} n={i} />
      ))}
    </HTMLFlipBook>,
  );
  frames();
  act(() => void ref.current!.flipNext());
  frames(5);
  act(() => void ref.current!.flipNext());
  const page = view.container.querySelectorAll('input')[2]!.parentElement!;
  expect(page.classList.contains('stf__item')).toBe(false);
  expect(document.activeElement).toBe(view.container.firstElementChild);
  expect(page.style.display).toBe('none');
  expect(page.hasAttribute('inert')).toBe(true);
});

describe('a page that loses the focus as it is hidden, just mounted, gives it to the book', () => {
  // As a browser does it: what becomes `inert` has no focus.
  class LosesFocus extends HTMLElement {
    static observedAttributes = ['inert'];
    attributeChangedCallback(_name: string, _old: string | null, value: string | null): void {
      if (value !== null) this.querySelector('input')?.blur();
    }
  }
  customElements.define('loses-focus', LosesFocus);

  test.each(
    [1, 2, 3].flatMap((lazyRadius) =>
      ['nothing', 'page 0', 'page 0, then something outside'].map((first) => ({
        lazyRadius,
        first,
      })),
    ),
  )('after $first had it (radius $lazyRadius)', ({ lazyRadius, first }) => {
    const ref = newRef();
    const outside = document.body.appendChild(document.createElement('button'));
    const Focusing = forwardRef<HTMLElement, { n: number }>(function Focusing({ n }, hostRef) {
      const input = <input autoFocus={n === lazyRadius + 1} />;
      return createElement('loses-focus', { ref: hostRef }, input);
    });
    const view = render(
      <HTMLFlipBook
        {...base}
        lazyRadius={lazyRadius}
        ref={ref}
        onPageChange={() => {
          if (first.endsWith('outside')) outside.focus();
        }}
      >
        {Array.from({ length: 8 }, (_, i) => (
          <Focusing key={i} n={i} />
        ))}
      </HTMLFlipBook>,
    );
    frames();
    const inputs = () => view.container.querySelectorAll('input');
    if (first !== 'nothing') act(() => inputs()[0]!.focus());
    act(() => void ref.current!.flipNext());
    frames(5);
    act(() => void ref.current!.flipNext());
    const page = inputs()[lazyRadius + 1]!.parentElement!;
    expect(page.classList.contains('stf__item')).toBe(false);
    expect(document.activeElement).toBe(view.container.firstElementChild);
    outside.remove();
  });
});

test('a page that a rotation takes away gives the focus to the book', () => {
  blockWidth = LANDSCAPE;
  class LosesFocusToo extends HTMLElement {
    static observedAttributes = ['inert'];
    attributeChangedCallback(_name: string, _old: string | null, value: string | null): void {
      if (value !== null) this.querySelector('input')?.blur();
    }
  }
  customElements.define('loses-focus-too', LosesFocusToo);
  const ref = newRef();
  const App = () => {
    const [orientation, setOrientation] = useState('');
    return (
      <HTMLFlipBook
        width={200}
        height={300}
        flippingTime={0}
        ref={ref}
        onChangeOrientation={(now) => setOrientation(now.orientation)}
      >
        {[0, 1, 2, 3].map((n) =>
          createElement('loses-focus-too', { key: n }, orientation, <input key="input" />),
        )}
      </HTMLFlipBook>
    );
  };
  const view = render(<App />);
  frames();
  expect(engineOf(ref).getVisiblePages()).toEqual([0, 1]);
  act(() => view.container.querySelectorAll('input')[1]!.focus());
  blockWidth = PORTRAIT;
  act(() => void window.dispatchEvent(new Event('resize')));
  frames();
  expect(engineOf(ref).getVisiblePages()).toEqual([0]);
  expect(document.activeElement).toBe(view.container.firstElementChild);
});

test('a waiting page that another one shows as both arrive is shown', () => {
  blockWidth = LANDSCAPE;
  class ShowsNext extends HTMLElement {
    static observedAttributes = ['inert'];
    attributeChangedCallback(_name: string, _old: string | null, value: string | null): void {
      if (value !== null || this.dataset['n'] !== '4') return;
      document
        .querySelector<HTMLElement>('[data-n="5"]')
        ?.style.setProperty('display', 'flex', 'important');
    }
  }
  customElements.define('shows-next', ShowsNext);
  const Leaf = forwardRef<HTMLElement, { n: number }>(function Leaf({ n }, hostRef) {
    const own = useRef<HTMLElement | null>(null);
    useLayoutEffect(() => {
      if (n === 5) own.current!.style.setProperty('display', 'none', 'important');
    }, [n]);
    const both = (el: HTMLElement | null) => {
      own.current = el;
      if (typeof hostRef === 'function') hostRef(el);
      else if (hostRef) hostRef.current = el;
    };
    return createElement('shows-next', { ref: both, 'data-n': n }, n);
  });
  const ref = newRef();
  render(
    <HTMLFlipBook {...base} ref={ref}>
      {Array.from({ length: 10 }, (_, i) => (
        <Leaf key={i} n={i} />
      ))}
    </HTMLFlipBook>,
  );
  frames();
  act(() => void ref.current!.flipNext());
  frames(5);
  act(() => void ref.current!.flipNext());
  const page = document.querySelector<HTMLElement>('[data-n="5"]')!;
  expect(page.classList.contains('stf__item')).toBe(false);
  frames();
  expect(engineOf(ref).getVisiblePages()).toEqual([4, 5]);
  expect(page.classList.contains('--shown')).toBe(true);
  expect(page.style.getPropertyValue('display')).toBe('flex');
  expect(page.style.getPropertyPriority('display')).toBe('important');
});

test('a page the engine has let go of does not show before it is unmounted', () => {
  const ref = newRef();
  const last = new Map<number, string>();
  const Leaving = forwardRef<HTMLDivElement, { n: number }>(function Leaving({ n }, hostRef) {
    const inner = useRef<HTMLSpanElement>(null);
    useLayoutEffect(() => {
      const page = inner.current!.parentElement!;
      // React is taking the page out: this is how it has looked since the load.
      return () => void last.set(n, getComputedStyle(page).display);
    }, [n]);
    return (
      <div ref={hostRef}>
        <span ref={inner}>{n}</span>
      </div>
    );
  });
  render(
    <HTMLFlipBook {...base} flippingTime={0} ref={ref}>
      {Array.from({ length: 6 }, (_, i) => (
        <Leaving key={i} n={i} />
      ))}
    </HTMLFlipBook>,
  );
  last.clear();
  act(() => void ref.current!.turnToPage(5));
  expect(engineOf(ref).getCurrentPageIndex()).toBe(5);
  expect([...last]).toEqual([
    [0, 'none'],
    [1, 'none'],
  ]);
});

/** `loadFromHTML()` builds a new block, and every node has to follow it there. */
describe.each([{ strict: false }, { strict: true }])(
  'a full load through `pageFlip()` (StrictMode: $strict)',
  ({ strict }) => {
    const own = (ref: BookRef) =>
      Array.from({ length: engineOf(ref).getPageCount() }, (_, i) =>
        engineOf(ref).getPageElement(i)!,
      );
    const fresh = () => Array.from({ length: 3 }, () => document.createElement('section'));
    const hosts = (count: number) =>
      Array.from({ length: count }, (_, i) => <div key={i}>{i}</div>);
    const cases = [
      { pages: 'component', make: components },
      { pages: 'host-element', make: hosts },
    ].flatMap((kind) =>
      [
        { given: 'other pages', items: fresh },
        { given: "React's own pages", items: own },
        { given: 'no pages', items: () => [] },
      ].flatMap((load) => [false, true].map((midTurn) => ({ ...kind, ...load, midTurn }))),
    );

    test.each(cases)('$pages pages, given $given (mid-turn: $midTurn)', (row) => {
      const errors = vi.spyOn(console, 'error');
      const ref = newRef();
      const ui = (count: number, cover = false) =>
        wrapped(
          strict,
          <HTMLFlipBook {...base} hardCovers={cover} ref={ref}>
            {row.make(count)}
          </HTMLFlipBook>,
        );
      const view = render(ui(6));
      frames();
      if (row.midTurn) {
        act(() => void ref.current!.flipNext());
        frames(5);
        act(() => void ref.current!.flipNext());
      }
      act(() => engineOf(ref).loadFromHTML(row.items(ref)));
      for (const [count, cover] of [
        [6, false],
        [8, false],
        [3, false],
        [5, true],
      ] as const) {
        view.rerender(ui(count, cover));
        frames();
        expect(engineOf(ref).getPageCount()).toBe(count);
        expect(strays(view.container, ref)).toBe(0);
        expect(own(ref).every((el) => el.parentElement === engineOf(ref).getBlockElement())).toBe(
          true,
        );
        const at = engineOf(ref).getCurrentPageIndex();
        expect(engineOf(ref).getPageElement(at)!.textContent).toBe(String(at));
      }
      view.unmount();
      expect(errors).not.toHaveBeenCalled();
    });

    test("React's own pages, then unmounted before it renders again", () => {
      const ref = newRef();
      const view = render(
        wrapped(
          strict,
          <HTMLFlipBook {...base} ref={ref}>
            {components(6)}
          </HTMLFlipBook>,
        ),
      );
      frames();
      act(() => {
        engineOf(ref).loadFromHTML(own(ref));
        view.unmount();
      });
      expect(view.container.childElementCount).toBe(0);
    });
  },
);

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

/**
 * Two pages with one key are the consumer's mistake, which used to cost a line
 * in the console. The books render without end if the binding loses track.
 */
describe('pages that share a key', () => {
  const mount = (keys: string, lazyRadius: number, strict = false) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ref = newRef();
    const count = { commits: 0 };
    const onRender = () => {
      count.commits += 1;
      if (count.commits > 300) throw new Error('renders without end');
    };
    const view = render(
      wrapped(
        strict,
        <Profiler id="book" onRender={onRender}>
          <HTMLFlipBook {...base} ref={ref} lazyRadius={lazyRadius}>
            {[...keys].map((key, n) => (
              <Page key={key} n={n} />
            ))}
          </HTMLFlipBook>
        </Profiler>,
      ),
    );
    frames();
    return { ref, view, count, errors };
  };

  test.each([
    { name: 'one near and one far', keys: 'abcdae', lazyRadius: 1, strict: false },
    { name: 'one near and one far', keys: 'abcdae', lazyRadius: 1, strict: true },
    { name: 'next to each other', keys: 'abbdefg', lazyRadius: 2, strict: false },
    { name: 'next to each other', keys: 'abbdefg', lazyRadius: 2, strict: true },
    { name: 'all of them', keys: 'aaaaaa', lazyRadius: 1, strict: false },
  ])('$name (StrictMode: $strict)', ({ keys, lazyRadius, strict }) => {
    const { ref, view, count } = mount(keys, lazyRadius, strict);
    const last = keys.length - 1;
    for (let at = 0; at <= last; at += 1) {
      const window = [...keys].map((_, n) => (Math.abs(n - at) <= lazyRadius ? String(n) : '-'));
      expect(held(ref)).toBe(window.join(''));
      expect(strays(view.container, ref)).toBe(0);
      if (at === last) break;
      count.commits = 0;
      act(() => void ref.current!.flipNext());
      frames();
      expect(count.commits).toBeLessThan(12);
    }
    view.unmount();
    expect(live.size).toBe(0);
  });

  test('are reported, once per key', () => {
    const { ref, errors } = mount('abcaab', 1);
    act(() => void ref.current!.flipNext());
    frames();
    expect(errors.mock.calls.map(([text]) => String(text).slice(0, 48))).toEqual([
      '[flipbook] Two pages have the same key, `a`. Giv',
      '[flipbook] Two pages have the same key, `b`. Giv',
    ]);
  });
});

test('a turn renders only the pages that cross the edge of the window', () => {
  const rendered: number[] = [];
  const Counted = forwardRef<HTMLDivElement, { n: number }>(function Counted({ n }, ref) {
    rendered.push(n);
    return <div ref={ref}>{n}</div>;
  });
  const ref = newRef();
  render(
    <HTMLFlipBook {...base} ref={ref} lazyRadius={2}>
      {Array.from({ length: 12 }, (_, n) => (
        <Counted key={n} n={n} />
      ))}
    </HTMLFlipBook>,
  );
  frames();
  rendered.length = 0;
  act(() => void ref.current!.flipNext());
  frames();
  expect(held(ref)).toBe('0123--------');
  expect(rendered).toEqual([3]);
});

test('pages kept as constants can still change places', () => {
  const constant = components(8);
  const ref = newRef();
  const ui = (list: ReactElement[]) => (
    <HTMLFlipBook {...base} ref={ref} lazyRadius={7}>
      {list}
    </HTMLFlipBook>
  );
  const view = render(ui(constant));
  frames();
  view.rerender(ui([...constant].reverse()));
  frames();
  expect(held(ref)).toBe('76543210');
  view.rerender(ui(constant.slice(3)));
  frames();
  expect(held(ref)).toBe('34567');
  expect(strays(view.container, ref)).toBe(0);
});

test('a press that jumps to a far page does not wait to show it', () => {
  const ref = newRef();
  const view = render(
    <HTMLFlipBook {...base} ref={ref}>
      {components(10)}
    </HTMLFlipBook>,
  );
  frames();
  const page = engineOf(ref).getPageElement(0)!;
  page.addEventListener('pointerdown', () => void ref.current!.turnToPage(8));
  act(() => {
    const press = new MouseEvent('pointerdown', { bubbles: true, clientX: 20, clientY: 150 });
    Object.defineProperty(press, 'pointerId', { value: 1 });
    page.dispatchEvent(press);
  });
  // Still pressed.
  expect(held(ref)).toBe('-------789');
  expect(strays(view.container, ref)).toBe(0);
});

describe('an observer that undoes the hiding of a waiting page', () => {
  test.each([
    { what: 'its `display`', undo: (page: HTMLElement) => (page.style.display = 'block') },
    { what: 'its `inert`', undo: (page: HTMLElement) => page.removeAttribute('inert') },
  ])('of $what is outlasted, not fought for ever', async ({ undo }) => {
    const ref = newRef();
    const view = render(
      <HTMLFlipBook {...base} ref={ref}>
        {components(8)}
      </HTMLFlipBook>,
    );
    frames();
    act(() => void ref.current!.flipNext());
    frames(5);
    let undone = 0;
    const observer = new MutationObserver((records) => {
      for (const page of new Set(records.map((record) => record.target as HTMLElement))) {
        const hidden = page.style.display === 'none' && page.hasAttribute('inert');
        // The engine's own pages are not in this fight.
        if (!hidden || page.classList.contains('stf__item')) continue;
        undone += 1;
        // Instead of a test that never ends.
        if (undone < 50_000) undo(page);
      }
    });
    observer.observe(view.container, {
      subtree: true,
      attributeFilter: ['style', 'inert'],
    });
    // Lands the first turn and starts the next, so that page 2 has to wait.
    act(() => void ref.current!.flipNext());
    await act(async () => Promise.resolve());
    const waiting = [...view.container.querySelectorAll<HTMLElement>('.stf__block > *')].find(
      (node) => node.textContent === '2' && !node.classList.contains('stf__item'),
    )!;
    expect(undone).toBeGreaterThan(10);
    expect(undone).toBeLessThan(2000);
    expect(waiting.style.visibility).toBe('hidden');
    expect(waiting.style.position).toBe('absolute');
    observer.disconnect();
    frames();
    expect(held(ref)).toBe('-123----');
    expect(waiting.isConnected).toBe(true);
    expect(waiting.style.visibility).toBe('');
    expect(strays(view.container, ref)).toBe(0);
  });
});

describe('a waiting page that writes its own attributes', () => {
  function waitingPage() {
    const ref = newRef();
    const view = render(
      <HTMLFlipBook {...base} ref={ref}>
        {components(8)}
      </HTMLFlipBook>,
    );
    frames();
    act(() => void ref.current!.flipNext());
    frames(5);
    act(() => void ref.current!.flipNext());
    const page = [...view.container.querySelectorAll<HTMLElement>('.stf__block > *')].find(
      (node) => node.textContent === '2' && !node.classList.contains('stf__item'),
    )!;
    const expectHidden = () => {
      expect(page.style.display).toBe('none');
      expect(page.hasAttribute('inert')).toBe(true);
    };
    expectHidden();
    /** Each write is seen, and answered, before the next. */
    const rewrite = async (times: number) => {
      for (let i = 0; i < times; i += 1) {
        page.style.cssText = 'opacity: 0.5';
        page.removeAttribute('inert');
        await Promise.resolve();
        await Promise.resolve();
      }
    };
    return { page, expectHidden, rewrite };
  }
  const timers = () => new Promise((resolve) => setTimeout(resolve));

  test('on every frame stays hidden, however long, and gets its styles back', async () => {
    const { page, expectHidden, rewrite } = waitingPage();
    for (let frame = 0; frame < 250; frame += 1) {
      await rewrite(1);
      await timers();
      expectHidden();
    }
    frames();
    expect(page.style.display).toBe('');
    expect(page.style.opacity).toBe('0.5');
  });

  test.each([{ rounds: [1000, 1] }, { rounds: [990, 20] }, { rounds: [1000, 1000, 1000] }])(
    'up to the limit is given all of it again after a timer: $rounds',
    async ({ rounds }) => {
      const { page, expectHidden, rewrite } = waitingPage();
      for (const times of rounds) {
        await rewrite(times);
        expectHidden();
        // Not by the last resort, which does not withstand another write.
        expect(page.style.visibility).toBe('');
        await timers();
      }
    },
  );

  test('past the limit is hidden as before from its next write after a timer', async () => {
    const { page, expectHidden, rewrite } = waitingPage();
    await rewrite(1001);
    expect(page.style.visibility).toBe('hidden');
    await timers();
    await rewrite(1);
    expectHidden();
    frames();
    expect(page.getAttribute('style')).not.toMatch(/hidden|absolute.*important/);
  });

  test.each([
    ['none', 'important'],
    ['none', ''],
    ['grid', 'important'],
    ['grid', ''],
    ['', ''],
  ])('gets its own `display: %s` back (%s)', (value, priority) => {
    const page = document.body.appendChild(document.createElement('div'));
    page.style.setProperty('display', value, priority);
    const before = page.getAttribute('style');
    const waiting = waitingPages();
    waiting.hide([page]);
    waiting.hide([page]);
    expect(page.style.getPropertyValue('display')).toBe('none');
    expect(page.style.getPropertyPriority('display')).toBe('important');
    waiting.release();
    expect(page.style.getPropertyValue('display')).toBe(value);
    expect(page.style.getPropertyPriority('display')).toBe(priority);
    expect(page.getAttribute('style') ?? '').toBe(before ?? '');
    page.remove();
  });

  test('keeps the `display` it is given as a page released before it shows', () => {
    const next = document.body.appendChild(document.createElement('div'));
    next.style.display = 'grid';
    class ShowsOther extends HTMLElement {
      static observedAttributes = ['inert'];
      attributeChangedCallback(_name: string, _old: string | null, value: string | null): void {
        if (value === null) next.style.setProperty('display', 'flex', 'important');
      }
    }
    customElements.define('shows-other', ShowsOther);
    const page = document.body.appendChild(document.createElement('shows-other'));
    const waiting = waitingPages();
    waiting.hide([page, next]);
    waiting.release();
    expect(next.style.getPropertyValue('display')).toBe('flex');
    expect(next.style.getPropertyPriority('display')).toBe('important');
    page.remove();
    next.remove();
  });

  test('is hidden and shown whatever attribute methods it has of its own', () => {
    const page = document.body.appendChild(document.createElement('div'));
    const own = ['hasAttribute', 'getAttribute', 'setAttribute', 'removeAttribute'];
    for (const name of own) {
      Object.defineProperty(page, name, {
        get: () => {
          throw new Error(name);
        },
      });
    }
    const waiting = waitingPages();
    waiting.hide([page]);
    expect(page.matches('[inert]')).toBe(true);
    waiting.release();
    expect(page.matches('[inert], [style]')).toBe(false);
    page.remove();
  });

  test('past the limit gets its own visibility and position back with its next write', async () => {
    const page = document.body.appendChild(document.createElement('div'));
    page.style.cssText = 'visibility: visible; position: sticky';
    const waiting = waitingPages();
    waiting.hide([page]);
    for (let i = 0; i < 1001; i += 1) {
      page.style.display = 'flex';
      await Promise.resolve();
    }
    expect(page.style.visibility).toBe('hidden');
    await timers();
    // Only this: an owner that replaces its whole style takes ours off by that.
    page.style.display = 'grid';
    await Promise.resolve();
    expect(page.style.display).toBe('none');
    expect(page.style.visibility).toBe('visible');
    expect(page.style.position).toBe('sticky');
    expect(page.style.getPropertyPriority('position')).toBe('');
    waiting.release();
    page.remove();
  });

  test('past the limit, and exposes another by that, leaves the other hidden', async () => {
    const other = document.body.appendChild(document.createElement('div'));
    class ExposesLate extends HTMLElement {
      static observedAttributes = ['style'];
      attributeChangedCallback(): void {
        if (this.style.visibility !== 'hidden') return;
        other.style.display = 'flex';
        other.removeAttribute('inert');
      }
    }
    customElements.define('exposes-late', ExposesLate);
    const page = document.body.appendChild(document.createElement('exposes-late'));
    const waiting = waitingPages();
    waiting.hide([other]);
    waiting.hide([page]);
    for (let i = 0; i < 1001; i += 1) {
      page.style.display = 'flex';
      await Promise.resolve();
    }
    expect(page.style.visibility).toBe('hidden');
    expect(other.style.display).toBe('none');
    expect(other.hasAttribute('inert')).toBe(true);
    waiting.release();
    page.remove();
    other.remove();
  });

  test('as it is hidden, and again after a timer, stays hidden', async () => {
    let budget = 600;
    class Reachable extends HTMLElement {
      static observedAttributes = ['inert'];
      attributeChangedCallback(): void {
        if (!this.hasAttribute('inert') || budget === 0) return;
        budget -= 1;
        this.removeAttribute('inert');
      }
    }
    customElements.define('reachable-page', Reachable);
    const page = document.body.appendChild(document.createElement('reachable-page'));
    const waiting = waitingPages();
    waiting.hide([page]);
    expect(budget).toBe(0);
    await timers();
    for (let i = 0; i < 500; i += 1) {
      page.style.display = 'flex';
      await Promise.resolve();
    }
    expect(page.style.display).toBe('none');
    expect(page.style.visibility).toBe('');
    waiting.release();
    expect(page.style.display).toBe('flex');
    page.remove();
  });

  test('or those of another as it is released leaves that one hidden', () => {
    const other = document.body.appendChild(document.createElement('div'));
    class Exposes extends HTMLElement {
      static observedAttributes = ['inert'];
      attributeChangedCallback(): void {
        if (this.hasAttribute('inert')) return;
        other.style.display = 'flex';
        other.removeAttribute('inert');
      }
    }
    customElements.define('exposes-another', Exposes);
    const page = document.body.appendChild(document.createElement('exposes-another'));
    const waiting = waitingPages();
    waiting.hide([page, other]);
    page.remove();
    waiting.forgetDetached();
    expect(page.hasAttribute('inert')).toBe(false);
    expect(other.style.display).toBe('none');
    expect(other.hasAttribute('inert')).toBe(true);
    waiting.release();
    expect(other.style.display).toBe('flex');
    other.remove();
  });

  test.each([{ tasks: [60, 60] }, { tasks: [50, 55, 6] }, { tasks: [200, 200, 200, 200] }])(
    'in tasks that run one after the other stays hidden: $tasks',
    async ({ tasks }) => {
      const { expectHidden, rewrite } = waitingPage();
      // Queued together, so that no timer of the binding's comes in between.
      const queuedNow = tasks.map(
        (times) =>
          new Promise<void>((resolve) => {
            setTimeout(() => void rewrite(times).then(resolve));
          }),
      );
      await Promise.all(queuedNow);
      expectHidden();
    },
  );

  test('at once, as a custom element can, is hidden again at once', () => {
    let answers = 0;
    class Undoes extends HTMLElement {
      static observedAttributes = ['style', 'inert'];
      budget = { style: 0, inert: 0 };
      attributeChangedCallback(name: 'style' | 'inert'): void {
        if (this.budget[name] === 0) return;
        this.budget[name] -= 1;
        answers += 1;
        if (name === 'inert') this.removeAttribute('inert');
        else this.style.removeProperty('display');
      }
    }
    customElements.define('undoes-hiding', Undoes);
    const page = document.createElement('undoes-hiding') as Undoes;
    const waiting = waitingPages();
    for (const times of [1, 3, 200]) {
      answers = 0;
      document.body.append(page);
      page.budget = { style: times, inert: times };
      waiting.hide([page]);
      expect(answers).toBe(2 * times);
      expect(page.style.display).toBe('none');
      expect(page.hasAttribute('inert')).toBe(true);
      waiting.release();
      expect(page.style.display).toBe('');
      page.remove();
    }
    // And one that never stops is not fought for ever.
    document.body.append(page);
    page.budget = { style: Infinity, inert: Infinity };
    waiting.hide([page]);
    expect(page.style.visibility).toBe('hidden');
    page.budget = { style: 0, inert: 0 };
    waiting.release();
    expect(page.hasAttribute('style')).toBe(false);
    page.remove();
  });
});

describe('a waiting page that a render takes out', () => {
  const keyed = (count: number, key: (n: number) => string) =>
    Array.from({ length: count }, (_, n) => <Page key={key(n)} n={n} />);
  test.each([
    { how: 'with the end of the book', next: keyed(2, String) },
    { how: 'for others under new keys', next: keyed(8, (n) => `new ${n}`) },
    { how: 'for one under a new key', next: keyed(8, (n) => (n === 2 ? 'new' : String(n))) },
    {
      how: 'for a host element',
      next: Array.from({ length: 8 }, (_, n) => <div key={n}>{n}</div>),
    },
  ])('$how is only its owner’s', async ({ next }) => {
    const ref = newRef();
    const book = (pages: ReactNode) => (
      <HTMLFlipBook {...base} ref={ref}>
        {pages}
      </HTMLFlipBook>
    );
    const view = render(book(keyed(8, String)));
    frames();
    act(() => void ref.current!.flipNext());
    frames(5);
    act(() => void ref.current!.flipNext());
    const page = [...view.container.querySelectorAll<HTMLElement>('.stf__block > *')].find(
      (node) => node.textContent === '2' && !node.classList.contains('stf__item'),
    )!;
    expect(page.style.display).toBe('none');
    view.rerender(book(next));
    expect(page.isConnected).toBe(false);
    expect(page.style.display).toBe('');
    expect(page.hasAttribute('inert')).toBe(false);
    page.style.display = 'grid';
    await Promise.resolve();
    expect(page.style.display).toBe('grid');
  });
});

test('no timer outlasts the pages it was for', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const pages = [document.createElement('div'), document.createElement('div')];
    document.body.append(...pages);
    const waiting = waitingPages();
    waiting.hide(pages);
    pages[0]!.style.display = 'flex';
    await Promise.resolve();
    expect(pages[0]!.style.display).toBe('none');
    expect(vi.getTimerCount()).toBe(1);
    waiting.release([pages[0]!]);
    expect(vi.getTimerCount()).toBe(1);
    waiting.release();
    expect(vi.getTimerCount()).toBe(0);
    for (const page of pages) page.remove();
  } finally {
    vi.useRealTimers();
  }
});

describe('a page with members of its own', () => {
  class OwnMembers extends HTMLElement {
    override get parentElement(): HTMLElement | null {
      return null;
    }
    override get parentNode(): ParentNode | null {
      return null;
    }
    override get isConnected(): boolean {
      return false;
    }
    override contains(): boolean {
      throw new Error('not for the binding');
    }
  }
  customElements.define('own-members', OwnMembers);

  test.each([{ strict: false }, { strict: true }])(
    'survives a reload, turns and unmounting (StrictMode: $strict)',
    ({ strict }) => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const ref = newRef();
      const view = render(
        wrapped(
          strict,
          <HTMLFlipBook {...base} ref={ref}>
            {createElement('own-members', { key: 'own' }, <button type="button">0</button>)}
            {[1, 2, 3, 4, 5].map((n) => (
              <Page key={n} n={n} />
            ))}
          </HTMLFlipBook>,
        ),
      );
      frames();
      act(() => {
        const engine = engineOf(ref);
        const pages = Array.from({ length: 6 }, (_, i) => engine.getPageElement(i)!);
        engine.loadFromHTML(pages);
      });
      frames();
      act(() => view.getByText('0').focus());
      act(() => void ref.current!.flipNext());
      frames();
      expect(document.activeElement).toBe(view.container.firstElementChild);
      act(() => void ref.current!.flipNext());
      frames();
      expect(held(ref)).toBe('-123--');
      expect(strays(view.container, ref)).toBe(0);
      view.unmount();
      expect(view.container.childElementCount).toBe(0);
      expect(errors).not.toHaveBeenCalled();
    },
  );

  /** Says that it is where it was first, whatever became of it. */
  class StaysPut extends HTMLElement {
    first: ParentNode | null = null;
    override get parentNode(): ParentNode | null {
      return this.first;
    }
    connectedCallback(): void {
      this.first ??= Reflect.get(Node.prototype, 'parentNode', this) as ParentNode | null;
    }
    override get parentElement(): HTMLElement | null {
      return this.parentNode as HTMLElement | null;
    }
    override get isConnected(): boolean {
      return true;
    }
  }
  customElements.define('stays-put', StaysPut);
  const attached = (node: Node) => Reflect.get(Node.prototype, 'isConnected', node) as boolean;
  const Own = forwardRef<HTMLElement>((_, ref) => createElement('stays-put', { ref }, 0));
  Own.displayName = 'Own';
  const rest = (...pages: number[]) => pages.map((n) => <Page key={n} n={n} />);
  const eager = { width: 200, height: 300, flippingTime: 400, usePortrait: true };

  test.each([{ reloaded: false }, { reloaded: true }])(
    'can be removed, and is reachable then (reloaded: $reloaded)',
    ({ reloaded }) => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const ref = newRef();
      const book = (children: ReactNode) => (
        <HTMLFlipBook {...eager} ref={ref}>
          {children}
        </HTMLFlipBook>
      );
      const view = render(book([<Own key="own" />, ...rest(1, 2, 3)]));
      frames();
      if (reloaded) {
        act(() => {
          const engine = engineOf(ref);
          engine.loadFromHTML(Array.from({ length: 4 }, (_, i) => engine.getPageElement(i)!));
        });
      }
      act(() => void ref.current!.turnToPage(2));
      frames();
      const page = engineOf(ref).getPageElement(0)!;
      expect(page.hasAttribute('inert')).toBe(true);
      view.rerender(book(rest(1, 2, 3)));
      frames();
      expect(attached(page)).toBe(false);
      expect(page.hasAttribute('inert')).toBe(false);
      view.unmount();
      expect(errors).not.toHaveBeenCalled();
    },
  );

  test('is not hidden any more once it has left', () => {
    const ref = newRef();
    render(
      <HTMLFlipBook {...base} ref={ref}>
        {[<Own key="own" />, ...rest(1, 2, 3, 4, 5)]}
      </HTMLFlipBook>,
    );
    frames();
    const page = engineOf(ref).getPageElement(0)!;
    act(() => void ref.current!.turnToPage(3));
    expect(attached(page)).toBe(false);
    expect(page.style.display).toBe('');
    expect(page.hasAttribute('inert')).toBe(false);
  });
});

test.each([
  { when: 'at once', jumps: [3], unmount: false },
  { when: 'after another jump', jumps: [3, 5], unmount: false },
  { when: 'after the book is unmounted', jumps: [3, 5], unmount: true },
])('a page that has left the book is not hidden any more, $when', async ({ jumps, unmount }) => {
  const ref = newRef();
  const view = render(
    <HTMLFlipBook {...base} ref={ref}>
      {Array.from({ length: 8 }, (_, n) => (
        <Page key={n} n={n} style={{ color: 'red' }} />
      ))}
    </HTMLFlipBook>,
  );
  frames();
  const page = engineOf(ref).getPageElement(0)!;
  for (const jump of jumps) act(() => void ref.current!.turnToPage(jump));
  if (unmount) view.unmount();
  expect(page.isConnected).toBe(false);
  // The engine's layout stays on it, as it always has. What hid it does not.
  expect(page.style.display).toBe('');
  expect(page.style.color).toBe('red');
  expect(page.hasAttribute('inert')).toBe(false);
  // And it is not watched any more.
  page.style.display = 'grid';
  await Promise.resolve();
  expect(page.style.display).toBe('grid');
});
