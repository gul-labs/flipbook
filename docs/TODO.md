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
| Known defects            | none open                           |
| Limitations to revisit   | Depends on the design chosen        |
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

Each was reproduced with an executed probe. None is open. FB-D1 (odd page count with hard covers) is kept as it is by the owner's decision of 2026-12-24 and described in [KNOWN-LIMITATIONS.md](./KNOWN-LIMITATIONS.md); FB-D18 and FB-D22 to FB-D25 are there too, each with the reason it is not fixed.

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
- [x] **FB-D15 Media in the fold copy.** The engine checks every embed in
      the copy and looks up its source by tree position. A player added by a
      custom element no longer shifts the frames of later players or leaves
      the last one live. (2026-12-24)
- [x] **FB-D16 Cover density after an update.** When a cover moves inside
      the book, it loses the engine's `--hard` class. The page's own
      `data-density` applies again. This also works for portalled pages
      and pages handed to another book. (2026-12-24)
- [x] **FB-D17 Invalid pages in `updateFromHtml`.** Check the incoming
      elements and their required DOM properties before dropping any old page.
      The old pages remain in the book and can still turn after rejection.
      This is a preflight check. See [limits on custom page members](./KNOWN-LIMITATIONS.md#members-of-its-own-that-a-page-must-not-have).
      (2026-12-24)
- [x] **Reentrant navigation.** At fff4f15, a caught orientation error left
      the turn barrier open (`PageFlip.ts:835`). An invalid `flipToPage` could
      report `DESTROYED` instead of `PAGE_NOT_IN_SPREAD` if the previous turn's
      listener destroyed the book (`Flip/Flip.ts:698`). A listener starting its
      own absolute turn and then throwing also lost the new target
      (`Flip/Flip.ts:765`).
- [x] **Swap lifetime and notifications.** At fff4f15, `PageFlip.ts:802` kept
      the previous collection and its source elements after replacement and even
      destruction. A resize during adoption also called `show()` on the outgoing
      collection (`PageFlip.ts:404,1152`), announcing the same move twice with
      different page counts.
- [x] **FB-D19 Page order after an early handback.** `clear()` records the
      original order before hiding any page. If a class callback hands pages to
      another book from the same copy of the engine and that book immediately
      returns them, the first book restores their positions once the following
      siblings are back. A page moved elsewhere stays there. Moving a page to
      restore its order can still blur a field inside it. (2026-12-24)
- [x] **FB-D20 Absolute turns during a change of orientation.** `flipToPage`
      keeps the requested page through the commit. If a page callback splits a
      landscape spread during that commit, the requested leaf stays visible,
      just as with `turnToPage`. (2026-12-24)
- [x] **FB-D21 Side classes on dropped pages.** A resize while `updateFromHtml`
      releases a page no longer puts `--left` or `--right` back on it. The new
      collection sets the sides when it opens. (2026-12-24)
- [x] **FB-D26 Focus after hiding an arriving control.** When the last
      control focused on the arriving page was blurred and it or its panel
      now has `hidden`, the book recovers focus. A visible control that blurs
      voluntarily still leaves focus alone. (2026-12-24)
- [x] **FB-D27 Rechecking the working set in `Render.clear()`.** A regression
      test turns back from a stale copy's `disconnectedCallback` and checks that
      the engine never hides the owner, even briefly. See [focus during handback
      and testing](./KNOWN-LIMITATIONS.md#focus-during-handback-and-testing).
      (2026-12-24)

---

## Limitations to revisit (find a proper solution)

Owner, 2026-12-24: these are accepted as limitations for now, not closed. Each
is described in [KNOWN-LIMITATIONS.md](./KNOWN-LIMITATIONS.md) with what was
tried. A quick fix was built and reverted for each, so start from a design
with its alternatives written down, not from another patch. The bar for a
fix: no difference from the last release in ordinary use (`pnpm
compare:release`, both browser suites) apart from the declared one.

- [ ] **FB-D1 Odd page count with `hardCovers`, in landscape: the lone inner
      page changes sides.** Section "Odd page count with hard covers, in
      landscape". Either resting side makes one of the two turns jump, because a
      real book has a blank page there. To look at: a blank facing leaf drawn by
      the engine, behind an option, so both turns are continuous. Changes the
      layout contract (B2): owner and an ADR first.
- [ ] **FB-D18 Pages handed over between two copies of the engine.** Section
      "Two copies of the engine on one page". A shared last-owner record
      (`8033d03`, and again in the 3.2.5 round) cannot tell a temporary loan
      from a transfer. To look at: a shared record that keeps the whole chain
      of owners with each one's place for the page, under a versioned
      `Symbol.for` key, or refusing a page another copy still shows.
- [ ] **FB-D22 With `flippingTime={0}`, an editor on the page turned to does
      not always take the focus** (React). Section "An editor mounted during an
      instant turn". The editor mounts before the frame that makes its page
      visible. To look at: making the page visible in the same task as the
      instant turn's commit, so nothing mounts while it is hidden.
- [ ] **FB-D23 The browser blurs a control before React renders the turn**
      (React). Section "Blur before React commits". The old render's `onBlur`
      runs. To look at: whether the binding can move focus itself before the
      engine hides the page, so the blur happens under the render the consumer
      expects; document the event order whatever the outcome.
- [ ] **FB-D24 A shown page can stay `inert` until React's next render**
      (React). Section "A visible page can still be inert". Opening the page
      before or right after the consumer's handler reordered page events
      (`485f2b9`, `abdf2b0`). To look at: hiding pages from focus without the
      `inert` attribute on the page element (a wrapper the page's own callbacks
      cannot observe), so opening a page runs no page code.
- [ ] **FB-D25 Steady turning with `lazyRadius` and component pages loses
      turns** (React). Section "Continuous turning with lazy component pages".
      6, 7 and 8 of 9 turns at radius 1, 2 and 3. To look at: replacing a
      single leaf in the engine without reloading the collection (see FB-C2
      below), which needs engine bytes and so a size decision.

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
