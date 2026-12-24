/**
 * The React binding under Playwright (`e2e/react-*.spec.ts`). Not an example to
 * copy from: see `examples/vite-react` for that.
 *
 * It renders nothing by itself. A test describes the book it needs, and drives
 * it through `window.lab`.
 */
import {
  createRef,
  forwardRef,
  StrictMode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type HTMLAttributes,
  type ReactElement,
} from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { HTMLFlipBook, type FlipBookHandle, type TurnRejected } from '@gullabs/react-flipbook';

export interface BookConfig {
  /** Pages, numbered from 0. Each shows `page <n>` and a button `go <n>`. */
  count: number;
  /** React keys, in place of the page numbers. */
  keys?: string[];
  /** Milliseconds a page component takes to render. */
  cost?: number;
  strict?: boolean;
  /** Where the book is rendered. Default: this page. */
  where?: 'page' | 'iframe' | 'shadow root';
  /** A `page` prop that starts here and follows `onPageChange`. */
  controlledFrom?: number;
  /** An input on the page the book is at, that takes the focus as it is mounted. */
  editor?: 'autoFocus' | 'useLayoutEffect' | 'useEffect';
  /** Render from inside `onPageChange`, as a store or a router can have it. */
  renderAtOnce?: boolean;
  /** Call `flipNext()` from the first `onPageChange`. */
  turnOnOpening?: boolean;
  props?: Partial<Omit<ComponentProps<typeof HTMLFlipBook>, 'children' | 'ref' | 'page'>>;
}

export interface Lab {
  mount: (config: BookConfig) => void;
  /** Render again with some of the config changed. */
  update: (change: Partial<BookConfig>) => void;
  unmount: () => void;
  book: () => FlipBookHandle;
  /** Props that page `n` sets on itself, which the book never hears about. */
  restyle: (n: number, own: HTMLAttributes<HTMLDivElement>) => void;
  /** The document or shadow root the book is in, and the element React fills. */
  tree: () => Document | ShadowRoot;
  container: () => HTMLElement;
  /** One entry per engine page: its number, or `-` while it is a placeholder. */
  held: () => string;
  changes: number[];
  /** Each `blur` of a button: the `page` it was rendered for, and what for. */
  blurs: Array<{ at: number | undefined; toBook: boolean }>;
  rejected: TurnRejected[];
  /** What `turnOnOpening` got back. */
  openingTurn: boolean | null;
  /** Called in `onPageChange`, last. */
  onTurn: ((page: number) => void) | null;
}

/** Real time: a test stops the page's clock only after this has loaded. */
const now = performance.now.bind(performance);
function burn(ms: number): void {
  const start = now();
  while (now() - start < ms);
}

const setters = new Map<number, (own: HTMLAttributes<HTMLDivElement>) => void>();

function Editor({ by }: { by: NonNullable<BookConfig['editor']> }) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (by === 'useLayoutEffect') input.current?.focus();
  }, [by]);
  useEffect(() => {
    if (by === 'useEffect') input.current?.focus();
  }, [by]);
  // eslint-disable-next-line jsx-a11y/no-autofocus -- what is tested
  return <input aria-label="editor" autoFocus={by === 'autoFocus'} ref={input} />;
}

const LabPage = forwardRef<HTMLDivElement, { n: number; cost: number; at?: number }>(
  function LabPage({ n, cost, at }, ref) {
    const [own, setOwn] = useState<HTMLAttributes<HTMLDivElement>>({});
    setters.set(n, setOwn);
    if (cost > 0) burn(cost);
    return (
      <div {...own} ref={ref} data-n={n}>
        <h1>page {n}</h1>
        <button
          type="button"
          onBlur={(e) => {
            lab.blurs.push({ at, toBook: e.relatedTarget === container.firstElementChild });
          }}
        >
          go {n}
        </button>
        {config.editor !== undefined && at === n && n > 0 && <Editor by={config.editor} />}
      </div>
    );
  },
);

let root: Root | null = null;
let config: BookConfig = { count: 0 };
let ref = createRef<FlipBookHandle>();
let container: HTMLElement = document.body;

function Controlled({ from, book }: { from: number; book: (page: number) => ReactElement }) {
  const [page, setPage] = useState(from);
  follow = setPage;
  return book(page);
}
let follow: (page: number) => void = () => undefined;

function book(page?: number): ReactElement {
  const { count, keys, cost = 0, turnOnOpening = false, props } = config;
  return (
    <HTMLFlipBook
      width={200}
      height={300}
      sizing="fixed"
      respectReducedMotion={false}
      {...props}
      {...(page !== undefined && { page })}
      ref={ref}
      onPageChange={(moved) => {
        lab.changes.push(moved.page);
        if (config.renderAtOnce === true) flushSync(() => follow(moved.page));
        else follow(moved.page);
        if (turnOnOpening && lab.openingTurn === null) {
          lab.openingTurn = lab.book().flipNext();
        }
        lab.onTurn?.(moved.page);
      }}
      onTurnRejected={(info) => lab.rejected.push(info)}
    >
      {Array.from({ length: count }, (_, n) => (
        <LabPage key={keys?.[n] ?? n} n={n} cost={cost} {...(page !== undefined && { at: page })} />
      ))}
    </HTMLFlipBook>
  );
}

function draw(): void {
  const from = config.controlledFrom;
  const ui = from === undefined ? book() : <Controlled from={from} book={book} />;
  root?.render(config.strict === true ? <StrictMode>{ui}</StrictMode> : ui);
}

/** The element to render into, in the tree the config asks for. */
function place(where: BookConfig['where']): HTMLElement {
  const host = document.getElementById('root') as HTMLElement;
  if (where === 'shadow root') {
    const inner = document.createElement('div');
    host.attachShadow({ mode: 'open' }).append(inner);
    return inner;
  }
  if (where === 'iframe') {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'border:0;width:320px;height:420px';
    host.append(frame);
    const inner = (frame.contentDocument as Document).createElement('div');
    (frame.contentDocument as Document).body.append(inner);
    return inner;
  }
  return host;
}

const lab: Lab = {
  mount: (next) => {
    config = next;
    ref = createRef<FlipBookHandle>();
    container = place(next.where);
    root = createRoot(container);
    draw();
  },
  update: (change) => {
    config = { ...config, ...change };
    draw();
  },
  unmount: () => root?.unmount(),
  book: () => {
    if (ref.current === null) throw new Error('no book');
    return ref.current;
  },
  restyle: (n, own) => setters.get(n)?.(own),
  tree: () => container.getRootNode() as Document | ShadowRoot,
  container: () => container,
  held: () => {
    const engine = ref.current?.pageFlip();
    if (!engine) return '';
    return Array.from(
      { length: engine.getPageCount() },
      (_, i) => engine.getPageElement(i)?.dataset['n'] ?? '-',
    ).join('');
  },
  changes: [],
  blurs: [],
  rejected: [],
  openingTurn: null,
  onTurn: null,
};

declare global {
  interface Window {
    lab: Lab;
  }
}
window.lab = lab;
