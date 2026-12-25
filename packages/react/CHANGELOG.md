# @gullabs/react-flipbook

## 3.2.6

### Patch Changes

- c4489fa: Remove stale cover classes when pages move inside a book or between books, preserving the author's density declarations.
- Updated dependencies [c4489fa]
  - @gullabs/flipbook-core@3.2.6

## 3.2.5

### Patch Changes

- 388bcbf: Keep portrait fold media paired with its source, reject invalid page updates before dropping old pages, and recover keyboard focus when an arriving React editor is hidden.
- Updated dependencies [388bcbf]
  - @gullabs/flipbook-core@3.2.5

## 3.2.4

### Patch Changes

- 2a3531f: Fixes for the defects the 3.2.3 audit had only recorded.

  Core: a drag folds the page it was pressed on, also after a fast flick or with the mouse resting on another corner; the portrait fold copy keeps scroll offsets and `<select>` choices; Tab and screen-reader order follows the page order after `updateFromHtml` (kept pages are reordered only where the browser has `moveBefore`); books in a shadow root or an iframe get their styles and recognise controls; each listener gets its own event data; a `PageFlipError` thrown by a listener during `flipNext` / `flipPrev` reaches the caller; `destroy()` from a listener during a load no longer throws; a page that loads other pages while it is adopted no longer loses pages; `updateSettings` ignores `undefined` for construction-time settings.

  React: instant turns requested from the opening `onPageChange` are refused instead of being shown and undone; a `style` changed together with `hardCovers` wins; `lazyRadius` with component pages no longer loses a quick second turn, a drag or a press while the pages on screen are loaded.

  The HTML engine grows to 74.71 kB raw / 19.21 kB brotli / 21.69 kB gzip.

- Updated dependencies [2a3531f]
  - @gullabs/flipbook-core@3.2.4

## 3.2.3

### Patch Changes

- 85fe036: Fixes from an audit of turn ownership and the React binding.

  Core: releasing a drag or hover no longer finishes a programmed turn; portrait jumps back from a hard leaf show the destination; `read` listeners that destroy or reload the book during a swap are honoured; instant turns judge the boundary after settling the running one; a cleared book has nowhere to turn; `once` runs once; `getPageElement` returns `null` for a non-integer index.

  React: controlled `page` stays correct when children, layout or the engine change; changing `className` on a page keeps the engine's classes; page ref cleanups are called; `lazyRadius` and the live region follow the book; no `ref` warning on React 18.

  Behaviour to check when upgrading: `onReady` and `onLoaded` of a controlled book now report the spread that shows `page` instead of the page before the opening jump; the opening `onPageChange` still follows. Emptying the book now calls `onPagesChanged`. See the changelog for the full list.

- 85fe036: Input, rendering and teardown fixes: page content hears mouse clicks again; controls in shadow roots, image maps and SVG links no longer turn the page, nor do scrollbar drags, pen side buttons or Control-click on a Mac; hard pages turn about the correct edge in right-to-left portrait books and their shadows line up with the book; the fold copy no longer disturbs radio groups, `<details>` groups or form data; a second `loadFromHTML` works; `destroy()` puts pages back in their original order; the engine loads under Trusted Types.
- 2f54414: Rebuilt on a refreshed toolchain (pnpm 12, Node 26 in CI, current dev dependencies). The toolchain refresh itself changes no API or behaviour. It leaves the shipped CSS unchanged; its only source edits in the core JavaScript are three null-checked comparisons in the renderer and the leaf-restore path, rewritten as equivalent optional chains (`a?.b === c` where `c` is never `undefined`), required by typescript-eslint's `prefer-optional-chain`. The `.d.ts` files export the same names, but list the type-only ones in a separate `export type { … }` statement (emitted by the newer bundler), and the `devDependencies` recorded in each `package.json` are newer. Release builds now check after publishing that every published version carries an npm provenance attestation.
- Updated dependencies [85fe036]
- Updated dependencies [85fe036]
- Updated dependencies [2f54414]
  - @gullabs/flipbook-core@3.2.3

## 3.2.2

### Patch Changes

- b4c05a3: Portrait fold copy and controlled `page` fixes.

  Core: the portrait fold copy no longer becomes a second player. Copied `<video>` / `<audio>` are silenced and `<video>` is shown as a canvas of what the page shows (poster until played, else the current frame, with the video's resolved layout); `<audio>`, `<iframe>`, `<embed>` and `<object>` become empty boxes of the same size. This includes a media element that is itself the page element. `changeState` (`user_fold` / `flipping`) is emitted before the copy is taken and `read` after it is removed, including on `cancelTurn()`, an OS pointer cancel and a completed turn (the copy also leaves before `flip`). A turn started while the previous copy is settling keeps its own copy. Pointer gestures that start on `video[controls]`, `audio[controls]`, `iframe`, `embed` or `object` do not start a fold. A refused turn over a live drag or hover peel returns to `read`; `turnToPage` from a turn-setup listener supersedes that turn; portrait `flipToPage(n)` curls the leaf on screen; the engine block rule now sets `-webkit-touch-callout: none`. See MIGRATION.md and docs/MEDIA-PAGES.md.

  React: a controlled `page` change animates with inline children, settles on the newest value without `onPageChange` stepping backwards, a change made mid-turn starts a fresh animation instead of snapping, is re-issued after the engine abandons it (live resize), and `lazyRadius` placeholders keep the page's `className` / `style` so the engine's classes survive.

- b4c05a3: Return to `read` when a reverse swipe interrupts an animated turn but is refused at the page boundary. A refused swipe request also clears any drag fold and temporary clone it opened before release.
- Updated dependencies [b4c05a3]
- Updated dependencies [b4c05a3]
  - @gullabs/flipbook-core@3.2.2

## 3.2.1

### Patch Changes

- 6361a7c: Docs and tooling hygiene: consumer README/API accuracy, safe Dependabot devDependency bumps (Playwright 1.63, eslint 10.10, etc.). No runtime API change.
- Updated dependencies [6361a7c]
  - @gullabs/flipbook-core@3.2.1

## 3.2.0

### Minor Changes

- b5594c3: Mobile live-HTML: cancel in-flight turns on resize (`cancelTurn`), stamp-then-abandon `updateSettings`, pointer-capture steal handling, and a React `destroy()` handle that retires a still-mounted book.

### Patch Changes

- Updated dependencies [b5594c3]
  - @gullabs/flipbook-core@3.2.0

## 3.1.0

### Minor Changes

- 4c56340: Add `turnProgress` event and React `onTurnProgress` for scrubber/progress UI during animated turns and drags (PLAN-3.1 Campaign C).

  - Core emits `{ progress, direction }` from fold position updates while `USER_FOLD` / `FLIPPING`; silent for instant turns, reduced motion, and hover peels
  - Direction is semantic page-index order (`next` under RTL still means higher indices)
  - No synthetic terminal 1.0/0 — completion remains `flip` / `changeState`
  - React `onTurnProgress` receives the unwrapped payload; changing the handler does not remount

  Also ships the internal 3.1 collapse (Campaign A) and frame-discipline draw-path elision (Campaign B) under the same minor.

  Size: turnProgress spent ~0.58 kB raw headroom; ceilings raised 63→63.5 / 15.5→15.6 / 17.4→17.6 kB (feature may spend headroom, AGENTS.md §2).

### Patch Changes

- Updated dependencies [4c56340]
  - @gullabs/flipbook-core@3.1.0
