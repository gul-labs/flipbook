import { attributeOf, dropAttribute, holds, makeInert, parentOf } from './pageNode';

/**
 * Page elements that are in the engine's block without being the engine's: the
 * ones that wait for a turn to end, and the ones it has just let go of. They
 * would show in the block's flow, with their links and buttons.
 */
export interface WaitingPages {
  /** Keep these out of sight and out of reach, whatever is rendered into them. */
  hide: (pages: Iterable<HTMLElement>) => void;
  /** Hand them back as their owner has them now; without an argument, all. */
  release: (pages?: Iterable<HTMLElement>) => void;
  /** Whether `node` is on one of them. */
  hides: (node: Node) => boolean;
  /** Release those that React has taken out: they are only their owner's now. */
  forgetDetached: () => void;
}

interface Declaration {
  value: string;
  priority: string;
}

interface Hidden {
  /** The `display` its owner gave it. */
  display: Declaration;
  /** How often its owner has undone the hiding since the browser last ran a timer. */
  undone: number;
  /** The owner's `visibility` and `position`, once those are what hides it. */
  outOfSight: { visibility: Declaration; position: Declaration } | null;
}

/**
 * How often a page is hidden again before the browser gets to run a timer. Code
 * that shows whatever gets hidden would take turns with this for ever, and the
 * browser would get to nothing else. That takes it some milliseconds, and
 * nothing else comes near: what runs per frame or per event lets timers run.
 */
const PATIENCE = 1000;

const read = (page: HTMLElement, name: string): Declaration => ({
  value: page.style.getPropertyValue(name),
  priority: page.style.getPropertyPriority(name),
});

/**
 * An inline `display: none !important`, because the page's owner may style it
 * in any other way: with a class, a `position`, a rule marked important. The
 * owner may also rewrite its attributes at any time, by rendering a page
 * component that this binding never hears of. So they are watched, and what the
 * owner wrote is kept for {@link WaitingPages.release}. An observer runs before
 * the browser paints.
 *
 * A page that has the focus is the caller's to look after first.
 */
export function waitingPages(): WaitingPages {
  const hidden = new Map<HTMLElement, Hidden>();

  /** Undo the last resort, but for what the owner has written over it. */
  const backInSight = (page: HTMLElement, state: Hidden): void => {
    if (state.outOfSight === null) return;
    const ours = { visibility: 'hidden', position: 'absolute' };
    for (const [name, value] of Object.entries(ours) as Array<[keyof typeof ours, string]>) {
      const now = read(page, name);
      const own = state.outOfSight[name];
      if (now.value === value && now.priority === 'important') {
        page.style.setProperty(name, own.value, own.priority);
      }
    }
    state.outOfSight = null;
  };

  /** Whether it had to write, which can run the page's own code. */
  const cover = (page: HTMLElement, state: Hidden): boolean => {
    const display = read(page, 'display');
    const shown = display.value !== 'none' || display.priority !== 'important';
    const reachable = attributeOf(page, 'inert') === null;
    if (!shown && !reachable) return false;
    if (shown) state.display = display;
    if (state.outOfSight !== null) {
      // Not before a timer has run, and then only if its owner writes again.
      if (state.undone >= PATIENCE) return false;
      backInSight(page, state);
    }
    if (state.undone >= PATIENCE) {
      // Written once, whatever becomes of it: what does not answer cannot loop.
      state.outOfSight = { visibility: read(page, 'visibility'), position: read(page, 'position') };
      page.style.setProperty('visibility', 'hidden', 'important');
      page.style.setProperty('position', 'absolute', 'important');
      return true;
    }
    if (shown) page.style.setProperty('display', 'none', 'important');
    if (reachable) makeInert(page);
    state.undone += 1;
    return true;
  };

  const coverAll = (): void => {
    // Until a look at all of them finds nothing to do: a custom element hears of
    // each write at once, and may undo it, on this page or on another.
    let wrote: boolean;
    do {
      wrote = false;
      for (const [page, state] of hidden) wrote = cover(page, state) || wrote;
      if (wrote) calm ??= setTimeout(calmDown);
    } while (wrote);
    // So these are our own writes, and what they have already answered.
    observer?.takeRecords();
  };

  // A page that answers each write keeps the task from ending, so this never
  // runs, while one that writes its style every frame may go on.
  let calm: ReturnType<typeof setTimeout> | undefined;
  const calmDown = (): void => {
    calm = undefined;
    for (const state of hidden.values()) state.undone = 0;
  };

  // Absent in some test and embedded DOMs: pages are then hidden once.
  const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(coverAll);

  const release = (pages: Iterable<HTMLElement>): void => {
    // What the owner wrote since the observer last ran.
    coverAll();
    for (const page of pages) {
      const own = hidden.get(page);
      if (own === undefined) continue;
      hidden.delete(page);
      // A page released before it may just have given it another.
      const { value, priority } = read(page, 'display');
      if (value === 'none' && priority === 'important') {
        page.style.setProperty('display', own.display.value, own.display.priority);
      }
      backInSight(page, own);
      if (attributeOf(page, 'style') === '') dropAttribute(page, 'style');
      dropAttribute(page, 'inert');
    }
    // What a page did to another as it was released goes unheard after this.
    coverAll();
    if (hidden.size === 0) {
      clearTimeout(calm);
      calm = undefined;
    }
    // One page cannot be unobserved, only all of them.
    observer?.disconnect();
    for (const page of hidden.keys()) {
      observer?.observe(page, { attributeFilter: ['style', 'inert'] });
    }
  };
  const forgetDetached = (): void => {
    const detached = [...hidden.keys()].filter((page) => parentOf(page) === null);
    if (detached.length > 0) release(detached);
  };

  return {
    hide: (pages) => {
      for (const page of pages) {
        if (hidden.has(page)) continue;
        hidden.set(page, {
          // Now: one that is hidden just like this already is not written to.
          display: read(page, 'display'),
          // The first time it is hidden undoes nothing.
          undone: -1,
          outOfSight: null,
        });
        observer?.observe(page, { attributeFilter: ['style', 'inert'] });
      }
      coverAll();
      forgetDetached();
    },
    release: (pages = [...hidden.keys()]) => {
      release(pages);
    },
    hides: (node) => [...hidden.keys()].some((page) => holds(page, node)),
    forgetDetached,
  };
}
