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
}

interface Display {
  value: string;
  priority: string;
}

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
  /** Each hidden page, with the `display` its owner gave it. */
  const hidden = new Map<HTMLElement, Display>();

  const cover = (page: HTMLElement): void => {
    const value = page.style.getPropertyValue('display');
    const priority = page.style.getPropertyPriority('display');
    if (value !== 'none' || priority !== 'important') {
      hidden.set(page, { value, priority });
      page.style.setProperty('display', 'none', 'important');
    }
    if (!page.hasAttribute('inert')) page.setAttribute('inert', '');
  };

  const coverAll = (): void => {
    for (const page of hidden.keys()) cover(page);
    // Our own writes.
    observer?.takeRecords();
  };

  // Absent in some test and embedded DOMs: pages are then hidden once.
  const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(coverAll);

  return {
    hide: (pages) => {
      for (const page of pages) {
        if (hidden.has(page)) continue;
        beforeHiding(page);
        hidden.set(page, { value: '', priority: '' });
        observer?.observe(page, { attributeFilter: ['style', 'inert'] });
      }
      coverAll();
      for (const page of hidden.keys()) if (page.parentNode === null) hidden.delete(page);
    },
    release: (pages = [...hidden.keys()]) => {
      // What the owner wrote since the observer last ran.
      coverAll();
      for (const page of pages) {
        const own = hidden.get(page);
        if (own === undefined) continue;
        hidden.delete(page);
        page.style.setProperty('display', own.value, own.priority);
        if (page.getAttribute('style') === '') page.removeAttribute('style');
        page.removeAttribute('inert');
      }
      // One page cannot be unobserved, only all of them.
      observer?.disconnect();
      for (const page of hidden.keys()) {
        observer?.observe(page, { attributeFilter: ['style', 'inert'] });
      }
    },
  };
}
