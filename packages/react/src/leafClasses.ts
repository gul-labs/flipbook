import { attributeOf } from './pageNode';
import type { PageFlip } from '@gullabs/flipbook-core';

/**
 * Every class the engine puts on a leaf: `ENGINE_LEAF_CLASSES` in core's
 * `Page.ts`, which is not public. `leaf-classes.test.tsx` pins the two together.
 */
export const LEAF_CLASSES: readonly string[] = [
  'stf__item',
  '--soft',
  '--hard',
  '--left',
  '--right',
  '--simple',
  '--shown',
];

/** The engine sets one of each pair, and setting one takes the other away. */
const OPPOSITE: Readonly<Record<string, string>> = {
  '--soft': '--hard',
  '--hard': '--soft',
  '--left': '--right',
  '--right': '--left',
};

const tokensOf = (value: string | null): Set<string> =>
  new Set((value ?? '').split(/\s+/).filter(Boolean));

/** Whether `a` has a class of the consumer's that `b` lacks. */
const hasOwnExtra = (a: Set<string>, b: Set<string>): boolean =>
  [...a].some((name) => !b.has(name) && !LEAF_CLASSES.includes(name));

/**
 * The engine's classes after a run of `class` values, or `null` when nobody but
 * the engine wrote the attribute.
 *
 * The engine edits single classes with `classList`; React replaces the whole
 * attribute. So a step that changes a class of the consumer's, or loses
 * `stf__item`, says nothing about what the engine wants, and any other step is
 * the engine speaking, including one it took AFTER React's write. Restoring
 * the first old value instead would bring back the side or density the engine
 * had just changed.
 */
function engineClassesAfter(values: Array<Set<string>>): Set<string> | null {
  const wanted = new Set<string>();
  const want = (name: string): void => {
    wanted.delete(OPPOSITE[name] ?? '');
    wanted.add(name);
  };
  let rewritten = false;

  for (const [step, value] of values.entries()) {
    const before = values[step - 1];
    if (before === undefined) {
      for (const name of value) if (LEAF_CLASSES.includes(name)) want(name);
      continue;
    }
    if (
      (before.has('stf__item') && !value.has('stf__item')) ||
      hasOwnExtra(before, value) ||
      hasOwnExtra(value, before)
    ) {
      rewritten = true;
      continue;
    }
    for (const name of before) if (!value.has(name)) wanted.delete(name);
    for (const name of value) if (!before.has(name)) want(name);
  }

  return rewritten ? wanted : null;
}

/** Not turning: whether a leaf is shown is simply whether it is on screen. */
const atRest = (engine: PageFlip): boolean => engine.getState() === 'read' && !engine.isAnimating();

/**
 * Puts the engine's classes back on `leaf`. Adds only: the rest is the
 * consumer's. Returns whether it put `--shown` back.
 */
function restore(leaf: Element, wanted: Set<string>, engine: PageFlip, visible: boolean): boolean {
  // The engine hides a leaf with "remove `--shown` if it is there". While
  // React's write stands it is not there, so that decision leaves no trace.
  if (atRest(engine)) {
    if (visible) wanted.add('--shown');
    else wanted.delete('--shown');
  }

  const missing = [...wanted].filter((name) => !leaf.classList.contains(name));
  if (missing.length > 0) leaf.classList.add(...missing);
  return missing.includes('--shown');
}

export interface LeafClassGuard {
  /** Watch these leaves, and no others, from now on. */
  watch: (leaves: readonly HTMLElement[]) => void;
  /** Repair now what is still queued, before the engine acts on the leaves. */
  flush: () => void;
  stop: () => void;
}

/**
 * Keeps the engine's classes on page elements whose `className` changes.
 *
 * React owns the attribute, so a new `className` on a page root drops
 * `stf__item`, `--shown` and the rest: hidden leaves became visible and fell
 * into the page's flow, and no later turn repaired them. An observer rather
 * than an effect, because a page component may re-render without this binding
 * rendering at all. It runs in a microtask, so before the browser paints.
 *
 * `pageFlip().destroy()` tells the binding nothing, but takes the engine's block
 * out of the root, so this hears of it: `onDestroyed`.
 */
export function guardLeafClasses(
  engine: PageFlip,
  root: Element,
  onDestroyed: () => void,
): LeafClassGuard {
  // Absent in some test and embedded DOMs: the book works, unguarded.
  if (typeof MutationObserver === 'undefined') {
    return { watch: () => undefined, flush: () => undefined, stop: () => undefined };
  }

  /**
   * Leaves whose `--shown` was put back here. The engine takes the class off
   * the leaves it drew, and may be done with one of these already (it hid the
   * leaf while React's write stood) or not have drawn it yet. Nothing else
   * would ever hide them, so they are checked whenever the book is at rest.
   */
  const shownHere = new Set<Element>();

  const repair = (records: MutationRecord[]): void => {
    if (records.length === 0) return;
    if (engine.isDestroyed()) {
      onDestroyed();
      return;
    }

    const history = new Map<Element, Array<Set<string>>>();
    for (const { target, oldValue } of records) {
      const leaf = target as Element;
      const values = history.get(leaf) ?? [];
      values.push(tokensOf(oldValue));
      history.set(leaf, values);
    }

    // Most records are the engine's own, once or twice a turn: stop there.
    const repairs: Array<[Element, Set<string>]> = [];
    for (const [leaf, values] of history) {
      const wanted = engineClassesAfter([...values, tokensOf(attributeOf(leaf, 'class'))]);
      if (wanted !== null) repairs.push([leaf, wanted]);
    }
    if (repairs.length === 0) return;

    // Asked of the engine, not of the list being watched: `clear()` or
    // `destroy()` called on the engine itself releases every leaf without this
    // binding knowing. Neither leaves a page to find here.
    const loaded = new Map<Element | null, number>();
    for (let i = 0; i < engine.getPageCount(); i += 1) loaded.set(engine.getPageElement(i), i);
    const visible = engine.getVisiblePages();

    for (const [leaf, wanted] of repairs) {
      const index = loaded.get(leaf);
      if (index !== undefined && restore(leaf, wanted, engine, visible.includes(index))) {
        shownHere.add(leaf);
      }
    }
    // Our own writes.
    observer.takeRecords();
  };

  const observer = new MutationObserver(repair);
  const flush = (): void => repair(observer.takeRecords());
  // Only to hear of the end: `repair` finds no page in the root itself.
  const watchRoot = (): void => observer.observe(root, { childList: true });
  watchRoot();

  const settle = (): void => {
    flush();
    if (shownHere.size === 0 || !atRest(engine)) return;
    const visible = new Set<Element | null>(
      engine.getVisiblePages().map((index) => engine.getPageElement(index)),
    );
    for (const leaf of shownHere) {
      if (visible.has(leaf)) continue;
      leaf.classList.remove('--shown');
      shownHere.delete(leaf);
    }
    observer.takeRecords();
  };
  // Every way the leaves on screen can change. The observer is too late for
  // this: the next turn may start in the same task.
  engine.on('changeState', settle);
  engine.on('flip', settle);
  engine.on('changeOrientation', settle);
  // A repaired page can leave without a turn. Forget it before its next
  // owner uses the element, including when the engine is refreshed directly.
  engine.on('pagesChanged', () => {
    if (shownHere.size === 0) return;
    const kept = new Set<Element | null>();
    for (let i = 0; i < engine.getPageCount(); i += 1) kept.add(engine.getPageElement(i));
    for (const leaf of shownHere) if (!kept.has(leaf)) shownHere.delete(leaf);
  });

  return {
    watch: (leaves) => {
      flush();
      observer.disconnect();
      watchRoot();
      for (const leaf of leaves) {
        observer.observe(leaf, { attributeFilter: ['class'], attributeOldValue: true });
      }
    },
    flush,
    stop: () => {
      observer.disconnect();
      shownHere.clear();
    },
  };
}
