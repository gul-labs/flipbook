/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { PageFlipError } from '../errors';
import type { Render } from '../Render/Render';
import { Orientation } from '../Render/Render';
import { Page } from '../Page/Page';
import { PageDensity } from '../Page/Page';
import {
  EMIT_PAGE_INDEX,
  INHERIT_PAGE_INDEX,
  LOAD_GENERATION,
  SEED_OPENING_INDEX,
  SET_SPREAD_INDEX,
  VISIBLE_PAGES,
  WITHOUT_TARGET,
} from '../internal';
import type { PageFlip } from '../PageFlip';
import { FlipDirection } from '../Flip/Flip';
import { getPortraitFlippingPage } from './flippingPage';
import { at } from '../arrayAccess';

type NumberArray = number[];

/**
 * Сlass representing a collection of pages
 */
/**
 * The book's page and spread model.
 *
 * COLLAPSED from an abstract `PageCollection` plus a single `HTMLPageCollection`
 * subclass whose only variation was which page class it constructed. That is
 * not a renderer seam — it is one class split at the constructor.
 *
 * The MODEL here is genuinely renderer-agnostic and worth keeping cohesive:
 * spreads, indices, spread-bounded navigation, the RTL mirror, the ADR 0003
 * announcement guard. `docs/WEBGL_RENDERER.md` identifies exactly this — the
 * spread model plus a progress signal — as what a second renderer would
 * consume. What it does NOT identify is `load()` as the override point.
 *
 * So the inheritance goes and the model stays. When a second renderer is real,
 * the seam to extract is a headless controller shaped by that consumer, not a
 * subclass hook shaped by guesswork.
 */
export class PageCollection {
  protected readonly app: PageFlip;
  protected readonly render: Render;
  protected readonly isShowCover: boolean;

  /** Pages List */
  protected pages: Page[] = [];
  /** Index of the current page in list */
  protected currentPageIndex = 0;

  /** Number of the current spread in book */
  protected currentSpreadIndex = 0;
  /**  Two-page spread in landscape mode */
  protected landscapeSpread: NumberArray[] = [];
  /**  One-page spread in portrait mode */
  protected portraitSpread: NumberArray[] = [];

  private readonly pagesElement: NodeListOf<HTMLElement> | HTMLElement[];

  constructor(
    app: PageFlip,
    render: Render,
    _element: HTMLElement,
    items: NodeListOf<HTMLElement> | HTMLElement[],
  ) {
    this.render = render;
    this.app = app;
    this.pagesElement = items;

    this.currentPageIndex = 0;
    this.isShowCover = this.app.getSettings().hardCovers;
  }

  /**
   * Inherit the page index the collection this one REPLACES was reporting.
   *
   * ADR 0003 made `flip` fire only when the index changes, and a replacement
   * collection breaks that predicate unless it is told where the book already
   * was. `updateFromHtml` / `replacePages` preserve the outgoing index, build a
   * fresh collection — which starts at 0 — and re-show the preserved index. The
   * guard then compared 0 against 2 and announced a turn to page 2 for a reader
   * already on page 2 and never moved. Swapping page nodes under a React book
   * is the common case, so that fired on essentially every re-render.
   *
   * Seeding closes it without weakening anything: if the new book is shorter
   * and the index clamps, the comparison is against the real outgoing index and
   * the change IS announced.
   *
   * **Keyed by a module-private symbol (see `internal.ts`).** The first
   * shape of this fix was a public `adoptCurrentPageIndex(n)`, which was worse
   * than the bug: `PageCollection` is exported and handed out by
   * `getPageCollection()`, so a consumer could pre-load the baseline and then
   * SUPPRESS a real `flip` — set 4 while on page 2, call `update()`, and the
   * guard sees 4 === 4 and stays silent through a visible 2 -> 4 change. The
   * symbol is not re-exported from the package index and the `exports` map
   * blocks deep imports, so no ordinary use can name it. Not a security
   * boundary: walking the prototype chain with `Object.getOwnPropertySymbols`
   * still finds it, the same way `protected` can be written through once
   * TypeScript has erased it. The claim is that no honest mistake reaches
   * here, not that nothing can.
   *
   * @internal
   */
  public [INHERIT_PAGE_INDEX](index: number): void {
    this.currentPageIndex = index;
  }

  /**
   * Seed the baseline for a first load. See {@link SEED_OPENING_INDEX}.
   *
   * A no-op for an out-of-range request: `show()` returns silently for one too,
   * so the book stays where it is and the baseline must stay with it.
   *
   * @internal — symbol-keyed, unreachable by name from outside the package.
   */
  public [SEED_OPENING_INDEX](pageNum: number): void {
    const spreadIndex = this.getSpreadIndexByPage(pageNum);
    if (spreadIndex === null) return;

    this.currentPageIndex = at(at(this.getSpread(), spreadIndex, 'spread'), 0, 'spread head');
  }

  /**
   * Load pages
   */
  public load(): void {
    const generation = this.app[LOAD_GENERATION];

    for (const pageElement of this.pagesElement) {
      const page = new Page(
        this.render,
        pageElement,
        pageElement.dataset['density'] === 'hard' ? PageDensity.HARD : PageDensity.SOFT,
      );

      page.load();
      // The class a page gets runs its `attributeChangedCallback`. One that
      // loads other pages has replaced this load.
      if (this.app[LOAD_GENERATION] !== generation) return;
      this.pages.push(page);
    }

    this.createSpread();
  }

  /**
   * Clear pages list
   */
  public destroy(): void {
    // Dropping the array released nothing the pages themselves owned — for
    // canvas, a decoded bitmap and live load callbacks per page.
    const { pages } = this;
    this.pages = [];

    // PC3. The spread tables outlived the pages they index, so a destroyed
    // collection answered `getSpreadCount() === 4` and `getSpreadIndexByPage(3)
    // === 3` while `getPageCount()` was 0 — three public methods, two of them
    // describing a book that no longer exists. The tables are pure derived
    // state and nothing reads them across a destroy, so clearing them is free.
    //
    // `currentSpreadIndex` goes with them, because it is an index INTO them.
    // Left standing, `canTurn('prev')` was true for a cleared book, so its Prev
    // button stayed enabled and `turnToPrevPage()` threw.
    //
    // `currentPageIndex` is deliberately left alone: `PageFlip.clear()` and
    // `updateFromHtml` both document reading the index back off the emptied
    // collection (PF3 / L2), which makes it a `PageFlip` decision.
    this.landscapeSpread = [];
    this.portraitSpread = [];
    this.currentSpreadIndex = 0;

    // Last: it can run a page's own code, which must not find half a book.
    for (const page of pages) page.dispose();
  }

  /**
   * Split the book on the two-page spread in landscape mode and one-page spread in portrait mode
   */
  protected createSpread(): void {
    this.landscapeSpread = [];
    this.portraitSpread = [];

    for (let i = 0; i < this.pages.length; i++) {
      this.portraitSpread.push([i]); // In portrait mode - (one spread = one page)
    }

    if (this.pages.length === 0) return;

    let start = 0;
    if (this.isShowCover) {
      const generation = this.app[LOAD_GENERATION];
      at(this.pages, 0).setDensity(PageDensity.HARD);
      // As in `load`: that wrote a class.
      if (this.app[LOAD_GENERATION] !== generation) return;
      this.landscapeSpread.push([start]);
      start++;
    }

    // B2. A cover book's LAST leaf is reserved out of the pairing loop so it
    // gets a spread of its own — "first and last leaves are hard and shown
    // alone" is the setting's contract, and NF3 already hardens it below.
    // Before this, a 5-leaf cover book paired it: [0] [1,2] [3,4] — a hard
    // back cover drawn beside leaf 3. Gated on `isShowCover` exactly like
    // NF3: singling a cover-less book's last leaf would change every photo
    // album that never asked for covers. `length - start > 1` leaves the
    // one- and two-leaf books alone (leaf 0 is already its own spread).
    const end =
      this.isShowCover && this.pages.length - start > 1 ? this.pages.length - 1 : this.pages.length;

    for (let i = start; i < end; i += 2) {
      if (i < end - 1) this.landscapeSpread.push([i, i + 1]);
      else {
        this.landscapeSpread.push([i]);

        // PC1. Upstream hardened this leaf unconditionally, and `setDensity`
        // writes the page's PERMANENT density — the one portrait reads too.
        //
        // Portrait has no spreads of two and no covers, so a leaf is only ever
        // here because of LANDSCAPE parity: a 4-page book gets no hard leaf, a
        // 5-page book gets one, and neither has declared a cover. The cost is
        // not cosmetic. `Page.newTemporaryCopy()` returns `this` for a hard
        // page, so `getPortraitFlippingPage` sees `copy === current` and falls
        // back to upstream's previous-leaf slide-in — measured on a 3-page
        // portrait book: the BACK turn from the last page animated `pages[1]`,
        // and `shouldDrawBottomPage` then skipped the bottom page because the
        // mover WAS the bottom page. That is the §4.1 bug this fork exists to
        // kill, reachable in HTML mode on any odd-length book with no cover.
        //
        // So the inference is gated on the one thing that makes a hard terminal
        // leaf mean something: the book said it has covers. `showCover: false`
        // is a statement that it does not, and the engine must not invent one.
        // A `showCover` book's terminal leaf is hardened below, unconditionally
        // — see NF3. Nothing to do here.
      }
    }

    // NF3. The back cover is hard because the book HAS covers, not because of
    // where the page count happened to land.
    //
    // This used to be decided inside the singleton branch above, so it depended
    // on parity: a 6-page book left page 5 alone in a spread and hardened it, a
    // 5-page book paired page 4 and left it soft. Same setting, same intent,
    // opposite result — and an author who added one page silently gained or
    // lost a hard back cover, with nothing in their code to explain it.
    //
    // `showCover: true` says the book has covers, plural. A physical book has
    // two, so the rule is "first and last", and neither depends on arithmetic
    // the author cannot see. Deliberate behaviour change for existing books
    // (owner decision, 2026-08-30), taken before publish because it is free now
    // and a major version later.
    //
    // The `isShowCover` gate is NOT optional, and dropping it is not a
    // simplification: hardening a terminal leaf on a cover-less book is PC1,
    // which puts portrait BACK straight back onto upstream's previous-leaf
    // slide-in — the §4.1 bug this fork exists to kill. A hostile variant that
    // removed this gate failed the PC1 test with "mover is the PREVIOUS leaf".
    //
    // `length > 1` guards the one-page book: page 0 is already the front cover,
    // and it must not be re-hardened as its own back cover — harmless today,
    // but it would make the two rules read as though they could disagree.
    // B2, second half: the leaf reserved out of the pairing loop above gets
    // its own spread here, exactly where its density is settled.
    if (end < this.pages.length) {
      this.landscapeSpread.push([this.pages.length - 1]);
    }

    if (this.isShowCover && this.pages.length > 1) {
      at(this.pages, this.pages.length - 1).setDensity(PageDensity.HARD);
    }
  }

  /**
   * Get spread by mode (portrait or landscape)
   */
  protected getSpread(): NumberArray[] {
    return this.render.getOrientation() === Orientation.LANDSCAPE
      ? this.landscapeSpread
      : this.portraitSpread;
  }

  /**
   * Number of spreads in the current orientation. In portrait this equals the
   * page count; in landscape two pages usually share one spread.
   */
  public getSpreadCount(): number {
    return this.getSpread().length;
  }

  /**
   * Get spread index by page number
   *
   * @param {number} pageNum - page index
   */
  /**
   * The leaf indices currently on screen, in reading order.
   *
   * The spread table is `protected`, so nothing outside could answer "which
   * leaves am I looking at" — and the React binding therefore reimplemented the
   * rules (portrait is one leaf, landscape pairs, a cover stands alone) in its
   * own `spreadPages()`, `usePageFlip` kept a third copy for `canGoNext`, and
   * every consumer drawing chrome would have written a fourth.
   *
   * Duplicated rules drift, and these already had: `canGoNext` reported no
   * forward turn on a two-leaf hard-cover book because its copy paired from the
   * head without knowing about covers. One owner, one answer.
   *
   * @internal — reached through `PageFlip.getVisiblePages()`.
   */
  public [VISIBLE_PAGES](): number[] {
    const spreads = this.getSpread();
    if (spreads.length === 0) return [];

    const spread = spreads[this.currentSpreadIndex];

    return spread === undefined ? [] : [...spread];
  }

  public getSpreadIndexByPage(pageNum: number): number | null {
    const spread = this.getSpread();

    for (let i = 0; i < spread.length; i++) {
      const entry = at(spread, i);
      if (pageNum === entry[0] || pageNum === entry[1]) return i;
    }

    return null;
  }

  /**
   * Get the total number of pages
   */
  public getPageCount(): number {
    return this.pages.length;
  }

  /**
   * Get the pages list
   */
  public getPages(): readonly Page[] {
    // A COPY, and `readonly`. This used to return the live array, so a caller
    // could splice or reorder leaves while the spread table, the current
    // indices, the renderer's slots and the flip controller all still described
    // the old model — wrong visible leaves, or a later internal failure, rather
    // than a supported operation or a loud refusal. Internal callers only
    // iterate it.
    return [...this.pages];
  }

  /**
   * Bust every leaf's `applyEngineStyle` memo (PLAN-3.1 B3.1).
   *
   * Called from `Render.update` / `reload` so a resize, orientation change, or
   * settings rewrite (including `pageBackground`) re-stamps inline styles on
   * the next draw rather than trusting a cache keyed on the previous geometry.
   *
   * @internal
   */
  public invalidateDrawCache(): void {
    for (const page of this.pages) page.invalidateDrawCache();
  }

  /**
   * Get page by index
   *
   * @param {number} pageIndex
   */
  public getPage(pageIndex: number): Page {
    if (pageIndex >= 0 && pageIndex < this.pages.length) {
      return at(this.pages, pageIndex);
    }

    throw new PageFlipError(`Invalid page index ${pageIndex}`, 'INVALID_PAGE');
  }

  /**
   * Get the next page from the specified
   *
   * @param {Page} current
   */
  public nextBy(current: Page): Page | null {
    const idx = this.pages.indexOf(current);

    // `indexOf` returns -1 for a page that is not in this collection, and
    // `-1 < length - 1` is true — upstream answered `pages[0]` for a stranger.
    // `prevBy` already returned null for the same input.
    if (idx >= 0 && idx < this.pages.length - 1) return at(this.pages, idx + 1);

    return null;
  }

  /**
   * Get previous page from specified
   *
   * @param {Page} current
   */
  public prevBy(current: Page): Page | null {
    const idx = this.pages.indexOf(current);

    if (idx > 0) return at(this.pages, idx - 1);

    return null;
  }

  /**
   * Get flipping page depending on the direction
   *
   * @param {FlipDirection} direction
   */
  public getFlippingPage(direction: FlipDirection): Page {
    const current = this.currentSpreadIndex;

    if (this.render.getOrientation() === Orientation.PORTRAIT) {
      return getPortraitFlippingPage(this.pages, current, direction);
    } else {
      const spreads = this.getSpread();
      const spread =
        direction === FlipDirection.FORWARD ? at(spreads, current + 1) : at(spreads, current - 1);

      if (spread.length === 1) return at(this.pages, at(spread, 0));

      return direction === FlipDirection.FORWARD
        ? at(this.pages, at(spread, 0))
        : at(this.pages, at(spread, 1));
    }
  }

  /**
   * Get Next page at the time of flipping
   *
   * @param {FlipDirection}  direction
   */
  public getBottomPage(direction: FlipDirection): Page {
    const current = this.currentSpreadIndex;

    if (this.render.getOrientation() === Orientation.PORTRAIT) {
      return direction === FlipDirection.FORWARD
        ? at(this.pages, current + 1)
        : at(this.pages, current - 1);
    } else {
      const spreads = this.getSpread();
      const spread =
        direction === FlipDirection.FORWARD ? at(spreads, current + 1) : at(spreads, current - 1);

      if (spread.length === 1) return at(this.pages, at(spread, 0));

      return direction === FlipDirection.FORWARD
        ? at(this.pages, at(spread, 1))
        : at(this.pages, at(spread, 0));
    }
  }

  /**
   * Show next spread
   */
  public showNext(): void {
    // `length - 1`, not `length`: upstream walked one past the end and then
    // read `getSpread()[length]`, which throws inside `showSpread`.
    if (this.currentSpreadIndex < this.getSpread().length - 1) {
      this.currentSpreadIndex++;
      this.arriveAt(this.headOfSpread());
    }
  }

  /**
   * Show prev spread
   */
  public showPrev(): void {
    if (this.currentSpreadIndex > 0) {
      this.currentSpreadIndex--;
      this.arriveAt(this.headOfSpread());
    }
  }

  /**
   * Get the number of the current spread in book
   */
  public getCurrentPageIndex(): number {
    return this.currentPageIndex;
  }

  /**
   * Show specified page
   * @param {number} pageNum - Page index (from 0s)
   */
  public show(pageNum: number | null = null): void {
    const target = pageNum ?? this.arriving ?? this.currentPageIndex;

    if (target < 0 || target >= this.pages.length) return;

    const spreadIndex = this.getSpreadIndexByPage(target);
    if (spreadIndex !== null) {
      this.currentSpreadIndex = spreadIndex;
      if (pageNum === null) this.showSpread();
      else this.arriveAt(pageNum);
    }
  }

  /**
   * Index of the current page in list
   */
  public getCurrentSpreadIndex(): number {
    return this.currentSpreadIndex;
  }

  /**
   * Set new spread index as current
   *
   * @param {number} newIndex - new spread index
   */
  public [SET_SPREAD_INDEX](newIndex: number): void {
    if (newIndex >= 0 && newIndex < this.getSpread().length) {
      this.currentSpreadIndex = newIndex;
    } else {
      throw new PageFlipError(
        `Invalid spread index ${newIndex} (have ${this.getSpread().length})`,
        'INVALID_SPREAD',
      );
    }
  }

  /** How many times a spread has been shown. */
  private shows = 0;
  /**
   * The page that a jump or a turn is showing, until that call is done: a resize from
   * a page's own callback meanwhile, or several, are not to undo it. For `show(page)`
   * the page asked for, not the head of its spread, which can be another page once the
   * book is in the other orientation. A turn, `flipToPage` too, only knows the spread
   * it goes to, so for that it is the head.
   */
  private arriving: number | null = null;

  private arriveAt(page: number): void {
    this.arriving = page;
    try {
      this.showSpread();
    } finally {
      this.arriving = null;
    }
  }

  /**
   * Run the consumer's listeners. The book reports the page it is on by then, and what
   * they change is about that one: with the target still there, a listener that sizes
   * the book by its page would go back and forth between the two for ever. Afterwards
   * the target is back, unless they had another spread shown. The same one drawn
   * again is still on the way to the target.
   */
  public [WITHOUT_TARGET](listeners: () => void): void {
    const { arriving } = this;
    const shown = this.getSpread()[this.currentSpreadIndex];
    this.arriving = null;
    try {
      listeners();
    } finally {
      // Each orientation has spreads of its own.
      if (this.getSpread()[this.currentSpreadIndex] === shown) this.arriving = arriving;
    }
  }

  private headOfSpread(): number {
    return at(at(this.getSpread(), this.currentSpreadIndex), 0);
  }

  /**
   * Show current spread
   */
  private showSpread(): void {
    const spreadIndex = this.currentSpreadIndex;
    const spread = at(this.getSpread(), spreadIndex);
    // The class a page gets below can run its own code. If that loaded other
    // pages, this collection is empty; if it turned the book, or changed its
    // orientation, a later spread has been shown and announced, maybe with the same
    // index. Either way the rest of this one is stale.
    const show = (this.shows += 1);
    const overtaken = (): boolean => this.pages.length === 0 || this.shows !== show;
    // Named for what it IS — the spread HEAD, the page read first — not for
    // where it lands. It is the left leaf only in a left-bound book; under
    // `rtl` the same index is the RIGHT leaf, and a side-shaped name would
    // invite someone to "correct" `currentPageIndex` to match the side.
    const headIdx = at(spread, 0);

    // X2 / RTL mirroring. This is the ONLY reading-direction-dependent branch
    // in the engine, and it is deliberately the only one.
    //
    // A right-bound book — Arabic, Hebrew, Persian, Urdu — puts the spine on
    // the right and page 1 on the right of the first spread. Until now the
    // engine mirrored the TURN direction but not the LAYOUT, which matches no
    // real book: the reader turned right-to-left through pages laid out
    // left-to-right.
    //
    // The mirror belongs here because it is COMBINATORIAL, not geometric: it
    // chooses which of two page objects goes to which of two setters, and
    // `setLeftPage`/`setRightPage` stamp the `PageOrientation` that drives the
    // pixel `left`, the `--left`/`--right` classes and `drawHard`'s
    // transform-origin. Everything spatial mirrors by construction, with no
    // arithmetic anywhere that could drift out of sync.
    //
    // What must NOT mirror, each a live trap:
    //  - Pointer coordinates and local<->global conversion. Mirroring those
    //    makes the fold run away from the finger (the I2 defect). Already
    //    handled by `foldSide`, a GEOMETRIC side that is reading-agnostic.
    //  - `getFlippingPage` / `getBottomPage` face selection. Those are already
    //    correct in both readings, and touching them applies the mirror TWICE.
    //    Derivation: the mover is the destination face on the geometric side
    //    the fold sweeps into. LTR forward -> left face -> `dest[0]`. RTL
    //    forward -> geometric BACK -> right face -> also `dest[0]`. The
    //    semantic and geometric mirrors cancel, which is why a
    //    direction-keyed selection is reading-agnostic. X2 was never a face
    //    bug: the faces were right and the static layout they landed into was
    //    not, so they swapped at commit.
    //  - The portrait branch below. See its own comment.
    //
    // Read live rather than cached: `direction` is not construction-time, so
    // `updateSettings({ direction })` must take effect on the next draw.
    const rtl = this.app.getSettings().readingDirection === 'rtl';

    if (spread.length === 2) {
      const tailIdx = at(spread, 1);
      const head = at(this.pages, headIdx);
      const tail = at(this.pages, tailIdx);

      this.render.setLeftPage(rtl ? tail : head);
      if (overtaken()) return;
      this.render.setRightPage(rtl ? head : tail);
    } else if (this.render.getOrientation() === Orientation.LANDSCAPE) {
      // A landscape spread holding one leaf is either the front cover — which
      // sits to the RIGHT of the spine, with nothing to its left — or the last
      // leaf of the book, which sits to the left.
      //
      // PC2. That used to be decided by `headIdx === pages.length - 1` alone,
      // and for a ONE-page book with `showCover` both descriptions are true of
      // the same leaf: index 0 is also index `length - 1`, so the last-leaf test
      // won and the cover was placed on the left half with the right half empty.
      // Measured on a 520x300 host (rect.left 60, pageWidth 200): the cover drew
      // at `left: 60px` where every other cover draws at `left: 260px`.
      // `createSpread` only ever emits a `[0]` spread for `showCover`, so the
      // cover is the correct tie-break, and it is written as an exception to the
      // last-leaf test rather than as a third branch: a lone leaf that is
      // neither the cover nor the tail cannot be produced, and a branch for it
      // would be unreachable code with an invented default. Every other book is
      // untouched — the two tests cannot both hold once there is more than one
      // page.
      const lone = at(this.pages, headIdx);
      const isTail = headIdx === this.pages.length - 1 && !(this.isShowCover && headIdx === 0);

      // The tail sits away from the spine and the cover sits against it, so
      // mirroring the binding side mirrors both — a straight inversion of the
      // tie-break above, not a second rule.
      const onLeft = rtl ? !isTail : isTail;

      this.render.setLeftPage(onLeft ? lone : null);
      if (overtaken()) return;
      this.render.setRightPage(onLeft ? null : lone);
    } else {
      // PORTRAIT DOES NOT MIRROR, and this is the trap in "just swap the
      // branches when rtl".
      //
      // Portrait shows one centred leaf and has no visible spine, so there is
      // nothing spatial to mirror. It uses `setRightPage` because
      // `Render.computeBounds` places the visible leaf on the RIGHT half of a
      // double-width bounds rect (`left = middle.x - 1.5 * pageWidth`). Sending
      // it left under `rtl` would move the page onto the phantom half —
      // off-centre and partly off-host.
      //
      // Portrait RTL is purely a turn-direction concern, and that is already
      // handled: `getFoldRect` re-anchors on geometric BACK, so an RTL forward
      // turn pivots about the leaf's right edge — exactly where the spine is in
      // a right-bound portrait book.
      this.render.setLeftPage(null);
      this.render.setRightPage(at(this.pages, headIdx));
    }
    if (overtaken()) return;

    // Unchanged, and it must be: the spread HEAD is the first page read, in
    // both readings. "Page 5" means the same page whichever way the book binds,
    // so `getCurrentPageIndex`, `turnToPage` and the React controlled `page`
    // prop keep their meaning. Index order is reading order; the spatial side
    // is derived from it, never the other way round.
    // ADR 0003. The ASSIGNMENT is unconditional — `currentPageIndex` must
    // always describe what is on screen. Only the ANNOUNCEMENT is guarded.
    //
    // Inherited verbatim from upstream, both lines fired on every repaint, so
    // `flip` meant "`showSpread` ran" while its name, its own JSDoc and every
    // consumer binding read it as "the page changed". Mounting a book emitted
    // it twice before any turn; `updateSettings({ drawShadow })` emitted it;
    // `turnToPage(currentIndex)` emitted it; and abandoning an in-flight fold
    // emitted a `flip` for a turn that never committed — enough to drive
    // controlled state, analytics, or an `onFlip` auto-advance.
    //
    // Guarding on the index is safe because within one spread table, spread
    // index and head index are in BIJECTION: portrait pushes `[i]` for every
    // `i`, landscape pushes disjoint ascending groups, so no two spreads share
    // a `spread[0]`. In a fixed orientation "the spread changed" and "the index
    // changed" are therefore the same predicate, and this cannot suppress a
    // real turn — only a repaint announcement.
    //
    // A re-spread across an orientation change is the one case outside that
    // bijection, and it still emits whenever the head actually moves. It must:
    // the payload IS `getCurrentPageIndex()`, so a silent change desyncs every
    // consumer caching it.
    const changed = this.currentPageIndex !== headIdx;

    this.currentPageIndex = headIdx;

    if (changed) {
      this.app[EMIT_PAGE_INDEX](this.currentPageIndex);
    }
  }
}
