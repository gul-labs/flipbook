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

`updateFromHtml` checks incoming nodes before releasing pages (FB-D17).
It cannot roll back arbitrary DOM changes made by a callback or protect
against a property that starts throwing after the check.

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

### Odd page count with hard covers, in landscape

Five pages with `hardCovers` lay out as `[0], [1,2], [3], [4]` (contract B2,
locked). The lone inner page is drawn on the left while the turn to it runs and
rests on the right when the turn has landed (`PageCollection.showSpread`).
Resting it on the left would make the turn back from the back cover jump
instead, because a real book has a blank page there.

**FB-D1.** Kept as it is by the owner's decision of 2026-12-24. Give a
hard-cover book an even page count.

### Two copies of the engine on one page

Pages handed from a book of one copy of the engine to a book of another copy (two
bundles, or CJS beside ESM) from inside a callback can be lost or restored out of
order. The same in 3.2.3. A page that is on screen in a book of another copy is not
hidden.

**FB-D18.** Each bundle tracks the last owner separately
(`packages/core/src/UI/UI.ts:97`). A shared record in `8033d03` broke the
order of partially returned pages and was removed in `2961379`. The later
FB-D19 repair handled that early return in a two-copy retest, but sharing
still broke temporary borrowing. When book B borrowed the visible page from
a live book A and closed first, it returned the page to the original markup,
leaving A without it. In 3.2.4 it goes back into A's block. A last-owner
record alone cannot distinguish a temporary loan from a transfer.

Use one copy of the engine and finish releasing pages before reusing them.

### Focus during handback and testing

**FB-D27.** When a second book gives pages back before their siblings return,
`UI.restorePosition` sometimes has to move a page again to recover the original
markup order. `insertBefore` can blur a field in that page. A page already in
place is left alone. Restore focus after both books finish if needed.

The 3.2.4 audit compared the React binding against 3.2.3. Seven of 400 seeds
differed only in focus. Seeds 74, 158 and 342 ended on the book instead of
the body, consistent with focus recovery. Seeds 29, 245, 308 and 364 focused
an inert page in the harness. A browser blocks that focus, so these four
cases do not establish browser behavior.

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

## React turns and focus

### An editor mounted during an instant turn

**FB-D22.** React can mount the editor before the frame that applies
`--shown` (`Render.setRightPage` schedules a frame). An editor that tries to
focus itself while its page still has `visibility: hidden` misses its chance.
In the 3.2.4 browser probe the editor received focus in 4 of 30 instant turns.
Holding the frame in a test reproduced the hidden editor at mount. The
binding cannot infer which editor wanted focus or safely retry its request
after the user has moved elsewhere. Focus the editor from the host once
its page is visible and no longer inert.

### Blur before React commits

**FB-D23.** A browser can blur a control when the engine hides its page,
before React commits the turn. Only the previous render's `onBlur` exists
then. The audit observed this in 22 of 64 browser runs (23 of 64 in 3.2.3).
A blur during a suspended transition also reached that handler in a test.
React cannot retroactively deliver the browser event to a later handler.
Use the engine's current page if the handler needs the latest position.

### A visible page can still be inert

**FB-D24.** During a suspended jump or instant turn the engine can show the
new page while React still has the old spread committed. The arriving page
can remain `inert` until the next render. Wait for that commit before focusing
a control. Removing `inert` before `onPageChange` ran custom-element redirects
first (events 2, 1 instead of 1, 2). Doing it immediately after the handler
still ran inside the jump, where redirects were refused, and lost focus on
replacement. See `485f2b9`, `abdf2b0` and the redirect cases in
`packages/react/tests/reachable-pages.test.tsx`.

### Continuous turning with lazy component pages

**FB-D25.** In both orientations, nine rapid turns with component pages
completed six, seven and eight turns at `lazyRadius` 1, 2 and 3 respectively
(`packages/react/tests/lazy-component-pages.test.tsx`). React replaces a
component's placeholder with a different DOM node. The core can only
replace the collection, which cancels the current turn. Waiting indefinitely
would keep a blank page on screen when turns overlap. Replacing a single
leaf during a turn would require a new core API (FB-D8). Wrap each component
in a stable host element such as a `div`, or wait for a turn to settle
before asking for another.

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
