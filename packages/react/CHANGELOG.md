# @gullabs/react-flipbook

## 3.2.3

### Patch Changes

- 2f54414: Rebuilt on a refreshed toolchain (pnpm 12, Node 26 in CI, current dev dependencies). No API or behaviour change. The shipped CSS is unchanged; the core JavaScript differs from 3.2.2 only where three null-checked comparisons in the renderer and the leaf-restore path were rewritten as equivalent optional chains (`a?.b === c` where `c` is never `undefined`), required by typescript-eslint 8.76's `prefer-optional-chain`. The `.d.ts` files export the same names, but list the type-only ones in a separate `export type { … }` statement (emitted by the newer bundler), and the `devDependencies` recorded in each `package.json` are newer. Release builds now check after publishing that every published version carries an npm provenance attestation.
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
