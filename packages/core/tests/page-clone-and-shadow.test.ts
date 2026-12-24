/**
 * RB6: fold clone must be scenery (not in a11y/focus tree).
 * H7: HTMLPage must not keep a dead `isLoad` field that pretends to gate drawing.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PageDensity, PageFlip } from '@gullabs/flipbook-core';
import { installPointerCaptureShims, makeHtmlBook } from './html-book-fixture';
import { Page } from '../src/Page/Page';
import { testPage } from './engine-access';

const books: Array<{ destroy: () => void }> = [];

beforeEach(() => {
  installPointerCaptureShims();
});

afterEach(() => {
  while (books.length) books.pop()?.destroy();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

function book(opts?: Parameters<typeof makeHtmlBook>[0]) {
  const b = makeHtmlBook(opts);
  books.push(b);
  return b;
}

/* ------------------------------------------------------------------ *
 * RB6 — the fold clone is scenery, not content
 * ------------------------------------------------------------------ */

function pointer(
  type: string,
  target: EventTarget,
  init: PointerEventInit & { clientX: number; clientY: number },
): void {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      button: 0,
      buttons: type === 'pointerdown' || type === 'pointermove' ? 1 : 0,
      pointerType: 'mouse',
      ...init,
    }),
  );
}

/**
 * Every `.stf__item` in the block that is not one of the caller's own page
 * nodes. Found by elimination on purpose: this is exactly how the defect was
 * observed ("a sixth `.stf__item` carrying the original's data-testid"), and it
 * works identically before and after the fix, so the assertions below are about
 * the clone's attributes rather than about being able to find it.
 */
function clonesIn(app: PageFlip, pages: HTMLElement[]): HTMLElement[] {
  // In HTML mode the dist element IS `.stf__block` — assert that rather than
  // assume it, so a structural change fails loudly instead of finding nothing.
  const block = app.getBlockElement();
  expect(block.classList.contains('stf__block')).toBe(true);

  return [...block.querySelectorAll<HTMLElement>('.stf__item')].filter((el) => !pages.includes(el));
}

describe('RB6 — the temporary fold copy is out of the a11y tree and out of focus order', () => {
  test('a real drag produces a clone that is aria-hidden, inert and not interactive', () => {
    const { book: app, pages } = book({ pageCount: 6, flippingTime: 0 });

    // Give the consumer's page the things that actually hurt when duplicated.
    // Page 0 is the leaf a fold from page 0 copies (portrait: the mover is a
    // copy of the CURRENT leaf).
    const control = document.createElement('button');
    control.id = 'buy-now';
    control.textContent = 'Buy';
    pages[0]!.id = 'chapter-1';
    pages[0]!.dataset.testid = 'page-0';
    pages[0]!.appendChild(control);
    app.updateFromHtml(pages);

    expect(clonesIn(app, pages)).toHaveLength(0);

    const dist = app.getBlockElement();
    const rect = app.getBoundsRect();
    const y = rect.top + rect.height - 8;
    const press = (x: number, type = 'pointermove') =>
      pointer(type, dist, { clientX: x, clientY: y });

    // Press near the bottom-right corner and drag inward in steps: FOLD_CORNER
    // → USER_FOLD, which is what calls `newTemporaryCopy()`. No pointerup, so
    // the clone is still in the document. (One giant jump does not fold — the
    // direction is decided from the first move.)
    press(rect.left + rect.width - 6, 'pointerdown');
    press(rect.left + rect.width - 40);
    press(rect.left + rect.width - 120);

    const clones = clonesIn(app, pages);
    expect(clones.length, 'the drag never produced a fold copy').toBeGreaterThan(0);

    // At least one of them really is a duplicate of the consumer's subtree —
    // that is the premise of the defect, and it must stay true (the clone is
    // what the fold shows).
    expect(clones.some((c) => c.querySelector('#buy-now') !== null)).toBe(true);

    // …and EVERY clone is scenery: no screen reader, no Tab stop, no hit test.
    for (const clone of clones) {
      expect(clone.getAttribute('aria-hidden')).toBe('true');
      expect(clone.hasAttribute('inert')).toBe(true);
      expect(clone.style.pointerEvents).toBe('none');
    }

    // The original is untouched: the fix must not neutralise the real page.
    expect(pages[0]!.hasAttribute('aria-hidden')).toBe(false);
    expect(pages[0]!.hasAttribute('inert')).toBe(false);
    expect(pages[0]!.style.pointerEvents).toBe('');

    press(rect.left + rect.width - 120, 'pointerup');
  });

  test('`draw()` re-emits pointer-events on every frame (cssText is rewritten wholesale)', () => {
    const { book: app } = book({ pageCount: 4, flippingTime: 0 });

    const page = testPage(app, 1) as Page;
    const copy = page.newTemporaryCopy() as Page;
    expect(copy).not.toBe(page);

    const el = copy.getElement();
    expect(el.style.pointerEvents).toBe('none');

    // A frame of a soft fold, then a frame of a hard one: both go through
    // `commonStyle`. Setting the property once at clone time would survive
    // neither, because `draw()` assigns `style.cssText`.
    copy.draw(PageDensity.SOFT);
    expect(el.style.pointerEvents).toBe('none');
    copy.draw(PageDensity.HARD);
    expect(el.style.pointerEvents).toBe('none');

    // The original still takes input after being drawn — the flag is per-clone.
    page.draw(PageDensity.SOFT);
    expect(page.getElement().style.pointerEvents).toBe('');

    page.hideTemporaryCopy();
  });

  test('the clone keeps its ids and markup so it still LOOKS like the page', () => {
    // The deliberate scope limit: ids are NOT stripped. `#id` selectors are a
    // normal way to style a page, and both getElementById and IDREF resolution
    // take the first match in tree order — which stays the original, because
    // the clone is appended after it.
    const { book: app, pages } = book({ pageCount: 4, flippingTime: 0 });
    pages[1]!.id = 'chapter-1';
    app.updateFromHtml(pages);

    const page = testPage(app, 1) as Page;
    const copy = page.newTemporaryCopy() as Page;

    expect(copy.getElement().id).toBe('chapter-1');
    expect(document.getElementById('chapter-1')).toBe(pages[1]);
    // …and there is a marker to disambiguate on when a duplicate matters.
    expect(copy.getElement().hasAttribute('data-stf-clone')).toBe(true);

    page.hideTemporaryCopy();
    expect(clonesIn(app, pages)).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ *
 * The fold copy takes no part in the reader's form
 * ------------------------------------------------------------------ */

describe('the fold copy joins no radio group and no form', () => {
  test('a turn leaves the checked radio checked, during and after', () => {
    const { book: app, pages } = book({ pageCount: 4, flippingTime: 400 });
    pages[0]!.innerHTML =
      '<input type="radio" name="q" value="a"><input type="radio" name="q" value="b">';
    const [a, b] = [...pages[0]!.querySelectorAll('input')];
    b!.click();
    expect(b!.checked).toBe(true);

    void app.flipNext();
    const [copy] = clonesIn(app, pages);
    expect(copy, 'no fold copy: this turn proves nothing').toBeDefined();
    expect([a!.checked, b!.checked]).toEqual([false, true]);
    // The copy still LOOKS like the page: its own radio stays checked.
    expect([...copy!.querySelectorAll('input')].map((r) => r.checked)).toEqual([false, true]);

    app.cancelTurn();
    expect([a!.checked, b!.checked]).toEqual([false, true]);
    expect(b!.name).toBe('q');
  });

  test('a form around the book submits each field once mid-turn', () => {
    const { host, book: app, pages } = book({ pageCount: 4, flippingTime: 400 });
    const form = document.createElement('form');
    host.replaceWith(form);
    form.append(host);
    pages[0]!.innerHTML =
      '<input name="i" value="1"><textarea name="t">2</textarea>' +
      '<select name="s"><option selected>3</option></select>';
    const fields = (): string[] => [...new FormData(form).keys()];
    expect(fields()).toEqual(['i', 't', 's']);

    void app.flipNext();
    expect(clonesIn(app, pages)).toHaveLength(1);
    expect(fields()).toEqual(['i', 't', 's']);
  });

  test('nor does a page that is itself a field', () => {
    const { host, book: app, pages } = book({ pageCount: 4, flippingTime: 400 });
    const form = document.createElement('form');
    host.replaceWith(form);
    form.append(host);
    const field = document.createElement('textarea');
    field.name = 'note';
    field.value = 'hello';
    app.updateFromHtml([field, ...pages.slice(1)]);

    void app.flipNext();
    const copies = [...app.getBlockElement().querySelectorAll('textarea')].filter(
      (el) => el !== field,
    );
    expect(copies, 'no fold copy: this turn proves nothing').toHaveLength(1);
    expect(new FormData(form).getAll('note')).toEqual(['hello']);

    app.cancelTurn();
    expect(field.name).toBe('note');
  });

  test('a page that is itself a custom element keeps its `name` on the copy', () => {
    const { book: app, pages } = book({ pageCount: 4, flippingTime: 400 });
    const icon = document.createElement('my-icon');
    icon.setAttribute('name', 'heart');
    app.updateFromHtml([icon, ...pages.slice(1)]);

    void app.flipNext();
    const names = [...app.getBlockElement().querySelectorAll('my-icon')].map((el) =>
      el.getAttribute('name'),
    );
    expect(names).toEqual(['heart', 'heart']);
  });

  test('`name` survives on a custom element, where it is content', () => {
    const { book: app, pages } = book({ pageCount: 4, flippingTime: 400 });
    pages[0]!.innerHTML = '<my-icon name="heart"></my-icon><details name="d" open></details>';

    void app.flipNext();
    const [copy] = clonesIn(app, pages);
    expect(copy!.querySelector('my-icon')!.getAttribute('name')).toBe('heart');
    // Browsers close a second open <details> of the same name.
    expect(copy!.querySelector('details')!.hasAttribute('name')).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * H7 — no dead `isLoad` field on HTMLPage
 * ------------------------------------------------------------------ */

describe('H7 — HTMLPage has no field that pretends to gate drawing', () => {
  test('load() adds no state; `isLoad` is not an own property', () => {
    const { book: app } = book({ pageCount: 4, flippingTime: 0 });
    const page = testPage(app, 0) as Page;

    // TypeScript `private` is a compile-time notion — a class field is an own
    // property at runtime, so this is a real check that the field is gone and
    // not merely hidden. It fails the moment someone reintroduces it.
    expect(Object.keys(page)).not.toContain('isLoad');

    page.load();
    expect(Object.keys(page)).not.toContain('isLoad');

    // The method itself has to stay: `Page.load()` is abstract and both
    // collections call it during a load.
    expect(() => {
      page.load();
    }).not.toThrow();
  });
});
