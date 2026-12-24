/**
 * Where the focus goes when the page that has it turns away: the rule at
 * `rescue` in `HTMLFlipBook.tsx`, as a table. The book takes the focus at the
 * end of the task, if the page is still away and nobody else has it.
 *
 * Outside `act`, which would hold back what React renders in between.
 */
import { createRef, StrictMode, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { HTMLFlipBook, type FlipBookHandle } from '@gullabs/react-flipbook';
import { focusOwner } from '../src/focusOwner';

const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined };
const actEnvironment = environment.IS_REACT_ACT_ENVIRONMENT;
const sizes = ['offsetWidth', 'offsetHeight'] as const;
const real = sizes.map((name) => Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)!);
/** By id: two books must not cancel each other's frames. */
const queued = new Map<number, FrameRequestCallback>();
let frame = 0;
let clock = 0;
let roots: Root[] = [];

beforeEach(() => {
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  // One page wide.
  for (const [i, value] of [300, 300].entries()) {
    Object.defineProperty(HTMLElement.prototype, sizes[i]!, { configurable: true, value });
  }
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
    queued.set((frame += 1), cb);
    return frame;
  });
  vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation((id) => {
    queued.delete(id);
  });
});
afterEach(() => {
  for (const root of roots) root.unmount();
  roots = [];
  queued.clear();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  for (const [i, name] of sizes.entries()) {
    Object.defineProperty(HTMLElement.prototype, name, real[i]!);
  }
  environment.IS_REACT_ACT_ENVIRONMENT = actEnvironment;
});

/** Until the book rests and React has nothing left to render. */
async function settled(): Promise<void> {
  for (let quiet = 0; quiet < 3;) {
    await new Promise((resolve) => setTimeout(resolve));
    quiet = queued.size > 0 ? 0 : quiet + 1;
    clock += 40;
    const batch = [...queued.values()];
    queued.clear();
    for (const callback of batch) callback(clock);
  }
}

/** Where the book is, and an element outside its tree to give the focus to. */
const scopes = {
  document: () => ({ host: document.body, elsewhere: button() }),
  'shadow root': () => ({ host: shadowIn(document.body), elsewhere: button() }),
  'nested shadow root': () => ({ host: shadowIn(shadowIn(document.body)), elsewhere: button() }),
  iframe: () => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    return { host: frame.contentDocument!.body, elsewhere: button() };
  },
  'document with a second book': () => {
    const mount = document.body.appendChild(document.createElement('div'));
    const root = createRoot(mount);
    roots.push(root);
    flushSync(() => {
      root.render(
        <HTMLFlipBook width={300} height={300}>
          <div>
            <button type="button">other</button>
          </div>
        </HTMLFlipBook>,
      );
    });
    return { host: document.body, elsewhere: null };
  },
};
const button = () => document.body.appendChild(document.createElement('button'));
const shadowIn = (parent: ParentNode): ShadowRoot =>
  parent.appendChild(document.createElement('div')).attachShadow({ mode: 'closed' });

/** The element that has the focus, through every tree. */
const focusedInAll = (trees: ReadonlyArray<Document | ShadowRoot>): Element | null => {
  let active = document.activeElement;
  for (const tree of trees) {
    const outer = tree.nodeType === 9 ? (tree as Document).defaultView!.frameElement : null;
    const host = outer ?? (tree as ShadowRoot).host;
    if (active === host) active = tree.activeElement;
  }
  return active;
};

type Event = number | boolean | 'blur';
const lastPage = (events: readonly Event[]): number | undefined => {
  const pages = events.filter((event): event is number => typeof event === 'number');
  return pages[pages.length - 1];
};
interface Case {
  /** In `onPageChange` for the page the turn went to. */
  onTurn?: (now: {
    book: FlipBookHandle;
    /** React renders at once, as a store or a router can have it. */
    render: () => void;
    removeInput: () => void;
    elsewhere: HTMLElement;
  }) => void;
  /** In the first `blur` of the input. */
  onBlur?: (book: FlipBookHandle, elsewhere: HTMLElement) => boolean;
  events: Event[];
  focus: 'book' | 'input' | 'elsewhere';
}
const cases: Record<string, Case> = {
  nothing: { events: [1, 'blur'], focus: 'book' },
  'renders at once': { onTurn: ({ render }) => render(), events: [1, 'blur'], focus: 'book' },
  'turns back': {
    onTurn: ({ book }) => void book.turnToPage(0),
    events: [1, 0],
    focus: 'input',
  },
  'renders at once, then turns back': {
    onTurn: ({ book, render }) => {
      render();
      book.turnToPage(0);
    },
    events: [1, 0],
    focus: 'input',
  },
  'turns on as the input loses the focus': {
    onBlur: (book) => book.turnToPage(3),
    events: [1, 'blur', 3, true],
    focus: 'book',
  },
  'renders at once, and turns on as the input loses the focus': {
    onTurn: ({ render }) => render(),
    onBlur: (book) => book.turnToPage(3),
    events: [1, 'blur', 3, true],
    focus: 'book',
  },
  'turns back as the input loses the focus': {
    onBlur: (book) => book.turnToPage(0),
    events: [1, 'blur', 0, true],
    focus: 'input',
  },
  'turns back as the input loses the focus, and then focuses something else': {
    onBlur: (book, elsewhere) => {
      // After the book has taken the focus, and before it gives it back.
      queueMicrotask(() => elsewhere.focus());
      return book.turnToPage(0);
    },
    events: [1, 'blur', 0, true],
    focus: 'elsewhere',
  },
  'focuses something else': {
    onTurn: ({ elsewhere }) => elsewhere.focus(),
    events: [1, 'blur'],
    focus: 'elsewhere',
  },
  'removes the input': { onTurn: ({ removeInput }) => removeInput(), events: [1], focus: 'book' },
  'removes the input and focuses something else': {
    onTurn: ({ removeInput, elsewhere }) => {
      removeInput();
      elsewhere.focus();
    },
    events: [1],
    focus: 'elsewhere',
  },
  'destroys the book': {
    onTurn: ({ book }) => book.destroy(),
    events: [1],
    focus: 'book',
  },
};
const turns = {
  'turnToPage(1)': { flippingTime: 400, turn: (book: FlipBookHandle) => book.turnToPage(1) },
  'an animated flipNext()': { flippingTime: 400, turn: (book: FlipBookHandle) => book.flipNext() },
  'an instant flipNext()': { flippingTime: 0, turn: (book: FlipBookHandle) => book.flipNext() },
};

describe.each(Object.keys(scopes) as Array<keyof typeof scopes>)('in a(n) %s', (scope) => {
  describe.each(Object.keys(turns) as Array<keyof typeof turns>)('after %s', (turn) => {
    describe.each([
      { controlled: false, strict: false },
      { controlled: false, strict: true },
      { controlled: true, strict: false },
      { controlled: true, strict: true },
    ])('controlled: $controlled, StrictMode: $strict', ({ controlled, strict }) => {
      test.each(Object.entries(cases))('the consumer: %s', async (name, given) => {
        // The engine refuses a turn from inside an instant jump, so there is no way
        // back from this one, and it goes like any other.
        const refused = turn === 'turnToPage(1)' && name.endsWith('turns back');
        const expected: Case = refused ? { ...given, events: [1, 'blur'], focus: 'book' } : given;
        const { host, elsewhere: outside } = scopes[scope]();
        const elsewhere = outside ?? document.querySelector('button')!;
        const mount = host.ownerDocument.createElement('div');
        host.append(mount);
        const ref = createRef<FlipBookHandle>();
        const events: Event[] = [];
        let removeInput = (): void => {};
        /** The `page` prop, in the same render: a controlled book goes back otherwise. */
        let follow = (): void => {};
        let inertInTurn = false;
        let removing = false;
        let blurs = 0;

        const Input = () => {
          const [shown, setShown] = useState(true);
          removeInput = () => {
            removing = true;
            flushSync(() => {
              setShown(false);
              follow();
            });
          };
          const onBlur = () => {
            // A browser and jsdom differ on whether a removed element has one.
            if (removing || (blurs += 1) > 1) return;
            events.push('blur');
            if (expected.onBlur) events.push(expected.onBlur(ref.current!, elsewhere));
          };
          return shown ? <input onBlur={onBlur} /> : null;
        };
        const App = () => {
          const [page, setPage] = useState(0);
          follow = () => setPage(lastPage(events)!);
          return (
            <HTMLFlipBook
              width={300}
              height={300}
              flippingTime={turns[turn].flippingTime}
              ref={ref}
              {...(controlled ? { page } : {})}
              onPageChange={(now) => {
                events.push(now.page);
                let rendered = false;
                if (now.page === 1) {
                  expected.onTurn?.({
                    book: ref.current!,
                    render: () => {
                      rendered = true;
                      flushSync(() => setPage(now.page));
                      // `inert` would take the focus before the turn is decided.
                      inertInTurn = mount.querySelector('input')!.closest('[inert]') !== null;
                    },
                    removeInput,
                    elsewhere,
                  });
                }
                // Unless it has turned on from there.
                if (!rendered && lastPage(events) === now.page) {
                  setPage(now.page);
                }
              }}
            >
              {[0, 1, 2, 3, 4, 5].map((n) => (
                <div key={n}>{n === 0 ? <Input /> : n}</div>
              ))}
            </HTMLFlipBook>
          );
        };
        const root = createRoot(mount);
        roots.push(root);
        root.render(
          strict ? (
            <StrictMode>
              <App />
            </StrictMode>
          ) : (
            <App />
          ),
        );
        await settled();
        const input = mount.querySelector('input')!;
        const bookRoot = mount.firstElementChild!;
        const engine = ref.current!.pageFlip()!;
        input.focus();
        turns[turn].turn(ref.current!);
        await settled();

        const trees: Array<Document | ShadowRoot> = [];
        for (let tree = mount.getRootNode() as Document | ShadowRoot; tree !== document;) {
          trees.unshift(tree);
          tree = (
            tree.nodeType === 9
              ? (tree as Document).defaultView!.frameElement!
              : (tree as ShadowRoot).host
          ).getRootNode() as Document | ShadowRoot;
        }
        const focused = focusedInAll(trees);
        const names = new Map<Element | null, string>([
          [bookRoot, 'book'],
          [input, 'input'],
          [elsewhere, 'elsewhere'],
        ]);
        expect({ events, focus: names.get(focused) ?? focused?.nodeName }).toEqual({
          events: expected.events,
          focus: expected.focus,
        });
        expect(inertInTurn).toBe(false);
        if (engine.isDestroyed()) return;
        const at = lastPage(expected.events);
        expect(engine.getCurrentPageIndex()).toBe(at);
        // All of the others, the one that waited for the focus included.
        for (let n = 0; n < 6; n += 1) {
          expect(engine.getPageElement(n)!.hasAttribute('inert')).toBe(n !== at);
        }
      });
    });
  });
});

// jsdom clears it, but a browser goes on naming the element an iframe had last.
test('a tree that names an element does not have the focus once a tree around it has not', () => {
  const frame = document.body.appendChild(document.createElement('iframe'));
  const inside = frame.contentDocument!;
  const input = inside.body.appendChild(inside.createElement('input'));
  input.focus();
  expect(focusOwner(inside.body)).toBe(input);
  Object.defineProperty(inside, 'activeElement', { configurable: true, value: input });
  const outside = button();
  outside.focus();
  expect(focusOwner(inside.body)).toBe(outside);
  outside.blur();
  expect(document.activeElement).toBe(document.body);
  expect(focusOwner(inside.body)).toBeNull();
});

test('a page that is no longer the engine’s, but not hidden either, keeps the focus', async () => {
  const mount = document.body.appendChild(document.createElement('div'));
  const root = createRoot(mount);
  roots.push(root);
  const ref = createRef<FlipBookHandle>();
  const render = () =>
    root.render(
      <HTMLFlipBook width={300} height={300} ref={ref}>
        <div>
          <input />
        </div>
        <div>1</div>
      </HTMLFlipBook>,
    );
  render();
  await settled();
  const input = mount.querySelector('input')!;
  input.focus();
  ref.current!.pageFlip()!.updateFromHtml([document.createElement('section')]);
  await settled();
  render();
  await settled();
  expect(input.isConnected).toBe(true);
  expect(document.activeElement).toBe(input);
});
