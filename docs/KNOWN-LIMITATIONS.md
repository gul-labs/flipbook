# Known limitations

Accepted current behavior and deferred-with-cause items. These are **not**
silent bugs. Open work that we still intend to do lives in [TODO.md](./TODO.md).
**What to build next** (priorities, rejects, product-owned gates):
[TRIAGED-BACKLOG.md](./TRIAGED-BACKLOG.md).

## Interaction

### Rotated / skewed host hit-testing

`UI.getMousePos` recovers translation and scale from
`getBoundingClientRect()` + `offsetWidth` only. Under an ancestor `rotate()` or
`skew()`, the fold runs away from the finger.

**Why unfixed:** full `DOMMatrix` inversion costs bundle bytes; no in-tree
consumer places the book on a rotated surface. Revisit when one does.

### `turnProgress` is not a complete scrubber

| Situation                                       | `turnProgress`                                                                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `flippingTime: 0` / reduced-motion instant turn | **No events**                                                                                          |
| Corner hover peel (`FOLD_CORNER`)               | **No events**                                                                                          |
| Animated turn / drag                            | `progress ∈ [0, 1]`, no promise of a terminal `1.0`                                                    |
| Snap-back cancel                                | Progress falls; **no** synthetic `0`                                                                   |
| Turn completes                                  | Use core `flip` / `changeState` (React: `onPageChange` / `onChangeState`) — not a final `turnProgress` |

Wire scrubbers to **`turnProgress` + a completion event** (`flip` / `changeState`;
React: `onPageChange` / `onChangeState`). A reader who expects a progress tick
on `flippingTime: 0` is reading the contract wrong.

## Rendering / DOM ownership

### Two-owner leaf DOM

The engine stamps classes and inline layout styles on consumer-rendered page
roots; React portals those roots into `.stf__block`. This is the live model.
Binding-owned host wrappers would be cleaner but break DOM-selector consumers
— filed as 4.0-shaped in TODO.

**Contract:** style an **inner** wrapper, not the leaf root. The engine owns
`position` / `left` / `top` / `width` / `height` / `clip-path` on the root.
See also [LIVE-PAGE-FACES.md](./LIVE-PAGE-FACES.md).

### Members of its own that a page must not have

The engine adds, moves, copies and removes a page with the DOM's own methods, so a
form page with a field named `remove`, or a custom element with a `matches` of its
own, works. `classList`, `style`, `dataset` and `cloneNode` it does use from the
page itself, as 3.2.3 did. `cloneNode` may be the page's own on purpose, and going
past the page for the others would add work to every frame of a turn. A page that
hides one of them behind something else cannot be used.

### Reading order after a reorder in Safari

When `updateFromHtml` gets pages that are already in the book in another order,
Safari (WebKit 27.2) keeps them in their old DOM order. The book shows and turns
the new order, and every control works, but Tab and screen readers meet two pages
of one spread in the old one.

An update that also adds pages is affected as a whole. A new page goes in behind
the page before it, and where that one was left behind, so is the new page:
`[A, B, C]` updated to `[C, B, New, A]` reads `A, B, New, C`. An update that only
adds or removes pages reads correctly.

**Why:** WebKit has no `Element.moveBefore`. Any other way of moving a page
reloads its iframes and drops its focus and scroll offsets. Browsers that have the
method (Chromium) get the right order.

**What to do:** if the order matters more than that state, take the page elements
out of the book first: `updateFromHtml([])`, then `updateFromHtml(pages)`, then
`turnToPage` to the page the reader was on. In the React binding React orders the
pages.

### Two copies of the engine on one page

Pages handed from a book of one copy of the engine to a book of another copy (two
bundles, or CJS beside ESM) from inside a callback can be lost or restored out of
order. The same in 3.2.3. A page that is on screen in a book of another copy is not
hidden.

**Why:** which book has a page is recorded per copy
(`packages/core/src/UI/UI.ts:97`).

**What to do:** use one copy of the engine per page.

### Mid-fold paint residue

Resting redraw is **0** style writes. Mid-fold soft landscape still pays ~**44**
recorded writes/frame (was 106). Remaining cost is the working set whose values
change every frame (flipping leaf + shadows). Static-leaf `simpleDraw` still
runs for string-build / class checks even when the memo hits. Does not scale
with page count; deferred until a real device profile shows it matters.

### Engine style memo mid-animation

After the frame-discipline work, `Page.applyEngineStyle` skips when the stamp
string is unchanged. A consumer who mutates engine-owned inline properties
**during** an animation only gets overwritten on the next frame whose stamp
differs. Normal React/vanilla usage is unaffected.

## Mobile / live HTML

### F06 correlated turn lifecycle — deferred

Optional `turnStarted` / terminal events with a turn id are **not** shipped.
`READ` is not an exactly-once completion contract and cannot substitute for
turn IDs or a pre-clone notification. Basic WebView rendering does not need
them. Adding them is a locked-surface amendment — see TODO.

### Clone is a snapshot

During a curl the fold face is a `cloneNode(true)` snapshot. Later mutations to
the original do not propagate. Highlight via a **document stylesheet** or an
**attribute toggle** on stable token ids, not per-word React re-renders that
swap page nodes. `Range` and the Highlight API do not cover the clone. A
cloned `<video>` is replaced with a frozen canvas (no second request,
decoder, or audio); `<audio>` is stripped. A cloned `<canvas>` is
unsupported. With `respectInteractiveContent`, `video[controls]`,
`audio[controls]`, `iframe`, `embed`, and `object` do not start a fold; a
`<video>` without controls still swipes. `read` fires after the clone is
removed, on a completed turn and on `cancelTurn()`. Full contract:
[LIVE-PAGE-FACES.md](./LIVE-PAGE-FACES.md).

### A `<select>` that a custom element rebuilds, in the portrait fold

The copy that folds in portrait gets the choice the reader made in each
`<select>`. If a custom element builds its `<select>` again whenever it is created,
the copy holds a new one. It is left alone if its markup differs, but one with
identical markup in the same place gets the reader's choice too, for the length of
the turn. The page itself is not affected.

**Why:** nothing tells the two apart from outside.

### CSS animations restart in the portrait fold

All browsers. The copy that folds in portrait starts the CSS animations of the
page from the beginning, including those that had finished. The page itself is not
affected, and landscape turns make no copy.

**Why:** a browser starts the animations of every element it adds. Carrying the
progress over means matching the running animations of two trees on every turn, and
finished ones are not listed at all.

**What to do:** stop them in the copy with
`[data-stf-clone] * { animation: none !important }`, and give the animated element its end
state as its normal style. Or make the page `data-density="hard"`, which is not
copied.

### Playback is the host's job

Core does not call `play`, `pause`, or `load` on media the host created
([ADR 0004](./adr/0004-media-pages.md)). Pause audible media when a turn starts
(`changeState` → `user_fold` / `flipping`, which fires before the portrait copy
is taken), resume it if the turn is abandoned, and pause everything on pages
that leave `getVisiblePages()` (on `flip`, which also covers `turnToPage`).
Start only muted loops automatically, and not under `prefers-reduced-motion`;
never start sound on its own (WCAG 1.4.2). `respectReducedMotion` makes the
**turn** instant. It does not pause, mute, or replace page content. The full
recipe, YouTube / Vimeo embedding and platform notes:
[MEDIA-PAGES.md](./MEDIA-PAGES.md).

## Deliberately rejected

Do not re-open without owner approval:

| Idea                                             | Why not                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------- |
| Restore `loadFromImages` / canvas                | Removed on purpose ([ADR 0002](./adr/0002-remove-canvas-mode.md)) |
| Deprecated aliases for renamed settings          | 3.0 is a major; `MIGRATION.md` is the tool                        |
| Unify core throws with React booleans            | Two audiences on purpose                                          |
| Loosen `INVALID_BOOLEAN` / strict settings       | `'false'` is a truthy string                                      |
| Publish `Render` / `UI` / `Page` for subclassing | Wrong seam; see [WEBGL_RENDERER.md](./WEBGL_RENDERER.md)          |
