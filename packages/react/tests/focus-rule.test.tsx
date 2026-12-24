/**
 * Where the focus goes when the page that has it turns away: the rule at
 * `rescue` in `HTMLFlipBook.tsx`, as a table. The book takes the focus at the
 * end of the task, if the page is still away and the focus has gone nowhere else.
 * It gives it to nothing but its own root.
 *
 * Outside `act`, which would hold back what React renders in between.
 */
import { createElement, createRef, StrictMode, useState, type ReactNode } from 'react';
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
  /** In each `blur` of the input. */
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
    focus: 'book',
  },
  'turns back as the input loses the focus, and then focuses something else': {
    onBlur: (book, elsewhere) => {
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
      test.each(Object.entries(cases))('the consumer: %s', async (name, own) => {
        // The engine refuses a turn from inside an instant jump, so there is no way
        // back from this one, and it goes like any other.
        const refused = turn === 'turnToPage(1)' && name.endsWith('turns back');
        const expected: Case = refused ? { ...own, events: [1, 'blur'], focus: 'book' } : own;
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

        const Input = () => {
          const [shown, setShown] = useState(true);
          removeInput = () => {
            flushSync(() => {
              setShown(false);
              follow();
            });
          };
          const onBlur = () => {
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
        const taken = vi.spyOn(bookRoot as HTMLElement, 'focus');
        const given = vi.spyOn(input, 'focus');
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
});
