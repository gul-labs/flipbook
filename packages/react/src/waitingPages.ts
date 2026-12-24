import { parentOf } from './pageNode';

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
  /** How often its owner has undone the hiding in this task. */
  undone: number;
  /** The owner's `visibility` and `position`, once those are what hides it. */
  outOfSight: [visibility: Declaration, position: Declaration] | null;
}

/**
 * How often a page is hidden again within one task. Another observer that shows
 * whatever gets hidden would take turns with this one for ever, before the
 * browser gets to paint or to anything else.
 */
const PATIENCE = 100;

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
 * @param beforeHiding Called for a page about to be hidden, to rescue the focus.
 */
export function waitingPages(beforeHiding: (page: HTMLElement) => void): WaitingPages {
  const hidden = new Map<HTMLElement, Hidden>();

  const cover = (page: HTMLElement, state: Hidden): void => {
    const display = read(page, 'display');
    const shown = display.value !== 'none' || display.priority !== 'important';
    if (shown) state.display = display;
    if (state.outOfSight !== null) return;
    if (state.undone > PATIENCE) {
      // Written once, whatever becomes of it: what does not answer cannot loop.
      state.outOfSight = [read(page, 'visibility'), read(page, 'position')];
      page.style.setProperty('visibility', 'hidden', 'important');
      page.style.setProperty('position', 'absolute', 'important');
      return;
    }
    const reachable = !page.hasAttribute('inert');
    if (shown) page.style.setProperty('display', 'none', 'important');
    if (reachable) page.setAttribute('inert', '');
    if (shown || reachable) state.undone += 1;
  };

  const coverAll = (): void => {
    for (const [page, state] of hidden) cover(page, state);
    // Our own writes.
    observer?.takeRecords();
  };

  // Counted per task: a page that answers each write keeps the task from ending,
  // so this never runs, while one that writes its style every frame may go on.
  let calm: ReturnType<typeof setTimeout> | undefined;
  const calmDown = (): void => {
    calm = undefined;
    for (const state of hidden.values()) state.undone = 0;
  };

  // Absent in some test and embedded DOMs: pages are then hidden once.
  const observer =
    typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver(() => {
          coverAll();
          calm ??= setTimeout(calmDown);
        });

  const release = (pages: Iterable<HTMLElement>): void => {
    // What the owner wrote since the observer last ran.
    coverAll();
    for (const page of pages) {
      const own = hidden.get(page);
      if (own === undefined) continue;
      hidden.delete(page);
      page.style.setProperty('display', own.display.value, own.display.priority);
      if (own.outOfSight !== null) {
        const [visibility, position] = own.outOfSight;
        page.style.setProperty('visibility', visibility.value, visibility.priority);
        page.style.setProperty('position', position.value, position.priority);
      }
      if (page.getAttribute('style') === '') page.removeAttribute('style');
      page.removeAttribute('inert');
    }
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
        beforeHiding(page);
        hidden.set(page, {
          display: { value: '', priority: '' },
          undone: 0,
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
    forgetDetached,
  };
}
