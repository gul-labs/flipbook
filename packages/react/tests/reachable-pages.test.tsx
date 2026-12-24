/**
 * What of the book can be reached, whatever is under way: a page that the ENGINE
 * shows is never `inert` once the engine has said that it shows it, and when all
 * is at rest every other page is.
 *
 * Looked at from every event of the engine and every commit of React, for each
 * kind of turn, and what a consumer can do in answer to it. Outside `act`, which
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
  useLayoutEffect,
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
const EVENTS = [
  'flip',
  'changeState',
  'changeOrientation',
  'pagesChanged',
  'turnProgress',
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
      let update = () => {};

      const Page = forwardRef<HTMLDivElement, { children?: ReactNode }>(({ children }, own) => {
        useLayoutEffect(() => look('a layout effect on a page'));
        useEffect(() => look('an effect on a page'));
        return <div ref={own}>{children}</div>;
      });
      const App = () => {
        const [at, setAt] = useState(0);
        const [ticks, setTicks] = useState(0);
        update = () => setTicks((n) => n + 1);
        useLayoutEffect(() => look('a layout effect'));
        useEffect(() => look('an effect'));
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
              look('onPageChange');
              const back = page !== 0 && answer.endsWith('turns back');
              if (answer.startsWith('renders at once')) {
                flushSync(() => (back ? setTicks((n) => n + 1) : setAt(page)));
                look('the render in onPageChange');
              }
              // Refused from inside a jump.
              if (back) ref.current!.turnToPage(0);
              look('the end of onPageChange');
              const follow = (): void => setAt(ref.current!.pageFlip()!.getCurrentPageIndex());
              // An animated turn lands outside the transition it was started in.
              if (suspends) startTransition(follow);
              else follow();
            }}
            onChangeState={() => look('onChangeState')}
            onChangeOrientation={() => look('onChangeOrientation')}
            onPagesChanged={() => look('onPagesChanged')}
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
      for (const name of EVENTS) engine.on(name, () => look(name));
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
      look('the end of the call');
      await settled();
      if (suspends) {
        flushSync(update);
        look('something else rendered');
        await settled();
        atRest();
        resolve();
        await settled();
      }
      expect(looks).toBeGreaterThan(2);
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

test.each([false, true])(
  'a page that comes into view as one before it goes is reachable in `onPagesChanged` (by the engine: %s)',
  async (direct) => {
    const ref = createRef<FlipBookHandle>();
    const seen: Array<[text: string | null, inert: boolean]> = [];
    const render = (keys: readonly number[]) => {
      mounted!.render(
        <HTMLFlipBook
          width={300}
          height={300}
          initialPage={1}
          ref={ref}
          onPagesChanged={({ page }) => {
            const shown = ref.current!.pageFlip()!.getPageElement(page)!;
            seen.push([shown.textContent, shown.hasAttribute('inert')]);
          }}
        >
          {keys.map((n) => (
            <div key={n}>{n}</div>
          ))}
        </HTMLFlipBook>,
      );
    };
    mounted = createRoot(document.body.appendChild(document.createElement('div')));
    render([0, 1, 2, 3]);
    await settled();
    seen.length = 0;
    if (direct) {
      const engine = ref.current!.pageFlip()!;
      engine.updateFromHtml([1, 2, 3].map((n) => engine.getPageElement(n)!));
    } else {
      render([1, 2, 3]);
      await settled();
    }
    expect(seen).toEqual([['2', false]]);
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
  expect(engine.getPageElement(0)).toBe(own);
  expect(own.hasAttribute('inert')).toBe(true);
});
