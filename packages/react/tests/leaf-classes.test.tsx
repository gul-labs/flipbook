/**
 * A consumer may change `className` on a page root. React then replaces the
 * whole attribute, the engine's classes included, and the binding owes the
 * engine whatever it wants on that leaf NOW, which is not always what the
 * attribute held before.
 *
 * jsdom applies none of the injected CSS, so these assert the classes; what
 * they do to layout is checked in a browser. The oracle, where one is needed,
 * is a second book driven the same way whose `className`s never change.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  Activity,
  createContext,
  createRef,
  forwardRef,
  StrictMode,
  useContext,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { act, cleanup, render } from '@testing-library/react';
import type { PageFlip } from '@gullabs/flipbook-core';
import { HTMLFlipBook } from '@gullabs/react-flipbook';
import type { FlipBookHandle } from '@gullabs/react-flipbook';
import { ENGINE_LEAF_CLASSES } from '../../core/src/Page/Page';
import { LEAF_CLASSES } from '../src/leafClasses';

const PORTRAIT = 300;
const LANDSCAPE = 900;
let blockWidth = PORTRAIT;

const realWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')!;
const realHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;

/** Animation frames wait here until `frames()`, so a turn can be stopped midway. */
let queued: FrameRequestCallback[] = [];
let clock = 0;

beforeEach(() => {
  blockWidth = PORTRAIT;
  queued = [];
  clock = 0;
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
    queued = [];
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', realWidth);
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', realHeight);
});

/** Lets mutation observers run, as the end of any browser task does. */
const settle = () => act(async () => {});

async function frames(ticks = 200): Promise<void> {
  for (let i = 0; i < ticks && queued.length > 0; i += 1) {
    const batch = queued.splice(0);
    clock += 20;
    act(() => {
      for (const cb of batch) cb(clock);
    });
    await settle();
  }
}

const base = { width: 200, height: 300, flippingTime: 0, usePortrait: true } as const;
const newRef = () => createRef<FlipBookHandle>();
const engineOf = (ref: { current: FlipBookHandle | null }) => ref.current!.pageFlip()!;
const leafOf = (ref: { current: FlipBookHandle | null }, index: number) =>
  engineOf(ref).getPageElement(index)!;

const engineClasses = (leaf: Element): string[] =>
  LEAF_CLASSES.filter((name) => leaf.classList.contains(name));
const ownClasses = (leaf: Element): string[] =>
  [...leaf.classList].filter((name) => !LEAF_CLASSES.includes(name));
const allEngineClasses = (ref: { current: FlipBookHandle | null }): string[] =>
  Array.from({ length: engineOf(ref).getPageCount() }, (_, i) =>
    engineClasses(leafOf(ref, i)).join(' '),
  );

const hosts = (count: number, active: number | null): ReactElement[] =>
  Array.from({ length: count }, (_, i) => (
    <div key={i} className={i === active ? 'page active' : 'page'}>
      {i}
    </div>
  ));

/** A page that re-renders by itself; the book does not render with it. */
const setters = new Map<string, (name: string | undefined) => void>();
const SelfPage = forwardRef<HTMLDivElement, { id: string }>(function SelfPage({ id }, ref) {
  const [name, setName] = useState<string | undefined>('page');
  setters.set(id, setName);
  return (
    <div ref={ref} className={name}>
      {id}
    </div>
  );
});
const selfPages = (count: number): ReactElement[] =>
  Array.from({ length: count }, (_, i) => <SelfPage key={i} id={String(i)} />);
const rename = (index: number, name: string | undefined) => setters.get(String(index))!(name);

/** Pages that learn which of them is active from context. */
const ActivePage = createContext(0);
const ContextPage = forwardRef<HTMLDivElement, { index: number }>(function ContextPage(
  { index },
  ref,
) {
  const active = useContext(ActivePage) === index;
  return (
    <div ref={ref} className={active ? 'page active' : 'page'}>
      {index}
    </div>
  );
});
const activePages = (count: number): ReactElement[] =>
  Array.from({ length: count }, (_, i) => <ContextPage key={i} index={i} />);

test('a repaired page returned to its owner is left alone on later turns', async () => {
  const ref = newRef();
  const view = render(
    <HTMLFlipBook {...base} ref={ref}>
      {selfPages(4)}
    </HTMLFlipBook>,
  );
  await frames();
  const first = leafOf(ref, 0);
  act(() => rename(0, 'renamed'));
  await settle();
  expect(first.classList.contains('--shown')).toBe(true);
  view.rerender(
    <HTMLFlipBook {...base} ref={ref}>
      {selfPages(4).slice(1)}
    </HTMLFlipBook>,
  );
  expect(first.isConnected).toBe(false);
  first.className = 'other --shown';
  act(() => void ref.current!.turnToPage(1));
  await frames();
  expect(first.className).toBe('other --shown');
});

test("the binding's list of engine classes is the engine's", () => {
  expect([...LEAF_CLASSES]).toEqual([...ENGINE_LEAF_CLASSES]);
});

describe('a className that changes at rest', () => {
  test('on host pages: every leaf keeps the engine classes and takes the new one', async () => {
    const ref = newRef();
    const ui = (active: number) => (
      <HTMLFlipBook {...base} ref={ref}>
        {hosts(4, active)}
      </HTMLFlipBook>
    );
    const view = render(ui(0));
    await frames();
    const before = allEngineClasses(ref);
    expect(before[0]).toContain('--shown');
    expect(before[1]).toBe('stf__item --soft');

    view.rerender(ui(1));
    await settle();

    expect(allEngineClasses(ref)).toEqual(before);
    expect(ownClasses(leafOf(ref, 0))).toEqual(['page']);
    expect(ownClasses(leafOf(ref, 1))).toEqual(['page', 'active']);
  });

  test('on a page component that re-renders by itself, to a name and to none', async () => {
    const ref = newRef();
    render(
      <HTMLFlipBook {...base} ref={ref}>
        {selfPages(4)}
      </HTMLFlipBook>,
    );
    await frames();
    const before = allEngineClasses(ref);

    act(() => {
      rename(0, 'page active');
      rename(2, undefined);
    });
    await settle();

    expect(allEngineClasses(ref)).toEqual(before);
    expect(ownClasses(leafOf(ref, 0))).toEqual(['page', 'active']);
    expect(ownClasses(leafOf(ref, 2))).toEqual([]);
  });

  test('a second change before the first is repaired', async () => {
    const ref = newRef();
    render(
      <HTMLFlipBook {...base} ref={ref}>
        {selfPages(4)}
      </HTMLFlipBook>,
    );
    await frames();
    const leaf = leafOf(ref, 0);
    const before = engineClasses(leaf);

    act(() => rename(0, 'one'));
    act(() => rename(0, 'two'));
    await settle();

    expect(engineClasses(leaf)).toEqual(before);
    expect(ownClasses(leaf)).toEqual(['two']);
  });

  test('rebuilds nothing, reports nothing and settles after one repair', async () => {
    const ref = newRef();
    const spies = {
      onPagesChanged: vi.fn(),
      onPageChange: vi.fn(),
      onChangeState: vi.fn(),
      onLoaded: vi.fn(),
      onTurnRejected: vi.fn(),
    };
    render(
      <HTMLFlipBook {...base} {...spies} ref={ref}>
        {selfPages(4)}
      </HTMLFlipBook>,
    );
    await frames();
    for (const spy of Object.values(spies)) spy.mockClear();
    const leaf = leafOf(ref, 0);
    const writes = new MutationObserver(() => {});
    writes.observe(leaf, { attributeFilter: ['class'] });

    act(() => rename(0, 'page active'));
    await settle();
    const afterRepair = writes.takeRecords().length;
    for (let i = 0; i < 5; i += 1) await settle();

    expect(engineClasses(leaf)).toContain('--shown');
    expect(leafOf(ref, 0)).toBe(leaf);
    expect({ later: writes.takeRecords().length, afterRepair }).toEqual({
      later: 0,
      afterRepair: 0,
    });
    for (const [name, spy] of Object.entries(spies)) expect(spy, name).not.toHaveBeenCalled();
    writes.disconnect();
  });
});

describe('the engine moves on before the repair', () => {
  test('a leaf that changed side does not get its old side back', async () => {
    const ref = newRef();
    render(
      <HTMLFlipBook {...base} ref={ref}>
        {selfPages(6)}
      </HTMLFlipBook>,
    );
    await frames();
    const engine = engineOf(ref);
    act(() => engine.turnToPage(2));
    await frames();
    act(() => engine.turnToPage(0));
    await frames();
    blockWidth = LANDSCAPE;
    act(() => engine.update());
    await frames();
    const leaf = leafOf(ref, 2);
    expect(engineClasses(leaf)).toContain('--right');

    act(() => rename(2, 'page active'));
    act(() => engine.turnToPage(2));
    await settle();

    expect(engineClasses(leaf)).toContain('--left');
    expect(engineClasses(leaf)).not.toContain('--right');
    await frames();
    expect(engineClasses(leaf)).toEqual(['stf__item', '--soft', '--left', '--simple', '--shown']);
  });

  test('a leaf that left the screen is not shown again', async () => {
    const ref = newRef();
    render(
      <HTMLFlipBook {...base} ref={ref}>
        {selfPages(4)}
      </HTMLFlipBook>,
    );
    await frames();
    const engine = engineOf(ref);

    // Mid-turn, leaf 1 is the page underneath: shown, and not the current page.
    act(() => void engine.updateSettings({ flippingTime: 400 }));
    act(() => void engine.flipNext());
    await frames(5);
    expect(engine.isAnimating()).toBe(true);
    expect(engineClasses(leafOf(ref, 1))).toContain('--shown');

    // Cancelling sweeps `--shown` at once, and finds none on the rewritten leaf.
    act(() => rename(1, 'page active'));
    act(() => void engine.cancelTurn());
    await frames();
    await settle();

    expect(engine.getVisiblePages()).toEqual([0]);
    expect(engineClasses(leafOf(ref, 1))).not.toContain('--shown');
    expect(engineClasses(leafOf(ref, 1))).toContain('stf__item');
    expect(engineClasses(leafOf(ref, 0))).toContain('--shown');
  });

  test.each([0, 400])(
    '`page` and the classes derived from it change in one commit (flippingTime %i)',
    async (flippingTime) => {
      const [ref, plain] = [newRef(), newRef()];
      const ui = (page: number) => (
        <>
          <HTMLFlipBook {...base} flippingTime={flippingTime} ref={ref} page={page}>
            {hosts(6, page)}
          </HTMLFlipBook>
          <HTMLFlipBook {...base} flippingTime={flippingTime} ref={plain} page={page}>
            {hosts(6, null)}
          </HTMLFlipBook>
        </>
      );
      const view = render(ui(0));
      await frames();

      // The second change overtakes the first turn, which the engine then
      // commits and sweeps inside the binding's own effect.
      for (const [page, ticks] of [
        [1, 4],
        [3, 4],
        [2, 200],
        [5, 200],
      ] as const) {
        view.rerender(ui(page));
        await settle();
        await frames(ticks);
        expect(allEngineClasses(ref), `page ${page}`).toEqual(allEngineClasses(plain));
      }
      expect(ownClasses(leafOf(ref, 5))).toEqual(['page', 'active']);
    },
  );

  // One task abandons the turn in flight, which sweeps `--shown` off the leaf
  // underneath, and starts another. By the time an observer runs the book is
  // mid-turn again, and nothing would ever take a wrongly restored `--shown` off.
  test.each<[string, (book: FlipBookHandle) => void]>([
    [
      'cancelTurn() then flipPrev()',
      (book) => {
        book.cancelTurn();
        book.flipPrev();
      },
    ],
    [
      'cancelTurn() then flipToPage()',
      (book) => {
        book.cancelTurn();
        book.flipToPage(1);
      },
    ],
    [
      'the same through pageFlip()',
      (book) => {
        const engine = book.pageFlip()!;
        engine.cancelTurn();
        engine.flipPrev();
      },
    ],
  ])('one turn abandoned for another: %s', async (_name, run) => {
    const [ref, plain] = [newRef(), newRef()];
    render(
      <>
        <HTMLFlipBook {...base} flippingTime={400} initialPage={2} ref={plain}>
          {hosts(6, null)}
        </HTMLFlipBook>
        <HTMLFlipBook {...base} flippingTime={400} initialPage={2} ref={ref}>
          {selfPages(6)}
        </HTMLFlipBook>
      </>,
    );
    await frames();
    const both = (drive: (book: FlipBookHandle) => void) =>
      act(() => {
        drive(plain.current!);
        drive(ref.current!);
      });
    both((book) => book.flipNext());
    await frames(4);
    expect(engineClasses(leafOf(ref, 3))).toContain('--shown');

    act(() => rename(3, 'page active'));
    both(run);
    await settle();
    await frames(4);
    expect(engineOf(ref).isAnimating()).toBe(true);
    expect(allEngineClasses(ref)).toEqual(allEngineClasses(plain));

    await frames();
    expect(allEngineClasses(ref)).toEqual(allEngineClasses(plain));
  });

  // Through an engine fetched beforehand, so that nothing tells the binding of
  // the change before the engine acts on it.
  test.each<{ name: string; renamed: number; run: (engine: PageFlip) => void; at: number }>([
    {
      name: 'cancelled, then turned the other way',
      renamed: 3,
      run: (engine) => {
        engine.cancelTurn();
        engine.flipToPage(1);
      },
      at: 1,
    },
    {
      name: 'overtaken twice',
      renamed: 3,
      run: (engine) => {
        engine.flipToPage(5);
        engine.flipToPage(0);
      },
      at: 0,
    },
    {
      name: 'cancelled, then left before it was drawn again',
      renamed: 2,
      run: (engine) => {
        engine.cancelTurn();
        engine.turnToPage(4);
      },
      at: 4,
    },
  ])('a turn $name in the task that changes the class', async ({ renamed, run, at }) => {
    const [ref, plain] = [newRef(), newRef()];
    render(
      <>
        <HTMLFlipBook {...base} flippingTime={400} initialPage={2} ref={plain}>
          {hosts(6, null)}
        </HTMLFlipBook>
        <HTMLFlipBook {...base} flippingTime={400} initialPage={2} ref={ref}>
          {selfPages(6)}
        </HTMLFlipBook>
      </>,
    );
    await frames();
    const engines = [engineOf(plain), engineOf(ref)];
    act(() => {
      for (const engine of engines) engine.flipNext();
    });
    await frames(4);

    await act(async () => {
      flushSync(() => rename(renamed, 'page active'));
      for (const engine of engines) run(engine);
    });
    await frames(4);
    expect(allEngineClasses(ref)).toEqual(allEngineClasses(plain));

    await frames();
    expect(engineOf(ref).getVisiblePages()).toEqual([at]);
    expect(allEngineClasses(ref)).toEqual(allEngineClasses(plain));
  });

  // Compared as the state changes, before the engine draws again.
  test.each<{
    name: string;
    before: (engine: PageFlip) => void;
    renamed: number;
    then: (engine: PageFlip) => void;
  }>([
    {
      name: 'the leaf a cancelled turn goes back to',
      before: (engine) => engine.flipNext(),
      renamed: 2,
      then: (engine) => engine.cancelTurn(),
    },
    {
      name: 'the leaf under a corner that is picked up',
      before: (engine) => engine.userMove({ x: 240, y: 290 }, false),
      renamed: 3,
      then: (engine) => {
        engine.startUserTouch({ x: 240, y: 290 });
        engine.userMove({ x: 200, y: 280 }, false);
      },
    },
  ])('a changed class does not blink out: $name', async ({ before, renamed, then }) => {
    const [ref, plain] = [newRef(), newRef()];
    render(
      <>
        <HTMLFlipBook {...base} flippingTime={400} initialPage={2} ref={plain}>
          {hosts(6, null)}
        </HTMLFlipBook>
        <HTMLFlipBook {...base} flippingTime={400} initialPage={2} ref={ref}>
          {selfPages(6)}
        </HTMLFlipBook>
      </>,
    );
    await frames();
    const engines = [engineOf(plain), engineOf(ref)];
    act(() => engines.forEach(before));
    await frames(4);
    act(() => rename(renamed, 'page active'));
    await settle();
    expect(engineClasses(leafOf(ref, renamed))).toContain('--shown');

    const seen: string[][] = [];
    for (const [index, book] of [plain, ref].entries()) {
      engines[index]!.on('changeState', () => {
        if (book.current !== null) seen.push(allEngineClasses(book));
      });
    }
    act(() => engines.forEach(then));
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual(seen[0]);
    await frames();
    expect(allEngineClasses(ref)).toEqual(allEngineClasses(plain));
  });

  test('a rotation in the task that changes the class', async () => {
    blockWidth = LANDSCAPE;
    const [ref, plain] = [newRef(), newRef()];
    render(
      <>
        <HTMLFlipBook {...base} flippingTime={400} initialPage={2} ref={plain}>
          {hosts(6, null)}
        </HTMLFlipBook>
        <HTMLFlipBook {...base} flippingTime={400} initialPage={2} ref={ref}>
          {selfPages(6)}
        </HTMLFlipBook>
      </>,
    );
    await frames();
    const engines = [engineOf(plain), engineOf(ref)];
    act(() => {
      for (const engine of engines) engine.flipNext();
    });
    await frames(4);
    await act(async () => {
      flushSync(() => rename(3, 'page active'));
      blockWidth = PORTRAIT;
      for (const engine of engines) {
        engine.cancelTurn();
        engine.update();
      }
    });
    await frames();
    expect(engineOf(ref).getVisiblePages()).toEqual([2]);
    expect(allEngineClasses(ref)).toEqual(allEngineClasses(plain));
  });

  test('one turn abandoned for another by the commit that changes the class', async () => {
    const [ref, plain] = [newRef(), newRef()];
    // Stable children, so the pages, the size and `page` all change at once.
    const [pages, plainPages] = [activePages(6), hosts(6, null)];
    const ui = (page: number, width: number) => (
      <ActivePage.Provider value={page}>
        <HTMLFlipBook {...base} width={width} flippingTime={400} ref={ref} page={page}>
          {pages}
        </HTMLFlipBook>
        <HTMLFlipBook {...base} width={width} flippingTime={400} ref={plain} page={page}>
          {plainPages}
        </HTMLFlipBook>
      </ActivePage.Provider>
    );
    const view = render(ui(2, 200));
    await frames();
    view.rerender(ui(3, 200));
    await settle();
    await frames(4);
    expect(engineOf(ref).isAnimating()).toBe(true);

    view.rerender(ui(1, 180));
    await settle();
    await frames(4);
    expect(engineOf(ref).isAnimating()).toBe(true);
    expect(allEngineClasses(ref)).toEqual(allEngineClasses(plain));

    await frames();
    expect(allEngineClasses(ref)).toEqual(allEngineClasses(plain));
    expect(ownClasses(leafOf(ref, 1))).toEqual(['page', 'active']);
  });
});

test('a change in the middle of a turn neither stops it nor marks a leaf for good', async () => {
  const [ref, plain] = [newRef(), newRef()];
  render(
    <>
      <HTMLFlipBook {...base} flippingTime={400} ref={plain}>
        {hosts(6, null)}
      </HTMLFlipBook>
      <HTMLFlipBook {...base} flippingTime={400} ref={ref}>
        {selfPages(6)}
      </HTMLFlipBook>
    </>,
  );
  await frames();
  act(() => {
    plain.current!.flipNext();
    ref.current!.flipNext();
  });
  await frames(5);

  act(() => {
    for (let i = 0; i < 6; i += 1) rename(i, `page p${i}`);
  });
  await settle();
  expect(engineOf(ref).isAnimating()).toBe(true);
  expect(allEngineClasses(ref)).toEqual(allEngineClasses(plain));

  await frames();
  expect(engineOf(ref).getCurrentPageIndex()).toBe(1);
  expect(allEngineClasses(ref)).toEqual(allEngineClasses(plain));
  expect(ownClasses(leafOf(ref, 4))).toEqual(['page', 'p4']);
});

describe('which leaves are guarded', () => {
  test('one that arrived after the first load', async () => {
    const ref = newRef();
    const ui = (count: number) => (
      <HTMLFlipBook {...base} ref={ref}>
        {selfPages(count)}
      </HTMLFlipBook>
    );
    const view = render(ui(2));
    await frames();
    view.rerender(ui(4));
    await frames();

    act(() => rename(3, 'page active'));
    await settle();

    expect(engineClasses(leafOf(ref, 3))).toEqual(['stf__item', '--soft']);
  });

  test('not one whose child was removed', async () => {
    const ref = newRef();
    const ui = (count: number) => (
      <HTMLFlipBook {...base} ref={ref}>
        {hosts(count, 3)}
      </HTMLFlipBook>
    );
    const view = render(ui(4));
    await frames();
    const removed = leafOf(ref, 3);

    view.rerender(ui(3));
    await settle();
    removed.className = 'reused';
    await settle();
    expect(removed.className).toBe('reused');
  });

  test.each(['clear', 'destroy'] as const)(
    'none after the consumer calls `%s()` on the engine',
    async (method) => {
      const ref = newRef();
      render(
        <HTMLFlipBook {...base} ref={ref}>
          {selfPages(4)}
        </HTMLFlipBook>,
      );
      await frames();
      const engine = engineOf(ref);
      const nodes = [0, 1].map((i) => leafOf(ref, i));

      // One name changes just before the engine lets go, one after.
      act(() => rename(0, 'page before'));
      act(() => engine[method]());
      act(() => rename(1, 'page after'));
      await settle();

      expect(nodes.map((node) => node.className)).toEqual(['page before', 'page after']);
    },
  );

  test.each(['handle', 'unmount'] as const)('none after destroy by %s', async (how) => {
    const ref = newRef();
    const view = render(
      <HTMLFlipBook {...base} ref={ref}>
        {selfPages(4)}
      </HTMLFlipBook>,
    );
    await frames();
    const leaf = leafOf(ref, 0);

    act(() => rename(0, 'page active'));
    if (how === 'handle') act(() => ref.current!.destroy());
    else view.unmount();
    await settle();

    leaf.classList.add('reused');
    await settle();
    expect(leaf.className).toBe('page active reused');
  });

  test.each([
    ['a remount', false],
    ['a remount in StrictMode', true],
  ])('those of the new engine after %s', async (_name, strict) => {
    const ref = newRef();
    const pages = selfPages(4);
    const wrap = (node: ReactNode) => (strict ? <StrictMode>{node}</StrictMode> : <>{node}</>);
    const ui = (injectStyles: boolean) =>
      wrap(
        <HTMLFlipBook {...base} ref={ref} injectStyles={injectStyles}>
          {pages}
        </HTMLFlipBook>,
      );
    const view = render(ui(true));
    await frames();
    const first = engineOf(ref);
    view.rerender(ui(false));
    await frames();
    expect(engineOf(ref)).not.toBe(first);
    const before = allEngineClasses(ref);
    expect(before[0]).toContain('--shown');

    act(() => {
      rename(0, 'page active');
      rename(1, 'page next');
    });
    await settle();

    expect(allEngineClasses(ref)).toEqual(before);
  });

  test('those of a book hidden, renamed and shown again', async () => {
    const ref = newRef();
    const ui = (mode: 'visible' | 'hidden', active: number) => (
      <Activity mode={mode}>
        <HTMLFlipBook {...base} ref={ref}>
          {hosts(4, active)}
        </HTMLFlipBook>
      </Activity>
    );
    const view = render(ui('visible', 0));
    await frames();
    const before = allEngineClasses(ref);

    view.rerender(ui('hidden', 0));
    await settle();
    view.rerender(ui('hidden', 1));
    await settle();
    view.rerender(ui('visible', 1));
    await frames();
    expect(allEngineClasses(ref)).toEqual(before);

    view.rerender(ui('visible', 2));
    await settle();
    expect(allEngineClasses(ref)).toEqual(before);
    expect(ownClasses(leafOf(ref, 2))).toEqual(['page', 'active']);
  });
});

test.each<[string, (book: FlipBookHandle, show: (count: number | null) => void) => void]>([
  ['its child is removed', (_book, show) => show(3)],
  ['the handle destroys the book', (book) => book.destroy()],
  ['the engine is destroyed directly', (book) => book.pageFlip()!.destroy()],
  ['the book unmounts', (_book, show) => show(null)],
])('nothing observes a leaf once %s', async (_name, release) => {
  let calls = 0;
  const Real = MutationObserver;
  vi.stubGlobal(
    'MutationObserver',
    class extends Real {
      constructor(callback: MutationCallback) {
        super((records, observer) => {
          calls += 1;
          callback(records, observer);
        });
      }
    },
  );
  const ref = newRef();
  const ui = (count: number | null) =>
    count === null ? null : (
      <HTMLFlipBook {...base} ref={ref}>
        {hosts(count, 3)}
      </HTMLFlipBook>
    );
  const view = render(ui(4));
  await frames();
  const leaf = leafOf(ref, 3);
  leaf.classList.add('watched');
  await settle();
  expect(calls).toBeGreaterThan(0);

  act(() => release(ref.current!, (count) => view.rerender(ui(count))));
  await settle();
  calls = 0;
  leaf.classList.add('reused');
  await settle();

  expect(calls).toBe(0);
});

test('a class of the engine that the consumer also wrote stays theirs', async () => {
  const ref = newRef();
  render(
    <HTMLFlipBook {...base} ref={ref}>
      {selfPages(2)}
    </HTMLFlipBook>,
  );
  await frames();

  act(() => rename(1, 'page --hard'));
  await settle();

  expect(leafOf(ref, 1).className).toBe('page --hard stf__item --soft');
});

test('without MutationObserver the book still opens and turns', async () => {
  vi.stubGlobal('MutationObserver', undefined);
  const ref = newRef();
  const view = render(
    <HTMLFlipBook {...base} ref={ref}>
      {hosts(4, 0)}
    </HTMLFlipBook>,
  );
  act(() => void ref.current!.flipNext());
  expect(engineOf(ref).getCurrentPageIndex()).toBe(1);
  view.unmount();
});
