/**
 * What of the book can be reached, whatever is under way: a page that the ENGINE
 * shows is not `inert` in any render since, nor one that `onPageChange` turns back
 * to after it has rendered something, and when all is at rest every other page is.
 *
 * Looked at from the effects of every render, which is when a control can want the
 * focus, for each kind of turn, and what a consumer can do in answer to it. Outside `act`, which
 * would hold back what React renders in between.
 */
import {
  createElement,
  createRef,
  forwardRef,
  startTransition,
  StrictMode,
  use,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { HTMLFlipBook, type FlipBookHandle } from '@gullabs/react-flipbook';

const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined };
const actEnvironment = environment.IS_REACT_ACT_ENVIRONMENT;
const sizes = ['offsetWidth', 'offsetHeight'] as const;
const real = sizes.map((name) => Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)!);
const queued = new Map<number, FrameRequestCallback>();
let width = 300;
let frame = 0;
let clock = 0;
let mounted: Root | null = null;

beforeEach(() => {
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  width = 300;
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => width,
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 300 });
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
    queued.set((frame += 1), cb);
    return frame;
  });
  vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation((id) => {
    queued.delete(id);
  });
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  queued.clear();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  for (const [i, name] of sizes.entries()) {
    Object.defineProperty(HTMLElement.prototype, name, real[i]!);
  }
  environment.IS_REACT_ACT_ENVIRONMENT = actEnvironment;
});

async function settled(): Promise<void> {
  for (let quiet = 0; quiet < 10;) {
    await new Promise((resolve) => setTimeout(resolve));
    quiet = queued.size > 0 ? 0 : quiet + 1;
    clock += 40;
    const batch = [...queued.values()];
    queued.clear();
    for (const callback of batch) callback(clock);
  }
}

const kinds = {
  'turnToPage(1)': { flippingTime: 400, turn: (book: FlipBookHandle) => book.turnToPage(1) },
  'an instant flipNext()': { flippingTime: 0, turn: (book: FlipBookHandle) => book.flipNext() },
  'an animated flipNext()': { flippingTime: 400, turn: (book: FlipBookHandle) => book.flipNext() },
  'an animated flipToPage(3)': {
    flippingTime: 400,
    turn: (book: FlipBookHandle) => book.flipToPage(3),
  },
  'a rotation': {
    flippingTime: 400,
    turn: () => {
      width = 900;
      window.dispatchEvent(new Event('resize'));
    },
  },
  'a rotation during a turn': {
    flippingTime: 400,
    turn: (book: FlipBookHandle) => {
      book.flipToPage(3);
      width = 900;
      window.dispatchEvent(new Event('resize'));
    },
  },
};
const answers = [
  'nothing more',
  'renders at once',
  'turns back',
  'renders at once, then turns back',
  'suspends, and renders something else',
  'gives the page a new key',
  'keeps a lazy window of 1',
] as const;

describe.each(Object.keys(kinds) as Array<keyof typeof kinds>)('%s', (kind) => {
  describe.each(
    [false, true].flatMap((controlled) => [false, true].map((strict) => ({ controlled, strict }))),
  )('controlled: $controlled, StrictMode: $strict', ({ controlled, strict }) => {
    test.each(answers)('the consumer: %s', async (answer) => {
      const ref = createRef<FlipBookHandle>();
      const wrong: string[] = [];
      let looks = 0;
      const look = (when: string): void => {
        const engine = ref.current?.pageFlip();
        if (!engine || engine.isDestroyed()) return;
        looks += 1;
        for (const index of engine.getVisiblePages()) {
          if (engine.getPageElement(index)?.closest('[inert]')) wrong.push(`${index} at ${when}`);
        }
      };
      const suspends = answer === 'suspends, and renders something else';
      let resolve = () => {};
      const loading = new Promise<void>((done) => (resolve = done));
      // A jump that is suspended is opened by the next render of anything else, as
      // in 3.2.3, and the effects of the consumer in that one come before it.
      let pending = suspends;
      const lookInEffect = (when: string): void => {
        if (!pending) look(when);
      };
      let update = () => {};

      const Page = forwardRef<HTMLDivElement, { children?: ReactNode }>(({ children }, own) => {
        useEffect(() => lookInEffect('an effect on a page'));
        return <div ref={own}>{children}</div>;
      });
      const App = () => {
        const [at, setAt] = useState(0);
        const [ticks, setTicks] = useState(0);
        update = () => setTicks((n) => n + 1);
        useEffect(() => lookInEffect('an effect'));
        if (suspends && at !== 0) use(loading);
        return (
          <HTMLFlipBook
            width={300}
            height={300}
            usePortrait
            flippingTime={kinds[kind].flippingTime}
            ref={ref}
            {...(controlled ? { page: at } : {})}
            {...(answer === 'keeps a lazy window of 1' ? { lazyRadius: 1 } : {})}
            onPageChange={({ page }) => {
              const back = page !== 0 && answer.endsWith('turns back');
              if (answer.startsWith('renders at once')) {
                flushSync(() => (back ? setTicks((n) => n + 1) : setAt(page)));
                look('the render in onPageChange');
              }
              // Refused from inside a jump.
              if (back) ref.current!.turnToPage(0);
              if (answer.startsWith('renders at once')) look('the end of onPageChange');
              const follow = (): void => setAt(ref.current!.pageFlip()!.getCurrentPageIndex());
              // An animated turn lands outside the transition it was started in.
              if (suspends) startTransition(follow);
              else follow();
            }}
          >
            {[0, 1, 2, 3, 4, 5].map((n) => (
              <Page key={answer === 'gives the page a new key' && n === at ? `at ${n}` : n}>
                {n} {ticks}
              </Page>
            ))}
          </HTMLFlipBook>
        );
      };
      const mount = document.body.appendChild(document.createElement('div'));
      mounted = createRoot(mount);
      mounted.render(
        strict ? (
          <StrictMode>
            <App />
          </StrictMode>
        ) : (
          <App />
        ),
      );
      await settled();
      const engine = ref.current!.pageFlip()!;
      const atRest = (): void => {
        const visible = engine.getVisiblePages();
        const inert = [0, 1, 2, 3, 4, 5].filter((n) =>
          engine.getPageElement(n)!.hasAttribute('inert'),
        );
        expect(inert).toEqual([0, 1, 2, 3, 4, 5].filter((n) => !visible.includes(n)));
      };
      atRest();
      looks = 0;

      const turn = (): void => void kinds[kind].turn(ref.current!);
      if (suspends) startTransition(turn);
      else turn();
      await settled();
      if (suspends) {
        flushSync(update);
        await settled();
        atRest();
        pending = false;
        resolve();
        await settled();
      }
      look('rest');
      // A consumer that renders nothing more, or is suspended, looks at the end only.
      const rendersOn = !suspends && answer !== 'turns back' && !kind.startsWith('a rotation');
      expect(looks).toBeGreaterThan(rendersOn ? 2 : 0);
      expect(wrong).toEqual([]);
      atRest();
    });
  });
});

test('a page that turns the book back as it gets `inert` leaves the page shown reachable', async () => {
  const ref = createRef<FlipBookHandle>();
  let armed = false;
  class TurnsBack extends HTMLElement {
    static observedAttributes = ['inert'];
    attributeChangedCallback(_name: string, _old: string | null, now: string | null): void {
      if (!armed || now === null) return;
      armed = false;
      ref.current!.turnToPage(2);
    }
  }
  customElements.define('turns-back', TurnsBack);
  const events: number[] = [];
  mounted = createRoot(document.body.appendChild(document.createElement('div')));
  mounted.render(
    <HTMLFlipBook
      width={300}
      height={300}
      flippingTime={0}
      ref={ref}
      onPageChange={({ page }) => {
        events.push(page);
        // What the book renders for this turn back is not to repair it.
        if (page === 2) seen = () => reachable();
      }}
    >
      {createElement('turns-back', { key: 0 }, 0)}
      <div key="1">1</div>
      <div key="2">2</div>
    </HTMLFlipBook>,
  );
  let seen = (): boolean => false;
  const reachable = () => !ref.current!.pageFlip()!.getPageElement(2)!.hasAttribute('inert');
  await settled();
  const inerted: boolean[] = [];
  const observer = new MutationObserver(() => {
    if (events.includes(2)) inerted.push(!seen());
  });
  observer.observe(ref.current!.pageFlip()!.getPageElement(2)!, { attributeFilter: ['inert'] });
  armed = true;
  ref.current!.turnToPage(1);
  await settled();
  observer.disconnect();
  expect(events).toEqual([1, 2]);
  expect(inerted.length).toBeGreaterThan(0);
  expect(inerted).not.toContain(true);
});

/** The pages in the engine's order. */
const inertIn = (book: FlipBookHandle): string[] => {
  const engine = book.pageFlip()!;
  return Array.from({ length: engine.getPageCount() }, (_, index) => {
    const page = engine.getPageElement(index)!;
    return `${page.textContent}${page.hasAttribute('inert') ? ' inert' : ''}`;
  });
};

test.each([false, true])(
  'pages that the consumer gives the engine in another order are as they show (rendered again: %s)',
  async (again) => {
    const ref = createRef<FlipBookHandle>();
    const render = () => {
      mounted!.render(
        <HTMLFlipBook width={300} height={300} ref={ref}>
          {[0, 1, 2].map((n) => (
            <div key={n}>{n}</div>
          ))}
        </HTMLFlipBook>,
      );
    };
    mounted = createRoot(document.body.appendChild(document.createElement('div')));
    render();
    await settled();
    const engine = ref.current!.pageFlip()!;
    engine.updateFromHtml([1, 0, 2].map((n) => engine.getPageElement(n)!));
    await settled();
    if (again) {
      render();
      await settled();
    }
    expect(engine.getVisiblePages()).toEqual([0]);
    expect(inertIn(ref.current!)).toEqual(['1', '0 inert', '2 inert']);
    // Returning to React's order is also a change from the engine's last load.
    engine.updateFromHtml([1, 0, 2].map((n) => engine.getPageElement(n)!));
    await settled();
    expect(inertIn(ref.current!)).toEqual(['0', '1 inert', '2 inert']);
  },
);

test.each([false, true])(
  'a page that comes into view as one before it goes is reachable (by the engine: %s)',
  async (direct) => {
    const ref = createRef<FlipBookHandle>();
    const render = (keys: readonly number[]) => {
      mounted!.render(
        <HTMLFlipBook width={300} height={300} initialPage={1} ref={ref}>
          {keys.map((n) => (
            <div key={n}>{n}</div>
          ))}
        </HTMLFlipBook>,
      );
    };
    mounted = createRoot(document.body.appendChild(document.createElement('div')));
    render([0, 1, 2, 3]);
    await settled();
    if (direct) {
      const engine = ref.current!.pageFlip()!;
      engine.updateFromHtml([1, 2, 3].map((n) => engine.getPageElement(n)!));
    } else {
      render([1, 2, 3]);
    }
    await settled();
    expect(inertIn(ref.current!)).toEqual(['1 inert', '2', '3 inert']);
  },
);

test('a page that the consumer loads into the engine keeps its own `inert`', async () => {
  const ref = createRef<FlipBookHandle>();
  mounted = createRoot(document.body.appendChild(document.createElement('div')));
  mounted.render(
    <HTMLFlipBook width={300} height={300} ref={ref}>
      <div>0</div>
    </HTMLFlipBook>,
  );
  await settled();
  const own = document.createElement('div');
  own.setAttribute('inert', '');
  const engine = ref.current!.pageFlip()!;
  engine.updateFromHtml([own]);
  await settled();
  expect(engine.getPageElement(0)).toBe(own);
  expect(own.hasAttribute('inert')).toBe(true);
});

const redirects = Object.entries({
  'turnToPage(1)': kinds['turnToPage(1)'],
  'an instant flipNext()': kinds['an instant flipNext()'],
  'an animated flipNext()': kinds['an animated flipNext()'],
}).flatMap(([name, kind]) =>
  [false, true].flatMap((controlled) => [1, 10].map((cap) => ({ name, kind, controlled, cap }))),
);
let onReachable = (): void => {};
class Redirects extends HTMLElement {
  static observedAttributes = ['inert'];
  attributeChangedCallback(_name: string, old: string | null, now: string | null): void {
    if (old !== null && now === null) onReachable();
  }
}
customElements.define('redirects-once-reachable', Redirects);

test('two turns back to the same spread do not activate a third page', async () => {
  const ref = createRef<FlipBookHandle>();
  const events: number[] = [];
  mounted = createRoot(document.body.appendChild(document.createElement('div')));
  mounted.render(
    <HTMLFlipBook width={300} height={300} ref={ref} onPageChange={({ page }) => events.push(page)}>
      <div>0</div>
      <div>1</div>
      {createElement('redirects-once-reachable', { key: 2 }, 2)}
    </HTMLFlipBook>,
  );
  await settled();
  const roundTrip = () => {
    ref.current!.turnToPage(1);
    ref.current!.turnToPage(0);
  };
  onReachable = () => {
    if (events.length < 12) roundTrip();
  };
  try {
    roundTrip();
    await settled();
    expect(events).toEqual([1, 0]);
    expect(inertIn(ref.current!)).toEqual(['0', '1 inert', '2 inert']);
  } finally {
    onReachable = () => {};
  }
});

test('a turn that renders new children never reopens the departing page', async () => {
  const ref = createRef<FlipBookHandle>();
  const events: number[] = [];
  function App() {
    const [at, setAt] = useState(0);
    return (
      <HTMLFlipBook
        width={300}
        height={300}
        ref={ref}
        page={at}
        onPageChange={({ page }) => {
          events.push(page);
          setAt(page);
        }}
      >
        {createElement('redirects-once-reachable', { key: 0 }, 0)}
        <div>1</div>
        <div>2</div>
      </HTMLFlipBook>
    );
  }
  mounted = createRoot(document.body.appendChild(document.createElement('div')));
  mounted.render(<App />);
  await settled();
  onReachable = () => {
    if (events.length === 1) ref.current!.turnToPage(2);
  };
  try {
    ref.current!.turnToPage(1);
    await settled();
    expect(events).toEqual([1]);
    expect(inertIn(ref.current!)).toEqual(['0 inert', '1', '2 inert']);
  } finally {
    onReachable = () => {};
  }
});

test('refreshing the same pages as a page becomes reachable does not repeat the refresh', async () => {
  const ref = createRef<FlipBookHandle>();
  const changes: number[] = [];
  mounted = createRoot(document.body.appendChild(document.createElement('div')));
  mounted.render(
    <HTMLFlipBook
      width={300}
      height={300}
      ref={ref}
      onPagesChanged={({ page }) => changes.push(page)}
    >
      <div>0</div>
      {createElement('redirects-once-reachable', { key: 1 }, 1)}
      <div>2</div>
    </HTMLFlipBook>,
  );
  await settled();
  const engine = ref.current!.pageFlip()!;
  const pages = [0, 1, 2].map((n) => engine.getPageElement(n)!);
  changes.length = 0;
  onReachable = () => {
    if (changes.length < 10) engine.updateFromHtml(pages);
  };
  try {
    ref.current!.turnToPage(2);
    await settled();
    expect(changes).toEqual([2]);
    expect(inertIn(ref.current!)).toEqual(['0 inert', '1 inert', '2']);
  } finally {
    onReachable = () => {};
  }
});

test('destroy during a suspended transition uses the last committed style and callback', async () => {
  const ref = createRef<FlipBookHandle>();
  const changes: number[] = [];
  const never = new Promise<void>(() => {});
  let attempted = false;
  function Pending() {
    attempted = true;
    use(never);
    return null;
  }
  const ui = (size: number) => (
    <>
      <HTMLFlipBook
        width={300}
        height={300}
        ref={ref}
        autoSize={false}
        style={{ width: size }}
        onPagesChanged={() => changes.push(size)}
      >
        <div>0</div>
      </HTMLFlipBook>
      {size === 600 && <Pending />}
    </>
  );
  const mount = document.body.appendChild(document.createElement('div'));
  mounted = createRoot(mount);
  mounted.render(ui(400));
  await settled();
  mounted.render(ui(500));
  await settled();
  changes.length = 0;
  startTransition(() => mounted!.render(ui(600)));
  await settled();
  expect(attempted).toBe(true);
  const root = mount.firstElementChild as HTMLElement;
  expect(root.style.width).toBe('500px');
  ref.current!.destroy();
  expect({ width: root.style.width, changes }).toEqual({ width: '500px', changes: [500] });
});

test.each(redirects)(
  'a page that turns on as it becomes reachable does so after the turn to it, by $name (controlled: $controlled, up to $cap times)',
  async ({ kind, controlled, cap }) => {
    const ref = createRef<FlipBookHandle>();
    const events: number[] = [];
    const App = () => {
      const [at, setAt] = useState(0);
      return (
        <HTMLFlipBook
          width={300}
          height={300}
          flippingTime={kind.flippingTime}
          ref={ref}
          {...(controlled ? { page: at } : {})}
          onPageChange={({ page }) => {
            events.push(page);
            setAt(page);
          }}
        >
          <div>0</div>
          {createElement('redirects-once-reachable', { key: 1 }, 1)}
          <div>2</div>
        </HTMLFlipBook>
      );
    };
    mounted = createRoot(document.body.appendChild(document.createElement('div')));
    mounted.render(<App />);
    await settled();
    let calls = 0;
    onReachable = () => {
      if (calls === cap || ref.current!.pageFlip()!.getCurrentPageIndex() !== 1) return;
      calls += 1;
      ref.current!.turnToPage(2);
    };
    kind.turn(ref.current!);
    await settled();
    onReachable = () => {};
    expect(events).toEqual([1, 2]);
    expect(calls).toBe(1);
    expect(inertIn(ref.current!)).toEqual(['0 inert', '1 inert', '2']);
  },
);

test('a turn made and rendered inside `onPageChange` leaves the pages as they show', async () => {
  const ref = createRef<FlipBookHandle>();
  const events: number[] = [];
  mounted = createRoot(document.body.appendChild(document.createElement('div')));
  mounted.render(
    <HTMLFlipBook
      width={300}
      height={300}
      flippingTime={400}
      ref={ref}
      onPageChange={({ page }) => {
        events.push(page);
        if (page === 1) flushSync(() => void ref.current!.turnToPage(2));
      }}
    >
      {[0, 1, 2].map((n) => (
        <div key={n}>{n}</div>
      ))}
    </HTMLFlipBook>,
  );
  await settled();
  ref.current!.flipNext();
  await settled();
  expect(events).toEqual([1, 2]);
  expect(inertIn(ref.current!)).toEqual(['0 inert', '1 inert', '2']);
});

test('an `onPageChange` that throws does not leave the pages of later turns reachable', async () => {
  const ref = createRef<FlipBookHandle>();
  const never = new Promise<void>(() => {});
  const thrown = new Error('own handler');
  let update = () => {};
  const App = () => {
    const [at, setAt] = useState(0);
    const [ticks, setTicks] = useState(0);
    update = () => setTicks((n) => n + 1);
    if (at === 2) use(never);
    return (
      <HTMLFlipBook
        width={300}
        height={300}
        flippingTime={0}
        ref={ref}
        onPageChange={({ page }) => {
          if (page === 1) throw thrown;
          setAt(page);
        }}
      >
        {[0, 1, 2].map((n) => (
          <div key={n} title={String(ticks)}>
            {n}
          </div>
        ))}
      </HTMLFlipBook>
    );
  };
  mounted = createRoot(document.body.appendChild(document.createElement('div')));
  mounted.render(<App />);
  await settled();
  expect(() => ref.current!.turnToPage(1)).toThrow(thrown);
  await settled();
  expect(inertIn(ref.current!)).toEqual(['0 inert', '1', '2 inert']);
  startTransition(() => void ref.current!.turnToPage(2));
  await settled();
  flushSync(update);
  await settled();
  expect(inertIn(ref.current!)).toEqual(['0 inert', '1 inert', '2']);
});
