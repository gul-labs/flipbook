# TODO — open backlog

**Consumer requests (requirements, justification, degrade-if-missing):**
[**requests/PUDDLEBEND-REQUESTS.md**](./requests/PUDDLEBEND-REQUESTS.md) — start
here when triaging what Puddlebend actually asked for.
[**requests/VIDEO-PAGES-REQUIREMENTS.md**](./requests/VIDEO-PAGES-REQUIREMENTS.md) —
video-page use cases and the pre-fix portrait clone measurement. Options A,
B, and D shipped on this branch (frozen video frame, interactive selector,
host-owned playback). The file records the ask; it is not the current
contract — see [LIVE-PAGE-FACES.md](./LIVE-PAGE-FACES.md).

Maintainer priority notes: [TRIAGED-BACKLOG.md](./TRIAGED-BACKLOG.md); this
checklist is the open list.  
This page is the **checklist** of open items beside the locked 3.0 surface
([API-CONTRACT.md](./API-CONTRACT.md)).

| Section                  | May reopen locked surface?          |
| ------------------------ | ----------------------------------- |
| Honesty / docs (do next) | No                                  |
| Known defects            | FB-D1, FB-D15 to FB-D21             |
| API additions            | No — additive only                  |
| Contract amendments      | **Yes — owner + ADR required**      |
| Conditional              | Evidence gate first                 |
| Internal / architecture  | No (unless it changes public types) |
| Examples & OSS polish    | No                                  |

Accepted constraints that are **not** work items:
[KNOWN-LIMITATIONS.md](./KNOWN-LIMITATIONS.md).  
Rejected / never: TRIAGED-BACKLOG §5.

---

## Honesty / docs — done (FB-H1…H5)

- [x] **FB-H1** Stale lazyRadius OOM comments rewritten as historical
      PRODUCT-BUG 2026-08-30; revert-proof tests kept. (2026-09-27)
- [x] **FB-H2** React-only props vs core `FlipOptions` documented (`lazyRadius`,
      `controls`, `liveRegion`, `useKeyboard`, controlled `page` /
      `pageTransition`). (2026-09-27)
- [x] **FB-H3** Unknown core keys documented as ignored today. Rejecting them
      with `INVALID_SETTING` stays optional later — not shipped.
- [x] **FB-H4** Stable React page-child identity across `turnProgress`
      documented. (2026-09-27)
- [x] **FB-H5** Scrubber contract cross-linked: `turnProgress` silence on
      instant/reduced-motion; settle via `flip` / `changeState`. (2026-09-27)

---

## Known defects (audit 2026-12-23)

Each was reproduced with an executed probe. The open ones need a design decision, or the fix is riskier than the defect.

- [ ] **FB-D1 Odd page count with `hardCovers`, landscape: the lone inner page
      changes sides.** Five pages lay out as `[0], [1,2], [3], [4]` (contract
      B2, locked). Turning forward to `[3]` lays page 3 on the left; at commit
      it rests on the right (`PageCollection.showSpread`). Resting it on the
      left would make the turn back from `[4]` jump instead, because a real book
      has a blank page there. Needs an owner decision on the layout. Workaround:
      give a hard-cover book an even page count.
- [x] **FB-D2 A parked mouse peel set the direction of a touch drag.** A drag
      now goes the way of its own start point; one from the hovered corner goes
      on with the same fold. Proven with synthetic events, not on a hybrid
      device. (2026-12-23)
- [x] **FB-D3 Listeners shared one event payload.** Each gets its own copy.
      (2026-12-23)
- [x] **FB-D4 `updateSettings({ hardCovers: undefined })` from plain JS** (also
      `initialPage`, `injectStyles`) changes nothing now. (2026-12-23)
- [x] **FB-D5 DOM order after `updateFromHtml`.** New pages go in at their
      place, and kept pages are reordered where the browser has `moveBefore`.
      What Safari cannot do is in
      [KNOWN-LIMITATIONS](./KNOWN-LIMITATIONS.md#reading-order-after-a-reorder-in-safari).
      (2026-12-23)
- [x] **FB-D6 The portrait fold copy** keeps scroll offsets and the `<select>`
      choice. CSS animations are in
      [KNOWN-LIMITATIONS](./KNOWN-LIMITATIONS.md#css-animations-restart-in-the-portrait-fold).
      (2026-12-23)
- [x] **FB-D7 Books inside a shadow root or an iframe** get the styles in that
      root, and controls in an iframe are recognised. (2026-12-23)
- [x] **FB-D8 `lazyRadius` with component pages: a second quick turn was
      cancelled.** The reload now waits until the book is at rest, so a turn, a drag or a press is kept while every visible page is real. If one is a placeholder the reload comes at once and ends the turn. (2026-12-24) Still open: steady quick turning loses some turns (3, 2 and 1 of nine with a radius of 1, 2 and 3), and with `lazyRadius={1}` a second quick turn uncovers a blank page as it plays. Closing both needs a core method that replaces one page's element without a reload (an API addition, owner decision). Until then use a radius of 2 or more,
      or a host element around the component. A press held still for
      more than a second while the lazy window moves is dropped, as in 3.2.3.
- [x] **FB-D9 A load started by a page's own `connectedCallback`** (or
      `disconnectedCallback`, `adoptedCallback`, `attributeChangedCallback`) at
      any write the engine makes to a page, the fold copy included: the newest
      request wins and the older one stops. Turns from there are refused while
      pages are replaced. `packages/core/tests/reentrancy.test.ts` tries every
      request from every such callback.
      (2026-12-23)
- [x] **FB-D10 A React remount kept the old host size.** The newest `style`
      wins, also on unmount, `ref.destroy()`, `<Activity>` and when `autoSize`
      is turned off in the same render. (2026-12-23)
- [x] **FB-D11 `destroy()` from a `changeOrientation` listener during a vanilla
      `loadFromHTML`** no longer throws. (2026-12-23)
- [x] **FB-D12 A turn requested from the opening `onPageChange` showed for a
      moment.** The ref methods refuse a turn that `page` would undo at once,
      with one `superseded` rejection. Animated turns run as in 3.2.3.
      (2026-12-23) Still open: an instant turn on the engine itself,
      `ref.pageFlip().flipNext()`, is not refused there; the binding cannot
      reach core's turn barrier.
- [x] **FB-D13 A `PageFlipError` thrown by a listener during `flipNext` /
      `flipPrev`** reaches the caller. (2026-12-23)
- [x] **FB-D14 A fast flick took its direction from the first move, not the
      press.** A drag now goes the way it was pressed. (2026-12-23)
- [ ] **FB-D15 Media in the fold copy is paired by position in a list.** When a
      custom element adds a `<video>` (or another embed) to itself while the page
      is cloned, every later embed in the copy gets the picture of the one before
      it, and the last one stays a live player for the turn
      (`packages/core/src/Page/Page.ts:827`, `freezeCloneMedia`). The same in
      3.2.3. Scroll offsets and `<select>` choices are paired by tree position
      (`copyOf`), which is the likely fix. (2026-12-24)
- [ ] **FB-D16 A cover that an update turns into an inner page keeps `--hard`
      beside `--soft`.** It is drawn soft, but host CSS written for
      `.stf__item.--hard` still matches it. The `Page` constructor adds the class
      of the new density and takes nothing off, because a `--hard` there can be the
      host's own (`packages/core/src/Page/Page.ts:177`). The same in 3.2.3. An
      author's own `--soft` or `--hard` beside the engine's class is the same open
      question, for every load: the page has both while it is in the book.
      (2026-12-24)
- [ ] **FB-D17 An `updateFromHtml` that throws after dropping pages leaves the
      book without them.** `UI.updateItems` takes the dropped pages out of the DOM
      (`packages/core/src/UI/UI.ts:693`) before the new ones go in and are built
      (`packages/core/src/PageFlip.ts:935`). If either throws, for instance on an
      item that is not an element, the engine keeps the old collection: a book of
      six still counts six with one in the block, `turnToPage(3)` lands on a page
      that is not in the document, and `flipNext()` returns `false`. An error of
      the caller, and the same in spirit in 3.2.3. (2026-12-24)
- [ ] **FB-D18 Pages handed over between two copies of the engine.** From a book of
      one copy to a book of another (two bundles, or CJS beside ESM), from inside a
      callback, pages can be lost or restored out of order. Which book has a page is
      recorded per copy (`packages/core/src/UI/UI.ts:97`, `leafOwner`), so neither
      copy can tell that the other took it. The same in 3.2.3. One record shared by
      all copies was tried and taken out again: a book that was handed some of the
      pages, and gave them back first, put them after the rest. See
      [KNOWN-LIMITATIONS](./KNOWN-LIMITATIONS.md#two-copies-of-the-engine-on-one-page).
      (2026-12-24)
- [ ] **FB-D19 Pages out of order after a `clear()`, within one copy.** `clear()`
      first takes the engine's classes off the pages, and only then puts them back,
      last to first. If a page's code, as it loses its class in that first part,
      gives some of the pages to another book, and that one hands them back at once,
      what they go in front of is still in the first book: they come after the other
      pages and any markup that followed them. The recorded sibling is the anchor, or
      else the page restored just before (`packages/core/src/UI/UI.ts:500`,
      `restorePosition`). All the pages together keep their order. The same in 3.2.3.
      Pages handed back later, while the first book is putting its own back, do go to
      their places, as in 3.2.3, and a field with the focus in a page that has to be
      moved for that loses it, also as in 3.2.3. One that the host has put into
      another element meanwhile stays there. (2026-12-24)
- [ ] **FB-D20 `flipToPage` does not keep the page asked for through a change of
      orientation.** In landscape `flipToPage(3)` turns to the spread of 2 and 3, and
      the commit only knows that spread (`packages/core/src/Flip/Flip.ts:744` and
      `:1045`; `packages/core/src/Collection/PageCollection.ts:465`). If a page's
      callback makes the book portrait during that commit, it settles on 2;
      `turnToPage(3)` settles on 3. (2026-12-24)
- [ ] **FB-D21 `--left` or `--right` left on a page that an update dropped.** When a
      dropped page's `disconnectedCallback` resizes the book, the outgoing pages are
      still the book's, so they are laid out once more, those already handed back
      included (`packages/core/src/PageFlip.ts:910`, `updateItems`, before
      `previous.destroy()`). The same in 3.2.3, on one page instead of two.
      (2026-12-24)

---

## API additions (additive)

- [ ] **FB-A4 `validateFlipOptions(options): FlipSetting`** — pure preflight
      sharing `Settings.resolve` rules, so a CMS/config pipeline can reject bad
      book JSON in CI without a DOM. Until then: construction throws
      `INVALID_SETTING` with a `setting` key. **Watch bundle ceiling.**
- [ ] **FB-O6 Controls styling seam** — `controlsClassName` or a
      `renderControls` slot so design systems paint the built-in buttons without
      forking a11y. 3.0 answer: `controls="visible"` + stable
      `data-flipbook-kb` / `data-flipbook-controls` attributes.
- [ ] **FB-A2 Spread-space position** — `getSpreadCount()` / current spread
      index on the façade, for scrubbers and PDF-style pagers. Does **not**
      replace host publication-key maps.
- [ ] **`<FlipPage>` wrapper** — inner-slot page primitive so consumers never
      learn the leaf-root layout rule the hard way (style an inner wrapper).
- [ ] **`pageLabel` first-class API** — front-matter numbering ("iv") for the
      live region and chrome. 3.0 recipe: `liveRegionText`.
- [ ] **Shadow color tokens** (`--stf-shadow-*`) — brand fold shadows the way
      `--stf-paper` brands the paper.
- [ ] **`--stf-paper-base` token** — opaque ground under translucent paper is
      hard `#fff` today; dark themes wash out. Additive token (validated
      opaque) preserves the structural opacity guarantee.
- [ ] **Built-in center seam / gutter shading** — opt-in landscape spine
      (`--stf-gutter-*` or a `spine` setting). Consumers overlay their own
      today (see API contract spine recipe).
- [ ] **FB-A3 `allowTextSelection` setting** — **parked** until a product needs
      book-mode copy. `.stf__block` sets `user-select: none` for drag
      correctness; wrong for full-HTML text pages a reader may copy from.
      Needs design (drag vs selection arbitration). Not required while hosts
      use a non-engine accessible mode for selectable text.
- [ ] **FB-A1 Closed-book centering** — documented recipe first
      (`changeState` + `visiblePages` + `turnProgress`); `centerClosedBook`
      option only if the recipe stays painful. Engine parking the cover in the
      right half of the stage is physically correct; consumers hand-build
      slide-to-center today.

---

## Contract amendments (owner + ADR first)

These are **not** silent additive work. They change `FlipbookEventMap` or
other locked surface and need an explicit contract amendment before code.

- [ ] **FB-C3 Correlated turn lifecycle events (F06)** — optional
      `turnStarted` / terminal pair with a turn id for narration hosts.
      **Gate:** read-along authorized **and** `flip`/`changeState`
      insufficient. **Not required for basic WebView rendering. No audio in
      core.** See [KNOWN-LIMITATIONS.md](./KNOWN-LIMITATIONS.md).

---

## Conditional (evidence first)

- [ ] **FB-C1 Frame-time gate** — Playwright fixture measuring p95 rAF / LoAF
      during a curl on realistic leaf HTML ([QUALITY.md](./QUALITY.md)).
      Bytes are gated; frame cost is not. **Gate:** physical hitching evidence
      **or** explicit owner quality-tooling ask. Write-count already
      unit-capped (~44 mid-fold).
- [ ] **FB-C2 Core/HTML lazy window** (or safe vanilla recipe). **Gate:**
      physical jetsam after host image windowing is exhausted. Do not build
      “just in case” for 26–28-leaf picture books. `lazyRadius` remains
      **React-only** until then.

---

## Internal / architecture

- [ ] **Headless-controller renderer seam** — real extension point for a
      second (WebGL) renderer per [WEBGL_RENDERER.md](./WEBGL_RENDERER.md).
      Do not publish `Render` instead. WebGL package is **owner-deferred / not
      scheduled** (analysis only until scheduled).
- [ ] **Binding-owned leaf hosts** — engine still stamps classes/inline styles
      on consumer-rendered roots (two-owner DOM). Cleaner ownership is
      4.0-shaped and breaking for DOM-selector consumers; design first — not
      active implementation.
- [ ] **Slow video fold-copy unit tests** —
      `packages/core/tests/live-faces-guarantees.test.ts:693` and its
      neighbours in "video fold copy" take 0.5–2.5 s each, all synchronous
      jsdom work (the file takes ~18 s on both Node 24 and 26, measured
      2026-12-17). Failure mode: under heavy machine load (load average ~150 on
      12 cores) one crossed Vitest's 5 s default and failed `quality:full`
      once with `TestTimeoutError`; a rerun passed. Not a Node 26 regression.
      Re-measured 2026-12-18 at load ~70: the whole file runs in 10.5 s, of
      which 57% is jsdom environment setup, and each "video fold copy" test
      takes 134–688 ms, roughly 7x under the 5 s limit. So the cause was the
      machine (load 150–450 from parallel sessions), not the tests; nothing in
      them polls or waits. Leave the timeout alone. Worth doing only if they
      creep up: profile `newTemporaryCopy` (the resolved-style copy onto the
      frame canvas is the likely cost under jsdom).

---

## Examples & OSS polish

- [ ] **Hosted demo + docs site** — #1 public-product gap for a visual library
      (library-as-product; not a Puddlebend App Store need).
- [ ] **StackBlitz / one-click repro starters**
- [ ] **Firefox in Playwright e2e** (Chromium + WebKit already gate)
- [ ] **Split the vanilla demo from the e2e harness** — `window.flipbook` and
      `?golden=1` are harness, not consumer teaching material. Low priority.
- [ ] **Public coverage badge** — lcov uploads in CI; wire Codecov/Coveralls
      (or equivalent) if a public % badge is still wanted.
- [x] **OpenSSF Scorecard Action + README badge** — already landed
      (`.github/workflows/scorecard.yml` + root README badge).

**Parked later (not default work):** Vue/Svelte adapters; Android WebView CI
when product Android is scheduled; generic RN adapter after a product bridge is
proven extractable.

---

## Done recently (do not re-open)

Kept only so agents do not rediscover closed work:

- [x] Class-pair collapses (`Page`/`UI`/`Render` + collection) — 2026-08-31
- [x] Frame-discipline campaign (resting redraw 0 writes; mid-fold ~44) — 2026-08-31
- [x] `turnProgress` / `onTurnProgress` — 2026-08-31
- [x] Façade methods (`getVisiblePages`, `canTurn`, …) and barrel prune
- [x] Mobile live-HTML F01–F05 (fixture, resize cancel, live faces, docs)
- [x] Mobile audit A1–A4 (orientation reentrancy, controls keyboard, audit
      canary filter, reduced-motion demo label)
- [x] `foldFill` size-1 memo; Linux golden `$IMAGE` brace
- [x] lazyRadius infinite-render/OOM (PRODUCT-BUG 2026-08-30) — **fixed**;
      tests pass; only stale comments remain (FB-H1)
- [x] Next.js example real `flippingTime` — `examples/nextjs` uses
      `flippingTime={500}` (no longer instant-only demo)
