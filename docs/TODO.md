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
| Known defects            | FB-D1 only                          |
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

## Known defects, not fixed (audit 2026-12-23)

Each was reproduced with an executed probe. They are open because the fix needs
a design decision, or is riskier than the defect.

- [ ] **FB-D1 Odd page count with `hardCovers`, landscape: the lone inner page
      changes sides.** Five pages lay out as `[0], [1,2], [3], [4]` (contract
      B2, locked). Turning forward to `[3]` lays page 3 on the left; at commit
      it rests on the right (`PageCollection.showSpread`). Resting it on the
      left would make the turn back from `[4]` jump instead, because a real book
      has a blank page there. Needs an owner decision on the layout. Workaround:
      give a hard-cover book an even page count.
- [ ] **FB-D2 A parked mouse peel sets the direction of a touch drag**
      (`Flip.fold` reuses the existing `calc`). Seen with synthetic events only;
      confirm on a hybrid device before changing the drag path.
- [ ] **FB-D3 Listeners share one event payload** (`EventObject`): a handler
      that mutates `e.data.visiblePages` changes what the next handler sees.
      Copy the array first.
- [ ] **FB-D4 `updateSettings({ hardCovers: undefined })` from plain JS** is not
      refused, and the next `updateFromHtml` builds a book without covers.
      TypeScript rejects it and the React binding strips it.
- [ ] **FB-D5 DOM order after `updateFromHtml`** (`UI.updateItems`): kept pages
      stay where they are and new ones are appended, so Tab and screen-reader
      order can differ from page order in a vanilla book after an insert or
      reorder. Moving a page would reload any iframe in it.
- [ ] **FB-D6 The portrait fold copy loses scroll offset, `<select>` choice and
      CSS animation progress** (`Page.newTemporaryCopy`). The page itself keeps
      them; only the moving copy differs, for the length of the turn.
- [ ] **FB-D7 Books inside a shadow root or an iframe** get no injected styles
      (`ensureFlipbookStyles` writes to `document.head`). Ship
      `@gullabs/flipbook-core/style.css` into that root and pass
      `injectStyles: false`. In an iframe, `respectInteractiveContent` also does
      not recognise controls (`instanceof` across documents).
- [ ] **FB-D8 `lazyRadius` with component pages: a second quick turn is
      cancelled.** The placeholder is a `<div>`, so a component page remounts
      when the window moves, which reloads the pages. Children that are plain host
      elements (`<div>`, `<section>`) are not affected.
- [ ] **FB-D9 A load started by a page's own `connectedCallback`** while the
      engine adopts the pages (`UI` constructor and `updateItems` loops) can
      leave a page outside the book, or old pages beside new ones, when it
      reuses the same page elements or interrupts `updateFromHtml`. The loops
      need to stop once the load is superseded. Start such a load from an engine
      event or a timer instead.
- [ ] **FB-D10 A React remount keeps the old host size.** Changing `hardCovers`
      and `style` in the same render on an `autoSize={false}` book restores the
      size saved by the old engine (`UI.destroy`) after React wrote the new one.
      Change `style` in a later render.
- [ ] **FB-D11 `destroy()` from a `changeOrientation` listener during a vanilla
      `loadFromHTML`** makes `UI.update` throw `DESTROYED`. The React binding is
      not affected.
- [ ] **FB-D12 A turn requested from the opening `onPageChange` shows for a
      moment.** With `flippingTime={0}`, `ref.flipNext()` called there turned
      nothing in 3.2.2. In 3.2.3 it turns, and a controlled `page` that does not
      follow turns it back, so the listener sees 3, 4, 3 (`HTMLFlipBook.tsx`,
      load effect).
- [ ] **FB-D13 A `PageFlipError` thrown by an `onPageChange` handler during
      `ref.flipNext()`** is reported as a `setup` rejection although the page
      moved (`PageFlip.ts`, `requestTurn`). `turnToPage` and `flipToPage` are
      fixed.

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
