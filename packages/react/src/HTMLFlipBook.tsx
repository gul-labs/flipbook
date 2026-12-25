'use client';

import {
  Children,
  cloneElement,
  createElement,
  forwardRef,
  isValidElement,
  useCallback,
  useEffect,
  useImperativeHandle,
  useInsertionEffect,
  useMemo,
  useRef,
  useState,
  version,
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  FlipCorner,
  PageFlip,
  PageFlipError,
  type BookSnapshot,
  type FlipOptions,
  type LiveSetting,
  type WidgetEvent,
  type FlipbookEventMap,
} from '@gullabs/flipbook-core';
import { createPortal } from 'react-dom';
import { isDevelopment } from './development';
import { focusIn, treesAround } from './focus';
import { HOST_STYLES, restoreOwnStyle } from './hostStyle';
import { guardLeafClasses, type LeafClassGuard } from './leafClasses';
import { attributeOf, dropAttribute, holds, isAttached, makeInert, parentOf } from './pageNode';
import { waitingPages, type WaitingPages } from './waitingPages';
import type {
  FlipBookHandle,
  HTMLFlipBookProps,
  LiveRegionInfo,
  PageOrientation,
  TurnRejected,
} from './types';

type HandlerName =
  | 'onPageChange'
  | 'onChangeOrientation'
  | 'onChangeState'
  | 'onReady'
  | 'onLoaded'
  | 'onPagesChanged'
  | 'onTurnRejected'
  | 'onTurnProgress';
type Handlers = { [K in HandlerName]: HTMLFlipBookProps[K] | undefined };

/**
 * Errors thrown by consumer handlers. A handler runs inside the engine call
 * that caused its event, so what it throws comes out of that call too, and a
 * `PageFlipError` of its own was taken for the engine refusing the page.
 */
const consumerErrors = new WeakSet<PageFlipError>();

const isRefusal = (error: unknown): error is PageFlipError =>
  error instanceof PageFlipError && !consumerErrors.has(error);

const snapshotOf = (engine: PageFlip): BookSnapshot => ({
  page: engine.getCurrentPageIndex(),
  pageCount: engine.getPageCount(),
  orientation: engine.getOrientation(),
  visiblePages: engine.getVisiblePages(),
});

/**
 * Whether a turn takes time: the engine's own rule, which it does not export.
 * Asked of the window this code runs in, as the engine does, and not of the
 * book's, which can be another one: the two answers have to agree.
 */
const turnsAnimate = (engine: PageFlip): boolean => {
  const { flippingTime, respectReducedMotion } = engine.getSettings();
  if (flippingTime <= 0) return false;
  if (!respectReducedMotion || typeof window.matchMedia !== 'function') return true;
  // A mock can answer with nothing. The turn itself then says so, not this.
  const query = window.matchMedia('(prefers-reduced-motion: reduce)') as MediaQueryList | undefined;
  return query?.matches !== true;
};

/** That a turn found the focus on a page, until the render that follows it. */
interface Rescue {
  /** Whether the focus has been anywhere but on the pages of this book since. */
  cancelled: boolean;
  /** What it last went to on one of them, unless that page was away already. */
  arrived: Element | null;
  /** Stop listening. */
  stop: () => void;
}

/**
 * How long a press may keep the lazy window waiting. The release of a press can
 * go unheard: the pointer left the frame, or another listener stopped the event.
 */
const PRESS_LIMIT = 1000;

const SIZE_STYLES = HOST_STYLES.filter((name) => name !== 'display');

/** The elements the engine holds, in page order. */
const pagesIn = (engine: PageFlip): Array<HTMLElement | null> =>
  Array.from({ length: engine.getPageCount() }, (_, index) => engine.getPageElement(index));

const ENGINE_SETTING_KEYS = [
  'initialPage',
  'sizing',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
  'drawShadow',
  'flippingTime',
  'usePortrait',
  'startZIndex',
  'autoSize',
  'maxShadowOpacity',
  'hardCovers',
  'allowTouchScroll',
  'respectInteractiveContent',
  'pointerInput',
  'swipeDistance',
  'foldCornerOnHover',
  'flipOnClick',
  'pageBackground',
  'respectReducedMotion',
  'readingDirection',
  // C5: construction-time — it also sits in `remountKeyOf`, so a change
  // rebuilds the engine rather than silently no-opping, and the settings
  // effect never pushes it (the engine would warn and drop it anyway).
  'injectStyles',
] as const satisfies readonly (keyof FlipOptions)[];

/**
 * MIN-4. Undefined means "back to the default", not "leave it as it was".
 *
 * `updateSettings` merges into the engine's authored object, so dropping
 * undefined keys latched the last value forever:
 * `drawShadow={cond ? false : undefined}` stayed `false` for the life of the
 * engine once `cond` had been true once. Conditional props are ordinary React,
 * and a prop that cannot be un-set is a trap.
 *
 * So an absent key is sent EXPLICITLY as `undefined`, and `Settings.resolve`
 * drops undefined values against the defaults — which is what `definedOnly`
 * there is for. The constructor path is unaffected: a fresh engine has no
 * previous value to latch.
 */
function pickSettings(props: HTMLFlipBookProps, forUpdate = false): FlipOptions {
  const out: FlipOptions = {
    width: props.width,
    height: props.height,
  };
  const bag = out as unknown as Record<string, unknown>;

  for (const key of ENGINE_SETTING_KEYS) {
    const value = props[key];
    if (value !== undefined) bag[key] = value;
    else if (forUpdate) bag[key] = undefined;
  }
  return out;
}

/**
 * Settings the engine can only read at construction.
 *
 * `width` / `height` are deliberately NOT here: they are stamped onto the host
 * element and recalculated by `updateSettings`, so a responsive book restyles
 * instead of rebuilding. Keying on them destroyed and recreated the engine on
 * every resize step, losing the current page and any in-flight turn.
 */
function remountKeyOf(props: HTMLFlipBookProps): string {
  // D6. `initialPage` is here now. It is read once, by `attachMode`, so a
  // change to it could never take effect — and the settings effect did not list
  // it as a dependency, so changing it ALONE did nothing while changing it
  // alongside any live prop produced a console warning naming an engine method
  // the consumer never called. Two layers disagreeing by accident of a
  // dependency array. Remounting is the honest reading of "open at a different
  // page".
  // `sizing` is NOT here. It is in `LiveSetting` and `updateSettings`
  // recalculates layout for it, so keying on it destroyed the engine — losing
  // the current page and any in-flight turn — for a change the engine can
  // absorb. That is the exact cost this function's docblock explains that
  // `width`/`height` avoid.
  // `injectStyles` is construction-time too (C5): styles are injected at
  // load, so the only honest reading of a change is a rebuild.
  //
  // Defaults are filled in, so spelling one out (`hardCovers={undefined}` to
  // `hardCovers={false}`) is not a change and must not cost the reader their
  // place.
  return [props.hardCovers ?? false, props.initialPage ?? 0, props.injectStyles ?? true].join(':');
}

/**
 * The live region announces turns to screen readers, so it must not paint.
 * Styles are inline rather than in FLIPBOOK_CSS because the region is rendered
 * server-side too, before the engine has injected any stylesheet.
 */
/**
 * R-7. The default for the H4 controls: reachable, but no layout impact.
 *
 * Shipping two unstyled buttons in normal flow changes the rendered height of
 * every existing book, and the only escape a consumer had was `controls:
 * false`, which re-opens the accessibility hole the buttons exist to close.
 * That is a bad trade to hand someone.
 *
 * So the default is the skip-link pattern: clipped out of the layout, still in
 * the accessibility tree and still in the tab order, and — via
 * `:focus-within` in the injected stylesheet — visible the moment a keyboard
 * user reaches them. A screen-reader user finds them either way, because
 * clipping does not remove an element from the accessibility tree the way
 * `display: none` does.
 *
 * `controls="visible"` opts into ordinary flow for a consumer who wants
 * pointer-visible buttons and will style them.
 */
const VISUALLY_HIDDEN_UNTIL_FOCUS: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  border: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
};

const VISUALLY_HIDDEN: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  border: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
};

/** Reference comparison: React reuses DOM nodes for keyed children. */
function sameNodes(
  previous: ReadonlyArray<HTMLElement | null> | null,
  next: ReadonlyArray<HTMLElement | null>,
): boolean {
  if (previous?.length !== next.length) return false;

  return previous.every((node, index) => node === next[index]);
}

/**
 * Human label for a leaf.
 *
 * This is the leaf index plus one, which is the printed page number only for a
 * book with no front matter (H5.3). The seam for real labels is here: when the
 * owner decides on a public page-label API, this is the one place that has to
 * consult it — `defaultLiveText` never does the arithmetic itself.
 */
function pageLabel(index: number): string {
  return String(index + 1);
}

function defaultLiveText(page: number, pageCount: number, info?: LiveRegionInfo): string {
  if (pageCount <= 0) return 'Book';

  const visible = info && info.pages.length > 0 ? info.pages : [page];
  const first = visible[0] ?? page;
  const second = visible[1];

  // With a cover, leaf 0 is not "page 1" — it is the front of the book, and the
  // final lone leaf is its back.
  if (info?.hardCovers === true && second === undefined) {
    if (first === 0) return 'Front cover';
    if (pageCount > 1 && first === pageCount - 1) return 'Back cover';
  }

  if (second !== undefined) {
    return `Pages ${pageLabel(first)} and ${pageLabel(second)} of ${pageCount}`;
  }

  return `Page ${pageLabel(first)} of ${pageCount}`;
}

// `unknown`, not `void`: a React 19 ref callback may return its own cleanup.
type PageRef = ((el: HTMLElement | null) => unknown) | { current: HTMLElement | null } | null;

/**
 * Keep the consumer's own ref on a page element working: the engine needs the
 * node too, so both refs are called.
 *
 * A cleanup the consumer returned is called INSTEAD of `ref(null)`, which is
 * React 19's contract: a callback that returns one never expects `null`. It is
 * kept here rather than returned to React, because React 18 warns about a ref
 * that returns a function.
 */
function composeRefs(
  collect: (el: HTMLElement | null) => void,
  existing: PageRef,
): (el: HTMLElement | null) => void {
  if (!existing) return collect;

  let detach: unknown;

  return (el) => {
    collect(el);

    if (typeof existing !== 'function') {
      existing.current = el;
    } else if (el === null && typeof detach === 'function') {
      const run = detach as () => void;
      detach = undefined;
      run();
    } else {
      detach = existing(el);
    }
  };
}

/** React 19 made `ref` a prop; before that it sits beside `props`. */
const REF_IS_A_PROP = Number.parseInt(version, 10) >= 19;

/**
 * The ref the consumer put on a page. Each React warns when it is read from the
 * other's place, so only the right one is touched. A string ref (React 18)
 * belongs to the component that wrote it and cannot be called from here.
 */
function refOf(element: ReactElement): PageRef {
  const { ref } = (REF_IS_A_PROP ? element.props : element) as { ref?: PageRef | string };
  return typeof ref === 'string' ? null : (ref ?? null);
}

/** Stable identity: a literal here would re-run the effect every render. */
const EMPTY_ANCHORS: number[] = [0];

interface PageList {
  /** What React renders: one element per page, and two for a page in transition. */
  list: ReactElement[];
  /** How many pages that is. */
  count: number;
  /** For each component page, by key, whether the window wants its placeholder. */
  lazy: Map<string, boolean>;
  /** The indexes of the pages whose node to load is a separate placeholder. */
  placeholders: Set<number>;
  /**
   * Whether a page is mounted twice only because the engine still holds the
   * other one. Asked of what changed and not of the number of elements, so that
   * a list made again after the engine took this one can never say so again.
   */
  inTransition: boolean;
  /** The keys that more than one component page of a lazy book has. */
  repeated: string[];
  /** Every element of `list`, by key, with what it was made from. */
  made: ReadonlyMap<string, MadeElement>;
}

interface MadeElement {
  leaf: ReactElement;
  far: boolean;
  ref: PageRef;
  element: ReactElement;
}

function wrapChildren(
  children: ReactNode,
  anchors: number[],
  lazyRadius: number | undefined,
  pagesPerSpread: number,
  /** `PageList.lazy` of the pages the engine holds. */
  loaded: ReadonlyMap<string, boolean>,
  refFor: (index: number, existing: PageRef) => (el: HTMLElement | null) => void,
  placeholderRefFor: (index: number) => (el: HTMLElement | null) => void,
  /** `PageList.made` of the list before. */
  made: ReadonlyMap<string, MadeElement>,
): PageList {
  // `lazyRadius` is documented in SPREADS, but the window used to be measured
  // in pages from the spread HEAD. In landscape that is off by a whole leaf:
  // with `lazyRadius={1}` on spread [2, 3], page 4 sits at distance 2 and page
  // 5 at distance 3, so BOTH leaves of the very next spread were still
  // placeholders while the turn to them animated — the reader watched blank
  // paper turn over.
  //
  // Measuring from the nearest VISIBLE page, with the radius scaled by the
  // pages a spread holds in this orientation, makes one radius mean one spread
  // in both. The scale is the orientation's, not the current spread's: a cover
  // shows one leaf, but the spread it opens onto has two.
  const reach = lazyRadius !== undefined ? lazyRadius * pagesPerSpread : 0;

  // `Children.map` scopes the key of every RETURNED element to the array its
  // child came from, so two mapped lists may both start at key 0 as they may
  // under any other React parent. Every child returns one, `null` and booleans
  // included: an empty slot is a blank page, and dropping it would renumber the
  // pages after it under readers' saved positions.
  //
  // Only the scoped keys are taken from it. The child itself is used as it was
  // written, because `map` hands back a copy and reads its `ref` to make one.
  const leaves: ReactElement[] = [];
  const keys = Children.map(children, (child) => {
    leaves.push(isValidElement(child) ? child : <div>{child}</div>);
    return <i key={(isValidElement(child) ? child.key : null) ?? undefined} />;
  });
  const list: ReactElement[] = [];
  const lazy = new Map<string, boolean>();
  const placeholders = new Set<number>();
  /** How often each key has been seen. */
  const seen = new Map<string, number>();
  const repeated: string[] = [];
  const making = new Map<string, MadeElement>();
  /**
   * The element made for the same child last time, if nothing about it is new.
   * React then skips the page. When only the window moves that is every page but
   * the few that cross its edge.
   */
  const add = (
    id: string,
    leaf: ReactElement,
    far: boolean,
    ref: PageRef,
    make: () => ReactElement,
  ): void => {
    const last = made.get(id);
    const same = last?.leaf === leaf && last.far === far && last.ref === ref;
    const element = same ? last.element : make();
    making.set(id, { leaf, far, ref, element });
    list.push(element);
  };

  leaves.forEach((leaf, index) => {
    const key = String(keys?.[index]?.key);
    const repeats = seen.get(key) ?? 0;
    seen.set(key, repeats + 1);
    const far =
      lazyRadius !== undefined && Number.isFinite(lazyRadius)
        ? Math.min(...anchors.map((page) => Math.abs(index - page))) > reach
        : false;
    const addPage = (id: string): void => {
      const ref = refFor(index, refOf(leaf));
      add(id, leaf, false, ref, () =>
        cloneElement(leaf as ReactElement<{ ref?: PageRef }>, { key: id, ref }),
      );
    };
    // The page's own `className` / `style`. The engine adds its classes
    // (`stf__item`, `--soft`, `--shown`) to this same node with `classList`; a
    // placeholder without `className` made React rewrite the `class` attribute
    // on the way in AND out of the window, wiping them — the
    // `.stf__item::before` paper layer included. Equal props mean React never
    // touches the attribute.
    //
    // `data-density` for a different reason: the engine reads it once, when
    // the leaf is loaded, and a leaf loaded as a placeholder would stay soft.
    const own = leaf.props as {
      className?: unknown;
      style?: unknown;
      'data-density'?: unknown;
    };
    const addPlaceholder = (type: string, id: string, ref: PageRef): void => {
      add(id, leaf, true, ref, () =>
        createElement(type, {
          key: id,
          className: own.className,
          style: own.style,
          'data-density': own['data-density'],
          'data-flipbook-lazy': '1',
          'aria-hidden': 'true',
          ref,
        }),
      );
    };

    // One identity per leaf, whether or not it is currently inside the lazy
    // window: the same key and the same element TYPE. React replaces the node
    // when either changes, and the load effect then has to rebuild the whole
    // PageCollection. The placeholder carries none of the page's own props, so
    // its content stays unmounted — which is the point of lazy mounting.
    if (typeof leaf.type === 'string') {
      if (far) addPlaceholder(leaf.type, key, refFor(index, null));
      else addPage(key);
      return;
    }

    // A component has no host type to match, so its placeholder is another
    // node, under a key of its own: a page's always starts with a dot, put
    // there by `Children.map`, so no key of the consumer's can be the same. The one the engine holds stays mounted
    // beside the one that is to replace it until the engine has let go of it:
    // that waits for a turn to end, and React must not decide it by unmounting.
    //
    // Two pages with one key are the consumer's mistake, which React reports
    // and renders all the same. Here each needs an identity: with a shared one,
    // the engine's node of the first was looked up as that of the second. No
    // key made by `Children.map` has a plus after a colon.
    const id = repeats > 0 && lazyRadius !== undefined ? `${key}:+${repeats}` : key;
    if (id !== key && repeats === 1) repeated.push(String(leaf.key));
    const held = loaded.get(id);
    lazy.set(id, far);
    if (far) placeholders.add(index);
    if (!far || held === false) addPage(id);
    if (far || held === true) addPlaceholder('div', `lazy${id}`, placeholderRefFor(index));
  });

  return {
    list,
    count: leaves.length,
    lazy,
    placeholders,
    inTransition: [...lazy].some(([id, far]) => loaded.get(id) === !far),
    repeated,
    made: making,
  };
}

export const HTMLFlipBook = forwardRef<FlipBookHandle | null, Omit<HTMLFlipBookProps, 'ref'>>(
  function HTMLFlipBook(props, ref) {
    const {
      children,
      className,
      style,
      page: controlledPage,
      onPageChange,
      onChangeOrientation,
      onChangeState,
      onReady,
      onLoaded,
      onPagesChanged,
      onTurnRejected,
      onTurnProgress,
      pageTransition = 'animate',
      controls = 'auto',
      controlLabels = { previous: 'Previous page', next: 'Next page' },
      useKeyboard = true,
      lazyRadius,
      liveRegion = true,
      liveRegionText = defaultLiveText,
      // Localisable: VoiceOver and NVDA substitute this for the role, so a
      // hardcoded English string is worse than none for a non-English book.
      roleDescription = 'book',
      'aria-label': ariaLabel = 'Flipbook',
    } = props;

    const rootRef = useRef<HTMLDivElement>(null);
    const controlsRef = useRef<HTMLDivElement>(null);
    const engineRef = useRef<PageFlip | null>(null);
    /** Puts the engine's classes back after React rewrites a leaf's `class`. */
    const leafClasses = useRef<LeafClassGuard | null>(null);
    /** The newest `style`, and the one the engine found on the root when it was built. */
    const styleHold = useRef(style);
    const builtStyle = useRef(style);
    const onPagesChangedHold = useRef(onPagesChanged);
    // Publish only committed props, before layout effects can call destroy()
    // and before the previous engine's passive cleanup restores its styles.
    useInsertionEffect(() => {
      styleHold.current = style;
      onPagesChangedHold.current = onPagesChanged;
    }, [style, onPagesChanged]);
    /**
     * One slot per child, by INDEX. `null` after commit means that child never
     * called its ref — see the children effect.
     */
    const slotsRef = useRef<Array<HTMLElement | null | undefined>>([]);
    /** The same for the placeholders of component pages, which are nodes of their own. */
    const placeholderSlots = useRef<Array<HTMLElement | null | undefined>>([]);
    /** Which of the two the lazy window wants, for the pages now rendered. */
    const placeholders = useRef<ReadonlySet<number>>(new Set());
    /** `PageList.lazy` of the pages the engine holds. */
    const loadedLazy = useRef<ReadonlyMap<string, boolean>>(new Map());
    /** Set while the engine holds a page the window has moved past, for a turn's sake. */
    const swapWaiting = useRef(false);
    /** Hides the pages mounted beside the engine's: next in line, or let go. */
    const waiting = useRef<WaitingPages | null>(null);
    /** The pointers now pressed on the book, with the timer that will forget each. */
    const pressed = useRef(new Map<number, ReturnType<typeof setTimeout>>());
    /** The turn has reached its page. Until its `read`, unless a listener threw. */
    const turnLanded = useRef(false);
    /**
     * Whether a load would take a turn, a drag or a press away from the reader,
     * who sees real pages meanwhile. One who sees a placeholder is better off
     * with the page: turning on steadily, they would see nothing else, because
     * each turn lands the one before it and the book never comes to rest.
     *
     * Every one of them ends: a turn and a drag with `read` or, if a listener
     * throws as they land, with the new page; a press with its release or its timer.
     * A corner peeled by a hovering mouse is none of them. It says nothing when
     * it has opened and may stay for good, and the next move peels it again.
     */
    const readerIsTurning = useCallback(
      (engine: PageFlip): boolean =>
        engine.getVisiblePages().every((page) => {
          const { current } = placeholders.current.has(page) ? placeholderSlots : slotsRef;
          return engine.getPageElement(page) === current[page];
        }) &&
        (pressed.current.size > 0 ||
          (engine.getState() === 'user_fold' && !turnLanded.current) ||
          (engine.getState() !== 'fold_corner' && engine.isAnimating())),
      [],
    );
    /** Stop listening for presses and forget those held. */
    const stopPresses = useRef<(() => void) | null>(null);
    const childCount = useRef(0);
    /** Monotonic stamp; `pages.gen` matches once the filling commit has run. */
    const slotGeneration = useRef(0);
    /** The generation whose nodes the load effect has read. */
    const loadedGeneration = useRef(0);
    /**
     * Bumped when the engine no longer holds the pages React rendered: a page
     * component replaced its host element, or a listener's swap won over ours.
     */
    const [reloads, setReloads] = useState(0);
    /**
     * Bumped whenever the engine receives a collection. A rebuild can leave
     * every other state value as it was (a remount at page 0) while the engine,
     * and so every answer read from it, is new.
     */
    const [loads, setLoads] = useState(0);
    /** `PageList.made` of the pages now rendered. */
    const madeElements = useRef<PageList['made']>(new Map());
    const warnedOfRepeated = useRef(new Set<string>());
    /** In React's place, which sees the pages of a lazy book under other keys. */
    const warnOfRepeated = useCallback((repeated: readonly string[]): void => {
      for (const key of repeated) {
        if (warnedOfRepeated.current.has(key) || !isDevelopment()) continue;
        warnedOfRepeated.current.add(key);
        console.error(
          `[flipbook] Two pages have the same key, \`${key}\`. Give each page a key of its ` +
            'own, or a page can lose its state when pages are added, moved or removed.',
        );
      }
    }, []);
    /** Bumped when the engine has let go of pages kept mounted for it. */
    const [releases, setReleases] = useState(0);

    /**
     * The page nodes, or a thrown error naming the child that could not be
     * reffed. Never a SHORTER list: a short list is the silent misalignment
     * this exists to make impossible.
     */
    const readNodes = useCallback((): HTMLElement[] => {
      const slots = slotsRef.current;
      const missing: number[] = [];
      const nodes: HTMLElement[] = [];

      for (let i = 0; i < childCount.current; i += 1) {
        const node = (placeholders.current.has(i) ? placeholderSlots.current : slots)[i];
        if (node == null) missing.push(i);
        else nodes.push(node);
      }

      if (missing.length > 0) {
        throw new PageFlipError(
          `HTMLFlipBook: ${missing.length} page element(s) never reached the engine ` +
            `(child index ${missing.join(', ')}). A page child must render a host element ` +
            `and forward its ref. Wrap a component child in a <div>, or forward the ref.`,
          'DETACHED_PAGE',
        );
      }

      return nodes;
    }, []);
    /** Page nodes currently loaded into the engine. */
    const loadedNodes = useRef<HTMLElement[] | null>(null);
    /**
     * The nodes on their way into the engine, while `updateFromHtml` runs. The
     * `pagesChanged` that says they arrived moves them to `loadedNodes`: a
     * `changeState` listener can run first, and what it does (load other pages,
     * destroy the book) makes the engine drop this swap without a word.
     */
    const arrivingNodes = useRef<HTMLElement[] | null>(null);
    /**
     * Where React attached each page element, and so where it will look for it
     * to move or remove it. An engine load can take the element elsewhere, and
     * React then throws `NotFoundError`.
     */
    const leafHomes = useRef(new WeakMap<HTMLElement, ParentNode>());
    // The slots of one kind have holes where the page is of the other kind.
    const sendHome = useCallback((leaves: Iterable<HTMLElement | null | undefined>): void => {
      for (const leaf of leaves) {
        if (leaf == null) continue;
        const home = leafHomes.current.get(leaf);
        if (parentOf(leaf) !== home) home?.appendChild(leaf);
      }
    }, []);
    /**
     * THE FOCUS ON A TURN, in one rule.
     *
     * A page that turns away can hold the focus. A browser takes it off a hidden
     * page at the end of the frame that hides it, and the reader is back at the
     * top of the document. So the book takes the focus itself:
     *
     * - in the effect of the render that follows the turn, before the page gets
     *   `inert`. Moving the focus runs the consumer's `blur` listeners, and those
     *   are to be the ones rendered for the new page. The browser may have been
     *   first by then, without a word: hence the record made on the turn;
     * - from a control on a page that is away;
     * - or from nothing, if a page had it at the turn and nothing but the pages
     *   have had it since, in any tree around the book. Also if the book is back on
     *   that page: the browser does not give back what it took. But not if it went
     *   to a page that is in sight now, and was not away then: only the consumer
     *   took it from there. The page may have been too new for the engine then.
     *
     * It never focuses anything but its own root: what the consumer does in
     * `focus` and `blur` listeners would answer that.
     */
    const rescue = useRef<Rescue | null>(null);
    /** Turns the engine has reported, and those of them that are rendered. */
    const turns = useRef(0);
    const [renderedTurns, setRenderedTurns] = useState(0);
    /** How many `flip` events are with the consumer, whose handler may turn back. */
    const deciding = useRef(0);
    /** Whether a `blur` listener turned the book as this render took the focus. */
    const turnedOnBlur = useRef(false);
    const isOnPage = useCallback((element: Element | null): element is Element => {
      const host = pageHostRef.current;
      return host !== null && holds(host, element);
    }, []);
    /** Whether the page it is on shows. `null` for one that is not loaded and does not wait. */
    const isInSight = useCallback((element: Element): boolean | null => {
      const engine = engineRef.current;
      if (engine === null || engine.isDestroyed()) return null;
      const index = pagesIn(engine).findIndex((page) => page !== null && holds(page, element));
      if (index !== -1) return engine.getVisiblePages().includes(index);
      return waiting.current?.hides(element) === true ? false : null;
    }, []);
    /** Hear and do nothing more about the last turn. */
    const dropRescue = useCallback((): void => {
      rescue.current?.stop();
      rescue.current = null;
    }, []);
    const recordFocus = useCallback((): void => {
      const root = rootRef.current;
      if (root === null || !isAttached(root)) return;
      const trees = treesAround(root);
      if (!isOnPage(focusIn(trees) ?? null)) return;
      dropRescue();
      const follow = (): void => {
        const now = focusIn(trees) ?? null;
        if (!isOnPage(now)) own.cancelled = true;
        else own.arrived = isInSight(now) === false ? null : now;
      };
      // To a shadow host around the book, which no `focusin` tells of.
      const leave = (event: Event): void => {
        const to = (event as FocusEvent).relatedTarget as Element | null;
        if (to !== null && !isOnPage(to)) own.cancelled = true;
      };
      const own: Rescue = {
        cancelled: false,
        arrived: null,
        stop: () => {
          for (const { tree } of trees) {
            tree.removeEventListener('focusin', follow, true);
            tree.removeEventListener('focusout', leave, true);
          }
        },
      };
      rescue.current = own;
      for (const { tree } of trees) tree.addEventListener('focusin', follow, true);
      trees[0]?.tree.addEventListener('focusout', leave, true);
    }, [isOnPage, isInSight, dropRescue]);
    const settleFocus = useCallback((): void => {
      const own = rescue.current;
      dropRescue();
      const root = rootRef.current;
      if (root === null || !isAttached(root)) return;
      const focused = focusIn(treesAround(root));
      if (focused === undefined) return;
      // A control that has the focus now is judged by itself, as in 3.2.3.
      if (focused !== null) {
        if (!isOnPage(focused) || isInSight(focused) !== false) return;
      } else {
        if (own === null || own.cancelled) return;
        // A retained editor can disappear along with its enclosing panel.
        // A deliberate blur of a still-visible editor must leave focus alone.
        if (
          own.arrived !== null &&
          isInSight(own.arrived) === true &&
          !Element.prototype.closest.call(own.arrived, '[hidden]')
        )
          return;
      }
      root.focus({ preventScroll: true });
    }, [isOnPage, isInSight, dropRescue]);
    // Also when `<Activity>` hides the book: what happens until it is shown again
    // goes unheard.
    useEffect(() => dropRescue, [dropRescue]);
    /** Hide every page React has mounted, but for those the engine holds. */
    const hideAllBut = useCallback(
      (nodes: readonly HTMLElement[]): void => {
        const held = new Set(nodes);
        waiting.current ??= waitingPages();
        const mounted = [...slotsRef.current, ...placeholderSlots.current].filter(
          (page): page is HTMLElement => page != null,
        );
        const hiding = mounted.filter((page) => !held.has(page));
        // One that has just been mounted may have taken the focus, and loses it by
        // this: whatever became of the focus before.
        const root = rootRef.current;
        const focused = root && isAttached(root) ? focusIn(treesAround(root)) : null;
        if (focused && hiding.some((page) => holds(page, focused))) recordFocus();
        waiting.current.hide(hiding);
      },
      [recordFocus],
    );
    const pageRefs = useRef<
      Array<{ existing: PageRef; ref: (el: HTMLElement | null) => void } | undefined>
    >([]);
    /**
     * The ref for the page at `index`: fills its slot, then calls the
     * consumer's own. The same function is returned while the consumer's ref is
     * the same, because React detaches and re-attaches a ref whose identity
     * changed, and a new one per render did that to a stable consumer ref on
     * every turn.
     */
    const collectInto = useCallback(
      (
        slots: { current: Array<HTMLElement | null | undefined> },
        index: number,
        el: HTMLElement | null,
      ) => {
        slots.current[index] = el;
        const home = el && parentOf(el);
        if (home) leafHomes.current.set(el, home);
        // The list is already loaded, so this attach is not its commit: the
        // page component swapped its host element (a loading state, say). No
        // dependency of the load effect changed, so it has to be told.
        if (
          el !== null &&
          loadedGeneration.current === slotGeneration.current &&
          loadedNodes.current !== null &&
          loadedNodes.current[index] !== el
        ) {
          setReloads((n) => n + 1);
        }
      },
      [],
    );
    const refFor = useCallback(
      (index: number, existing: PageRef) => {
        const cached = pageRefs.current[index];
        if (cached?.existing === existing) return cached.ref;

        const ref = composeRefs((el) => collectInto(slotsRef, index, el), existing);
        pageRefs.current[index] = { existing, ref };
        return ref;
      },
      [collectInto],
    );
    const placeholderRefs = useRef<Array<((el: HTMLElement | null) => void) | undefined>>([]);
    const placeholderRefFor = useCallback(
      (index: number) =>
        (placeholderRefs.current[index] ??= (el) => collectInto(placeholderSlots, index, el)),
      [collectInto],
    );
    /**
     * `pageFlip().destroy()` without unmount is a supported handle path (P3).
     * The engine-effect cleanup never runs, so `engineRef` would keep a dead
     * instance and the next collection pass called `getBlockElement()` —
     * uncaught `DESTROYED` out of a `useEffect`.
     */
    const pageHostRef = useRef<HTMLElement | null>(null);
    /**
     * `pageFlip().loadFromHTML()` builds a new `.stf__block`, and the portal is
     * still in the old one. Point it at the new block, with every leaf back
     * where React expects it first. React then renders the pages there, and the
     * load effect hands them to the engine: the children win over whatever the
     * caller loaded, as they do over `updateFromHtml`.
     */
    const followBlock = useCallback(
      (engine: PageFlip): void => {
        if (pageHostRef.current === null || engine.isDestroyed()) return;
        const block = engine.getBlockElement();
        if (block === pageHostRef.current) return;
        sendHome(slotsRef.current);
        sendHome(placeholderSlots.current);
        pageHostRef.current = block;
        setPageHost(block);
      },
      [sendHome],
    );
    const retiredRef = useRef(false);
    const retireIfDestroyed = useCallback(
      (engine: PageFlip): boolean => {
        if (!engine.isDestroyed()) return false;
        retiredRef.current = true;
        stopPresses.current?.();
        dropRescue();
        leafClasses.current?.stop();
        waiting.current?.release();
        loadedNodes.current = null;
        if (engineRef.current === engine) {
          engineRef.current = null;
        }
        if (rootRef.current !== null) {
          restoreOwnStyle(rootRef.current, builtStyle.current, styleHold.current, HOST_STYLES);
        }
        pageHostRef.current = null;
        setPageHost(null);
        setPageCount(0);
        setEnginePage(0);
        setAnnounced('');
        onPagesChangedHold.current?.({
          page: 0,
          pageCount: 0,
          orientation: 'landscape',
          visiblePages: [],
        });
        return true;
      },
      [dropRescue],
    );
    /**
     * The rendered leaves, STAMPED with the generation they were built for.
     * R-1b.
     *
     * Comparing lengths was not proof of freshness, and the failure was the
     * ordinary case rather than an edge: `childCount.current` is advanced in
     * the children effect of the SAME commit while `pages` still holds the
     * previous list, so whenever the child count is unchanged the two are
     * trivially equal. `children` is a fresh array identity on every parent
     * render, so a turn — which re-renders the parent, and which React 18
     * batches together with the consumer's own `onPageChange` setState —
     * republished an empty slot array and then let the inert effect read it.
     *
     * Measured: a book with `onPageChange` threw on its FIRST turn; the same
     * book without it walked cleanly. Identity of a monotonic stamp is the only
     * thing that actually says "these slots belong to this list".
     */
    const [pages, setPages] = useState<
      { gen: number } & Pick<PageList, 'list' | 'lazy' | 'inTransition'>
    >({
      gen: 0,
      list: [],
      lazy: new Map(),
      inTransition: false,
    });
    const [hydrated, setHydrated] = useState(false);
    /**
     * The engine's `.stf__block`. Pages are portalled into it so React's idea of
     * their parent matches the DOM: the engine used to move them out of the
     * root element, and any later React removal/reorder threw NotFoundError.
     */
    const [pageHost, setPageHost] = useState<HTMLElement | null>(null);
    const [enginePage, setEnginePage] = useState(props.initialPage ?? 0);
    const [pageCount, setPageCount] = useState(0);
    // The live region's text, held separately from `currentPage`/`pageCount` so
    // it can stay empty until a turn actually commits.
    const [announced, setAnnounced] = useState('');
    const didAnnounce = useRef(false);
    /**
     * Landscape shows two leaves, portrait one, and the engine decides which —
     * so both the announcement and the inert set have to follow the engine's
     * orientation rather than a prop. Seeded to the engine's value at load and
     * kept current by `changeOrientation`.
     */
    const [orientation, setOrientation] = useState<PageOrientation>('landscape');

    const hardCovers = props.hardCovers === true;
    // `enginePage`, not the `page` prop: the engine's index is always the FIRST
    // leaf of the spread, while a controlled `page` may name either leaf of it.
    // Memoised so both the live region and the inert effect can depend on it by
    // identity; recomputed on every render it would re-announce constantly.
    // ASK THE ENGINE. This used to call a local `spreadPages()` that
    // reimplemented `createSpread`'s rules — portrait is one leaf, landscape
    // pairs, a cover stands alone — because the collection's spread table was
    // `protected`. `usePageFlip` kept a third copy for `canGoNext`, and it had
    // already drifted: it reported no forward turn on a two-leaf hard-cover
    // book. One owner, one answer.
    //
    // Depends on `pageCount` and `orientation` as well as `enginePage` because
    // those are what change under it; the engine is the source of the value.
    // VALUE-STABLE, not merely memoised (BUG-1). `getVisiblePages()` returns
    // a fresh defensive array on every call (C6), and this memo re-runs on
    // `pages` — which the lazy-window effect itself sets. With `lazyRadius`
    // on, that closed a loop the memo alone cannot break: setPages → new
    // `pages` → new array reference → new `lazyAnchors` → the lazy effect
    // re-runs → setPages → … — heap exhaustion on MOUNT, no flip required.
    // Re-using the previous array whenever the CONTENTS are unchanged makes
    // every downstream dependency see a settled value and the loop terminate,
    // for the whole set, not just the empty-anchors path.
    const visiblePagesRef = useRef<number[]>([]);
    const visiblePages = useMemo(() => {
      const engine = engineRef.current;
      const next = engine && !engine.isDestroyed() ? engine.getVisiblePages() : [];
      const prev = visiblePagesRef.current;
      if (prev.length === next.length && prev.every((leaf, i) => leaf === next[i])) {
        return prev;
      }
      visiblePagesRef.current = next;
      return next;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enginePage, pageCount, orientation, hardCovers, pages, loads]);

    /**
     * R-3. Boundaries are asked of the SPREAD, not the head index.
     *
     * `enginePage` is `spread[0]`, so on the final landscape spread [4, 5] of a
     * six-page book it is 4 — below `pageCount - 1` — and the next control
     * stayed enabled at the end of every landscape book. That is the invariant
     * packages/core/AGENTS.md documents ("turns are bounded by spreads, not page indices"),
     * and it bit worst for the browse-mode reader these controls exist for.
     */
    const atStart = pageCount <= 0 || enginePage <= 0;
    const atEnd = pageCount <= 0 || (visiblePages[visiblePages.length - 1] ?? 0) >= pageCount - 1;

    // Read through a ref: an inline `liveRegionText` is a new function every
    // render, and as a dependency it announced a page on any parent re-render.
    const liveRegionTextHold = useRef(liveRegionText);
    liveRegionTextHold.current = liveRegionText;

    useEffect(() => {
      // Skip the first settled render: announcing the spread the reader has not
      // turned to yet is noise, and it fires for every book on the page.
      if (pageCount <= 0) {
        setAnnounced('');
        return;
      }
      if (!didAnnounce.current) {
        didAnnounce.current = pageCount > 0;
        return;
      }
      // The page the book is ON, not the one a controlled `page` asks for: that
      // one may still be turning, or be past the end of the book.
      setAnnounced(
        liveRegionTextHold.current(enginePage, pageCount, {
          pages: visiblePages,
          orientation,
          hardCovers,
        }),
      );
    }, [enginePage, pageCount, visiblePages, orientation, hardCovers]);
    const settings = pickSettings(props);
    const remountKey = remountKeyOf(props);

    // Handlers are dispatched through a ref so `bindHandlers` is stable. With
    // the props in the dependency list, an inline `onFlip={(e) => …}` gave the
    // load effect a new identity on every render — and a flip always causes a
    // render — so the whole PageCollection was torn down and rebuilt on each
    // turn, mid-animation.
    const eventHandlersRef = useRef<Handlers>({
      onPageChange,
      onChangeOrientation,
      onChangeState,
      onReady,
      onLoaded,
      onPagesChanged,
      onTurnRejected,
      onTurnProgress,
    });

    useEffect(() => {
      eventHandlersRef.current = {
        onPageChange,
        onChangeOrientation,
        onChangeState,
        onReady,
        onLoaded,
        onPagesChanged,
        onTurnRejected,
        onTurnProgress,
      };
    });

    /** Every consumer handler is called here, so that its errors stay its own. */
    const notify = useCallback(
      <K extends keyof Handlers>(name: K, payload: Parameters<NonNullable<Handlers[K]>>[0]) => {
        const handler = eventHandlersRef.current[name] as
          ((value: typeof payload) => void) | undefined;
        try {
          handler?.(payload);
        } catch (error: unknown) {
          if (error instanceof PageFlipError) consumerErrors.add(error);
          throw error;
        }
      },
      [],
    );
    /** Whether `onTurnRejected` is running. */
    const rejecting = useRef(false);
    /**
     * Report a refusal, unless it is of a turn asked for from inside
     * `onTurnRejected` itself. The caller has its `false`; reporting it as well
     * made a consumer who retries there recurse until the stack overflowed.
     */
    const reportRejection = useCallback(
      (info: TurnRejected) => {
        if (rejecting.current) return;
        rejecting.current = true;
        try {
          notify('onTurnRejected', info);
        } finally {
          rejecting.current = false;
        }
      },
      [notify],
    );

    /**
     * Set while `onPageChange` is told where a controlled book opened, with
     * whether a turn was refused meanwhile. The book has not been read yet and
     * `page` still says where it is, so a turn asked for from inside that call
     * would only be turned back, with the reader and the listener seeing both.
     *
     * Only a turn that is over at once, and only where `page` answers at once.
     * If either takes time, a consumer who follows the turn gets there first.
     */
    const opening = useRef<{ refused: boolean } | null>(null);
    const transitionHold = useRef(pageTransition);
    transitionHold.current = pageTransition;
    const refusedByOpening = useCallback((engine: PageFlip): boolean => {
      if (opening.current === null) return false;
      const answersAtOnce =
        firstControlledApply.current ||
        transitionHold.current === 'instant' ||
        !turnsAnimate(engine);
      if (!answersAtOnce) return false;
      opening.current.refused = true;
      return true;
    }, []);
    /** Report the opening, then, once, that it refused what was asked during it. */
    const reportOpening = useCallback(
      (engine: PageFlip): void => {
        const call = { refused: false };
        opening.current = call;
        try {
          notify('onPageChange', snapshotOf(engine));
        } finally {
          try {
            if (call.refused) {
              reportRejection({
                reason: 'superseded',
                direction: null,
                targetPage: null,
                landedOn: engine.getPageCount() > 0 ? engine.getCurrentPageIndex() : null,
              });
            }
          } finally {
            // Last: a listener that asks again from the report is refused too.
            opening.current = null;
          }
        }
      },
      [notify, reportRejection],
    );

    /** Counts engine events, so that `askEngine` can tell whether one fired. */
    const engineEvents = useRef(0);
    /**
     * Ask for a page, and find out what became of the request.
     *
     * `refused` is a request made while the engine is swapping pages or jumping.
     * The engine reports those itself, ONCE, however many there were. Reporting
     * them here as well handed a consumer who retries from `onTurnRejected` a
     * new refusal for every retry, until the stack overflowed.
     *
     * `overtaken` is a request that lost to a newer one, which the engine does
     * not report. Only a listener called during the request can have made that
     * newer one, so an engine event is what tells the two apart.
     */
    const askEngine = useCallback(
      (engine: PageFlip, page: number, animate: boolean): 'moved' | 'refused' | 'overtaken' => {
        const before = engineEvents.current;
        let moved: boolean;
        if (animate) {
          moved = engine.flipToPage(page);
        } else {
          // Returns nothing, refused or not. Where the book is, is the answer.
          engine.turnToPage(page);
          moved = engine.getVisiblePages().includes(page);
        }
        if (moved) return 'moved';
        return engineEvents.current === before ? 'refused' : 'overtaken';
      },
      [],
    );

    /**
     * D15. One failure contract for all four.
     *
     * `flipNext`/`flipPrev` returned `boolean` and never threw, while
     * `turnToPage`/`flipToPage` threw AFTER mount and were silent no-ops
     * BEFORE it — so the same call was an uncaught exception that took down the
     * React tree, or nothing at all, depending on timing the caller cannot see.
     * The repo's own example app used three of the four at once, which is the
     * honest signal that nothing was primary.
     *
     * The ref is the escape hatch; `page` + `onPageChange` is the primary path.
     * A refusal is reported through `onTurnRejected` like every other refusal,
     * so the boolean is a convenience rather than the only channel. The CORE
     * keeps its throw, where a caller can catch it.
     */
    const runHandle = useCallback(
      (page: number, animate: boolean): boolean => {
        leafClasses.current?.flush();
        const engine = engineRef.current;
        const destroyed = retiredRef.current || engine?.isDestroyed() === true;
        if (!engine || destroyed || engine.getPageCount() <= 0) {
          reportRejection({
            reason: 'notReady',
            direction: null,
            targetPage: page,
            landedOn: null,
            code: destroyed ? 'DESTROYED' : 'NOT_LOADED',
          });
          return false;
        }

        // A page the book cannot show, or shows already, is not a turn.
        if (
          opening.current !== null &&
          !(animate && turnsAnimate(engine)) &&
          engine.getPageElement(page) !== null &&
          !engine.getVisiblePages().includes(page) &&
          refusedByOpening(engine)
        ) {
          return false;
        }

        let outcome: ReturnType<typeof askEngine>;
        try {
          outcome = askEngine(engine, page, animate);
        } catch (error: unknown) {
          if (!isRefusal(error)) throw error;
          reportRejection({
            // R-4. Both of these are the caller naming a page the book cannot
            // show; neither is a SETUP failure. The mapping was inverted.
            reason:
              error.code === 'INVALID_PAGE' || error.code === 'PAGE_NOT_IN_SPREAD'
                ? 'invalidPage'
                : 'setup',
            direction: null,
            targetPage: page,
            landedOn: engine.getPageCount() > 0 ? engine.getCurrentPageIndex() : null,
            code: error.code,
          });
          return false;
        }

        if (outcome === 'overtaken') {
          reportRejection({
            reason: 'superseded',
            direction: null,
            targetPage: page,
            landedOn: engine.getPageCount() > 0 ? engine.getCurrentPageIndex() : null,
          });
        }
        return outcome === 'moved';
      },
      [askEngine, refusedByOpening, reportRejection],
    );

    const runRelative = useCallback(
      (direction: 'next' | 'prev', corner?: FlipCorner): boolean => {
        leafClasses.current?.flush();
        const engine = engineRef.current;
        // P3. `isDestroyed()` as well as a null ref. A consumer who calls
        // `pageFlip()!.destroy()` WITHOUT unmounting leaves `engineRef` set, and
        // the engine's own `turnRejected` reaches nobody — `destroy()` cleared
        // its listener set. So the handle returned `false` with no callback at
        // all, while the unmount path reported correctly. Same refusal, two
        // contracts, decided by how the engine happened to die.
        //
        // An EMPTY book is `notReady` too, as in `runHandle`. The engine would
        // call it a `boundary`, which tells the caller the reader is at the end.
        const destroyed = retiredRef.current || engine?.isDestroyed() === true;
        if (!engine || destroyed || engine.getPageCount() <= 0) {
          reportRejection({
            reason: 'notReady',
            direction,
            targetPage: null,
            landedOn: null,
            code: destroyed ? 'DESTROYED' : 'NOT_LOADED',
          });
          return false;
        }
        if (
          opening.current !== null &&
          !turnsAnimate(engine) &&
          engine.canTurn(direction) &&
          refusedByOpening(engine)
        ) {
          return false;
        }

        return direction === 'next'
          ? engine.flipNext(corner ?? FlipCorner.TOP)
          : engine.flipPrev(corner ?? FlipCorner.TOP);
      },
      [refusedByOpening, reportRejection],
    );

    const handle: FlipBookHandle = useMemo(
      () => ({
        pageFlip: () => {
          leafClasses.current?.flush();
          const engine = engineRef.current;
          if (!engine || engine.isDestroyed()) return null;
          return engine;
        },
        // R-5. These reported nothing when the engine was absent, while
        // `runHandle` reported `notReady` — two of the four methods refusing
        // silently, which is the contradiction D15 exists to remove. The engine
        // emits `turnRejected` itself when it IS present, so this only covers
        // the before-mount / after-unmount window it cannot see.
        flipNext: (corner?: FlipCorner) => runRelative('next', corner),
        flipPrev: (corner?: FlipCorner) => runRelative('prev', corner),
        turnToPage: (page: number) => runHandle(page, false),
        flipToPage: (page: number) => runHandle(page, true),
        cancelTurn: () => {
          const engine = engineRef.current;
          if (!engine || engine.isDestroyed() || retiredRef.current) return false;
          return engine.cancelTurn();
        },
        destroy: () => {
          const engine = engineRef.current;
          if (!engine || engine.isDestroyed() || retiredRef.current) return;
          engine.destroy();
          retireIfDestroyed(engine);
        },
      }),
      [runHandle, runRelative, retireIfDestroyed],
    );

    useImperativeHandle(ref, () => handle, [handle]);

    // MEMOISED. This feeds an effect dependency array, and a fresh array
    // literal every render re-runs that effect, which re-renders — an infinite
    // loop that shows up as a heap exhaustion, not as a failing assertion.
    //
    // Only a lazy window depends on the orientation, so other books do not
    // rebuild their page list when they rotate. Before the first load it is only
    // a guess, and the narrower window is the safe one.
    const pagesPerSpread =
      lazyRadius !== undefined && visiblePages.length > 0 && orientation === 'landscape' ? 2 : 1;
    const lazyAnchors = useMemo(() => {
      if (lazyRadius === undefined) return EMPTY_ANCHORS;
      const anchors = visiblePages.length > 0 ? visiblePages : EMPTY_ANCHORS;
      // A controlled jump lands outside the window, and the window only follows
      // once the turn has committed: without its target here, the reader
      // watched the book turn to a blank page.
      if (!Number.isInteger(controlledPage) || anchors.includes(controlledPage as number)) {
        return anchors;
      }
      const target = controlledPage as number;
      // Its spread holds one of its neighbours too. Which one depends on the
      // cover, a rule the engine owns, so both are mounted for the turn.
      return pagesPerSpread === 1
        ? [...anchors, target]
        : [...anchors, target - 1, target, target + 1];
    }, [lazyRadius, visiblePages, controlledPage, pagesPerSpread]);

    useEffect(() => {
      // D1. INDEX-KEYED SLOTS, not append order.
      //
      // `collect` was a bare push, so a child whose ref never fired simply did
      // not appear — and `cloneElement(el, { ref })` never fires for a
      // component that does not forward its ref. With SOME such children the
      // node list is shorter than the page list, `updateFromHtml` succeeds, and
      // every index this binding computes — `inert`, the live region,
      // `visiblePages` — is against a different list than the engine's. Pages
      // silently mis-inert and the announcement silently lies.
      //
      // The rule needed three examples and a README section to explain and
      // produced no runtime signal, which is what makes it an API defect rather
      // than a docs gap. A null slot after commit is now PROOF that a specific
      // child could not be reffed, so it throws and names the index.
      //
      // Order comes from the index, so the append-order reset dance and its
      // documented "bail out BEFORE clearing" hazard are gone, and StrictMode's
      // double-invoke is idempotent — slot `i` is simply written twice.
      //
      // The slots are not cleared here either. React nulls a slot when it
      // detaches that page and fills it when it attaches one, so between
      // commits they describe exactly what is in the DOM.
      const next = wrapChildren(
        children,
        lazyAnchors,
        lazyRadius,
        pagesPerSpread,
        loadedLazy.current,
        refFor,
        placeholderRefFor,
        madeElements.current,
      );
      madeElements.current = next.made;
      warnOfRepeated(next.repeated);

      // P2. NO WARNING HERE any more.
      //
      // This used to warn for any child whose `type` was not a string — which
      // fires for a `forwardRef` component that forwards its ref CORRECTLY, i.e.
      // exactly the pattern the docs recommend. A false positive on the
      // documented happy path teaches consumers to ignore our warnings.
      //
      // Whether a child reached the engine is answerable precisely, one commit
      // later, by whether its slot is still null — and `readNodes()` already
      // throws `DETACHED_PAGE` naming the index when it is. That is the signal;
      // this heuristic was a worse version of it fired earlier.
      const gen = (slotGeneration.current += 1);
      childCount.current = next.count;
      placeholders.current = next.placeholders;
      setPages({ gen, list: next.list, lazy: next.lazy, inTransition: next.inTransition });
    }, [
      children,
      lazyAnchors,
      lazyRadius,
      pagesPerSpread,
      refFor,
      placeholderRefFor,
      warnOfRepeated,
      releases,
    ]);

    const handlersBoundRef = useRef(false);
    /**
     * The FIRST controlled application is instant regardless of
     * `pageTransition`: a book mounting at `page={7}` should open there, not
     * animate through to it from page 0. A rotation counts as first again: the
     * layout moved, the reader did not.
     */
    const firstControlledApply = useRef(true);
    /**
     * The page a controlled ANIMATED turn is heading for, from the moment the
     * effect issues it until `read`. Two things read it: the effect, so a
     * re-run for the same target does not re-issue (and so snap) the turn in
     * flight, and the `read` handler, so a turn the engine abandoned (a live
     * resize) is issued again instead of leaving prop and book apart.
     */
    const controlledTurn = useRef<number | null>(null);
    /**
     * Set while the effect itself calls `flipToPage` / `turnToPage`. A turn
     * already in flight is committed first, synchronously, and its `flip`
     * reports a page the prop has moved past; forwarding it made
     * `onPageChange` feed that older page back into the consumer's state.
     */
    const applyingControlled = useRef<number | null>(null);
    /**
     * Announcements held back, or `null` to make them at once. Two moments hold
     * them. While the engine is being built, because a listener that destroys it
     * there makes the rest of its load throw. And while a controlled book opens:
     * the engine opens at the page it was built with and the binding then jumps
     * to `page`, so the consumer hears of the opening once the book is there.
     */
    const held = useRef<Array<() => void> | null>(null);
    /**
     * Set while a controlled opening still has to reach `onPageChange`, where
     * consumers sync a URL or a selection from. It comes after `onReady`,
     * `onLoaded` and `onPagesChanged`, and a listener of those that turns the
     * book has reported the page by then.
     */
    const openingUnreported = useRef(false);
    /**
     * Where the book was when its last page was taken away. A refilled engine
     * starts over at `initialPage`; the consumer last heard of this page, so
     * only an opening elsewhere is a change to them.
     */
    const emptiedAt = useRef<number | null>(null);
    /** Make them, until a listener destroys the book or loads other pages. */
    const release = useCallback(
      (engine: PageFlip, announcements: Array<() => void>): void => {
        const pagesHeld = pagesIn(engine);
        for (const announceNow of announcements) {
          if (engine.isDestroyed() || !sameNodes(pagesHeld, pagesIn(engine))) break;
          announceNow();
        }
        if (engineRef.current === engine) retireIfDestroyed(engine);
      },
      [retireIfDestroyed],
    );
    /**
     * The refused `page` already reported, with the page count that refused it.
     * The effect re-runs on every parent render, and a consumer that stores the
     * rejection in state renders BECAUSE of the report: an endless loop.
     */
    const rejectionReported = useRef<string | null>(null);
    /**
     * Where the reader was when the engine effect was torn down, for the same
     * remount key. React tears effects down and runs them again without a prop
     * change (`<Activity>` hiding the book, Fast Refresh), and that is not a
     * reason to lose the page. A changed key is: it opens at `initialPage`.
     */
    const resume = useRef<{ key: string; page: number } | null>(null);
    const [controlledRetry, setControlledRetry] = useState(0);
    /**
     * When the last real page turn happened, and how many engines this
     * component has built — together they detect the URL-sync footgun: a
     * consumer feeding `searchParams` into `initialPage` remounts the engine
     * on every turn (the turn writes the URL, the URL changes `initialPage`,
     * `initialPage` is remount-keyed). It looks like "the book flickers at
     * turn end" and cost the first integration a day (Puddlebend Issue 2).
     */
    const lastFlipAt = useRef(0);
    const engineBuilds = useRef(0);
    const lastInitialPage = useRef<number | undefined>(undefined);
    const bindHandlers = useCallback(
      (flip: PageFlip) => {
        if (handlersBoundRef.current) return;
        handlersBoundRef.current = true;
        // The engine can reorder our pages directly. Remember only our own
        // elements so a consumer's temporary collection is never retained.
        let order: ReadonlyArray<HTMLElement | null> = [];

        // Read when it is sent: an earlier listener may have moved the book.
        const announce = (name: 'onReady' | 'onLoaded' | 'onPagesChanged'): void => {
          const send = (): void => notify(name, snapshotOf(flip));
          if (held.current === null) send();
          else held.current.push(send);
        };

        // D18. Every handler receives the PAYLOAD. The engine's `on()` keeps its
        // `WidgetEvent` wrapper; the binding unwraps uniformly rather than for
        // one prop, which is the asymmetry ADR 0003 blamed for consumers binding
        // the wrong event.
        flip.on('flip', (e: WidgetEvent<FlipbookEventMap['flip']>) => {
          engineEvents.current += 1;
          lastFlipAt.current = Date.now();
          turnLanded.current = true;
          turns.current += 1;
          recordFocus();
          setEnginePage(e.data.page);
          // Two turns in one render can end on the index they began at, and the
          // effect that holds the book to `page` would not run: it has to.
          if (applyingControlled.current === null) setControlledRetry((n) => n + 1);
          setPageCount(e.data.pageCount);
          deciding.current += 1;
          try {
            if (held.current !== null) return;
            const target = applyingControlled.current;
            if (target !== null && !flip.getVisiblePages().includes(target)) return;
            openingUnreported.current = false;
            notify('onPageChange', e.data);
          } finally {
            // In the same render as what the consumer has set, and not in one that
            // its handler forces: it may yet turn the book back. But a turn that
            // it makes inside `flushSync` is rendered there, and counts this one
            // in, so the focus can move before the handler is done. As in 3.2.3.
            setRenderedTurns(turns.current);
            deciding.current -= 1;
          }
        });
        flip.on('changeOrientation', (e: WidgetEvent<FlipbookEventMap['changeOrientation']>) => {
          // A controlled leaf that rotation left off screen is restored, not
          // turned to.
          firstControlledApply.current = true;
          // Drives how many leaves count as "on screen".
          setOrientation(e.data.orientation === 'portrait' ? 'portrait' : 'landscape');
          const send = (): void =>
            notify('onChangeOrientation', { orientation: flip.getOrientation() });
          if (held.current === null) send();
          else held.current.push(send);
        });
        flip.on('changeState', (e: WidgetEvent<FlipbookEventMap['changeState']>) => {
          engineEvents.current += 1;
          turnLanded.current = false;
          // Not while the effect is inside its own `flipToPage`: that call
          // commits the turn it is retargeting first, and the `read` it emits
          // belongs to the OUTGOING turn. Taking it for the new one's end cleared
          // `controlledTurn` and queued a retry, which re-issued the same target
          // and committed the animation it had just started.
          if (e.data.state === 'read' && applyingControlled.current === null) {
            const target = controlledTurn.current;
            controlledTurn.current = null;
            // Abandoned short of its page: nothing else re-runs the effect,
            // because no dependency changed. Re-assert the prop.
            if (target !== null && !flip.getVisiblePages().includes(target)) {
              setControlledRetry((n) => n + 1);
            }
          }
          if (e.data.state === 'read' && swapWaiting.current) setReloads((n) => n + 1);
          notify('onChangeState', e.data);
        });
        flip.on('ready', () => {
          announce('onReady');
        });
        flip.on('loaded', () => {
          followBlock(flip);
          announce('onLoaded');
        });
        flip.on('pagesChanged', (e: WidgetEvent<FlipbookEventMap['pagesChanged']>) => {
          const arriving = arrivingNodes.current;
          const current = pagesIn(flip);
          if (arriving !== null && sameNodes(arriving, current)) {
            loadedNodes.current = arriving;
            order = arriving;
          } else {
            // Refreshing the same spread must not toggle inert. A custom
            // element can trigger that very refresh when inert changes.
            const next = current.map((node) => (node && leafHomes.current.has(node) ? node : null));
            if (flip.getVisiblePages().some((i) => next[i] !== order[i])) setLoads((n) => n + 1);
            order = next;
          }
          setPageCount(e.data.pageCount);
          // Re-derive the index too. A rebuild that shrinks the book below the
          // current index leaves the engine on a different leaf, and a
          // `pageCount` refreshed without it announced "Page 5 of 3" and inerted
          // the leaf the reader is actually looking at.
          //
          // The ENGINE is asked, not `e.data.page`: `replacePages` reports a
          // clamped, resolved index, but `updateFromHtml` — the path this
          // binding uses — reports the index it carried IN, before the new
          // collection refused it. `getCurrentPageIndex()` is the one value that
          // is true on both paths.
          setEnginePage(flip.getCurrentPageIndex());
          announce('onPagesChanged');
        });
        flip.on('turnRejected', (e: WidgetEvent<FlipbookEventMap['turnRejected']>) => {
          reportRejection(e.data);
        });
        flip.on('turnProgress', (e: WidgetEvent<FlipbookEventMap['turnProgress']>) => {
          notify('onTurnProgress', e.data);
        });
      },
      [notify, reportRejection, followBlock, recordFocus],
    );

    useEffect(() => {
      const root = rootRef.current;
      if (!root) return;

      // Dev-only, and only for an `initialPage` change — a `hardCovers` or
      // `injectStyles` remount near a turn is a legitimate layout change, not
      // the footgun.
      const initialPageChanged =
        engineBuilds.current > 0 && lastInitialPage.current !== props.initialPage;
      if (initialPageChanged && Date.now() - lastFlipAt.current < 1000 && isDevelopment()) {
        console.warn(
          '[flipbook] `initialPage` changed within 1s of a page turn, remounting the ' +
            'engine mid-read. This usually means initialPage is fed from the URL while ' +
            'onPageChange writes the URL — every turn then rebuilds the book (a flicker ' +
            'at animation end). Freeze the deep link at mount, or drive position with ' +
            'the controlled `page` prop instead.',
        );
      }
      engineBuilds.current += 1;
      lastInitialPage.current = props.initialPage;

      // A controlled `page` is not known to be in the book until the pages are
      // here, and may change before that: the load effect opens the book there,
      // and announces it as on any mount. Only an uncontrolled book resumes.
      const resumed =
        controlledPage === undefined && resume.current?.key === remountKey
          ? resume.current.page
          : undefined;
      const engine = new PageFlip(
        root,
        resumed === undefined ? settings : { ...settings, initialPage: resumed },
      );
      builtStyle.current = style;
      retiredRef.current = false;
      engineRef.current = engine;
      const guard = guardLeafClasses(engine, root, () => {
        // Raw destroy may never be followed by another React render.
        guard.stop();
        dropRescue();
        stopPresses.current?.();
        waiting.current?.release();
        restoreOwnStyle(root, builtStyle.current, styleHold.current, HOST_STYLES);
      });
      leafClasses.current = guard;
      handlersBoundRef.current = false;
      firstControlledApply.current = true;
      bindHandlers(engine);

      // Build the DOM shell with no leaves, so there is a portal target before
      // any page exists. Pages are handed to the engine by the effect below.
      const announcements: Array<() => void> = [];
      held.current = announcements;
      try {
        engine.loadFromHTML([]);
      } finally {
        held.current = null;
      }
      loadedNodes.current = [];

      const block = engine.getBlockElement();
      pageHostRef.current = block;
      setPageHost(block);
      setHydrated(true);
      release(engine, announcements);

      return () => {
        handlersBoundRef.current = false;
        firstControlledApply.current = true;
        retiredRef.current = false;
        const leaves = loadedNodes.current ?? [];
        if (engine.getPageCount() > 0) {
          resume.current = { key: remountKey, page: engine.getCurrentPageIndex() };
        }
        guard.stop();
        waiting.current?.release();
        // This runs after React has committed the render that caused it, so the
        // root already carries that render's `style`, and `destroy()` puts an
        // older one back. `display` is kept as it stands rather than taken from
        // `style`: React hides a book in `<Activity>` with it.
        const display = root.style.getPropertyValue('display');
        const priority = root.style.getPropertyPriority('display');
        engine.destroy();
        root.style.setProperty('display', display, priority);
        restoreOwnStyle(root, builtStyle.current, styleHold.current, SIZE_STYLES);

        // Put the leaves back under the block React still records as their
        // parent. `destroy()` "restores" adopted leaves to where they were
        // adopted from — and the pages effect hands them to the engine before
        // the portal's first commit, so the engine adopted them DETACHED and
        // the restore parks them on the host. React's next commit (a
        // remount-key change re-targeting the portals, or unmount removing
        // them) then calls `oldBlock.removeChild(leaf)` on a leaf that is no
        // longer there: NotFoundError, measured on any runtime `hardCovers`
        // change. The block is already out of the document; this only makes
        // React's recorded parent true again so IT can move the leaves.
        sendHome(leaves);

        pageHostRef.current = null;
        setPageHost(null);
        loadedNodes.current = null;
        emptiedAt.current = null;
        if (engineRef.current === engine) {
          engineRef.current = null;
        }
      };
      // Recreate only when constructor-level layout identity changes.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [remountKey, bindHandlers, release, dropRescue]);

    // Every commit, and before the effects below. New settings abandon a turn
    // and a new `page` starts one, both in this task: the observer would come
    // too late to learn that the first took `--shown` off a leaf this commit
    // rewrote. The handle flushes before it starts a turn for the same reason.
    useEffect(() => {
      leafClasses.current?.flush();
      // `loadFromHTML([])` announces nothing, so it is noticed here.
      if (engineRef.current !== null) followBlock(engineRef.current);
    });

    useEffect(() => {
      const engine = engineRef.current;
      if (!engine || retireIfDestroyed(engine)) return;
      // MIN-6. Typed `LiveSetting` at the call site, so D19's compile-time
      // fence applies to the binding too. Passing the `FlipOptions` variable
      // skipped excess-property checking, which meant the one call site that
      // matters most got no protection from the type that exists for it.
      const {
        hardCovers: _hardCovers,
        initialPage: _initialPage,
        // C5: construction-time like its two siblings. `pickSettings(_, true)`
        // sends absent keys as EXPLICIT undefined ("back to the default"),
        // which for a construction-time key silently rewrites the authored
        // value the engine was built with — measured: `injectStyles={false}`
        // flipped back to the default true here, and the first-content
        // re-attach then built a UI that injected the stylesheet the mount
        // had correctly withheld.
        injectStyles: _injectStyles,
        ...live
      } = pickSettings(props, true);
      const liveSettings: Partial<LiveSetting> = live;

      const wasAutoSized = engine.getSettings().autoSize;
      engine.updateSettings(liveSettings);
      // Leaving `autoSize` hands back the width the engine was built over.
      if (wasAutoSized && !engine.isDestroyed() && !engine.getSettings().autoSize) {
        const root = rootRef.current;
        if (root) restoreOwnStyle(root, builtStyle.current, style, ['width', 'maxWidth']);
      }
      // settings object is rebuilt each render; identity is not load-bearing.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
      props.width,
      props.height,
      // B1, and a regression I introduced: `sizing` was dropped from
      // `remountKeyOf` last round because it IS live and updateSettings
      // handles it — but it was never added here, so it became a prop that
      // does nothing at all. Worse than the remount it replaced, and silent:
      // a consumer toggling fixed <-> responsive at a breakpoint sees width
      // and height update (those ARE in this list) while the mode does not,
      // so the book gets a new pixel size in the wrong mode and it reads as a
      // bug in their own CSS.
      props.sizing,
      props.usePortrait,
      props.pointerInput,
      props.flippingTime,
      props.respectReducedMotion,
      props.readingDirection,
      props.pageBackground,
      props.drawShadow,
      props.foldCornerOnHover,
      props.flipOnClick,
      props.swipeDistance,
      props.respectInteractiveContent,
      props.allowTouchScroll,
      props.maxShadowOpacity,
      props.startZIndex,
      props.autoSize,
      props.minWidth,
      props.maxWidth,
      props.minHeight,
      props.maxHeight,
    ]);

    // A press is the start of a click or a drag, and a load makes the engine
    // forget it. The engine does not say that it holds one, so the lazy window
    // is told here to wait for the release as it does for a turn.
    const isLazy = lazyRadius !== undefined;
    useEffect(() => {
      const root = rootRef.current;
      // The book's own window: a book can be rendered into an iframe from outside.
      const view = root?.ownerDocument.defaultView;
      if (!isLazy || !pageHost || !root || !view) return;
      const held = pressed.current;
      const stop = (): void => {
        root.removeEventListener('pointerdown', press, true);
        view.removeEventListener('pointerup', release, true);
        view.removeEventListener('pointercancel', release, true);
        for (const timer of held.values()) clearTimeout(timer);
        held.clear();
      };
      // Raw destruction is observed at the next microtask. A pointer or
      // timer can get here first, or the DOM may lack MutationObserver.
      const stoppedWithBook = (): boolean => {
        if (engineRef.current?.isDestroyed() === false) return false;
        stop();
        return true;
      };
      const forgetAfter = (id: number, delay: number): void => {
        clearTimeout(held.get(id));
        const forget = (): void => {
          if (stoppedWithBook()) return;
          held.delete(id);
          if (swapWaiting.current) setReloads((n) => n + 1);
        };
        held.set(id, setTimeout(forget, delay));
      };
      const press = (event: PointerEvent): void => {
        if (!stoppedWithBook()) forgetAfter(event.pointerId, PRESS_LIMIT);
      };
      const release = (event: PointerEvent): void => {
        if (stoppedWithBook()) return;
        // Not at once: the engine hears the release after this.
        if (held.has(event.pointerId)) forgetAfter(event.pointerId, 0);
      };
      // Capturing, because a page may stop its own events.
      root.addEventListener('pointerdown', press, true);
      view.addEventListener('pointerup', release, true);
      view.addEventListener('pointercancel', release, true);
      stopPresses.current = stop;
      return () => {
        stop();
        stopPresses.current = null;
      };
    }, [isLazy, pageHost]);

    useEffect(() => {
      const engine = engineRef.current;
      if (!engine || retireIfDestroyed(engine)) return;

      // R-1. GUARD BEFORE READING.
      //
      // The children effect sets the new `childCount` and then calls `setPages`;
      // the refs that fill the slots belong to elements that render in the NEXT
      // commit. This effect runs in the same passive-effect flush, so calling
      // `readNodes()` at the top saw the new slots empty and threw
      // `DETACHED_PAGE` on the first mount of every book — the throw is the
      // right contract, consulted at the wrong moment.
      //
      // `pages.length === childCount.current` is the proof that the commit
      // which fills the slots has happened: `pages` is state, so it only holds
      // the new list after that commit, and the refs fire during it. Softening
      // the throw instead would have thrown away the whole point of D1.
      if (!pageHost) return;
      // R-1b. Identity of the stamp, not equality of lengths. `pages` is state,
      // so it only carries this generation after the commit that fired the refs
      // filling `slotsRef` for it.
      if (pages.gen !== slotGeneration.current) return;

      // A REMOUNT runs this effect once with the OLD `pageHost` closure and
      // the NEW engine (the ref is live, the state is not): handing the nodes
      // over here adopts them into the new block while React still records
      // the old one as their parent, and React's portal re-target then throws
      // NotFoundError removing them — measured on any runtime remount-key
      // change (`hardCovers`, `injectStyles`). The engine may only adopt once
      // the portal has committed into ITS block; until `pageHost` catches up,
      // this pass is not ours.
      if (engine.getBlockElement() !== pageHost) return;

      // An EMPTY list goes through too. Before the first page it equals the
      // empty shell and stops at `sameNodes`; after it, the consumer removed
      // every page and the engine has to let go of them.
      const nodes = readNodes();
      loadedGeneration.current = pages.gen;
      // The render before this may have taken out some that were waiting.
      waiting.current?.forgetDetached();

      // Handlers MUST be attached before updateFromHtml so `onUpdate` fires
      // (upstream removed listeners, emitted `update`, then re-attached).
      bindHandlers(engine);

      // Rebuild only when the page nodes themselves changed. A parent re-render
      // (every flip causes one) hands us new React elements but the SAME DOM
      // nodes; rebuilding there tore down the PageCollection on every turn,
      // mid-animation, and emitted a spurious `collectionRebuild`.
      const previous = loadedNodes.current;
      if (sameNodes(previous, nodes)) {
        swapWaiting.current = false;
        loadedLazy.current = pages.lazy;
        // The window went back to where it was before the swap could be made.
        if (pages.inTransition) setReleases((n) => n + 1);
        return;
      }

      // Only the lazy window moved, and a load would abandon the turn it moved
      // under. Everything the engine holds is still mounted, so the turn plays
      // on and its end brings us back here. A turn to a new `page` replaces
      // the one in flight anyway, and must not arrive at an empty page.
      const heading =
        controlledPage !== undefined &&
        controlledPage !== controlledTurn.current &&
        !engine.getVisiblePages().includes(controlledPage) &&
        previous?.[controlledPage] !== nodes[controlledPage];
      swapWaiting.current =
        !heading &&
        readerIsTurning(engine) &&
        previous?.length === nodes.length &&
        previous.every(
          (node, i) =>
            node === nodes[i] ||
            node === slotsRef.current[i] ||
            node === placeholderSlots.current[i],
        );
      if (swapWaiting.current) {
        // Out of sight and reach until then, as a leaf that is not on screen is.
        hideAllBut(previous ?? []);
        return;
      }

      // A shrinking book clamps to its new end and reports that as a page
      // change. When the controlled `page` is in the new list the reader is
      // going there, so the clamp must not reach `onPageChange` and overwrite
      // it. A `page` the new list lacks is a real move, and is reported.
      const announcements: Array<() => void> = [];
      if (controlledPage !== undefined && controlledPage >= 0 && controlledPage < nodes.length) {
        applyingControlled.current = controlledPage;
        // A `page` the book cannot show is the controlled effect's to report.
        if (engine.getPageCount() === 0 && Number.isInteger(controlledPage)) {
          held.current = announcements;
        }
      }
      if (nodes.length === 0) emptiedAt.current = engine.getCurrentPageIndex();
      arrivingNodes.current = nodes;
      // Before the load, so that a leaf it releases is no longer watched when
      // the engine takes its classes off.
      leafClasses.current?.watch(nodes);
      // And their own styles, which the engine puts aside as it adopts them.
      waiting.current?.release(nodes);
      try {
        engine.updateFromHtml(nodes);
        if (held.current !== null && loadedNodes.current === nodes) {
          const from = emptiedAt.current ?? engine.getCurrentPageIndex();
          engine.turnToPage(controlledPage as number);
          openingUnreported.current = engine.getCurrentPageIndex() !== from;
          announcements.push(() => {
            if (!openingUnreported.current) return;
            openingUnreported.current = false;
            reportOpening(engine);
          });
        }
      } finally {
        held.current = null;
        applyingControlled.current = null;
        arrivingNodes.current = null;
        // Good for one refill: `clear()` can empty the book again unseen.
        if (nodes.length > 0) emptiedAt.current = null;
      }
      // Every listener has run by now, and one may have destroyed the book or
      // rebuilt it. Neither leaves anything here to read or to record.
      if (engineRef.current !== engine || retireIfDestroyed(engine)) return;
      // A listener loaded pages of its own first, so ours were refused. The
      // children are what the consumer rendered: hand them over again. There is
      // no turn left to abandon, so nothing can come in between this time.
      if (loadedNodes.current !== nodes) setReloads((n) => n + 1);
      loadedLazy.current = pages.lazy;
      // The engine has let go of the pages kept mounted for it.
      if (pages.inTransition) {
        hideAllBut(nodes);
        setReleases((n) => n + 1);
      }
      // Replacing the pages abandoned any turn; the controlled effect re-runs.
      controlledTurn.current = null;
      resume.current = null;
      setLoads((n) => n + 1);
      setPageCount(engine.getPageCount());
      // Seed from the engine: `changeOrientation` only fires on a CHANGE, so a
      // book that is landscape from the first layout never emits one.
      setOrientation(engine.getOrientation() === 'portrait' ? 'portrait' : 'landscape');

      // C7 / D17. `initialPage` is honoured by the ENGINE now, not compensated
      // for here.
      //
      // This used to call `engine.turnToPage(start)` after the first real
      // collection, because `initialPage` is read only by `attachMode` and this
      // binding mounts with `loadFromHTML([])`. A turn ANNOUNCES, so an
      // uncontrolled `<HTMLFlipBook initialPage={1}>` fired `onPageChange` on
      // mount for a page nobody had turned to — the same defect ADR 0003 fixed
      // in the core, re-created one layer up.
      //
      // `updateFromHtml` now carries the opening index, so opening at a page is
      // not a turn on either side of the boundary. `initialPage` is part of the
      // remount key, so changing it rebuilds rather than being ignored (D6).
      setEnginePage(engine.getCurrentPageIndex());

      // Last, because a listener may do anything.
      release(engine, announcements);
    }, [
      pages,
      pageHost,
      bindHandlers,
      remountKey,
      readNodes,
      retireIfDestroyed,
      release,
      reportOpening,
      hideAllBut,
      readerIsTurning,
      controlledPage,
      reloads,
    ]);

    /*
     * Every leaf is in the DOM at all times, stacked, so a link or button on a
     * page behind the current spread must not be in the tab order: a keyboard
     * user would tab off the book onto a control they cannot see, on a page
     * they are not reading — WCAG 2.4.3 (Focus Order).
     *
     * Be honest about what this buys: `HTMLRender.clear()` already stamps
     * `display:none` onto every off-spread leaf on each frame, and a
     * `display:none` subtree is untabbable, so a settled book was already safe.
     * `inert` covers what that does not: the mid-flip window, where the
     * outgoing leaf, the fold and the bottom page are all `display:block` at
     * once, and any consumer stylesheet that forces its own display onto
     * `.stf__item`. It is also declarative rather than a side effect of the
     * render loop, so it holds whenever the loop is stopped.
     *
     * `inert` is set on the DOM node rather than rendered as a JSX prop
     * deliberately: React only started passing a boolean `inert` through to the
     * DOM in 19, and `react` here is a peer dependency of `>=18`. On React 18 a
     * boolean `inert` prop is dropped with a warning, so the fix would silently
     * not apply for a large share of consumers. The attribute is the same thing
     * the browser reads, and React never manages it here.
     *
     * Accepted cost: `inert` also removes those pages from find-in-page. A
     * focus-order failure outranks a search convenience — and the pages are
     * visually hidden anyway, so finding text on them was already misleading.
     */
    useEffect(() => {
      turnedOnBlur.current = false;
      // Wait for the page refs of the new children. Making the outgoing page
      // inert now would reopen it in the next cleanup, firing its callbacks.
      if (pages.gen !== slotGeneration.current) return;
      // A suspended turn can leave other renders to update the spread first.
      const isLast = renderedTurns === turns.current;
      if (isLast) {
        settleFocus();
        turnedOnBlur.current = renderedTurns !== turns.current;
      }
      // A render forced inside onPageChange can still be followed by a
      // veto and a focus change in that same handler.
      if (!isLast && deciding.current > 0) return;
      // Before the collection loads there is no spread yet, and inerting every
      // leaf for that one commit would blank the tab order of a mounting book.
      if (!pageHost || pageCount <= 0) return;

      // The pages the engine holds, and not the rendered ones as in 3.2.3: those
      // are not yet the engine's while a turn keeps the lazy window waiting.
      const nodes = loadedNodes.current ?? [];
      const engine = engineRef.current;
      if (nodes.length === 0 || engine === null || engine.isDestroyed()) return;

      // Asked now: `visiblePages` is of before what a `blur` listener has done.
      // By element, for the consumer can have given the engine another order.
      const shown = () => engine.getVisiblePages().map((index) => engine.getPageElement(index));
      const visible = new Set(shown());
      // Until the focus is looked after, its page is not ours to blur. A rotation
      // can take that page away too, so this does not ask for a turn.
      const root = rootRef.current;
      const kept =
        root !== null && isAttached(root) && (!isLast || turnedOnBlur.current)
          ? focusIn(treesAround(root))
          : null;

      /*
       * `settleFocus` comes BEFORE inerting, not after.
       *
       * A turn can happen while focus sits on a control inside the leaf that is
       * turning away — a click on the consumer's "next" button, a programmatic
       * `turnToPage`, an autoplay, or the reader's own Arrow key after tabbing
       * back out. The moment `inert` lands on an ancestor of
       * `document.activeElement` the browser blurs it and focus resets to
       * `<body>`: the keyboard user is silently teleported to the top of the
       * document and the next Tab restarts from there (WCAG 2.4.3 Focus Order,
       * and 3.2.x — a context change nobody asked for).
       *
       * Moving focus to the book root keeps it where the reader is, keeps the
       * root's own Arrow/Home/End handler live, and — because the root is
       * `role="group"` with `aria-roledescription` and a name — gives AT
       * something meaningful to announce instead of "HTML content".
       *
       * The root therefore carries `tabIndex={-1}` even when `useKeyboard` is
       * off: without it `focus()` on a plain <div> is a no-op and focus would
       * still land on <body>.
       */
      nodes.forEach((node) => {
        if (visible.has(node) || (kept && holds(node, kept))) dropAttribute(node, 'inert');
        else if (attributeOf(node, 'inert') === null) makeInert(node);
      });
      // A custom element hears of that at once, and may have turned the book.
      if (!engine.isDestroyed()) {
        for (const page of shown()) if (page && nodes.includes(page)) dropAttribute(page, 'inert');
      }
    }, [pages, visiblePages, pageCount, pageHost, loads, renderedTurns, settleFocus]);

    // Release before the effects of new pages or a new spread, as in 3.2.3.
    // Focus also settles after turns that end where they started. Reopening
    // hidden pages on those turns can make a custom element turn again.
    useEffect(() => {
      const nodes = loadedNodes.current;
      return () => {
        if (nodes) for (const node of nodes) dropAttribute(node, 'inert');
      };
    }, [pages, visiblePages, pageCount, pageHost, loads]);

    useEffect(() => {
      const engine = engineRef.current;
      if (!engine || controlledPage === undefined) return;
      if (!engine.isReady()) return;
      // The consumer has turned the book since this was rendered, and `page` is
      // to follow.
      if (turnedOnBlur.current) return;
      // The children changed in this same commit and the engine still holds the
      // old ones. Judging `page` against them refused a page that is about to
      // exist. The new list re-runs this effect.
      if (pages.gen !== slotGeneration.current) return;
      // Empty portal shell has no leaves yet — don't treat start page as OOB.
      if (engine.getPageCount() <= 0) return;

      // A controlled page is satisfied when it is ON SCREEN, not when it
      // equals the engine's index: that index is the spread HEAD, so in
      // landscape the spread [0, 1] reports 0 and `page={1}` never matched.
      // The effect re-issued `turnToPage(1)`, the engine showed the same
      // spread and emitted `flip` with 0, and `onPageChange(0)` rewrote the
      // consumer's own value — the component and the engine then disagreed
      // about a book that was already showing the requested leaf.
      //
      // Membership is asked of the ENGINE, not derived here: the cover is a
      // spread of one, so "pair the leaves two at a time" is wrong exactly when
      // `hardCovers` is set.
      if (engine.getVisiblePages().includes(controlledPage)) {
        // CLEAR THE FLAG ON THE EARLY RETURN TOO.
        //
        // In the ordinary `page={0}` case the first run finds page 0 already
        // visible and returned here without clearing it — so the next change,
        // a real user-driven navigation, still read as "initial" and used the
        // instant path. A controlled book's first declarative turn was a silent
        // page swap despite `pageTransition` defaulting to 'animate'.
        firstControlledApply.current = false;
        rejectionReported.current = null;
        // The prop came back to the page on screen while a turn it had asked
        // for is still in flight. Left alone, that turn commits and
        // `onPageChange` overwrites the newer value. Cleared first, so the
        // `read` this emits is not taken for a turn to re-issue.
        if (
          controlledTurn.current !== null &&
          controlledTurn.current !== controlledPage &&
          engine.isAnimating()
        ) {
          controlledTurn.current = null;
          engine.cancelTurn();
        }
        return;
      }

      // Already turning there. The effect re-runs whenever the consumer
      // re-renders — inline children are a new `pages` identity every time —
      // and re-issuing `flipToPage` committed the turn in flight at once: a
      // controlled book with ordinary children snapped instead of animating.
      if (controlledTurn.current === controlledPage && engine.isAnimating()) return;

      // D14. ANIMATE by default.
      //
      // The controlled path called `turnToPage` (instant) while the ref's
      // `flipToPage` called `engine.flip` (animated) — so in a page-FLIP
      // library the declarative path silently opted out of the entire point,
      // undiscoverably. The engine's own comments describe the better design:
      // `Flip.flipToPage` reasons explicitly about being "driven straight from
      // the React binding's controlled `page` prop", which is not what the
      // binding did. `pageTransition: 'instant'` is there for deep links.
      const animate = pageTransition === 'animate' && !firstControlledApply.current;
      firstControlledApply.current = false;

      applyingControlled.current = controlledPage;
      try {
        // Before the call: an instant turn reaches `read` inside it.
        if (animate) controlledTurn.current = controlledPage;
        const outcome = askEngine(engine, controlledPage, animate);
        if (outcome === 'refused') {
          // The engine is mid-swap or mid-jump, and reports that itself. The
          // prop still stands, so ask again once the engine is done.
          controlledTurn.current = null;
          setControlledRetry((n) => n + 1);
        } else if (animate) {
          // MIN-10. A superseded turn used to vanish: `flip` returned void, so
          // the effect saw no change, did not re-run, and the book rested
          // somewhere the prop had not asked for with nothing reported.
          if (outcome === 'overtaken') {
            controlledTurn.current = null;
            reportRejection({
              reason: 'superseded',
              direction: null,
              targetPage: controlledPage,
              landedOn: engine.getPageCount() > 0 ? engine.getCurrentPageIndex() : null,
            });
          } else if (!engine.isAnimating()) {
            // An instant turn (`flippingTime: 0`, reduced motion) reached its
            // `read` inside the call, which the handler skipped.
            controlledTurn.current = null;
          }
        }
      } catch (error: unknown) {
        applyingControlled.current = null;
        controlledTurn.current = null;
        // Only the engine refusing the page is a navigation error. A consumer
        // handler that throws, or a broken renderer, must not be relabelled as
        // "invalid page" and hidden.
        if (!isRefusal(error)) throw error;

        const count = engine.getPageCount();
        const actual = count <= 0 ? 0 : Math.min(Math.max(0, controlledPage), count - 1);
        try {
          if (count > 0 && actual !== engine.getCurrentPageIndex()) engine.turnToPage(actual);
        } catch (clampError: unknown) {
          // The clamp is a best effort; if even that page is refused we still
          // report below. A non-engine failure is still a defect.
          if (!isRefusal(clampError)) throw clampError;
        }
        setEnginePage(engine.getCurrentPageIndex());

        const refusal = `${controlledPage}:${count}`;
        if (rejectionReported.current === refusal) return;
        rejectionReported.current = refusal;

        // D16/D18. Reported through `turnRejected` like every other refusal.
        // `onNavigationError` was a React-only fourth channel for a condition
        // the engine already reports, and it hardcoded `INVALID_PAGE`,
        // discarding the `PAGE_NOT_IN_SPREAD` distinction the core paid for.
        reportRejection({
          // R-4. Both of these are the caller naming a page the book cannot
          // show; neither is a SETUP failure. The mapping was inverted.
          reason:
            error.code === 'INVALID_PAGE' || error.code === 'PAGE_NOT_IN_SPREAD'
              ? 'invalidPage'
              : 'setup',
          direction: null,
          targetPage: controlledPage,
          // The clamp above already ran, so this is where the reader ACTUALLY
          // is — the field `onNavigationError` called `actual`.
          landedOn: engine.getPageCount() > 0 ? engine.getCurrentPageIndex() : null,
          code: error.code,
        });
      }
      // D13. `enginePage` IS a dependency, and that is what makes `page`
      // controlled.
      //
      // The effect used to depend on `[controlledPage, pages]` only, so nothing
      // re-asserted when the ENGINE moved: a swipe turned the book, the prop
      // was unchanged, the effect never re-ran, and the book stayed where the
      // user put it while the component knew it disagreed and said nothing.
      // `<input value="a">` does not become `"b"`.
      //
      // With this, `page` without `onPageChange` is a genuinely locked book and
      // `page` + `onPageChange` round-trips.
      applyingControlled.current = null;
      //
      // `orientation` and `loads` for the same reason: a rotation or a rebuilt
      // engine moves the book without changing its index.
    }, [
      controlledPage,
      pages,
      enginePage,
      pageTransition,
      renderedTurns,
      controlledRetry,
      orientation,
      loads,
      askEngine,
      reportRejection,
    ]);

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
      if (!useKeyboard) return;
      const engine = engineRef.current;
      if (!engine || engine.isDestroyed()) return;

      // A MODIFIED arrow is somebody else's shortcut, and swallowing it (with
      // `preventDefault`, no less) takes a documented browser behaviour away
      // from the keyboard user who needs it most: Alt+ArrowLeft / Alt+ArrowRight
      // are Back and Forward on Windows and Linux, Cmd+ArrowLeft is Back on
      // macOS, and Ctrl+Home / Ctrl+End jump to the top and bottom of the
      // document — the two keys a screen-reader user presses to get out of a
      // widget. Ours are the UNMODIFIED keys only, which is also what
      // `aria-keyshortcuts="ArrowLeft ArrowRight Home End"` promises.
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

      // The root and this book's own navigation controls share shortcuts.
      // Other descendants (including a nested book) own their own keys.
      //
      // This used to ask `FLIPBOOK_INTERACTIVE_SELECTOR` instead — a list built
      // for POINTER targets (what should not start a fold). As a keyboard rule
      // it under-matches badly: a `tabindex="0"` scroll region, `<video
      // controls>`, `<audio>`, an `<iframe>`, a `<details>` body, or any custom
      // widget that is focusable without one of those roles is not on it, so
      // the book stole its arrow keys and called `preventDefault`. Focus is the
      // authority on who owns a key press; a selector is not.
      const fromOwnControls = controlsRef.current?.contains(event.target as Node) === true;
      if (event.target !== event.currentTarget && !fromOwnControls) return;

      const rtl = props.readingDirection === 'rtl';
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (rtl) runRelative('prev');
        else runRelative('next');
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (rtl) runRelative('next');
        else runRelative('prev');
      } else if (event.key === 'Home') {
        event.preventDefault();
        // D7. `runHandle` REPORTS the refusal. These two used to swallow it
        // silently while `ArrowLeft`/`ArrowRight` reported theirs through
        // `turnRejected` — the same gesture, two different contracts, decided
        // by which key was pressed.
        runHandle(0, false);
      } else if (event.key === 'End') {
        event.preventDefault();
        runHandle(Math.max(0, engine.getPageCount() - 1), false);
      }
    };

    /*
     * Composite widget: keyboard turns when focused (Arrow/Home/End).
     *
     * jsx-a11y objects to a tabIndex and a keydown handler on a `group`. Its
     * model is "make the role interactive" — and the only role that would
     * satisfy it here is `application`, which is precisely what must not be
     * used: it strips the virtual cursor from NVDA and JAWS for the whole
     * subtree, and linear reading is the entire value of a book to a
     * screen-reader user. A single-tab-stop composite with a `group` role is
     * the APG carousel shape; the rule simply does not model composites.
     * Browse-mode users turn pages with the controls, not the arrows.
     */
    return (
      // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
      <div
        ref={rootRef}
        // MIN-8. `stf__parent` is declared HERE, not left to the engine alone.
        // `UI` adds it to this same element, and React replaces the whole
        // `class` attribute on a runtime `className` change — taking
        // `position:relative; display:block; touch-action` with it and breaking
        // the positioning context mid-session. The engine's add stays (it is
        // idempotent, and the engine must work without React); this makes React
        // aware of a class it was silently clobbering.
        className={[
          className === undefined || className === '' ? undefined : className,
          'stf__parent',
          props.allowTouchScroll === false ? '--lock-touch-scroll' : undefined,
        ]
          .filter((part): part is string => Boolean(part))
          .join(' ')}
        style={style}
        data-flipbook-placeholder={hydrated ? undefined : ''}
        aria-label={ariaLabel}
        // NEVER `application`. It forces NVDA and JAWS out of browse mode for
        // the whole subtree, which removes the virtual cursor: no
        // element-by-element reading, no heading/graphic quick-nav, no "say
        // all", no find-in-page. For a BOOK, linear reading is the entire value
        // to a screen-reader user, so buying arrow keys with it is the worst
        // trade available. Browse-mode users turn pages with real controls.
        role="group"
        aria-roledescription={roleDescription}
        // `-1` rather than absent when keyboard turning is off: the root is the
        // focus target the inert effect falls back to when a turn takes the
        // leaf holding focus away, and `focus()` on a div with no tabindex is a
        // no-op. `-1` keeps it out of the tab order, so nothing else changes.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- see above
        tabIndex={useKeyboard ? 0 : -1}
        aria-keyshortcuts={useKeyboard ? 'ArrowLeft ArrowRight Home End' : undefined}
        data-flipbook-kb={useKeyboard ? '' : undefined}
        onKeyDown={useKeyboard ? onKeyDown : undefined}
      >
        {/*
          The focus ring and the controls' reveal live in `FLIPBOOK_CSS`, not
          here. An inline <style> is blocked by a strict CSP without
          'unsafe-inline' — which took the reveal with it and left a sighted
          keyboard user focusing a control they could not see — and emitting it
          per component duplicates the rules once per book on the page.
        */}
        {pageHost ? createPortal(pages.list, pageHost) : null}
        {/*
          H4. REAL BUTTONS, and this is a defect fix rather than a convenience.

          A screen-reader user in BROWSE mode — the default for NVDA and JAWS,
          and VoiceOver's equivalent — never receives our Arrow keys: the
          virtual cursor consumes them for element-by-element reading. The one
          role that would deliver them is `application`, which is precisely what
          this component must not use, because it takes the virtual cursor away
          for the whole subtree and linear reading is the entire value of a book
          to that reader.

          The comment on the root has said "browse-mode users turn pages with
          the controls" since the keyboard work landed. There were no controls.
          Until now that reader could not turn a page at all, by any means.

          Rendered OUTSIDE the portal so they are not adopted, styled or
          positioned by the engine, and placed after the pages so the reading
          order is content-then-controls.
        */}
        {controls !== 'none' ? (
          <div
            ref={controlsRef}
            data-flipbook-controls={controls === 'visible' ? 'visible' : ''}
            style={controls === 'visible' ? undefined : VISUALLY_HIDDEN_UNTIL_FOCUS}
          >
            {/*
              R-6. `aria-disabled`, NOT `disabled`, and this is the whole reason
              the APG recommends it for controls in a composite.

              The disabled state is derived from the current page, so reaching a
              boundary BY CLICKING the control disables the element that has
              focus. Browsers blur a disabled element and focus resets to
              `<body>` — so the keyboard or AT user who clicks "Previous page"
              until they reach the cover is silently teleported to the top of
              the document. That is exactly the WCAG 2.4.3 failure the
              focus-rescue effect exists to prevent, arriving through the
              control H4 added for that same user.

              `aria-disabled` announces the state, keeps the element focusable,
              and leaves focus where the reader put it. The handler no-ops.
            */}
            <button
              type="button"
              data-flipbook-control="prev"
              aria-disabled={atStart || undefined}
              onClick={() => {
                if (atStart) return;
                runRelative('prev');
              }}
            >
              {controlLabels.previous}
            </button>
            <button
              type="button"
              data-flipbook-control="next"
              aria-disabled={atEnd || undefined}
              onClick={() => {
                if (atEnd) return;
                runRelative('next');
              }}
            >
              {controlLabels.next}
            </button>
          </div>
        ) : null}
        {liveRegion ? (
          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            data-flipbook-live=""
            style={VISUALLY_HIDDEN}
          >
            {/*
              Mounts EMPTY. `pageCount` starts at 0, so rendering the text
              immediately produced "Book", then a mutation to "Page 1 of 32"
              once the collection loaded — a real live-region change, which AT
              announces. Every book on the page introduced itself during load.
            */}
            {announced}
          </div>
        ) : null}
      </div>
    );
  },
);
