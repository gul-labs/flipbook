/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import {
  GET_RENDER,
  GET_UI,
  ATTACH_MODE,
  COMMIT_TURN,
  GET_BLOCK,
  GET_COLLECTION,
  REPLACE_PAGES,
  REPLACING_PAGES,
  GET_FLIP,
  VISIBLE_PAGES,
  ADOPT_ORIENTATION,
  INVALIDATE_FOLD_GEOMETRY,
  LOAD_GENERATION,
  DROP_POINTER_GESTURE,
  EMIT_PAGE_INDEX,
  EMIT_STATE,
  EMIT_TURN_PROGRESS,
  INHERIT_PAGE_INDEX,
  SEED_OPENING_INDEX,
  SET_ORIENTATION_STYLE,
  SET_SPREAD_INDEX,
  WITHOUT_TARGET,
} from './internal';
import type { PageCollection } from './Collection/PageCollection';
import { HTMLPageCollection } from './Collection/HTMLPageCollection';
import type { PageRect, Point } from './BasicTypes';
import { Flip, FlipCorner, FlippingState } from './Flip/Flip';
import { Render, type Orientation } from './Render/Render';
import { distanceBetween } from './Helper';
import { EventObject, finishAll, throwFirst, turnProgressPayload } from './Event/EventObject';
import type { BookSnapshot, FlipbookEventMap } from './Event/EventObject';
import type { FlipOptions, FlipSetting, LiveSetting } from './Settings';
import { Settings } from './Settings';
import { UI } from './UI/UI';
import { PageFlipError } from './errors';

/**
 * Settings that are consumed once while the book is being built and never read
 * again, so `updateSettings` cannot make them take effect.
 *
 * `hardCovers` is captured by `PageCollection`'s constructor and decides the
 * spread layout; `initialPage` is read only by `attachMode` and by
 * `updateFromHtml`'s first-content path. Deliberately NOT including `sizing` /
 * `width` / `height`: `updateSettings` restamps those via `ui.applyHostSize`,
 * so they are live.
 */
const CONSTRUCTION_TIME_SETTINGS = ['hardCovers', 'initialPage', 'injectStyles'] as const;

/**
 * Settings a turn in flight was built against, and cannot absorb a change to.
 *
 * `Flip` freezes per-turn state at turn start on purpose — `Render.direction`
 * is the geometric fold side (the `rtl` mirror applied exactly once), and
 * `FlipCalculation` is constructed from the page dimensions of that moment.
 * Everything here feeds one of those two. `updateSettings` meanwhile pushes
 * straight through to `update()`, which re-lays the STATIC spread immediately.
 *
 * Change one mid-turn and the two halves disagree on screen: the resting pages
 * re-lay at the new geometry while the curl, the underside, the shadows and the
 * z-order keep the old, until the animation ends and snaps. Resizing a 200px
 * landscape book to 150px mid-turn splits it exactly as toggling `direction`
 * did.
 *
 * So a change to any of these settles the fold first. Freezing the static side
 * to match the fold is the other repair and is the wrong one — it makes a
 * public setting silently not take effect for as long as a gesture is held,
 * which is the `swipeDistance` failure this repo already fixed once.
 *
 * Closed set, not `satisfies keyof FlipSetting`. That only caught misspellings;
 * omitting `maxHeight` compiled and re-created the mid-fold split. Adding a
 * geometry key to this union without listing it below is a type error.
 */
type FoldInvalidatingSetting =
  | 'readingDirection'
  | 'sizing'
  | 'width'
  | 'height'
  | 'minWidth'
  | 'maxWidth'
  | 'minHeight'
  | 'maxHeight'
  | 'usePortrait'
  | 'autoSize';

const FOLD_INVALIDATING_SETTINGS = [
  'readingDirection',
  'sizing',
  'width',
  'height',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
  'usePortrait',
  'autoSize',
] as const satisfies readonly FoldInvalidatingSetting[];

type FoldInvalidatingComplete =
  Exclude<FoldInvalidatingSetting, (typeof FOLD_INVALIDATING_SETTINGS)[number]> extends never
    ? true
    : never;
const foldInvalidatingComplete: FoldInvalidatingComplete = true;
void foldInvalidatingComplete;

/**
 * Class representing a main PageFlip object
 *
 * @extends EventObject
 */
/**
 * The page a load should actually open on.
 *
 * The numeric clamp alone is not enough: `NaN`, `Infinity` and `0.5` all
 * survive it (`NaN < 0` and `NaN >= length` are both false), and
 * `PageCollection.show()` then silently DECLINES them, with nothing reported.
 *
 * WHAT THIS DOES NOT DO, corrected in round 6 after the earlier claim here was
 * measured and found false: it does not fix a blank book, because no supported
 * configuration produces one. Every new `Render` starts with
 * `orientation === null`, and its first update calls `PageFlip.update()`, which
 * calls `pages.show()` before the explicit start-page show ever runs — so the
 * renderer is seeded whatever `startPage` was. Measured with `NaN`: index 0, a
 * populated `rightPage`, identical with and without this resolver.
 *
 * It stays because a declined `show()` is a silent no-op on a documented
 * setting and the collection is the only thing that can answer "is this index
 * in a spread" for all three cases at once. It is defensive validation, not an
 * observable fix, and the tests written to prove it passed against the unfixed
 * code and were deleted rather than kept as decoration.
 */
function resolveStartPage(pages: PageCollection, pageCount: number, requested: number): number {
  if (pageCount === 0) return 0;

  const clamped = Math.min(Math.max(requested, 0), pageCount - 1);

  return pages.getSpreadIndexByPage(clamped) === null ? 0 : clamped;
}

// A reload owns its generation, an update its outgoing collection. Once the
// incoming pages are installed their listeners may navigate during opening.
type PageMove = number | PageCollection | 'opening';

export class PageFlip extends EventObject {
  private mousePosition: Point = { x: 0, y: 0 };
  private isUserTouch = false;
  private isUserMove = false;

  private readonly setting: FlipSetting;

  /**
   * What the CALLER wrote, kept for the life of the engine.
   *
   * `updateSettings` re-resolves from this rather than from the resolved
   * object, so "was this bound explicitly supplied?" stays answerable — merging
   * into resolved settings makes every synthesised bound look authored, and a
   * rule about explicit bounds would then fail an unrelated
   * `updateSettings({ drawShadow })`. It is also what makes `getSettings()`
   * round-trip: `responsive -> fixed -> responsive` used to return bounds
   * pinned to width/height instead of the ones the caller declared.
   */
  private authored: FlipOptions;
  private readonly block: HTMLElement; // Root HTML Element

  // Nullable, not `!`: these only exist after `loadFromHTML`.
  // The public getters below keep their non-null signatures and throw a typed
  // error instead — a definite-assignment `!` here would hand callers
  // `undefined` and fail as "cannot read properties of undefined" deep in the
  // engine, and widening every getter to `| null` would break every consumer
  // for a state they cannot observe anyway.
  private pages: PageCollection | null = null;
  private flipController: Flip | null = null;
  private render: Render | null = null;

  private ui: UI | null = null;
  /**
   * `ready` is once per ENGINE, `loaded` once per load. See {@link FlipbookEventMap}.
   */
  private readyAnnounced = false;

  /**
   * A load that reached the announcement point and did not get to say `loaded`.
   *
   * Two things can steal it. An EMPTY load has nothing to announce yet — the
   * React binding's `loadFromHTML([])` portal shell. And a `ready` listener can
   * synchronously replace the pages, superseding the outer announcement; the
   * book then has pages and was never announced at all.
   *
   * Whoever completes the load takes over the announcement. `null` means there
   * is nothing outstanding.
   */
  private pendingLoad = false;
  private destroyed = false;

  /**
   * Bumped by every operation that replaces or tears down the current book
   * (attach, replacePages, updateFromHtml, clear, load). Kept so a future
   * async attach path cannot re-introduce the stale-continuation class of bug
   * the counter was added to prevent; HTML paths claim a generation too.
   *
   * See {@link LOAD_GENERATION} for the other reader.
   */
  public [LOAD_GENERATION] = 0;

  /**
   * Create a new PageFlip instance
   *
   * @constructor
   * @param {HTMLElement} inBlock - Root HTML Element
   * @param {Object} setting - Configuration object
   */
  constructor(inBlock: HTMLElement, setting: FlipOptions) {
    super();

    this.authored = { ...setting };
    this.setting = new Settings().resolve(this.authored);
    this.block = inBlock;
  }

  /**
   * Destructor. Remove a root HTML element and all event handlers.
   *
   * After this returns the engine holds **no** state, and that is observable:
   *
   * - Anything that reads engine state — `getRender`, `getUI`,
   *   `getPageCollection`, `getPage`, `getPageCount`, `getCurrentPageIndex`,
   *   `getOrientation`, `getBoundsRect`, `turnToPage`, `turnToNextPage`,
   *   `turnToPrevPage`, `flip`, `clear` — throws
   *   `PageFlipError` with code `'DESTROYED'`. Returning a disposed collection
   *   or a stopped render instead is how a "working" call silently does
   *   nothing.
   * - `flipNext` / `flipPrev` keep their "refusal is a boolean" contract:
   *   `false` plus `turnRejected` with `code: 'DESTROYED'`. That event is
   *   still *emitted*, but every listener registered before `destroy()` has
   *   been dropped (see below), so in practice nobody is left to hear it: the
   *   `false` is what a caller should read.
   * - **Every registered listener is forgotten** (Y2). Handlers are closures
   *   over consumer state; keeping them was the one thing the teardown
   *   retained. `on()` after `destroy()` still registers — `EventObject` is a
   *   plain emitter — and such a listener would receive a later
   *   `turnRejected`, which is the only event a dead engine still emits.
   * - Mutating lifecycle calls are safe no-ops: `destroy` itself (a consumer's
   *   cleanup legitimately runs twice), `update`, `updateSettings`,
   *   `replacePages`, `updateFromHtml`.
   * - Always safe: `getSettings`, `getState` (`READ`), `getFlipController`
   *   (`null`), `getBlock`, `isDestroyed`.
   *
   * A destroyed engine is not reusable — `loadFromHTML`
   * after `destroy()` do not revive it. Construct a new `PageFlip`.
   *
   * ## Destroying from inside an event handler (X4)
   *
   * `destroy()` from an `onFlip` handler is the cleanup this whole contract
   * exists to support — a reader that unmounts the book when it reaches the
   * last page — and it used to be the one path where `'DESTROYED'` was not
   * safe. The render loop's turn completion runs `onAnimateEnd` (which is what
   * emits `flip`) and then drew ONE more frame; that trailing frame read engine
   * state back out — `getPageCollection()` / `getUI()` —
   * so nulling both threw a `PageFlipError` out of the consumer's rAF callback
   * for doing exactly what the docs told them to.
   *
   * That is fixed where it belongs, in `Render`: `render()` declines the draw
   * after `onAnimateEnd` when the loop generation has moved, and `loop()`
   * declines the re-arm for the same reason (`Render.stop()` bumps the
   * generation, and `destroy()` calls it). The frame that used to read a
   * torn-down engine no longer happens at all, so there is nothing here to
   * keep coherent for it: the teardown is complete, synchronous and
   * unconditional,
   * and every guarded accessor reports `'DESTROYED'` from the moment
   * `destroy()` returns — including inside the handler that called it.
   */
  public destroy(): void {
    this.destroyed = true;
    this.nextGeneration();

    // L8. From here on a listener error cannot abort the teardown — it is
    // reported on the next task instead of thrown. Everything below this line
    // emits (`ui.destroy()` abandons an in-flight gesture, `abandon()`
    // announces READ) while `destroyed` is already true, so any listener that
    // reads engine state gets the `DESTROYED` error the contract promises — and
    // that used to come straight back out of `destroy()`, taking the rest of
    // the cleanup with it. See `EventObject.trigger`.
    this.deferListenerErrors();
    try {
      // May be called before create() finishes wiring render/ui.
      this.render?.stop();
      this.ui?.destroy();
      // Stopping the loop does not release anything. The collection holds every
      // page — for canvas, every decoded image — and the renderer holds its own
      // left/right/flipping/bottom references, so both have to be cleared or a
      // retained destroyed engine retains the whole book.
      this.render?.releasePages();
      this.pages?.destroy();
      this.flipController?.abandon();

      // P3: dropping the references is the *contract*, not just hygiene. Left
      // non-null, every accessor kept working against a dead engine —
      // `getPageCollection()` handed back a disposed collection and `flipNext()`
      // still reached the flip controller against a stopped render, so a
      // post-destroy call looked like it had succeeded. Nulling them routes
      // every guarded accessor through `requireLoaded`, which reports
      // `'DESTROYED'`. It also releases the engine's own retention of the book.
      this.pages = null;
      this.render = null;
      this.ui = null;
      this.flipController = null;
      // The host owns `block` (React/SSR). Do not remove it from the DOM.

      // Y2, and the same reasoning as the four nulls above: a listener is a
      // closure, and under React it captures component state, refs and DOM. The
      // engine kept the whole map alive, so a consumer holding a destroyed engine
      // held every one of those closures too — the one retention the teardown
      // missed. LAST, so anything the teardown itself emits (`ui.destroy()`
      // abandons an in-flight gesture, which reports `changeState`) still reaches
      // the handlers that were registered for it.
      this.clearListeners();
    } finally {
      // SCOPED, not permanent. `deferListenerErrors()` used to be one-way, and
      // that contradicted a documented guarantee two lines of MIGRATION.md
      // away: `on()` after `destroy()` still registers, and such a listener
      // still receives the `turnRejected` a dead engine emits. Its errors are
      // outside teardown and must stay synchronous like every other listener's.
      // `finally`, so an unrelated throw cannot strand a destroyed engine in
      // deferring mode for the rest of its life.
      this.resumeListenerErrors();
    }
  }

  public isDestroyed(): boolean {
    return this.destroyed;
  }

  /** Emit one engine event. A thin alias so call sites do not repeat `this`. */
  private dispatch<K extends keyof FlipbookEventMap>(
    eventName: K,
    data: FlipbookEventMap[K],
  ): void {
    const listeners = (): void => void this.trigger(eventName, this, data);
    if (this.pages) this.pages[WITHOUT_TARGET](listeners);
    else listeners();
  }

  /**
   * Announce that the collection was replaced.
   *
   * D10. This was a PAIR — `update` then `collectionRebuild` — always fired
   * together, atomically, with the same page. Roughly sixty lines existed to
   * guarantee a cross-event property that one event does not have: an `update`
   * listener that threw taking `collectionRebuild` with it, and an `update`
   * listener that REPLACED the collection leaving the second half to report a
   * count for a book that no longer existed.
   *
   * Both failures are structural consequences of splitting one fact across two
   * dispatches. One event has neither, so the machinery is gone rather than
   * fixed. `update` also shared its name with `PageFlip.update()`, which does
   * not cause it, and is now free for a real repaint signal if one is ever
   * wanted.
   */
  private dispatchPagesChanged(generation: number): void {
    // A swap that a listener overtook says nothing: the newer one has already
    // announced the book that is showing.
    if (!this.superseded(generation)) this.dispatch('pagesChanged', this.snapshot());
  }

  /**
   * The book as it is NOW, for an event payload.
   *
   * Always read live: a listener may have moved the book since the caller last
   * looked.
   */
  private snapshot(page = this.resolvedPageIndex(this.pages)): BookSnapshot {
    return {
      page,
      pageCount: this.getPageCount(),
      // Optional, not `renderOrThrow`: this is an EMIT path, and a dispatch
      // that can throw is a hazard class this engine does not otherwise have.
      orientation: this.render?.getOrientation() ?? 'landscape',
      visiblePages: this.getVisiblePages(),
    };
  }

  /**
   * The page index the book has actually settled on, as a caller can observe it.
   *
   * `PageCollection.destroy()` empties the page array but does not reset
   * `currentPageIndex`, so an emptied collection keeps reporting the index it
   * held when it was full. Every path that can produce an empty book already
   * reports `0` for it (`attachMode`, `updateFromHtml`, `replacePages`); this
   * is that same rule in one place, so the getter and the events cannot drift.
   */
  private resolvedPageIndex(pages: PageCollection | null): number {
    if (pages === null || pages.getPageCount() === 0) return 0;
    return pages.getCurrentPageIndex();
  }

  /**
   * Update the render area. Re-show current page.
   */
  public update(): void {
    // As it does nothing once destroyed, nor while that is under way: a page's own
    // code can ask for it as the page is handed back.
    if (this.destroyed) return;

    this.render?.update();
    this.redraw();
  }

  /** @internal */
  public [REPLACING_PAGES](): boolean {
    return this.pages === this.movingPages;
  }

  private redraw(): void {
    // During updateItems the outgoing collection survives only to seed a nested
    // load. Showing it here would announce the same move again with the old count.
    if (!this[REPLACING_PAGES]()) this.pages?.show();
  }

  /**
   * Abandon an in-flight drag, programmed curl, snap-back or hover fold without
   * committing its target.
   *
   * Not finish, pause, resume, or jump. The committed page is unchanged.
   * Returns `true` when work was cancelled, `false` when idle, not yet loaded,
   * or destroyed. Repeated calls are harmless. Does not emit `flip`.
   */
  public cancelTurn(): boolean {
    return this.abandonInFlightTurn();
  }

  /**
   * Host element the engine was constructed with.
   *
   * @internal Wiring seam for load/attach. Not part of the supported API; it
   * may change in a minor release.
   */
  public [GET_BLOCK](): HTMLElement {
    return this.block;
  }

  /** Loaded engine state, or a typed error naming what the caller must do first. */
  private requireLoaded<T>(value: T | null, what: string): T {
    // Destroyed and not-yet-loaded are both "no engine state", but they are not
    // the same instruction to the caller: one says "load first", the other says
    // "this instance is gone, build a new one". Reporting `NOT_LOADED` after
    // `destroy()` would invite exactly the retry that cannot work, because
    // `attachMode` refuses to attach to a destroyed engine.
    if (this.destroyed) {
      throw new PageFlipError(
        `${what} not available: this PageFlip instance was destroyed`,
        'DESTROYED',
      );
    }
    if (value === null) {
      throw new PageFlipError(`${what} not available (loadFromHTML first)`, 'NOT_LOADED');
    }
    return value;
  }

  private get renderOrThrow(): Render {
    return this.requireLoaded(this.render, 'render');
  }

  private get pagesOrThrow(): PageCollection {
    return this.requireLoaded(this.pages, 'page collection');
  }

  private get uiOrThrow(): UI {
    return this.requireLoaded(this.ui, 'UI');
  }

  /**
   * Swap the page collection in place, keeping the current UI and render.
   *
   * @internal Wiring seam. Not part of the supported API; it may change in a
   * minor release.
   */
  public [REPLACE_PAGES](pages: PageCollection, current: number): void {
    if (this.destroyed) return;

    const render = this.renderOrThrow;

    this.swapPages((generation) => {
      // What the consumer last observed, read BEFORE the outgoing collection is
      // torn down. `resolvedPageIndex` because an emptied collection keeps its
      // stale index while the public getter already reports 0.
      const outgoing = this.resolvedPageIndex(this.pages);

      this.pagesOrThrow.destroy();
      this.pages = pages;
      this.pages.load();

      // `show()` silently returns for an out-of-range index, so a shrinking
      // update used to leave the render holding pages from the old collection
      // while both events reported the rejected index. Clamp, then report what
      // the collection actually settled on.
      const pageCount = pages.getPageCount();
      const target = pageCount === 0 ? 0 : Math.min(Math.max(current, 0), pageCount - 1);

      // ADR 0003: inherit where the book already WAS — `outgoing`, captured above
      // before the swap — not `current`, which is where the caller is asking it
      // to GO. Seeding the destination makes the guard compare 4 against 4 and
      // stay silent through a real 2 -> 4 move: the fix would have suppressed the
      // very event it exists to keep honest.
      this.pages[INHERIT_PAGE_INDEX](outgoing);

      if (pageCount === 0) {
        // Same hole as `updateFromHtml`: `show()` returns early for any index on
        // an empty collection, so the renderer would keep its references into the
        // collection just destroyed.
        render.releasePages();
      } else {
        this.pages.show(target);
      }

      // The third collection-replacing path. `attachMode` defers its
      // announcement when the load is empty and `updateFromHtml` picks it up;
      // without this, `loadFromHTML([])` followed by `replacePages(nonEmpty)`
      // left a working book whose `ready` / `loaded` never fired. An `@internal`
      // seam nothing in-tree calls today — but an invariant held by two of three
      // paths is not an invariant.
      if (!this.readyAnnounced && pageCount > 0) {
        this.announceLoad(generation);
      }

      this.dispatchPagesChanged(generation);
    });
  }

  /**
   * Wire UI + render + pages after construction.
   *
   * @internal Wiring seam for HTML load and any future renderer. Not part of
   * the supported API; it may change in a minor release. Use `loadFromHTML`.
   */
  public [ATTACH_MODE](ui: UI, render: Render, pages: PageCollection, generation: number): void {
    // Mode attachment is the boundary a stale load must not cross. Building the
    // UI adopted the caller's nodes, and a custom element among them runs its
    // `connectedCallback` right there: it may have loaded another book, or
    // destroyed this one. Then what was built here is handed back.
    if (this.superseded(generation)) {
      ui.destroy();
      render.stop();
      return;
    }
    // Replace any previous mode wholesale so a second load cannot leave the
    // old UI listening on the host element. The collection goes too: it was
    // simply overwritten below, so a second load leaked every page it held.
    // ADR 0003, read BEFORE the outgoing collection is destroyed. A RELOAD is
    // still a collection replacement as far as the consumer is concerned: the
    // book was on page 4 and the fresh collection starts at 0, so without this
    // a reload to `startPage: 0` moved the visible index 4 -> 0 with no `flip`,
    // while a reload to `startPage: 4` announced `flip(4)` for a book that had
    // not moved at all. Both directions wrong, from the same missing baseline.
    //
    // `this.pages` is null on the very first load, which is the case that
    // SHOULD start at 0 — a book with no previous index has not moved.
    // An EMPTY outgoing collection counts as a first load. `clear()` does not
    // null `this.pages` — `PageCollection` is emptied in place and keeps the
    // index it held when it was full — so `=== null` alone sent a reload after
    // a clear down the reload branch, where `outgoing` is the placeholder 0
    // that `resolvedPageIndex` returns for an empty collection. The guard then
    // announced `flip(4)` before `init`: C2 again, one path over.
    //
    // The rule the condition states: a book with no pages is not a book the
    // reader was on, so there is no index to carry across.
    const isFirstLoad = this.pages === null || this.pages.getPageCount() === 0;
    const outgoing = this.pages === null ? 0 : this.resolvedPageIndex(this.pages);

    const { ui: outgoingUi, pages: outgoingPages } = this;
    this.render?.stop();
    // Y1: the last collection-replacing path that had not opted into L6.
    // `replacePages` and `updateFromHtml` both drop the gesture before they
    // swap; this one did not, so a gesture in progress survived into a book
    // that no longer contains the page it was anchored on, and the next
    // `userMove` past the 5 px threshold folded the NEW collection with no
    // `startUserTouch` for it.
    //
    // For a gesture the UI owns this is belt-and-braces — `ui.destroy()` above
    // ends up in `UI.cancelGesture()`, which unwinds `isUserTouch` — and the
    // test below records that honestly. It is NOT belt-and-braces for input
    // driven through the public `startUserTouch` / `userMove` / `userStop`
    // surface (a custom input layer, a synthetic gesture), which reaches these
    // fields without any UI knowing, nor for the first `attachMode` of all,
    // where there is no previous UI to cancel anything.
    this.resetUserGesture();

    // …and the same argument, one level up: the outgoing TURN goes with the
    // outgoing collection, unconditionally.
    //
    // Y1 above drops the gesture. This drops the turn, and it is the same hole
    // one field over: `replacePages`, `updateFromHtml` and `clear` all abandon,
    // while this path leaned on `ui.destroy()` → `cancelGesture()`, which only
    // fires while a POINTER is down. A programmatic turn has none — so an
    // instant turn whose `changeState('flipping')` listener calls
    // `loadFromHTML()` resumed after the swap and applied its old
    // `pendingTarget` through `getPageCollection()`, which by then is the NEW
    // collection.
    //
    // Measured: `flip(5)` with `flippingTime: 0` and a listener swapping in a
    // four-page book threw `Invalid spread index 4 (have 4)` straight out of
    // the animation callback — a destination computed for a book that no longer
    // exists, applied to one that does.
    this.flipController?.abandon();

    this.ui = ui;
    this.render = render;
    this.flipController = new Flip(render, this);
    pages[INHERIT_PAGE_INDEX](outgoing);
    this.pages = pages;
    // An EMPTY load is a shell, not a book. `updateFromHtml` announces when the
    // pages actually arrive — see `pendingLoad`.
    //
    // Set BEFORE anything below can emit. A `flip` listener may load other
    // pages, and that load announces itself and clears this. Set afterwards, it
    // outlived the load it belonged to and the next update announced a second
    // `loaded`.
    this.pendingLoad = true;

    // Loading writes classes to the pages, and the outgoing book, last, hands its
    // own back to the host. Either runs a page's own code, which may load other
    // pages: that is a newer load like any other, and it finds this one in place.
    this.whileMovingPages(() => {
      pages.load();
      outgoingUi?.destroy();
      outgoingPages?.destroy();
    });
    // Not after a load that replaced this UI. An update kept it, and its renderer
    // still has to start.
    if (this.ui !== ui) return;
    // That shows the spread the old book was on, and `show()` below the one this
    // book opens on.
    finishAll(
      () => {
        this.whileMovingPages(() => {
          render.start();
        });
      },
      // Whatever a listener threw: the pages are in, and the book is to open. Not
      // without a render loop, though (`NO_ANIMATION_FRAME`).
      () => {
        if (render.isStarted()) this.openLoaded(ui, pages, generation, isFirstLoad);
      },
    );
  }

  /** The last part of a load: show the opening page, and announce the book. */
  private openLoaded(
    ui: UI,
    pages: PageCollection,
    generation: number,
    isFirstLoad: boolean,
  ): void {
    if (this.superseded(generation)) return;

    // I13: same clamp-then-report-resolved contract as `replacePages` /
    // `updateFromHtml`. `show()` silently returns for an out-of-range index, so
    // `startPage: 99` on a 4-page book left the book on page 0 while `init`
    // announced page 99 — a consumer seeding its state from `init` starts
    // desynced. Clamping also keeps `Render` from being left with no pages set
    // at all, which is what "silently returns" costs on the render side.
    const pageCount = pages.getPageCount();
    const start = resolveStartPage(pages, pageCount, this.setting.initialPage);

    // C2. `outgoing` is 0 for a first load, on the reasoning that a book with
    // no previous index has not moved. True — but the book does not OPEN at 0,
    // it opens at `start`, so the guard compared 0 against the head of the
    // opening spread and announced `flip(4)` for a mount nobody had touched.
    //
    // And it announced it BEFORE the load event, which ADR 0003 makes the
    // seeding event — so a consumer's handler ran after the `flip` it was
    // supposed to be the baseline for —
    // the desync is silent. NOT reachable through this repo's own React
    // binding, which mounts with `loadFromHTML([])` and honours `startPage`
    // with its own `turnToPage` — stated because the first version of this
    // comment claimed it was, and an unverified claim about a consumer is the
    // kind that outlives the code. This is a fix for direct core consumers.
    //
    // Only the first load. A RELOAD keeps `outgoing`: there the index really
    // can move, and the guard is right to say so.
    if (isFirstLoad) pages[SEED_OPENING_INDEX](start);

    finishAll(
      () => {
        pages.show(start);
      },
      () => {
        // D17. SYNCHRONOUS, and `ready` / `loaded` rather than `init`.
        //
        // `init` named a moment this engine has two of: it fired per LOAD, so a
        // reload emitted a second one indistinguishable from the first, and a
        // consumer seeding state from it was re-seeded by every `loadFromHTML`.
        //
        // It was also scheduled on `setTimeout(…, 1)`, which made it a RACE in the
        // React binding — that binding loads an empty book and adds pages in a
        // later effect, so whether `init` described the real book or an empty one
        // depended on timer ordering. `ui.update()` is what the timer was actually
        // waiting for; calling it directly is the same thing without the race.
        //
        // And it carried no `pageCount`, so it could not render "page 1 of N".
        // Both events now carry the full snapshot.
        //
        // Not on an engine that is gone: `render.start()` announces
        // `changeOrientation` and `show()` can announce `flip`, and a listener may
        // have destroyed the book from either.
        if (!this.isDestroyed()) ui.update();
      },
      // The announcement reads the resolved index itself, not one taken at
      // `show()` time. It is not the clamped request either — in landscape
      // `show(1)` settles on spread [0, 1], whose canonical index is 0 — and
      // `ui.update()` above can still change the orientation (the host is often
      // measured only after the load), which re-resolves the spread. What the book
      // actually shows is the only version a consumer can trust.
      //
      // MAJOR 3. The generation guard the deleted `dispatchCollectionChange`
      // carried has to survive its deletion.
      //
      // `attachMode` claims a generation and never read it back, so a `ready`
      // listener that reloads produced `loaded{pageCount:2}` then
      // `loaded{pageCount:6}` for a two-page book — the newer load's event
      // arriving FIRST and the stale one last. That is exactly the RE-2 failure,
      // reachable again because the pair went away and took its guard with it.
      //
      // Destroy-from-`ready` is separately survivable: `destroy()` clears the
      // listener set, so the second dispatch reaches nobody.
      // MAJOR 4 / R-2. An EMPTY load is a shell, not a book — do not announce it.
      //
      // The React binding builds its portal target with `loadFromHTML([])` and
      // supplies the real pages in a later effect via `updateFromHtml`. With the
      // announcement synchronous, `ready`/`loaded` therefore fired for a book
      // with no pages and deterministically reported `pageCount: 0` — and
      // `pageCount` is the field D17 added so a consumer could render
      // "page 1 of N". The old timer happened to land after the pages effect,
      // which is precisely the race D17 removed; making it deterministic made it
      // deterministically WRONG.
      //
      // So an empty load defers, and `updateFromHtml` announces when the pages
      // actually arrive (see `openingFresh` there). A genuinely empty book never
      // announces, which is honest: there is nothing to be ready with.
      () => {
        this.announceLoad(generation);
      },
    );
  }

  /**
   * Emit `ready` (once per engine) and `loaded` (once per load), unless a
   * listener has already superseded this load. An empty book is not announced.
   *
   * Each event takes its own snapshot: a `ready` listener may turn the page.
   */
  private announceLoad(generation: number): void {
    if (this.getPageCount() === 0 || this.superseded(generation)) return;

    if (!this.readyAnnounced) {
      this.readyAnnounced = true;
      finishAll(
        () => {
          this.dispatch('ready', this.snapshot());
        },
        () => {
          this.announceLoad(generation);
        },
      );
      return;
    }

    this.pendingLoad = false;
    this.dispatch('loaded', this.snapshot());
  }

  /**
   * The pages of an update that is still creating them. Whatever overtakes it
   * drops them, so that the write it was in the middle of goes nowhere.
   */
  private loadingPages: PageCollection | null = null;

  /** Claim the next generation; the caller's continuation must still match it. */
  private nextGeneration(): number {
    this[LOAD_GENERATION] += 1;
    this.loadingPages?.destroy();
    this.loadingPages = null;
    return this[LOAD_GENERATION];
  }

  /**
   * Whether a listener has destroyed the engine, or replaced its pages, since
   * `generation` was claimed.
   */
  private superseded(generation: number): boolean {
    return this[LOAD_GENERATION] !== generation;
  }

  /**
   * Run a collection swap: claim a generation (L5), drop the outgoing turn and
   * gesture, then `swap`.
   *
   * The turn belongs to the OLD collection. `finishAnimation()` would COMMIT it
   * against pages about to be destroyed, so it is abandoned instead.
   *
   * Abandoning announces `read`, and that listener is consumer code running
   * before the swap. It may destroy the engine or load other pages, and then
   * this swap is stale and does not run. It may also ask for a turn, which would
   * be aimed at pages about to go, so the turn barrier refuses it. The refusal is
   * reported once the new pages are in, so its listener cannot stop the swap.
   */
  private swapPages(swap: (generation: number) => void): void {
    const generation = this.nextGeneration();
    this.resetUserGesture();
    this.behindBarrier(
      () => this.abandonInFlightTurn(),
      () => {
        if (!this.superseded(generation)) swap(generation);
      },
    );
  }

  /**
   * Run `move`, which puts pages into the book or hands them back, with every
   * turn refused. That runs the pages' own code (`connectedCallback`,
   * `disconnectedCallback`, `attributeChangedCallback`), and a turn from there
   * would be aimed at pages about to go, as in {@link swapPages}. A first load has
   * no book to turn, and says so.
   */
  private whileMovingPages<T>(move: () => T, phase: PageMove = 'opening'): T {
    this.movingPages = this.pages !== null && phase;
    try {
      return move();
    } finally {
      this.movingPages = false;
    }
  }

  /**
   * An event of a load that is still putting its pages on screen: a listener may turn
   * the book. Not before they are in, though. If a page lays the book out as it is
   * moved, that is still the old book, and its listeners could only turn that one.
   */
  private withTurnsAllowed(announce: () => void): void {
    const { movingPages } = this;
    if (movingPages !== this[LOAD_GENERATION] && movingPages !== this.pages)
      this.movingPages = false;
    try {
      announce();
    } finally {
      this.movingPages = movingPages;
    }
  }

  /**
   * Load pages from HTML elements on the HTML mode
   *
   * @param {(NodeListOf<HTMLElement>|HTMLElement[])} items - List of pages as HTML Element
   */
  public loadFromHTML(items: NodeListOf<HTMLElement> | HTMLElement[]): void {
    // L1: `attachMode` refuses to attach to a destroyed engine, so this used to
    // "work" — but only after `new UI(...)` had built the
    // `.stf__parent`/`.stf__wrapper`/`.stf__block` shell, ADOPTED the caller's
    // page nodes into the block and called `setHandlers()`. The teardown then
    // handed those nodes back to the HOST element, not to the parent they came
    // from, so a load on a dead engine silently relocated consumer-owned DOM.
    // Under React that reparenting is the `NotFoundError` class of failure.
    // Guard before anything is constructed, exactly as `updateFromHtml` and
    // `replacePages` do.
    if (this.destroyed) return;

    // Before `new UI(...)`, for the same reason: a load that a `read` listener
    // has superseded must not have moved the caller's nodes.
    this.swapPages((generation) => {
      const ui = this.whileMovingPages(
        () => new UI(this.block, this, this.setting, items),
        generation,
      );
      const render = new Render(this, this.setting, ui.getDistElement());
      const pages = new HTMLPageCollection(this, render, ui.getDistElement(), items);
      this[ATTACH_MODE](ui, render, pages, generation);
    });
  }

  /**
   * Update current pages from HTML
   *
   * @param {(NodeListOf<HTMLElement>|HTMLElement[])} items - List of pages as HTML Element
   */
  public updateFromHtml(items: NodeListOf<HTMLElement> | HTMLElement[]): void {
    // P1: `replacePages` opens with this guard; this path — the one the React
    // binding actually uses — never got it. A late effect or an async consumer
    // calling it after `destroy()` rebuilt the collection, and `updateItems`
    // ends in `setHandlers()`, so a destroyed engine re-attached its own
    // pointer listeners and retained a fresh book.
    if (this.destroyed) return;

    const ui = this.uiOrThrow;
    const render = this.renderOrThrow;
    const previous = this.pagesOrThrow;

    // P2 / I9: without this, a drag interrupted by an update left the state at
    // `USER_FOLD` with a calc still holding `flippingPage` / `bottomPage` from
    // the destroyed collection, and the next pointer move went on folding pages
    // that were no longer in the book.
    this.swapPages((generation) => {
      // PF3: `resolvedPageIndex`, not `getCurrentPageIndex()`.
      // `PageCollection.destroy()` empties the page array but leaves
      // `currentPageIndex` where it was, so a `clear()` — which announces page 0
      // to the consumer — followed by `updateFromHtml(pages)` carried the index
      // of the emptied collection into the new book and opened it on the page
      // `clear()` had just said it was no longer on. This helper exists for
      // exactly that and every other index-reporting path here already uses it.
      const current = this.resolvedPageIndex(previous);

      // CAPTURED BEFORE `destroy()`, which empties the collection in place — the
      // same property C2 turned on. Asking afterwards returns 0 for EVERY
      // replacement, so a live content refresh jumped back to `initialPage` and
      // the seed suppressed the `flip` for that real, visible move.
      const wasEmpty = previous.getPageCount() === 0;

      const pages = new HTMLPageCollection(this, render, ui.getDistElement(), items);

      this.whileMovingPages(() => {
        // The outgoing collection stays, whole, until the new one is. Moving a
        // page, or writing to it, may load other pages or destroy the engine. Then
        // this update is over, and the newer load has found the book, and the page
        // the reader is on, as they were.
        ui.updateItems(items);
        if (this.superseded(generation)) return;

        // NF2. ADOPT BEFORE LOADING, and the order is the whole fix.
        //
        // `UI.adopt` snapshots which engine classes a leaf ALREADY carried, so
        // that `destroy()` hands back a node the consumer authored rather than
        // stripping a `--hard` they wrote themselves. `pages.load()` constructs the
        // `Page`s, and their constructor stamps `stf__item` and `--soft` /
        // `--hard` onto each element — so running it first meant `adopt` recorded
        // the engine's OWN classes as pre-existing, and release then refused to
        // remove them.
        //
        // Measured: a fresh element handed to `updateFromHtml` still read
        // `class="my-page stf__item --soft"` after `destroy()`, where a leaf present
        // at the initial load cleans to `class=""`. That is U1 again, on the one
        // path the React binding uses for EVERY page it adds — so a book that grows
        // a page leaks engine classes onto the consumer's node for the life of the
        // document.
        //
        // Safe to reorder: `load()` reads only `dataset.density` off each element
        // and stamps classes onto it. It never inspects the node's parent, and the
        // collection was handed `ui.getDistElement()` at construction above, which
        // exists either way.
        this.loadingPages = pages;
        pages.load();
        if (this.superseded(generation)) return;
        this.loadingPages = null;

        this.pages = pages;
        pages[INHERIT_PAGE_INDEX](current);
        previous.destroy();
      }, previous);
      if (this.superseded(generation)) return;
      this.whileMovingPages(() => {
        render.reload();
      });
      // That took classes off pages, which can run their own code as well.
      if (this.superseded(generation)) return;

      // Same clamp-then-report-resolved contract as `replacePages`. `show()`
      // silently returns for an out-of-range index, so a shrinking update used to
      // leave `Render` holding left/right references into the collection that was
      // just destroyed, while both events reported the index carried in from it.
      // Report where the book actually landed — which is not the clamped
      // *request* either: in landscape `show(3)` settles on spread [2, 3], whose
      // canonical index is 2.
      const pageCount = pages.getPageCount();
      // C7 / D17. Filling an EMPTY book is an opening, not a turn.
      //
      // The React binding mounts with `loadFromHTML([])` and adds pages in a
      // later effect, so `initialPage` — read only by `attachMode` — never
      // applied, and the binding compensated with its own `turnToPage`, which
      // ANNOUNCES. An uncontrolled `<HTMLFlipBook initialPage={1}>` therefore
      // fired `onPageChange` on mount, which is ADR 0003's defect one layer up.
      //
      // An empty outgoing collection is the same "no reader was anywhere" case
      // `attachMode` already treats as a first load, so it gets the same
      // treatment: honour `initialPage`, and seed the baseline so the guard stays
      // silent.
      const openingFresh = wasEmpty && pageCount > 0;
      const requested = openingFresh
        ? resolveStartPage(pages, pageCount, this.setting.initialPage)
        : current;
      const target = pageCount === 0 ? 0 : Math.min(Math.max(requested, 0), pageCount - 1);

      if (pageCount === 0) {
        // `show()` returns early for ANY index on an empty collection, so
        // nothing re-seeds the renderer and it keeps painting left/right pages
        // belonging to the collection just destroyed. `reload()` does not help —
        // it only recreates the shadow elements.
        render.releasePages();
      } else {
        if (openingFresh) pages[SEED_OPENING_INDEX](target);

        // The rest also after an error from a `flip` listener: the pages are in.
        finishAll(
          () => {
            pages.show(target);
          },
          () => {
            // That listener may have loaded other pages, or destroyed the book.
            if (this.superseded(generation)) return;
            this.whileMovingPages(() => {
              render.showResting();
            });
          },
          () => {
            // Take over an outstanding load announcement.
            //
            // Two cases, and the second was missed: the empty `loadFromHTML([])`
            // portal shell, which has nothing to announce until pages arrive; and a
            // `ready` listener that synchronously replaces the pages, which
            // SUPERSEDES the outer `loaded` — leaving a book that has pages and was
            // never announced at all. `pendingLoad` covers both, because both are
            // "a load reached the announcement point and did not get to finish".
            if (this.pendingLoad) this.announceLoad(generation);
          },
          () => {
            this.dispatchPagesChanged(generation);
          },
        );
        return;
      }

      this.dispatchPagesChanged(generation);
    });
  }

  /**
   * Merge settings at runtime. Input handlers rebind when `pointerInput`
   * changes; layout is recalculated for portrait / sizing updates.
   *
   * D19. Typed `LiveSetting`, so passing `hardCovers` or `initialPage` is a
   * COMPILE error rather than a runtime `console.warn` naming a method the
   * consumer did call. The runtime refusal below stays for JavaScript callers
   * and for anyone handing a whole settings object back in.
   */
  public updateSettings(partial: Partial<LiveSetting>): FlipSetting {
    // L4: `showCover` is baked into `PageCollection` when the spreads are
    // created and `startPage` is read once, in `attachMode` — neither is read
    // again, so merging a new value changed nothing except what `getSettings()`
    // reports. That is the `swipeDistance` bug in reverse: there the engine
    // ignored a live setting, here `getSettings()` lied about a dead one.
    //
    // Not a throw: passing a whole settings object back through
    // `updateSettings` is plausible usage, and turning a silent no-op into an
    // exception would break those callers for a value they may not even have
    // meant to change. So the value is refused (kept out of `this.setting`, so
    // the getter stays honest about what is actually in force) and reported
    // once, and only when it actually DIFFERS — echoing back the current value
    // is not a mistake and must stay silent.
    //
    // Kept out whatever the value. An `undefined` here is "not given"; merged, it
    // would read as "back to the default", which is what it means for a live
    // setting, and the next `updateFromHtml` would build the book from that.
    const effective: Partial<FlipOptions> = { ...partial };
    const refused = CONSTRUCTION_TIME_SETTINGS.filter((key) => {
      const asked = effective[key];
      delete effective[key];
      return asked !== undefined && asked !== this.setting[key];
    });

    if (refused.length > 0) {
      console.warn(
        `[flipbook] updateSettings ignored construction-time setting(s): ${refused.join(', ')}. ` +
          'These are read once when the book is built; rebuild the PageFlip instance to change them.',
      );
    }

    const nextAuthored: FlipOptions = { ...this.authored, ...effective };
    // Only the keys THIS call named are re-validated. See `Settings.resolve`.
    const named = new Set(Object.keys(effective) as Array<keyof FlipOptions>);
    const next = new Settings().resolve(nextAuthored, named);
    // Compared as a SET. Elementwise, `['mouse','touch'] -> ['touch','mouse']`
    // counted as a change and called `refreshHandlers()`, which runs
    // `removeHandlers() -> cancelGesture()` and abandons an in-flight gesture —
    // a reordered list is the same policy and must not drop the reader's drag.
    const before = new Set(this.setting.pointerInput);
    const after = new Set(next.pointerInput);
    const mouseChanged = before.size !== after.size || [...after].some((kind) => !before.has(kind));
    const foldInvalidated = FOLD_INVALIDATING_SETTINGS.some(
      (key) => (next[key] as unknown) !== (this.setting[key] as unknown),
    );
    this.authored = nextAuthored;
    Object.assign(this.setting, next);

    // A changed geometry setting settles an in-flight fold. Stamp host size
    // and Render bounds FIRST so abandon's changeState nested `flipNext()`
    // reads the new orientation/pageWidth (the F03 twin). Then abandon.
    // Direction-only changes do not move bounds; Render.update is a no-op
    // invalidate and the explicit abandon below still settles the fold.
    //
    // These are read live in two places that update at different moments.
    // `PageCollection.showSpread` re-mirrors the STATIC spread on the next
    // `pages.show()`, which must run AFTER abandon — otherwise a direction
    // change remirrors the spread while USER_FOLD calc is still installed.
    // The FOLD does not remirror: `Render.direction` is the geometric side,
    // stamped once per turn by `Render.setDirection`, and `FlipCalculation`
    // is built from that same stamp — both frozen at turn start so the
    // mirror is applied exactly once and cannot drift mid-turn.
    //
    // Toggling `direction` during a turn therefore split the book in half:
    // begin an LTR landscape `flipNext()`, then flip to `rtl` after the first
    // frame, and the resting pages swap sides instantly while the curl,
    // the underside, the shadow gradients and the z-order stay LTR until the
    // animation ends and snaps. Two readings on screen at once. Resizing the
    // book mid-turn splits it the same way, in the other axis: the static
    // leaves take the new page width while the curl keeps the old one.
    //
    // Freezing the static side to match the fold would be the other repair,
    // and it is the wrong one: it makes a public setting silently not take
    // effect for as long as a gesture is held, which is the `swipeDistance`
    // failure this repo already fixed once. So the fold yields instead — you
    // cannot change which edge a book binds on halfway through turning a page.
    // `cancelAnimation()` + `abandon()` is the same pair every other
    // state-invalidating path uses (`replacePages`, `clear`, `destroy`).
    //
    // updateSettings can run before create() wires render/ui (React effects).
    // Stamp geometry, then settle the fold, then remirror, then rebind
    // pointers. `refreshHandlers` used to run first and abandon via
    // `cancelGesture` against the OLD box, so `{ pointerInput, width }` bound
    // a nested `flipNext` to landscape and committed 0→2. `this.update()`
    // used to remirror (`pages.show`) before the trailing abandon, so a
    // direction-only change split the spread from the curl for one stack.
    //
    // `refreshHandlers` / `abandon` emit `changeState`. A listener may
    // `destroy()` (nulls `this.ui`) or LOAD (replaces it). Stamp the live
    // owner before any of those dispatches; never write a torn-down host.
    const ownerAtStamp = this.ui;
    if (ownerAtStamp) {
      if (this.isDestroyed()) return this.setting;
      ownerAtStamp.applyHostSize(this.setting);
    }

    const priorCalc = this.flipController?.getCalculation() ?? null;

    // Each step also after a listener's error, so that the settings are in force
    // everywhere.
    finishAll(
      () => {
        this.render?.update();
        if (foldInvalidated && this.flipController?.getCalculation() === priorCalc) {
          this.abandonInFlightTurn();
        }
      },
      () => {
        this.applyLiveSettings(ownerAtStamp, priorCalc, mouseChanged);
      },
    );

    return this.setting;
  }

  /** The last part of `updateSettings`, once the outgoing fold is settled. */
  private applyLiveSettings(
    ownerAtStamp: UI | null,
    priorCalc: ReturnType<Flip['getCalculation']>,
    mouseChanged: boolean,
  ): void {
    if (this.isDestroyed()) return;

    this.redraw();

    if (this.isDestroyed()) return;

    if (mouseChanged && this.ui) {
      const originalGone =
        priorCalc !== null && this.flipController?.getCalculation() !== priorCalc;
      this.ui.refreshHandlers(originalGone ? { keepFold: true } : undefined);
    }

    if (this.isDestroyed()) return;

    // A changeState listener may loadFromHTML and replace the UI. The stamp
    // above hit the outgoing host; the new owner still needs these settings.
    const ownerAfter = this.ui;
    if (ownerAfter !== null && ownerAfter !== ownerAtStamp) {
      ownerAfter.applyHostSize(this.setting);
    }
  }

  /**
   * Clear pages from HTML (remove to initinalState)
   */
  public clear(): void {
    // PF2: resolve every piece of engine state FIRST, and only then claim the
    // generation. `nextGeneration()` used to run before `uiOrThrow`, so a
    // `clear()` that then threw `NOT_LOADED` had ALREADY invalidated an in-
    // flight load. An operation that cannot proceed must not invalidate the
    // one that can.
    const ui = this.uiOrThrow;
    const render = this.renderOrThrow;
    const pages = this.pagesOrThrow;

    const generation = this.nextGeneration();

    // L2: a load schedules `init` on a 1 ms timer, and only another
    // `attachMode` used to invalidate it. `loadFromHTML(pages)` immediately
    // followed by `clear()` therefore still announced `init` a millisecond
    // later — and since `PageCollection.destroy()` does not reset
    // `currentPageIndex`, it announced a NON-ZERO page for a book that no
    // longer has any pages. There is nothing left to initialise; drop it.

    // EVERY DESTRUCTIVE STEP FIRST, THEN THE ANNOUNCEMENTS.
    //
    // `abandon()` announces READ, and outside `destroy()` a listener error is
    // still thrown synchronously — deliberately, so `try { … } catch` around a
    // public method keeps working. It used to sit in the MIDDLE of this
    // sequence, so a throwing `changeState('read')` listener aborted `clear()`
    // before `UI.clear()` ran and before either collection event was
    // emitted. Measured against the built engine: `pageCount: 0` reported, six
    // leaves still parented to `.stf__block`, none handed back to the host, and
    // no `pagesChanged` — a half-cleared book that every
    // listener still believes is whole.
    //
    // L8's rule is "cleanup must complete". `destroy()` gets there by deferring
    // errors; here ordering achieves it without touching the synchronous
    // contract, which is the better trade for a method the engine survives.
    ui.clear(() => {
      // Snapshot the return order before even the first hide can hand pages to
      // another book. A nested load owns both the renderer and the DOM after it.
      pages.destroy();
      if (this.superseded(generation)) return false;
      render.releasePages();
      if (this.superseded(generation)) return false;
      this.resetUserGesture();
      return !this.superseded(generation);
    });
    if (this.superseded(generation)) return;

    this.flipController?.abandon();

    // L3: `clear()` emptied the book and told nobody. `updateFromHtml` and
    // `replacePages` both end with the clamp-then-report-resolved pair, and
    // emptying is just the pageCount === 0 case of the same operation — the one
    // path neither covered. A consumer rendering "page 3 of 12" had no signal
    // at all that the book was gone. Same two events, same shape, so a listener
    // needs no special case: `pagesChanged`, because the collection did. Not
    // `flip` (no turn
    // happened) and not a load event (the book is not becoming ready).
    this.dispatchPagesChanged(generation);
  }

  /**
   * TRUE while an instant jump's synchronous window is open — settle, commit,
   * and the jump's own event dispatches (B5).
   *
   * The barrier is a barrier and not a cleanup because a cleanup cannot work:
   * settling the outgoing turn emits `flip` synchronously, a listener may
   * start a nested turn from it, and a nested `flippingTime: 0` turn COMMITS
   * inside that dispatch — before any cancel-afterwards could catch it. So
   * for the duration of the window, every turn request is refused instead.
   */
  private turnBarrier = false;

  /** Whether anything was refused by the current barrier — see B5. */
  private barrierRefused = false;

  /** During an update only the outgoing collection skips redraws. Keep it
   * here just for the move, so a nested replacement can redraw immediately. */
  private movingPages: false | PageMove = false;

  private isBarred(): boolean {
    return this.turnBarrier || this.movingPages !== false;
  }

  /** Whether the barrier refuses the turn being requested; remembers that it did. */
  private refusedByBarrier(): boolean {
    const refused = this.isBarred();
    if (refused) this.barrierRefused = true;
    return refused;
  }

  /**
   * Run `action` with every turn request refused, then `after` with turns
   * allowed again, then report the refusals.
   *
   * Refusals inside the barrier do not emit (a `turnRejected` listener that
   * requests a turn would otherwise recurse: refusal → event → request →
   * refusal). The synchronous `false`/no-op is the nested caller's answer,
   * and AT MOST ONE `turnRejected { reason: 'superseded' }` is emitted per
   * barrier — while it is up again, so even its own listeners cannot restart
   * the loop. A barrier opened inside another belongs to the outer one.
   *
   * Listener errors follow E2 across all three steps: each step finishes its own
   * bookkeeping, the FIRST error is thrown from here, and a later one, from the
   * report, goes to the host's uncaught handler instead of replacing it. An
   * `action` that throws skips `after`.
   */
  private behindBarrier(action: () => void, after?: () => void): void {
    if (this.turnBarrier) {
      action();
      after?.();
      return;
    }

    const errors: unknown[] = [];
    const step = (run: () => void, barrier: boolean): boolean => {
      // A page can load others while an older load is still moving pages. That one
      // ends with turns allowed, and they are refused again when the older goes on.
      const { barrierRefused, movingPages } = this;
      this.barrierRefused = false;
      this.turnBarrier = barrier;
      try {
        run();
      } catch (err: unknown) {
        errors.push(err);
      }
      const refused = this.barrierRefused;
      this.turnBarrier = false;
      this.barrierRefused = barrierRefused;
      this.movingPages = movingPages;
      return refused;
    };

    let refused = step(action, true);
    if (after && errors.length === 0) refused = step(after, false) || refused;
    if (refused && !this.destroyed) {
      step(() => {
        this.dispatch('turnRejected', {
          reason: 'superseded',
          direction: null,
          targetPage: null,
          landedOn: this.pages === null ? null : this.resolvedPageIndex(this.pages),
        });
      }, true);
    }

    throwFirst(errors);
  }

  /**
   * The settle-then-commit core of the instant triad (B5).
   *
   * The story-book case: a spread dot pressed during an 800 ms curl. The turn
   * in flight is COMMITTED first — the same finish-then-restart policy the
   * animated path applies in `Flip.runFlip` — and then `commit()` moves the
   * book, so a superseded animation can never land afterwards and overwrite
   * the position the caller asked for. Consumers used to reach this with
   * `getRender().finishAnimation()`; that getter is internal now, so the
   * engine owns the settle.
   *
   * Lifecycle is revalidated between the settle and the commit: the settle's
   * `flip` dispatch may destroy the engine, clear it, or replace the
   * collection, and a jump into a book that no longer exists stops without
   * effect and without error — that teardown was the caller's own listener
   * acting on newer information.
   *
   * Returns what `commit` returned, or `undefined` for a jump that stopped.
   */
  private runInstantTurn(commit: () => boolean | undefined): boolean | undefined {
    const before = this.pages;
    let result: boolean | undefined;

    this.behindBarrier(() => {
      this.render?.finishAnimation();

      // A fold still live after the settle — a drag, a hover peel, or a turn
      // inside its own `changeState` setup window, which has a calculation
      // but no animation for `finishAnimation` to settle — was measured
      // against the spread this jump leaves. Left alone it animated the old
      // mover over the new spread and then committed a second page on top of
      // the jump. Abandoning it bumps the turn generation, so a turn caught in
      // setup returns `false` (superseded) instead of resuming.
      if (this.flipController?.getCalculation() != null) this.abandonInFlightTurn();

      if (this.destroyed || this.pages === null || this.pages !== before) return;

      result = commit();
    });
    return result;
  }

  /**
   * A finished turn's page step — `Flip`'s commit seam. Deliberately NOT the
   * public relative turns below: those settle and carry the barrier, and this
   * call is the very commit a settle runs.
   *
   * @internal
   */
  public [COMMIT_TURN](direction: 'next' | 'prev'): void {
    const pages = this.pagesOrThrow;
    if (direction === 'next') pages.showNext();
    else pages.showPrev();
  }

  /**
   * Turn to the previous page (without animation).
   *
   * C8: returns whether the turn happened, and reports a boundary through
   * `turnRejected` — exactly like `flipPrev`; the two triads differ only in
   * animation. The silent boundary no-op this used to delegate to left a
   * direct core consumer unable to tell success from refusal.
   */
  public turnToPrevPage(): boolean {
    return this.instantRelativeTurn('prev');
  }

  /**
   * Turn to the next page (without animation).
   *
   * C8 — see {@link PageFlip.turnToPrevPage}.
   */
  public turnToNextPage(): boolean {
    return this.instantRelativeTurn('next');
  }

  private instantRelativeTurn(direction: 'next' | 'prev'): boolean {
    // Nested inside an instant jump's window: the jump wins (B5).
    if (this.refusedByBarrier()) return false;

    // The same refusal shape as `flipNext`/`flipPrev` on a dead or unloaded
    // engine — the triads differ only in animation, including here.
    if (this.pages === null) {
      this.dispatch('turnRejected', {
        reason: 'notReady',
        direction,
        targetPage: null,
        landedOn: null,
        code: this.destroyed ? 'DESTROYED' : 'NOT_LOADED',
      });
      return false;
    }

    // Asked INSIDE the settle, and only there: committing the outgoing turn can
    // move the book onto the boundary, or off it.
    const turned = this.runInstantTurn(() => {
      const possible = this.canTurn(direction);
      if (possible) this[COMMIT_TURN](direction);
      return possible;
    });

    // After the barrier is down, so a listener may answer the boundary with a
    // turn of its own (wrap around to the first page). `undefined` is a book its
    // own listener destroyed or replaced, which is not at a boundary.
    if (turned === false) {
      this.dispatch('turnRejected', {
        reason: 'boundary',
        direction,
        targetPage: null,
        landedOn: this.resolvedPageIndex(this.pages),
      });
    }
    return turned === true;
  }

  /**
   * Turn to the specified page number (without animation)
   *
   * B5: settles a turn in flight first — see {@link PageFlip.runInstantTurn}.
   *
   * @param {number} page - New page number
   */
  public turnToPage(page: number): void {
    const pages = this.pagesOrThrow;

    // Nested inside another jump or a swap: the outer one wins (B5). Asked BEFORE
    // the page is checked, for every value of it: during a swap `pages` is the
    // outgoing collection, and its page count says nothing about the new book.
    if (this.refusedByBarrier()) return;

    if (page < 0 || page >= pages.getPageCount()) {
      throw new PageFlipError(`Invalid page: ${page}`, 'INVALID_PAGE');
    }
    if (pages.getSpreadIndexByPage(page) === null) {
      throw new PageFlipError(`Page ${page} not in spread`, 'PAGE_NOT_IN_SPREAD');
    }

    this.runInstantTurn(() => {
      this.pages?.show(page);
      return true;
    });
  }

  /**
   * Turn to the next page (with animation)
   *
   * @param {FlipCorner} corner - Active page corner when turning
   */
  public flipNext(corner: FlipCorner = FlipCorner.TOP): boolean {
    return this.requestTurn((flip) => flip.flipNext(corner), {
      direction: 'next',
      targetPage: null,
    });
  }

  public flipPrev(corner: FlipCorner = FlipCorner.TOP): boolean {
    return this.requestTurn((flip) => flip.flipPrev(corner), {
      direction: 'prev',
      targetPage: null,
    });
  }

  /**
   * Run a relative turn and report a *refusal* as a boolean rather than a throw.
   *
   * `flipNext` / `flipPrev` are the "turn if you can" API — the browser calls
   * them from a swipe or an arrow key, where there is nobody to catch. A turn
   * the engine declines is `false` plus a `turnRejected` event. A failure that
   * is not the engine's own still propagates: hiding a broken renderer behind
   * "the page would not turn" is the same silent failure in a different place.
   *
   * Explicit navigation (`turnToPage` / `flip`) throws instead, because asking
   * for a specific page and landing elsewhere is the §4.6 bug this fork fixes.
   */
  /**
   * A click that lands on the book.
   *
   * Unlike `flipNext` / `flipPrev` this turn can be refused by policy, and a
   * refused click used to be silent: `userStop` discarded the boolean, so
   * `turnRejected` fired only for programmatic turns. That is half a contract
   * — the event exists to say "your turn was refused", and being clicked is
   * the most common way a turn gets refused. `reason: 'disabled'` was declared
   * in the public event type and emitted by nothing at all.
   *
   * The `disableFlipByClick` check lives here rather than in `Flip.flip`
   * because it is a policy about *clicks*, and only this path has one.
   */
  private requestUserTurn(pos: Point): void {
    // Before the policy, which tests the point against the outgoing geometry.
    if (this.refusedByBarrier()) return;

    const flip = this.flipController;

    // All three states, and `'never'` was the point of the rename: the old
    // `disableFlipByClick` could not express "drag and swipe only" because its
    // `true` still flipped on a corner. Advertising the state and then falling
    // through to the turn would have been the same defect with a better name.
    const policy = this.setting.flipOnClick;

    if (policy === 'never') {
      this.dispatch('turnRejected', {
        reason: 'disabled',
        direction: null,
        targetPage: null,
        landedOn: this.pages === null ? null : this.resolvedPageIndex(this.pages),
      });
      return;
    }

    if (flip !== null && policy === 'corners' && !flip.isPointOnCorners(pos)) {
      this.dispatch('turnRejected', {
        reason: 'disabled',
        direction: null,
        targetPage: null,
        landedOn: this.pages === null ? null : this.resolvedPageIndex(this.pages),
      });
      return;
    }

    // Falls through to `requestTurn` when there is no controller yet, so a
    // click before load reports `NOT_LOADED` like every other turn does.
    // A click has no declared direction — the engine picks one from the point.
    this.requestTurn((f) => f.flip(pos), { direction: null, targetPage: null });
  }

  /**
   * D16. `context` carries what the refusal has to be able to say.
   *
   * The canonical use for `turnRejected` — the one the README recommends it
   * for — is disabling a next/prev button at a boundary, and `reason:
   * 'boundary'` alone cannot tell a consumer WHICH button. Re-deriving it from
   * the engine is rejected alternative (d) of ADR 0003 in a new place.
   */
  private requestTurn(
    run: (flip: Flip) => boolean,
    context: { direction: 'next' | 'prev' | null; targetPage: number | null },
  ): boolean {
    // B5: inside an instant jump's synchronous window every turn request is
    // refused — the jump wins uniformly. No event HERE: refusals inside the
    // barrier are silent (the boolean is the caller's answer) and the jump
    // emits at most one aggregate `superseded` when it settles, or a
    // `turnRejected` listener that turns could recurse forever.
    if (this.refusedByBarrier()) return false;

    const flip = this.flipController;

    if (flip === null) {
      // Same distinction `requireLoaded` draws: "not loaded yet" is a retry,
      // "destroyed" never will be.
      this.dispatch('turnRejected', {
        ...context,
        landedOn: null,
        reason: 'notReady',
        code: this.destroyed ? 'DESTROYED' : 'NOT_LOADED',
      });
      return false;
    }

    let started: boolean;

    // Only the turn is guarded. Emitting `turnRejected` must stay outside, or a
    // listener that throws `PageFlipError` would be misread as an engine setup
    // failure and re-emitted — a listener recursing into its own event.
    try {
      started = run(flip);
    } catch (err: unknown) {
      // Only the engine's own typed failures (a corrupt spread, an index
      // guard) become a rejection. Anything else — a TypeError from the
      // renderer — is a real defect, and swallowing it into a silent `false`
      // would hide it from the consumer and from us. So is a typed error that a
      // listener threw while the turn ran: the page may well have moved.
      // Asked first: `instanceof` runs the code of a thrown `Proxy`.
      if (this.listenerErrors.has(err as object) || !(err instanceof PageFlipError)) throw err;

      this.dispatch('turnRejected', {
        ...context,
        landedOn: this.pages === null ? null : this.resolvedPageIndex(this.pages),
        reason: 'setup',
        code: err.code,
      });
      return false;
    }

    if (started) return true;

    // `boundary` used to be hard-coded here, on the reasoning that the only way
    // a relative turn can be refused is that there is no spread that way. There
    // is a second way — a `flip` listener started its own turn while this one
    // was finishing the outgoing animation, and that later turn wins (see
    // `Flip.finishOutgoingTurn`). Reporting that as `boundary` tells a consumer
    // the book is at its end while it is mid-turn, which is the shape of
    // failure that disables "next" buttons.
    this.dispatch('turnRejected', {
      ...context,
      landedOn: this.pages === null ? null : this.resolvedPageIndex(this.pages),
      reason: flip.takeRefusal(),
    });
    return false;
  }

  /**
   * Turn to the specified page number (with animation).
   *
   * C2: renamed from `flip` — the React handle already called this
   * `flipToPage`, and the rename makes the two triads symmetric:
   * `flipToPage`/`flipNext`/`flipPrev` animate, `turnToPage`/`turnToNextPage`/
   * `turnToPrevPage` are instant. Same names, one difference.
   *
   * @param {number} page - New page number
   * @param {FlipCorner} corner - Active page corner when turning
   */
  public flipToPage(page: number, corner: FlipCorner = FlipCorner.TOP): boolean {
    // Explicit navigation fails loudly, exactly like `turnToPage`. Optional
    // chaining here made "animate to page 7" a silent no-op before load — the
    // §4.6 failure this fork exists to remove.
    //
    // Returns `false` only when another request won: a NEWER turn overtook this
    // one, or this one was made inside an instant jump's window (B5). That is
    // not an error — the book is moving, just not where this call asked — but it
    // was previously indistinguishable from success, so a controlled binding
    // could not tell that its request had been dropped.
    const flip = this.requireLoaded(this.flipController, 'flip controller');
    if (this.refusedByBarrier()) return false;
    return flip.flipToPage(page, corner);
  }

  /**
   * Call a state change event trigger
   *
   * See {@link EMIT_STATE}. Symbol-keyed, because `@internal` on a `public`
   * member is documentation, not a fence: it survives into the emitted `.d.ts`
   * and a consumer can call it.
   *
   * @param {FlippingState} newState - New  state of the object
   */
  public [EMIT_STATE](newState: FlippingState): void {
    this.dispatch('changeState', { state: newState });
  }

  /**
   * Emit fold progress during a USER_FOLD / FLIPPING turn.
   *
   * See {@link EMIT_TURN_PROGRESS}. Primitives in; payload built only when a
   * listener is registered, via {@link turnProgressPayload.build}.
   */
  public [EMIT_TURN_PROGRESS](progress: number, direction: 'next' | 'prev'): void {
    if (!this.hasListeners('turnProgress')) return;
    this.dispatch('turnProgress', turnProgressPayload.build(progress, direction));
  }

  /**
   * Call a page number change event trigger
   *
   * @internal Wiring seam for `PageCollection`. It only EMITS — it does not
   * move the book — so calling it from outside fabricates a `flip` event for a
   * page the reader is not on, which is exactly what a controlled `page` prop
   * binding acts on. Use `turnToPage` / `flipToPage` to actually navigate.
   *
   * @param {number} newPage - New page Number
   */
  public [EMIT_PAGE_INDEX](newPage: number): void {
    // A turn that lands commits with its calculation still live. Without one
    // the page changed by a jump, which nothing else counts.
    const flip = this.flipController;
    if (flip?.getCalculation() === null) flip.begun += 1;

    this.withTurnsAllowed(() => this.dispatch('flip', this.snapshot(newPage)));
  }

  /**
   * Call a page orientation change event trigger. Update UI and rendering area
   *
   * See {@link ADOPT_ORIENTATION}. Symbol-keyed for the same reason as the
   * other engine seams: `@internal` on a `public` member is a comment, not a
   * boundary.
   *
   * @param {Orientation} newOrientation - New page orientation (portrait, landscape)
   */
  public [ADOPT_ORIENTATION](newOrientation: Orientation): void {
    // Align the spread cursor and finish wrapper measurement before READ can
    // start another turn. The old cursor indexes a different spread table. It comes
    // first: the measurement writes to pages, and their own code can turn the book.
    const pages = this.pages;
    const spread = pages?.getSpreadIndexByPage(pages.getCurrentPageIndex());
    if (pages && spread != null) pages[SET_SPREAD_INDEX](spread);
    this.uiOrThrow[SET_ORIENTATION_STYLE](newOrientation);
    finishAll(
      () => this.abandonInFlightTurn(),
      () => {
        if (!this.isDestroyed()) this.update();
      },
      () => {
        if (this.isDestroyed() || this.render?.getOrientation() !== newOrientation) return;
        this.withTurnsAllowed(() => {
          this.dispatch('changeOrientation', { orientation: newOrientation });
        });
      },
    );
  }

  /**
   * See {@link INVALIDATE_FOLD_GEOMETRY}. Cancels an in-flight curl when the
   * renderer has adopted a different observed box, then leaves the caller to
   * stamp the new geometry.
   */
  public [INVALIDATE_FOLD_GEOMETRY](): void {
    this.abandonInFlightTurn();
  }

  /**
   * Drop a live fold or animation without committing it.
   *
   * One implementation for every geometry-invalidating path (`updateSettings`,
   * a mid-turn resize, the public cancel wrapper). Returns whether anything
   * was actually in flight.
   */
  private abandonInFlightTurn(): boolean {
    // Held on to: cancelling can run a page's own code, and that may load another
    // book, whose turn is not the one to abandon.
    const { flipController } = this;
    if (this.destroyed || this.render === null || flipController === null) {
      return false;
    }

    const hadWork =
      flipController.getCalculation() !== null ||
      this.render.isAnimating() ||
      flipController.getState() !== FlippingState.READ ||
      this.isUserTouch;

    if (!hadWork) return false;

    const turn = flipController.getCalculation();
    const mover = flipController.getMover();
    this.render.cancelAnimation();
    // The renderer drops the copies of the pages it shows. A turn begun while the
    // orientation changes can have one of another page.
    if (flipController.getCalculation() === turn || flipController.getMover() !== mover) {
      mover?.dropCopy();
    }
    // Both write to pages, which can run their own code. What it began or ended there
    // came later than this.
    if (flipController.getCalculation() !== turn) return true;
    // Drop the old pointer BEFORE abandon. `abandon()` emits READ; a listener
    // may start a new pointerdown. Resetting afterwards wiped that gesture
    // (`activePointerId` went null) so the next move never entered USER_FOLD.
    this.resetUserGesture();
    flipController.abandon();
    return true;
  }

  /**
   * Get the total number of pages in a book
   *
   * @returns {number}
   */
  public getPageCount(): number {
    // C1: content queries are TOTAL. "Not loaded" and "destroyed" are books
    // with zero pages — an answer chrome can render, not an error it must
    // guard. Layout queries (`getBoundsRect`, `getOrientation`,
    // `getBlockElement`) keep throwing, because no honest empty answer
    // exists for layout that was never computed.
    return this.pages === null ? 0 : this.pages.getPageCount();
  }

  /**
   * Get the index of the current page in the page list (starts at 0)
   *
   * @returns {number}
   */
  public getCurrentPageIndex(): number {
    // C1: total, like `getPageCount` — page 0 of an empty or absent book.
    return this.pages === null ? 0 : this.resolvedPageIndex(this.pages);
  }

  /**
   * Get page from collection by number
   *
   * @param {number} pageIndex
   * @returns {Page}
   */
  /**
   * The leaf indices currently on screen, in INDEX order — ascending, which is
   * reading order under `ltr` and the reverse of it under `rtl`.
   *
   * Index order rather than visual order on purpose: "page 5" means the same
   * page whichever way the book binds, and the spatial side is derived from the
   * index, never the other way round (see `PageCollection.showSpread`). A
   * consumer laying out RTL chrome reverses it.
   *
   * One in portrait, two in landscape, one for a cover. THE question a reader
   * UI has to answer — a page counter, a scrubber, a thumbnail strip, a table
   * of contents highlight, an analytics call — and until now the API could not.
   *
   * `getCurrentPageIndex()` is the spread HEAD, so on a 12-page landscape book
   * it reports 4 while leaves 4 AND 5 are showing. Every consumer that derived
   * the rest got the cover and odd-leaf cases wrong; this repo got it wrong
   * twice, from three separate copies of a rule the engine owns.
   */
  public getVisiblePages(): number[] {
    return this.pages === null ? [] : this.pages[VISIBLE_PAGES]();
  }

  /**
   * Whether a turn is possible in that direction.
   *
   * Bounded by SPREADS, not page indices — which is why deriving it from
   * `getCurrentPageIndex()` and `getPageCount()` is wrong in landscape, and why
   * everyone who tried enabled a next button on the final spread.
   */
  public canTurn(direction: 'next' | 'prev'): boolean {
    if (this.pages === null) return false;

    const spread = this.pages.getCurrentSpreadIndex();

    return direction === 'prev' ? spread > 0 : spread < this.pages.getSpreadCount() - 1;
  }

  /**
   * The element the leaves live in — the engine's `.stf__block`.
   *
   * The one legitimate reason to reach for the UI: a binding that owns its page
   * elements has to portal them into this node so its recorded parent matches
   * the real one.
   */
  public getBlockElement(): HTMLElement {
    return this.uiOrThrow.getDistElement();
  }

  /** The DOM node for a leaf, or `null` if there is no such leaf. */
  public getPageElement(pageIndex: number): HTMLElement | null {
    // `Number.isInteger` too: `NaN` and `0.5` pass both range checks, and
    // `getPage` throws for them.
    if (
      this.pages === null ||
      !Number.isInteger(pageIndex) ||
      pageIndex < 0 ||
      pageIndex >= this.pages.getPageCount()
    ) {
      return null;
    }

    const page = this.pages.getPage(pageIndex);

    return page.getElement();
  }

  /**
   * Whether the book has finished loading and can be turned.
   *
   * Replaces `getFlipController() !== null`, which was the only reason that
   * getter was reached for. Readiness is a state, not an object.
   */
  public isReady(): boolean {
    // C3: readiness answers "can this book be turned". The empty portal
    // shell the React binding mounts (`loadFromHTML([])`) wires a controller
    // and a collection while deliberately withholding `ready` — chrome that
    // enabled Next on object-existence alone flashed live controls over a
    // zero-page book.
    return (
      !this.destroyed &&
      this.flipController !== null &&
      this.pages !== null &&
      this.pages.getPageCount() > 0
    );
  }

  /**
   * Whether a turn is animating right now.
   *
   * The one question `getRender()` was legitimately reached for that the façade
   * could not answer. Added in the same change that closed the getter, so the
   * need does not outlive the escape hatch.
   */
  public isAnimating(): boolean {
    return this.render?.isAnimating() ?? false;
  }

  /**
   * Get the current rendering object.
   *
   * @throws {PageFlipError} `NOT_LOADED` before `loadFromHTML`.
   * @returns {Render}
   */
  public [GET_RENDER](): Render {
    return this.renderOrThrow;
  }

  /**
   * Get current object responsible for flipping
   *
   * @returns {Flip} `null` until `loadFromHTML` runs.
   */
  public [GET_FLIP](): Flip | null {
    return this.flipController;
  }

  /**
   * Get current page orientation
   *
   * @returns {Orientation} Сurrent orientation: portrait or landscape
   */
  public getOrientation(): Orientation {
    return this.renderOrThrow.getOrientation();
  }

  /**
   * Get current book sizes and position
   *
   * @returns {PageRect}
   */
  public getBoundsRect(): PageRect {
    // C6: an observation, not a handle. The renderer caches and reuses its
    // rect object; returning it let a caller mutate live geometry through a
    // result presented as a measurement.
    return { ...this.renderOrThrow.getRect() };
  }

  /**
   * Get configuration object
   *
   * @returns {FlipSetting}
   */
  public getSettings(): FlipSetting {
    // C6: a copy, not the live object. Direct assignment to the live
    // settings bypassed validation, gesture settling, handler rebinding and
    // the construction-time-setting refusal — e.g. mutating `hardCovers`
    // reported a cover mode the spread model never adopted. `pointerInput`
    // is the one nested value, sliced so the array cannot be pushed into.
    return { ...this.setting, pointerInput: [...this.setting.pointerInput] };
  }

  /**
   * Get UI object.
   *
   * @throws {PageFlipError} `NOT_LOADED` before `loadFromHTML`.
   * @returns {UI}
   */
  public [GET_UI](): UI {
    return this.uiOrThrow;
  }

  /**
   * Get current flipping state
   *
   * @returns {FlippingState}
   */
  public getState(): FlippingState {
    return this.flipController?.getState() ?? FlippingState.READ;
  }

  /**
   * Get page collection.
   *
   * @throws {PageFlipError} `NOT_LOADED` before `loadFromHTML`.
   * @returns {PageCollection}
   */
  public [GET_COLLECTION](): PageCollection {
    return this.pagesOrThrow;
  }

  /**
   * Forget the pointer gesture in progress (L6).
   *
   * `Flip.abandon()` drops the fold *the controller* owns; `isUserTouch` /
   * `isUserMove` / `mousePosition` are owned here and were left as they were
   * across a collection swap. The pointer is still physically down — the swap
   * came from a React re-render or an async page fetch, not from the user
   * lifting a finger — so the next `userMove` past the 5 px threshold called
   * `fold()` against the NEW collection with no `startUserTouch` for it and an
   * anchor measured in the book that no longer exists.
   *
   * Dropping the gesture is the honest answer rather than re-anchoring it: the
   * book under the finger was replaced, so there is no turn the user can be
   * said to have started. The next `pointerdown` starts a fresh one.
   */
  private resetUserGesture(): void {
    this.isUserTouch = false;
    this.isUserMove = false;
    this.mousePosition = { x: 0, y: 0 };

    // C1. The three fields above are only the engine's half. The swipe anchor
    // and the captured pointer live on `UI`, and every one of these five call
    // sites left them set — so a release inside `swipeTimeout` still ran the
    // swipe branch of `onPointerUp`, which gates on that anchor alone and
    // consults none of the flags above. The reader got a turn they had already
    // been abandoned out of, and after a `direction` settle it landed on
    // mirrored geometry, so it was the wrong page too.
    //
    // The docblock above has always said the next `pointerdown` starts a fresh
    // gesture. This is the line that makes that true.
    //
    // Guarded because the FIRST `attachMode` of all has no UI yet. On every
    // later attach `this.ui` is the OUTGOING UI, already destroyed one line
    // up — so the call lands on a dead object and is a provable no-op there,
    // `UI.destroy()` having gone through `removeHandlers()` -> `cancelGesture()`
    // already. Harmless (`releaseCapturedPointer` early-returns on a null id)
    // and left in place rather than special-cased: the value here is that ONE
    // method is the whole answer, which is what stops the next caller getting
    // half of it.
    //
    // It is not redundant for the paths that keep their UI — `replacePages`,
    // `updateFromHtml`, `clear`, the settle — nor for the public
    // `startUserTouch` / `userMove` / `userStop` surface, which a custom input
    // layer can drive without any UI knowing.
    this.ui?.[DROP_POINTER_GESTURE]();
  }

  /**
   * Start page turning. Called when a user clicks or touches
   *
   * @param {Point} pos - Touch position in coordinates relative to the book
   */
  public startUserTouch(pos: Point): void {
    // A drag is a turn request too, and one made inside an instant jump or a
    // swap is refused like the rest (B5). The UI has to forget the press as
    // well, or it takes the release for a swipe.
    if (this.refusedByBarrier()) return this.ui?.[DROP_POINTER_GESTURE]();

    this.mousePosition = pos; // Save touch position
    this.isUserTouch = true;
    this.isUserMove = false;
  }

  /**
   * Called when a finger / mouse moves
   *
   * @param {Point} pos - Touch position in coordinates relative to the book
   * @param {boolean} isTouch - True if there was a touch event, not a mouse click
   */
  public userMove(pos: Point, isTouch: boolean): void {
    // No fold and no hover peel inside the barrier. Silent, and the press is
    // kept: a pointer that was already down folds again on its next move.
    if (this.isBarred()) return;

    if (!this.isUserTouch && !isTouch && this.setting.foldCornerOnHover) {
      this.flipController?.showCorner(pos); // fold Page Corner
    } else if (this.isUserTouch) {
      if (distanceBetween(this.mousePosition, pos) > 5) {
        this.isUserMove = true;
        this.flipController?.fold(pos, this.mousePosition);
      }
    }
  }

  /**
   * Сalled when the user has stopped touching
   *
   * @param {Point} pos - Touch end position in coordinates relative to the book
   * @param {boolean} isSwipe - true if there was a mobile swipe event
   */
  public userStop(pos: Point, isSwipe = false): void {
    if (this.isUserTouch) {
      this.isUserTouch = false;

      if (!isSwipe) {
        if (!this.isUserMove) this.requestUserTurn(pos);
        else this.flipController?.stopMove();
      }
    }
  }
}
