/**
 * Where the focus goes when the page that has it turns away: the rule at
 * `rescue` in `HTMLFlipBook.tsx`, as a table. The book takes the focus with the
 * render that follows the turn, if the page is still away and the focus has gone
 * nowhere else. It gives it to nothing but its own root.
 *
 * Outside `act`, which would hold back what React renders in between.
 */
import {
  Activity,
  createElement,
  createRef,
  startTransition,
  StrictMode,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { HTMLFlipBook, type FlipBookHandle } from '@gullabs/react-flipbook';
import { focusIn, treesAround } from '../src/focus';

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
  // A case that checks nothing is not one.
  expect.hasAssertions();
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

/** Until the book rests and React has nothing left to render, on a busy machine too. */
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

/** The trees from the document's own to the one `node` is in, without the first. */
const treesTo = (node: Node): Array<Document | ShadowRoot> => {
  const trees: Array<Document | ShadowRoot> = [];
  for (let tree = node.getRootNode() as Document | ShadowRoot; tree !== document;) {
    trees.unshift(tree);
    tree = (
      tree.nodeType === 9
        ? (tree as Document).defaultView!.frameElement!
        : (tree as ShadowRoot).host
    ).getRootNode() as Document | ShadowRoot;
  }
  return trees;
};

/** The element that has the focus, through every tree. */
const focusedInAll = (trees: ReadonlyArray<Document | ShadowRoot>): Element | null => {
  let active = document.activeElement;
  for (const tree of trees) {
    const outer = tree.nodeType === 9 ? (tree as Document).defaultView!.frameElement : null;
    const host = outer ?? (tree as ShadowRoot).host;
    if (active === host) active = tree.activeElement ?? host;
  }
  return active;
};

/** A `blur` handler logs the page it was rendered for. */
type Event = number | boolean | 'blur' | `blur on ${number}`;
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
  /** In each `blur` of the input. */
  onBlur?: (book: FlipBookHandle, elsewhere: HTMLElement) => boolean;
  events: Event[];
  focus: 'book' | 'input' | 'elsewhere' | 'BODY';
}
const cases: Record<string, Case> = {
  nothing: { events: [1, 'blur on 1'], focus: 'book' },
  'renders at once': { onTurn: ({ render }) => render(), events: [1, 'blur on 1'], focus: 'book' },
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
    events: [1, 'blur on 1', 3, true],
    focus: 'book',
  },
  'renders at once, and turns on as the input loses the focus': {
    onTurn: ({ render }) => render(),
    onBlur: (book) => book.turnToPage(3),
    events: [1, 'blur on 1', 3, true],
    focus: 'book',
  },
  'turns back as the input loses the focus': {
    onBlur: (book) => book.turnToPage(0),
    events: [1, 'blur on 1', 0, true],
    focus: 'book',
  },
  'turns back as the input loses the focus, and then focuses something else': {
    onBlur: (book, elsewhere) => {
      queueMicrotask(() => elsewhere.focus());
      return book.turnToPage(0);
    },
    events: [1, 'blur on 1', 0, true],
    focus: 'elsewhere',
  },
  'focuses something else': {
    onTurn: ({ elsewhere }) => elsewhere.focus(),
    events: [1, 'blur on 0'],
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
    focus: 'BODY',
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
      test.each(Object.entries(cases))('the consumer: %s', async (name, own) => {
        // The engine refuses a turn from inside an instant jump, so there is no way
        // back from this one, and it goes like any other.
        const refused = turn === 'turnToPage(1)' && name.endsWith('turns back');
        const expected: Case = refused ? { ...own, events: [1, 'blur on 1'], focus: 'book' } : own;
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

        const Input = ({ page }: { page: number }) => {
          const [shown, setShown] = useState(true);
          removeInput = () => {
            flushSync(() => {
              setShown(false);
              follow();
            });
          };
          const onBlur = () => {
            events.push(`blur on ${page}`);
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
                <div key={n}>{n === 0 ? <Input page={page} /> : n}</div>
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
        const taken = vi.spyOn(bookRoot as HTMLElement, 'focus');
        const given = vi.spyOn(input, 'focus');
        turns[turn].turn(ref.current!);
        await settled();

        const focused = focusedInAll(treesTo(mount));
        const names = new Map<Element | null, string>([
          [bookRoot, 'book'],
          [input, 'input'],
          [elsewhere, 'elsewhere'],
        ]);
        expect({ events, focus: names.get(focused) ?? focused?.nodeName }).toEqual({
          events: expected.events,
          focus: expected.focus,
        });
        expect(given).not.toHaveBeenCalled();
        expect(taken.mock.calls.length).toBeLessThanOrEqual(1);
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
  expect(focusIn(treesAround(inside.body))).toBe(input);
  const real = Object.getOwnPropertyDescriptor(Document.prototype, 'activeElement')!.get!;
  vi.spyOn(Document.prototype, 'activeElement', 'get').mockImplementation(function (
    this: Document,
  ) {
    return this === inside ? input : (real.call(this) as Element | null);
  });
  const outside = button();
  outside.focus();
  expect(focusIn(treesAround(inside.body))).toBeUndefined();
  outside.blur();
  expect(document.activeElement).toBe(document.body);
  expect(focusIn(treesAround(inside.body))).toBeUndefined();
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

/** A book with this on page 0, turned from there. Everything it does is in `log`. */
async function bookWith(
  first: (book: () => FlipBookHandle, log: Event[]) => ReactNode,
  onTurn: (page: number, book: FlipBookHandle) => void = () => {},
  { host = document.body as ParentNode, strict = true } = {},
) {
  const mount = host.appendChild(document.createElement('div'));
  const root = createRoot(mount);
  roots.push(root);
  const ref = createRef<FlipBookHandle>();
  const log: Event[] = [];
  const book = () => ref.current!;
  const content = first(book, log);
  const render = () => {
    const ui = (
      <HTMLFlipBook
        width={300}
        height={300}
        flippingTime={0}
        ref={ref}
        onPageChange={({ page }) => {
          log.push(page);
          onTurn(page, book());
        }}
      >
        <div>{content}</div>
        <div>1</div>
        <div>2</div>
      </HTMLFlipBook>
    );
    root.render(strict ? <StrictMode>{ui}</StrictMode> : ui);
  };
  render();
  await settled();
  return { mount, book, log, render, root: mount.firstElementChild as HTMLElement };
}
const jumps = [
  ['turnToPage', (book: FlipBookHandle) => book.turnToPage(1)],
  ['flipNext', (book: FlipBookHandle) => book.flipNext()],
] as const;

describe.each(jumps)('found in review, by %s', (name, jump) => {
  test.each([{ remove: false }, { remove: true }])(
    'a shadow host that the consumer focuses keeps the focus (input removed: $remove)',
    async ({ remove }) => {
      const outer = document.body.appendChild(document.createElement('div'));
      outer.tabIndex = -1;
      const shadow = outer.attachShadow({ mode: 'closed' });
      const { mount, book } = await bookWith(
        () => <p />,
        () => {
          if (remove) mount.querySelector('input')!.remove();
          outer.focus();
        },
        { host: shadow },
      );
      mount.querySelector('p')!.append(document.createElement('input'));
      mount.querySelector('input')!.focus();
      jump(book());
      await settled();
      expect(document.activeElement).toBe(outer);
      expect(shadow.activeElement).toBeNull();
    },
  );

  test('a document element that the consumer focuses keeps the focus', async () => {
    const page = document.documentElement;
    page.tabIndex = -1;
    try {
      const { mount, book } = await bookWith(
        () => <input />,
        () => page.focus(),
      );
      mount.querySelector('input')!.focus();
      jump(book());
      await settled();
      expect(document.activeElement).toBe(page);
    } finally {
      page.removeAttribute('tabindex');
    }
  });

  test('a control that turns the book as it gets the focus and as it loses it', async () => {
    const { mount, log, root } = await bookWith((book, events) => (
      <input
        onFocus={() => {
          // So that an endless one is a failure, and not a hang.
          if (events.length < 12) jump(book());
        }}
        onBlur={() => {
          events.push('blur');
          book().turnToPage(0);
        }}
      />
    ));
    mount.querySelector('input')!.focus();
    await settled();
    expect(log).toEqual([1, 'blur', 0]);
    expect(document.activeElement).toBe(root);
  });

  test('a control that the consumer has left does not get the focus back', async () => {
    const { mount, book, log, root } = await bookWith(
      (own, events) => (
        <>
          <input id="a" />
          <button
            onBlur={() => {
              events.push('blur');
              own().turnToPage(0);
            }}
          />
        </>
      ),
      (page) => {
        if (page !== 1) return;
        mount.querySelector('input')!.blur();
        mount.querySelector('button')!.focus();
      },
    );
    mount.querySelector('input')!.focus();
    jump(book());
    await settled();
    expect(log).toEqual([1, 'blur', 0]);
    expect(document.activeElement).toBe(root);
  });

  test('a control with members of its own is asked nothing', async () => {
    const own = ['shadowRoot', 'getRootNode', 'ownerDocument', 'isConnected', 'parentNode'];
    const tag = `guarded-${name.toLowerCase()}`;
    class Guarded extends HTMLElement {}
    customElements.define(tag, Guarded);
    const { mount, book, log, render, root } = await bookWith(() =>
      createElement(tag, { tabIndex: 0 }),
    );
    const control = mount.querySelector<HTMLElement>(tag)!;
    control.focus();
    const asked: string[] = [];
    for (const name of own) {
      Object.defineProperty(control, name, {
        configurable: true,
        get: () => {
          // React and jsdom may ask. The binding may not.
          if (!/packages\/react\/src/.test((new Error().stack ?? '').split('\n')[2] ?? '')) {
            return Reflect.get(Guarded.prototype, name, control) as unknown;
          }
          asked.push(name);
          throw new Error(`own ${name}`);
        },
      });
    }
    jump(book());
    render();
    await settled();
    expect(asked).toEqual([]);
    expect(log).toEqual([1]);
    expect(document.activeElement).toBe(root);
    expect(control.closest('[inert]')).not.toBeNull();
  });

  test('a control that gets the focus after a render, on the page that leaves', async () => {
    const { mount, book, log, render, root } = await bookWith(
      (_book, events) => (
        <>
          <input />
          {/* On an `inert` page a browser has taken the focus off it by itself. */}
          <button onBlur={(e) => events.push('blur', e.target.closest('[inert]') === null)} />
        </>
      ),
      () => {
        flushSync(render);
        mount.querySelector('button')!.focus();
      },
    );
    mount.querySelector('input')!.focus();
    jump(book());
    await settled();
    expect(log).toEqual([1, 'blur', true]);
    expect(document.activeElement).toBe(root);
  });

  test.each([
    { where: 'one tree', place: () => document.body },
    { where: 'a tree each', place: () => shadowIn(document.body) },
  ])('of two books in $where, the one that had the focus last takes it', async ({ place }) => {
    let removeInput = (): void => {};
    const Input = () => {
      const [shown, setShown] = useState(true);
      removeInput = () => flushSync(() => setShown(false));
      return shown ? <input /> : null;
    };
    const b = await bookWith(
      () => <Input />,
      () => removeInput(),
      { host: place() },
    );
    const a = await bookWith(
      () => <input />,
      () => {
        b.mount.querySelector('input')!.focus();
        jump(b.book());
      },
      { host: place() },
    );
    a.mount.querySelector('input')!.focus();
    jump(a.book());
    await settled();
    expect([a.log, b.log]).toEqual([[1], [1]]);
    expect((b.root.getRootNode() as Document | ShadowRoot).activeElement).toBe(b.root);
  });

  test('a shadow host in a page that cannot take the focus is not asked to', async () => {
    const { mount, book, log, root } = await bookWith(() => <p />);
    const host = mount.querySelector('p')!;
    const input = host
      .attachShadow({ mode: 'closed' })
      .appendChild(document.createElement('input'));
    input.addEventListener('blur', () => {
      log.push('blur');
      book().turnToPage(0);
    });
    const asked = vi.spyOn(host, 'focus');
    input.focus();
    jump(book());
    await settled();
    expect(log).toEqual([1, 'blur', 0]);
    expect(document.activeElement).toBe(root);
    expect(asked).not.toHaveBeenCalled();
  });

  test('a focus that the browser takes, and the book is turned back for, is the book’s', async () => {
    const { mount, book, log, root } = await bookWith((own, events) => (
      <input
        onBlur={() => {
          events.push('blur');
          own().turnToPage(0);
        }}
      />
    ));
    const input = mount.querySelector('input')!;
    input.focus();
    jump(book());
    // As a browser does with the frame, before the render that follows.
    input.blur();
    await settled();
    expect(log).toEqual([1, 'blur', 0]);
    expect(document.activeElement).toBe(root);
  });

  test('a page that is turned back to on `blur` is never `inert`', async () => {
    const { mount, book, log } = await bookWith((own, events) => (
      <input
        onBlur={() => {
          events.push('blur');
          own().turnToPage(0);
        }}
      />
    ));
    const input = mount.querySelector('input')!;
    const page = input.closest('.stf__item')!;
    // Not a spy on the page: the binding calls the prototype's methods.
    let changes = 0;
    const count = new MutationObserver((records) => (changes += records.length));
    count.observe(page, { attributeFilter: ['inert'] });
    input.focus();
    jump(book());
    await settled();
    expect(log).toEqual([1, 'blur', 0]);
    expect(changes).toBe(0);
    page.toggleAttribute('inert');
    await settled();
    expect(changes).toBe(1);
  });

  test('a shadow host keeps the focus where nobody hears of it', async () => {
    const outer = document.body.appendChild(document.createElement('div'));
    outer.tabIndex = -1;
    const deaf = (event: globalThis.Event) => event.stopImmediatePropagation();
    const { mount, book, root } = await bookWith(
      () => <p />,
      () => {
        mount.querySelector('input')!.remove();
        outer.focus();
      },
      { host: outer.attachShadow({ mode: 'closed' }) },
    );
    const input = mount.querySelector('p')!.appendChild(document.createElement('input'));
    const taken = vi.spyOn(root, 'focus');
    input.focus();
    window.addEventListener('focusin', deaf, true);
    jump(book());
    await settled();
    window.removeEventListener('focusin', deaf, true);
    expect(taken).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(outer);
  });

  test('a focus that has been elsewhere, and is on nothing, stays there', async () => {
    const outside = button();
    const { mount, book } = await bookWith(
      () => (
        <>
          <input />
          <button />
        </>
      ),
      () => {
        outside.focus();
        mount.querySelector('button')!.focus();
        mount.querySelector('button')!.blur();
      },
    );
    mount.querySelector('input')!.focus();
    jump(book());
    await settled();
    expect(document.activeElement).toBe(document.body);
  });

  test('a focus that has been on the shadow host, and is on nothing, stays there', async () => {
    const outer = document.body.appendChild(document.createElement('div'));
    outer.tabIndex = -1;
    const { mount, book } = await bookWith(
      () => <input />,
      () => {
        outer.focus();
        outer.blur();
      },
      { host: outer.attachShadow({ mode: 'closed' }) },
    );
    mount.querySelector('input')!.focus();
    jump(book());
    await settled();
    expect(document.activeElement).toBe(document.body);
  });

  test.each(['null', 'an error'])(
    'a frame that gets %s for the element it is in leaves the focus around it',
    async (answer) => {
      const outside = button();
      const frame = document.body.appendChild(document.createElement('iframe'));
      const { mount, book, root } = await bookWith(
        () => <input />,
        () => outside.focus(),
        { host: frame.contentDocument!.body },
      );
      Object.defineProperty(frame.contentWindow!, 'frameElement', {
        configurable: true,
        get: () => {
          if (answer === 'null') return null;
          throw new DOMException('cross-origin', 'SecurityError');
        },
      });
      const taken = vi.spyOn(root, 'focus');
      mount.querySelector('input')!.focus();
      jump(book());
      await settled();
      expect(document.activeElement).toBe(outside);
      expect(taken).not.toHaveBeenCalled();
    },
  );
});

/** What is rendered for a turn is there before the focus moves, as ever. */
describe.each([
  { controlled: false, strict: false },
  { controlled: false, strict: true },
  { controlled: true, strict: false },
  { controlled: true, strict: true },
])('controlled: $controlled, StrictMode: $strict', ({ controlled, strict }) => {
  test.each(
    (Object.keys(turns) as Array<keyof typeof turns>).flatMap((turn) => [
      { turn, what: 'a blur handler is the one of the new page', removes: false, blurs: [1] },
      { turn, what: 'an input that goes with the turn is not blurred', removes: true, blurs: [] },
    ]),
  )('after $turn, $what', async ({ turn, removes, blurs }) => {
    const mount = document.body.appendChild(document.createElement('div'));
    const root = createRoot(mount);
    roots.push(root);
    const ref = createRef<FlipBookHandle>();
    const events: number[] = [];
    const blurred: number[] = [];
    const App = () => {
      const [page, setPage] = useState(0);
      const onBlur = () => {
        blurred.push(page);
        if (page === 0) ref.current!.turnToPage(0);
      };
      return (
        <HTMLFlipBook
          width={300}
          height={300}
          flippingTime={turns[turn].flippingTime}
          ref={ref}
          {...(controlled ? { page } : {})}
          onPageChange={(now) => {
            events.push(now.page);
            setPage(now.page);
          }}
        >
          <div>{removes && page !== 0 ? null : <input onBlur={onBlur} />}</div>
          <div>1</div>
          <div>2</div>
        </HTMLFlipBook>
      );
    };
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
    mount.querySelector('input')!.focus();
    turns[turn].turn(ref.current!);
    await settled();
    expect({ events, blurred }).toEqual({ events: [1], blurred: blurs });
    expect(ref.current!.pageFlip()!.getCurrentPageIndex()).toBe(1);
    expect(document.activeElement).toBe(mount.firstElementChild);
  });
});

describe('through two trees', () => {
  const trees = ['document', 'shadow root', 'iframe'] as const;
  const within = (tree: (typeof trees)[number], parent: ParentNode): ParentNode => {
    if (tree === 'document') return parent;
    if (tree === 'shadow root') return shadowIn(parent);
    const frame = parent.appendChild((parent.ownerDocument ?? document).createElement('iframe'));
    return frame.contentDocument!.body;
  };
  const hostOf = (inside: ParentNode): HTMLElement | null =>
    inside.nodeType === 11 ? ((inside as ShadowRoot).host as HTMLElement) : null;

  describe.each(trees.flatMap((outer) => trees.map((inner) => ({ outer, inner }))))(
    'a(n) $inner in a(n) $outer',
    ({ outer, inner }) => {
      const open = async (act: (input: HTMLInputElement) => void) => {
        const outside = button();
        const around = within(outer, document.body);
        const inside = within(inner, around);
        const hosts = [...new Set([hostOf(around), hostOf(inside)])].filter(
          (host) => host !== null,
        );
        for (const host of hosts) host.tabIndex = -1;
        const { mount, book, root } = await bookWith(
          () => <p />,
          () => act(input),
          { host: inside },
        );
        const input = mount
          .querySelector('p')!
          .appendChild(mount.ownerDocument.createElement('input'));
        const taken = vi.spyOn(root, 'focus');
        return {
          outside,
          hosts,
          turn: async () => {
            input.focus();
            book().flipNext();
            await settled();
            return { taken: taken.mock.calls.length, focused: focusedInAll(treesTo(root)) };
          },
          root,
        };
      };

      test.each([
        ['removed', (input: HTMLInputElement) => input.remove()],
        ['blurred', (input: HTMLInputElement) => input.blur()],
        ['left', () => {}],
      ] as const)('an input that is %s gives the focus to the book', async (_what, act) => {
        const { turn, root } = await open(act);
        expect(await turn()).toEqual({ taken: 1, focused: root });
      });

      test.each([false, true])('an element outside keeps it (removed: %s)', async (removes) => {
        const { turn, outside } = await open((input) => {
          if (removes) input.remove();
          outside.focus();
        });
        expect(await turn()).toEqual({ taken: 0, focused: outside });
      });

      // From the outside in, as `hosts`.
      const shadows = [outer, inner].filter((tree) => tree === 'shadow root');
      const kept = shadows.flatMap((_, which) =>
        [false, true].map((removes) => ({ which, removes })),
      );
      if (kept.length > 0) {
        test.each(kept)(
          'shadow host $which keeps it (removed: $removes)',
          async ({ which, removes }) => {
            const { turn, hosts } = await open((input) => {
              if (removes) input.remove();
              hosts[which]!.focus();
            });
            expect(hosts).toHaveLength(shadows.length);
            expect(await turn()).toEqual({ taken: 0, focused: hosts[which] });
          },
        );
      }
    },
  );
});

/** As a browser would: `focus()` does nothing for what is `inert` or not visible. */
const focusIfReachable = (element: HTMLElement | null) => {
  if (element?.closest('[inert]') !== null) return;
  const view = element.ownerDocument.defaultView!;
  if (view.getComputedStyle(element).visibility === 'visible') element.focus();
};
/** A frame that comes before React renders: a jump shows its page in it. */
const paint = (): void => {
  const batch = [...queued.values()];
  queued.clear();
  clock += 40;
  for (const callback of batch) callback(clock);
};

/** A book of three pages, and what is on them for the page it is at. */
async function openBook(
  pageAt: (n: number, at: number) => ReactNode,
  {
    controlled = false,
    strict = false,
    flippingTime = 0,
    onTurn = (() => {}) as (page: number) => void,
    around = (book: ReactNode) => book,
    host = document.body as ParentNode,
    keyOf = (n: number, _at: number): string | number => n,
  } = {},
) {
  const mount = host.appendChild(document.createElement('div'));
  const root = createRoot(mount);
  roots.push(root);
  const ref = createRef<FlipBookHandle>();
  const events: number[] = [];
  const App = () => {
    const [at, setAt] = useState(0);
    return (
      <HTMLFlipBook
        width={300}
        height={300}
        flippingTime={flippingTime}
        ref={ref}
        {...(controlled ? { page: at } : {})}
        onPageChange={({ page }) => {
          events.push(page);
          setAt(page);
          onTurn(page);
        }}
      >
        {[0, 1, 2].map((n) => (
          <div key={keyOf(n, at)}>{pageAt(n, at)}</div>
        ))}
      </HTMLFlipBook>
    );
  };
  const render = () => {
    const ui = around(<App />);
    root.render(strict ? <StrictMode>{ui}</StrictMode> : ui);
  };
  render();
  await settled();
  return {
    mount,
    book: ref.current!,
    events,
    render,
    root: mount.firstElementChild as HTMLElement,
  };
}

const Editor = ({ by, leaves = false }: { by: 'layout' | 'passive'; leaves?: boolean }) => {
  const input = useRef<HTMLInputElement>(null);
  const take = () => {
    focusIfReachable(input.current);
    if (leaves) input.current!.blur();
  };
  useLayoutEffect(() => {
    if (by === 'layout') take();
  });
  useEffect(() => {
    if (by === 'passive') take();
  });
  return <input data-editor="" ref={input} />;
};

/** `autoFocus`, and gone from it before any effect of the book. */
const LeavesAtOnce = () => {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => input.current!.blur(), []);
  return <input autoFocus ref={input} />;
};

describe.each(
  [false, true].flatMap((controlled) =>
    [false, true].flatMap((strict) =>
      (['layout', 'passive'] as const).map((by) => ({ controlled, strict, by })),
    ),
  ),
)(
  'an editor on the page turned to, by a $by effect (controlled: $controlled, StrictMode: $strict)',
  ({ controlled, strict, by }) => {
    test.each(Object.keys(turns) as Array<keyof typeof turns>)(
      'has the focus after %s',
      async (turn) => {
        const { mount, book, root, events } = await openBook(
          (n, at) => (n === 0 ? <input /> : n === 1 && at === 1 ? <Editor by={by} /> : n),
          { controlled, strict, flippingTime: turns[turn].flippingTime },
        );
        const taken = vi.spyOn(root, 'focus');
        mount.querySelector('input')!.focus();
        turns[turn].turn(book);
        paint();
        await settled();
        expect(events).toEqual([1]);
        expect(document.activeElement).toBe(mount.querySelector('[data-editor]'));
        expect(taken).not.toHaveBeenCalled();
        const inert = [...mount.querySelectorAll('.stf__item')].map((p) => p.hasAttribute('inert'));
        expect(inert).toEqual([true, false, true]);
      },
    );
  },
);

describe.each(
  [false, true].flatMap((controlled) =>
    [false, true].flatMap((strict) =>
      [false, true].flatMap((replaced) =>
        (['layout', 'passive', 'autoFocus'] as const).map((by) => ({
          controlled,
          strict,
          replaced,
          by,
        })),
      ),
    ),
  ),
)(
  'an editor that lets go of the focus, by $by (controlled: $controlled, StrictMode: $strict, on a page with a new key: $replaced)',
  ({ controlled, strict, replaced, by }) => {
    test.each(Object.keys(turns) as Array<keyof typeof turns>)(
      'leaves it on nothing after %s',
      async (turn) => {
        const heard: string[] = [];
        const hear = {
          onFocus: () => heard.push('focus'),
          onBlur: () => heard.push('blur'),
        };
        const { mount, book, root, events } = await openBook(
          (n, at) => {
            if (n === 0) return <input />;
            if (n !== 1 || at !== 1) return n;
            return (
              <div {...hear}>
                {by === 'autoFocus' ? <LeavesAtOnce /> : <Editor by={by} leaves />}
              </div>
            );
          },
          {
            controlled,
            strict,
            flippingTime: turns[turn].flippingTime,
            keyOf: (n, at) => (replaced && n === 1 && at === 1 ? 'new' : n),
          },
        );
        const taken = vi.spyOn(root, 'focus');
        const before = root.querySelectorAll('.stf__item')[1];
        mount.querySelector('input')!.focus();
        turns[turn].turn(book);
        paint();
        await settled();
        expect(events).toEqual([1]);
        expect(book.pageFlip()!.getPageElement(1) === before).toBe(!replaced);
        expect(heard.slice(0, 2)).toEqual(['focus', 'blur']);
        expect(taken).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(document.body);
      },
    );
  },
);

test.each(jumps.flatMap(([name, jump]) => [false, true].map((strict) => ({ name, jump, strict }))))(
  'a book hidden by `<Activity>` as it turns, by $name, wants nothing when shown again (StrictMode: $strict)',
  async ({ jump, strict }) => {
    const outside = button();
    let mode: 'visible' | 'hidden' = 'visible';
    const { mount, book, render, root } = await openBook((n) => <input data-n={n} />, {
      strict,
      around: (ui) => <Activity mode={mode}>{ui}</Activity>,
      onTurn: () => {
        mode = 'hidden';
        flushSync(render);
      },
    });
    const taken = vi.spyOn(root, 'focus');
    mount.querySelector('input')!.focus();
    jump(book);
    await settled();
    outside.focus();
    outside.blur();
    mode = 'visible';
    render();
    await settled();
    expect(taken).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  },
);

test.each([
  [
    'throws',
    () => {
      throw new Error('own getter');
    },
  ],
  ['is not a method', () => document.body],
] as const)('a page with an own member that %s has the focus taken off it', async (what, own) => {
  const name = `own-members-${what.replace(/ /g, '-')}`;
  class OwnMembers extends HTMLElement {}
  for (const member of ['hasAttribute', 'getAttribute', 'setAttribute', 'removeAttribute']) {
    Object.defineProperty(OwnMembers.prototype, member, { get: own });
  }
  customElements.define(name, OwnMembers);
  const mount = document.body.appendChild(document.createElement('div'));
  const root = createRoot(mount);
  roots.push(root);
  const ref = createRef<FlipBookHandle>();
  const events: number[] = [];
  root.render(
    <HTMLFlipBook
      width={300}
      height={300}
      flippingTime={0}
      ref={ref}
      onPageChange={({ page }) => events.push(page)}
    >
      {createElement(name, { key: 0 }, <input />)}
      <div key="1">1</div>
    </HTMLFlipBook>,
  );
  await settled();
  mount.querySelector('input')!.focus();
  ref.current!.turnToPage(1);
  await settled();
  expect(events).toEqual([1]);
  expect(mount.querySelector(name)!.matches('[inert]')).toBe(true);
  expect(document.activeElement).toBe(mount.firstElementChild);
});

test.each([
  ['ref.destroy()', (book: FlipBookHandle) => book.destroy()],
  ['pageFlip().destroy()', (book: FlipBookHandle) => book.pageFlip()!.destroy()],
  [
    'pageFlip().destroy() of an emptied book',
    async (book: FlipBookHandle) => {
      const engine = book.pageFlip()!;
      engine.clear();
      await settled();
      engine.destroy();
    },
  ],
] as const)('%s during a suspended turn leaves nothing listening', async (_name, destroy) => {
  const shadow = document.body
    .appendChild(document.createElement('div'))
    .attachShadow({ mode: 'closed' });
  let resolve = () => {};
  const loading = new Promise<void>((done) => (resolve = done));
  const Loads = () => {
    use(loading);
    return <p>loaded</p>;
  };
  const { mount, book, root } = await openBook(
    (n, at) => (n === 0 ? <input /> : n === 1 && at === 1 ? <Loads /> : n),
    { host: shadow },
  );
  /** As the tree keeps them: by event, callback and phase. */
  const listening: Array<{ name: string; callback: unknown; capture: boolean }> = [];
  const entryOf = (tree: string, args: unknown[]) => {
    const options = args[2] as boolean | AddEventListenerOptions | undefined;
    return {
      name: `${tree} ${args[0] as string}`,
      callback: args[1],
      capture: typeof options === 'object' ? options.capture === true : options === true,
    };
  };
  const indexOf = (own: (typeof listening)[number]) =>
    listening.findIndex(
      (other) =>
        other.name === own.name && other.callback === own.callback && other.capture === own.capture,
    );
  for (const [name, tree] of [
    ['document', document],
    ['shadow', shadow],
  ] as const) {
    const { addEventListener: add, removeEventListener: remove } = EventTarget.prototype;
    vi.spyOn(tree, 'addEventListener').mockImplementation((...args: unknown[]) => {
      const entry = entryOf(name, args);
      if (indexOf(entry) === -1) listening.push(entry);
      add.apply(tree, args as Parameters<typeof add>);
    });
    vi.spyOn(tree, 'removeEventListener').mockImplementation((...args: unknown[]) => {
      const index = indexOf(entryOf(name, args));
      if (index !== -1) listening.splice(index, 1);
      remove.apply(tree, args as Parameters<typeof remove>);
    });
  }
  mount.querySelector('input')!.focus();
  startTransition(() => void book.turnToPage(1));
  await settled();
  expect(listening.map(({ name }) => name).sort()).toEqual([
    'document focusin',
    'shadow focusin',
    'shadow focusout',
  ]);
  const taken = vi.spyOn(root, 'focus');
  await destroy(book);
  await Promise.resolve();
  expect(listening).toEqual([]);
  resolve();
  await settled();
  expect(taken).not.toHaveBeenCalled();
});

test('a book that is destroyed as it turns takes no focus, also where React renders at once', async () => {
  const { mount, book, root } = await openBook((n) => <input data-n={n} />, {
    onTurn: () => book.pageFlip()!.destroy(),
  });
  const taken = vi.spyOn(root, 'focus');
  mount.querySelector('input')!.focus();
  flushSync(() => void book.turnToPage(1));
  await settled();
  expect(taken).not.toHaveBeenCalled();
});

test.each(
  [false, true].flatMap((strict) =>
    [false, true].flatMap((focused) =>
      [false, true].map((controlled) => ({ strict, focused, controlled })),
    ),
  ),
)(
  'an update while a turn is suspended leaves the pages as they show (StrictMode: $strict, focused: $focused, controlled: $controlled)',
  async ({ strict, focused, controlled }) => {
    const mount = document.body.appendChild(document.createElement('div'));
    const root = createRoot(mount);
    roots.push(root);
    const ref = createRef<FlipBookHandle>();
    let resolve = () => {};
    const loading = new Promise<void>((done) => (resolve = done));
    let update = () => {};
    const blurred: number[] = [];
    const App = () => {
      const [at, setAt] = useState(0);
      const [ticks, setTicks] = useState(0);
      update = () => setTicks((n) => n + 1);
      if (at === 1) use(loading);
      return (
        <HTMLFlipBook
          width={300}
          height={300}
          flippingTime={0}
          ref={ref}
          {...(controlled ? { page: at } : {})}
          onPageChange={({ page }) => setAt(page)}
        >
          <div>
            <input onBlur={() => blurred.push(at)} />
          </div>
          <div>{ticks}</div>
          <div>2</div>
        </HTMLFlipBook>
      );
    };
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
    if (focused) input.focus();
    const inert = () =>
      [...mount.querySelectorAll('.stf__item')].map((page) => page.hasAttribute('inert'));
    expect(inert()).toEqual([false, true, true]);
    startTransition(() => void ref.current!.turnToPage(1));
    await settled();
    flushSync(update);
    await settled();
    // A controlled book is held to its `page` until the turn is rendered.
    const at = ref.current!.pageFlip()!.getCurrentPageIndex();
    expect(at).toBe(controlled ? 0 : 1);
    // The page with the focus is left alone until the turn is rendered.
    expect(inert()).toEqual([at !== 0 && !focused, at !== 1, true]);
    expect(blurred).toEqual([]);
    resolve();
    await settled();
    const now = ref.current!.pageFlip()!.getCurrentPageIndex();
    expect(inert()).toEqual([0, 1, 2].map((n) => n !== now));
    if (focused && now === 1) expect(document.activeElement).toBe(mount.firstElementChild);
  },
);

test.each(['control', 'parent'])(
  'FB-D26 focus returns to the book when the arriving %s is hidden',
  async (what) => {
    const EditorThatHides = () => {
      const field = useRef<HTMLInputElement>(null);
      useLayoutEffect(() => {
        const input = field.current!;
        focusIfReachable(input);
        expect(document.activeElement).toBe(input);
        input.blur();
        (what === 'control' ? input : input.parentElement!).hidden = true;
      }, []);
      return (
        <div>
          <input ref={field} data-editor="" />
        </div>
      );
    };
    const { mount, book, root } = await openBook(
      (n, at) => (n === 0 ? <input /> : n === 1 && at === 1 ? <EditorThatHides /> : n),
      { flippingTime: 400 },
    );
    mount.querySelector('input')!.focus();
    book.flipNext();
    await settled();
    expect(mount.querySelector('[data-editor]')?.closest('[hidden]')).toBeTruthy();
    expect(document.activeElement === root).toBe(true);
  },
);

test('a control of the page turned to that had the focus, and goes with the turn, leaves it to the book', async () => {
  const had: Array<Element | null> = [];
  // Gone again before the book looks after the focus.
  const Passing = () => {
    const place = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
      const input = place.current!.appendChild(document.createElement('input'));
      focusIfReachable(input);
      had.push(document.activeElement);
      input.remove();
      expect(had).toEqual([input]);
    }, []);
    return <p ref={place} />;
  };
  const { mount, book, root } = await openBook(
    (n, at) => (n === 0 ? <input /> : n === 1 && at === 1 ? <Passing /> : n),
    { flippingTime: 400, keyOf: (n, at) => (n === 1 && at === 1 ? 'new' : n) },
  );
  mount.querySelector('input')!.focus();
  book.flipNext();
  await settled();
  expect(had).toHaveLength(1);
  expect(document.activeElement).toBe(root);
});

test('a control that is gone before the focus goes elsewhere, and to nothing, wants it no more', async () => {
  const outside = button();
  const { mount, book } = await openBook((n) => <p data-n={n} />, {
    onTurn: () => {
      input.remove();
      outside.focus();
      outside.blur();
    },
  });
  const input = mount.querySelector('p')!.appendChild(document.createElement('input'));
  input.focus();
  book.turnToPage(1);
  await settled();
  expect(document.activeElement).toBe(document.body);
});

test.each([false, true].flatMap((strict) => [false, true].map((turnsOn) => ({ strict, turnsOn }))))(
  'a field on a page the consumer turns back to can be focused at once (StrictMode: $strict, turns on in `onFocus`: $turnsOn)',
  async ({ strict, turnsOn }) => {
    const next = button();
    const mount = document.body.appendChild(document.createElement('div'));
    const root = createRoot(mount);
    roots.push(root);
    const ref = createRef<FlipBookHandle>();
    const events: number[] = [];
    const App = () => {
      const [error, setError] = useState('');
      return (
        <HTMLFlipBook
          width={300}
          height={300}
          flippingTime={400}
          ref={ref}
          onPageChange={({ page }) => {
            events.push(page);
            if (page !== 1) return;
            flushSync(() => setError('required'));
            ref.current!.turnToPage(0);
            queueMicrotask(() => focusIfReachable(mount.querySelector('input')));
          }}
        >
          <div>
            <input onFocus={() => turnsOn && ref.current!.turnToPage(2)} />
            {error}
          </div>
          <div>1</div>
          <div>2</div>
        </HTMLFlipBook>
      );
    };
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
    next.focus();
    ref.current!.flipNext();
    await settled();
    expect(events).toEqual(turnsOn ? [1, 0, 2] : [1, 0]);
    expect(document.activeElement).toBe(
      turnsOn ? mount.firstElementChild : mount.querySelector('input'),
    );
  },
);

test('a control that lost the focus on the page turned away from leaves it to the book when that page is back', async () => {
  const had: Array<Element | null> = [];
  const { mount, book, root, events } = await openBook(
    (n) => (n === 0 ? [<input key="a" />, <input key="b" data-second="" />] : n),
    {
      flippingTime: 400,
      onTurn: (page) => {
        if (page !== 1) return;
        const second = mount.querySelector<HTMLElement>('[data-second]')!;
        focusIfReachable(second);
        had.push(document.activeElement);
        // As the browser does it for a page that is hidden.
        second.blur();
        book.turnToPage(0);
      },
    },
  );
  mount.querySelector('input')!.focus();
  book.flipNext();
  await settled();
  expect(events).toEqual([1, 0]);
  expect(had).toEqual([mount.querySelector('[data-second]')]);
  expect(document.activeElement).toBe(root);
});

test.each(
  (['a button outside', 'the book'] as const).flatMap((from) =>
    [false, true].flatMap((controlled) =>
      [false, true].flatMap((strict) =>
        (['the handler', 'a microtask'] as const).map((when) => ({
          from,
          controlled,
          strict,
          when,
        })),
      ),
    ),
  ),
)(
  'a control of the page turned to is out of reach in $when, and $from keeps the focus as it goes (controlled: $controlled, StrictMode: $strict)',
  async ({ from, controlled, strict, when }) => {
    const outside = button();
    let asked = 0;
    const { mount, book, root, events } = await openBook(
      (n, at) => (n === 1 && at !== 1 ? <button type="button" data-arriving="" /> : n),
      {
        controlled,
        strict,
        flippingTime: 400,
        onTurn: () => {
          const take = () => {
            asked += 1;
            const arriving = mount.querySelector<HTMLElement>('[data-arriving]')!;
            // Seen already, but not reachable before the render that takes it away.
            expect(getComputedStyle(arriving).visibility).toBe('visible');
            focusIfReachable(arriving);
          };
          if (when === 'the handler') take();
          else queueMicrotask(take);
        },
      },
    );
    const start = from === 'the book' ? root : outside;
    start.focus();
    book.flipNext();
    await settled();
    expect(events).toEqual([1]);
    expect(asked).toBe(1);
    expect(mount.querySelector('[data-arriving]')).toBeNull();
    expect(document.activeElement).toBe(start);
  },
);
