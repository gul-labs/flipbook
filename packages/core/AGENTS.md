# Engine rules

For `packages/core`. The root [`AGENTS.md`](../../AGENTS.md) applies too. How the
parts fit together, and how a turn runs:
[`docs/ABSTRACTION-BOUNDARY.md`](../../docs/ABSTRACTION-BOUNDARY.md).

## Structure

- Ask the façade (`PageFlip`): `getVisiblePages()`, `canTurn(dir)`,
  `getBlockElement()`, `getPageElement(i)`, `isReady()`, `isAnimating()`. The
  collaborator getters are symbol-keyed internals; never re-expose one. A new
  façade method is public API, so propose it.
- Do not reintroduce abstract base classes for `UI`, `Page`, `Render` or
  `PageCollection`, or canvas mode (ADR 0002).
- Extend the small modules (`geometry.ts`, `Collection/flippingPage.ts`,
  `Render/bottomPage.ts`, `Render/pageBackground.ts`, `reducedMotion.ts`,
  `errors.ts`) instead of inlining logic into `Flip` or `Render`. Do not export
  their helpers; tests deep-import them.
- Before proposing a 3D renderer or a renderer plug-in, read
  [`docs/WEBGL_RENDERER.md`](../../docs/WEBGL_RENDERER.md). `Render` is the wrong
  seam.
- Before adding code, know the size rules:
  [`docs/QUALITY.md`](../../docs/QUALITY.md). Never delete working code or golf
  names to save bytes.

## Invariants

- Portrait BACK animates a temporary copy of the current leaf
  (`getPortraitFlippingPage`), not `pages[current - 1]`. A hard page has no copy
  (`newTemporaryCopy()` returns `this`), so there the previous leaf moves.
- The local curl is the same for both directions and ends at
  `to.x = -pageWidth` (`portraitCurlLocal`). BACK looks rightward only because
  `convertPageToGlobal` mirrors x.
- The bottom page is skipped only when it is the flipping page
  (`shouldDrawBottomPage`).
- The paper is opaque by structure, not by validation: an opaque base with
  `var(--stf-paper)` layered over it, written inline on every drawn leaf
  (`Page.applyEngineStyle`) and again in `.stf__item::before`. Keep both, and do
  not add an opacity check to `pageBackground`.
- `flippingTime: 0` is an instant turn, and so is any turn under
  `prefers-reduced-motion` while `respectReducedMotion` is on (the default).
  `onAnimateEnd` then runs inside `startAnimation`, so state read after the call
  is post-turn state, not a failure.
- `turnToPage` and `flipToPage` throw `PageFlipError` for an invalid index. A
  `false` return means the turn was refused or overtaken, which is not an error.
- Turns are bounded by spreads. Ask `canTurn(dir)`; do not compare
  `getCurrentPageIndex()` with the page count.
- RTL mirrors the turn direction, never the pointer coordinates. The inversion
  lives in `Flip.getDirectionByPoint` and `UI.swipeDirection`; programmatic turns
  pass an explicit direction and stay index-ordered. If you touch one input
  path, check all four: click, corner fold, drag, swipe.
- Read a setting where it is used. `updateSettings` mutates the shared object, so
  a value copied into a field at construction ignores later updates.
  `hardCovers`, `initialPage` and `injectStyles` are fixed at load and excluded
  from `LiveSetting`.
- `pages`, `render` and `ui` are `| null` privately, and the public getters keep
  non-null types and throw `PageFlipError` (`NOT_LOADED`, or `DESTROYED` after
  teardown). Do not simplify either half. Use `!` only for a constructor
  invariant that a test pins, as `tests/lifecycle.test.ts` does for
  `UI.distElement`.
- No `window` or `document` at module scope.
