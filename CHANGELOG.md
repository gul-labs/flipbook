# Changelog

All notable changes to this monorepo will be documented in this file.

## 3.2.7

### Fixed

- **Source maps** The published `.map` files now describe the files beside them. The engine's map described the bundle before minification, so every position in the one-line `index.js` resolved to the wrong code. The React package's map was one line out, because the `"use client"` banner was added after the map was written. The JavaScript itself is byte-for-byte unchanged.

### Build

- `pnpm check:source-maps` follows each published map from string literals in the built file back to the original line and fails if the text there differs. It is part of `quality:ci`.
- `pnpm check:local-files` is the first step of `quality:ci`. It fails when a file is hidden from git only by `.git/info/exclude`, because prettier and ESLint still read such a file. Local notes belong in `.local/`.

## 3.2.6

### Fixed

- **FB-D16** A cover that becomes an inner page after `updateFromHtml` or a move to another book loses the engine’s `--hard` class and uses the page’s own `data-density` again.

### Size

- The HTML engine is **74.94 kB raw / 19.32 kB brotli / 21.81 kB gzip** (3.2.5: 74.69 / 19.22 / 21.70). The FB-D16 fix costs 0.25 kB raw. The ceilings are now **75.7 kB raw / 19.5 kB brotli / 22 kB gzip** (owner-approved 2026-12-24: measured size plus about 1%).

## 3.2.5

### Fixed

- **FB-D15** A custom element that adds media while a portrait fold is copied no longer shifts later video frames or leaves a live player in the fold.
- **FB-D17** `updateFromHtml` checks incoming page elements before removing old ones. An invalid node or an unreadable page property no longer leaves the old book missing pages.
- **FB-D26** React restores focus to the book when a blurred control on the arriving page or its parent is now `hidden`.
- **FB-D27** A regression test now checks that disconnecting a stale fold copy cannot briefly hide a page that its callback just brought back into view.

### Size

- The HTML engine is **74.69 kB raw / 19.22 kB brotli / 21.70 kB gzip** (3.2.4: 74.71 / 19.21 / 21.69), inside the ceilings of 74.75 / 19.25 / 21.75.

## 3.2.4

### Fixed — core

- **Replacing pages.** A resize from a page being added or removed by `updateFromHtml` announces the move once, with the new page count. It also leaves dropped pages free of the engine's side classes. The book releases its reference to the previous collection after an update or reload.
- **Turns during callbacks.** If a listener starts another `flipToPage` and then throws, the new turn keeps its destination. An invalid target still raises `PAGE_NOT_IN_SPREAD` if a listener destroys the book while the previous turn finishes. Catching an error from an orientation listener no longer lets a page turn the book while the update is still drawing it.
- **A resize as `flipToPage` lands.** If a page callback changes the layout from two pages to one during the commit, the requested page stays visible even when it was second in the spread.
- **Page order after `clear()`.** If a page callback passes some pages to another book from the same copy of the engine and that book immediately returns them, they go back in their original order. Moving a page back into position can blur a field inside it.
- **Errors from your own listeners.** A `PageFlipError` thrown by a listener during `flipNext` / `flipPrev` was reported as a refused turn although the page moved. It now reaches the caller.
- **After an error from a listener** the book could stay in the middle of a turn, follow a mouse with no button pressed, or turn a page on its own. It now comes to rest, or finishes the turn, and the error still gets out: from a call such as `turnToPage` to its caller, from an animation frame or pointer input to the browser's error handler. Errors thrown while `destroy()` runs all go to that handler, and the book is still taken down.
- **Destroying a book while it loads.** `destroy()` from a `changeOrientation` or `flip` listener during `loadFromHTML` threw. It now just destroys the book.
- **Pages that load other pages.** When a custom element used as a page loaded another set of pages as it was added or removed, or when the engine changed its class or style, pages could go missing or old ones stay beside new ones. The newest request now wins, whichever callback of the page makes it, also when the page is handed back to your markup or is the moving copy of a portrait turn. A turn such a page requests while `loadFromHTML` or `updateFromHtml` replaces a book is refused and reported once as `superseded`; before, one requested during `loadFromHTML` could start and be dropped.
- **`updateSettings` with `undefined`** for `hardCovers`, `initialPage` or `injectStyles` reset the setting for the next `updateFromHtml`. It now changes nothing.
- **Event data is yours.** Changing `e.data` in one listener changed what the next one received. Each listener now gets its own copy.
- **Mouse on a corner, finger elsewhere.** A touch drag folded the page the mouse was resting on. It now folds the page you touch.
- **Portrait turns** showed scrolled content back at the top, and a `<select>` at its first choice, while the page moved. Both now look as they do on the page, in every browser. What cannot be copied is left as your markup has it; it never stops the turn. CSS animations still start again in the moving copy.
- **Fast drags** that crossed the middle of the book before the browser reported a move folded the page on the other side. A drag now folds the page it was pressed on. In portrait, where one page turns both ways, a drag that starts where there is nothing to go back to still turns forward, and one that comes in from beside the page takes hold of that edge.
- **Tab and screen-reader order** after `updateFromHtml`. In browsers with `moveBefore` (Chromium) it always follows the page order, without reloading iframes or losing focus. In browsers without it (Safari) it does when an update only adds or removes pages. When an update there changes the order of pages that stay in the book, the book shows and turns the new order, but Tab and screen readers do not follow it, and pages added by the same update can be out of place for them too.
- **Pages handed back during a turn.** `clear()` or `destroy()` while a page turned beside a hard one left the engine's `--hard` or `--soft` class on it. Pages now come back without it. A page handed back at any time has the `--hard` or `--soft` you wrote on it, and so has a page loaded again after an interrupted turn, as after a first load; in 3.2.3 the engine removed yours as well.
- **Turns to a page from a custom element's own callback.** `flipToPage` threw `INVALID_SPREAD` when a page loaded other pages, or cleared or destroyed the book, as the turn changed its class. A turn a page asked for while `updateFromHtml` or `loadFromHTML` was still showing the new pages could be reported on the wrong page.
- **A page's own callback while the book is resized or changes hands.** When a custom element used as a page resized the book, or changed `readingDirection`, as `turnToPage` showed the page, the book could show another page than the one it reported, and mark a page as both left and right. It now shows the page you asked for. A turn asked for in the middle of a resize could throw, or leave the moving copy of a page behind. `flipToPage` could throw `PAGE_NOT_IN_SPREAD` when the turn it finished first had the pages replaced; for a page that the book had, it now returns `false`. `update()` could throw when a page asked for it as `destroy()` handed the page back. And when a page's callback gives it, or all the pages, to another book while the first is letting go of them, they now stay with the book that asked last, or go back to your markup if that book is cleared or destroyed. When the two books come from separate copies of the package (`import` and `require`), only this holds: the first no longer hides a page that is on screen in the second. Use one copy per page; [known limits](docs/KNOWN-LIMITATIONS.md#two-copies-of-the-engine-on-one-page) has the rest.
- **`readingDirection` changed during a turn.** If a `changeState` listener started another turn at once, the pages beside it kept their old sides. They now change with the setting.
- **Pages with unusual members.** A page that is itself a form with a field named `matches` or `remove`, or a custom element whose own members throw, no longer stops a turn, no longer leaves the book without pointer input after an update, and can be removed and handed back like any other. Its `classList`, `style`, `dataset` and `cloneNode` still have to be the DOM's or work like them (`docs/KNOWN-LIMITATIONS.md`). A form with a field named `children` keeps the choice of every `<select>` while its page turns.
- **Focus after `updateFromHtml`.** A field on a page that stays on screen lost the focus one frame after the update. It now keeps it.
- **Books in a shadow root or an iframe** get their styles without extra setup, ahead of your own `<style>` in a shadow root so that yours win, and buttons, links and video in a book in an iframe work as in any other book.

- **`updateFromHtml` from a `requestAnimationFrame` or `ResizeObserver` callback** no longer paints one frame without the opening pages: they are sized and placed before the update returns. In 3.2.3 that frame was blank.
- **A host inside an SVG or XML document** no longer leaves a dead style element that kept later books unstyled.
- **Two listeners that both throw** in one call. The first error reaches the caller and the second is reported as uncaught; the second could replace the first.

### Fixed — React binding

- **Turns requested from the opening `onPageChange`.** With `flippingTime={0}`, `ref.flipNext()` called there turned the book and a controlled `page` turned it straight back, so the listener saw 3, 4, 3. A turn that would be undone like that now returns `false`, with one `superseded` rejection: any instant turn, and `turnToPage` when the book mounts. Animated `flipNext`, `flipPrev` and `flipToPage` turn the book as before.
- **Books rendered into an iframe or a shadow root.** Focus stays in the book when the focused page turns away, and in an iframe the arrow keys work from the book's own controls.
- **`style` changed together with `hardCovers`** on an `autoSize={false}` book kept the old size. The new style now wins, also when the book is unmounted, destroyed or hidden with `<Activity>`, or when `autoSize` is turned off in the same render.
- **`lazyRadius` with component pages.** A second quick turn, a drag or a press was lost when the window moved, because the pages were reloaded. The reload now waits until the book is at rest, unless the reader would be left on a blank page: then it comes at once and ends the turn just begun. Of nine quick turns 6, 7 and 8 are made with a radius of 1, 2 and 3; 3.2.3 made 5. Until the reload the new page stays hidden and `inert`, even when it changes its own `className` or `style`. If you destroy the engine directly, the binding releases waiting pages and stops listening for presses when it observes the teardown. With `lazyRadius={1}` a second turn made before the first ends uncovers a blank page as it plays; use a radius of 2 or more, or wrap the component in a host element.
- **Keyboard focus on a page turn** (React). When the page with the focused control turns away, or the control is removed with that turn, focus moves to the book; in 3.2.3 it could drop to the top of the document. It moves once React has rendered what your `onPageChange` handler changed. If a control on a page that is out of sight has the focus then, the book takes it; if nothing has it, the book takes it, unless focus has been outside the book's pages since the turn, also outside its shadow root or same-origin iframe, or went last to a control of a page turned to, and that control is still there and on screen. To focus an arriving control, wait until React has rendered the turn and the page is visible. The `onPageChange` callback alone does not guarantee either. A direct reorder with `updateFromHtml` now leaves only the visible React pages reachable. The book never focuses a control itself, and takes the focus at most once per such render, so a `blur` handler that focuses another control on the old page and renders again can cause a second move. As before, the browser may blur the control first, so an `onBlur` handler can still be the one from before the turn. In a cross-origin iframe the book can tell only whether the iframe has focus at that moment. In a controlled book, a turn your `onBlur` handler makes during an instant turn stands; 3.2.3 turned the book once more.
- **A controlled book whose `page` does not change** no longer rests on another page when a turn interrupts its way back. Also in 3.2.3.
- **Lazy books** re-render only the pages that enter or leave the window on a turn. In development, a lazy book reports component pages that share a key itself, in place of React's warning.

### Size

- The HTML engine is **74.71 kB raw / 19.21 kB brotli / 21.69 kB gzip** (3.2.3: 67.54 / 17.16 / 19.26). The fixes above cost 7.17 kB raw, 2.05 kB brotli and 2.43 kB gzip; the largest are the fold copy's scroll and `<select>` state, the page order and the checks after every write that can run a page's own code. Ceilings are now **74.75 / 19.25 / 21.75 kB**, approved by the owner.

## 3.2.3

### Fixed — core: turns, page swaps and jumps

- **Releasing a drag or leaving a hover corner no longer finishes a programmed turn.** A turn started during the gesture was force-finished and could later commit an extra page. It now runs to its end and turns once, also when the gesture is released as a swipe.
- **Portrait jump back from a hard leaf.** The turn moved the leaf before the current one, so an unrelated page appeared mid-turn. It now moves the destination leaf.
- **`read` listeners during a page swap.** A listener that called `destroy()` or loaded other pages from the `read` announced by `loadFromHTML` / `updateFromHtml` was overwritten by the outer swap. The listener now wins, and a turn it requests is refused.
- **`flipToPage` during an instant jump** could move the book off the requested page. It is now refused like every other turn requested from inside the jump.
- **A throwing `turnRejected` listener** during an instant jump left every later turn refused. Turns work again after the error.
- **`turnToNextPage` / `turnToPrevPage` during an animated turn** judged the boundary before committing that turn, so they could refuse a possible turn or return `true` without moving. They now judge it afterwards.
- **Events during a swap.** `loaded` and `pagesChanged` could describe a book that a listener had already replaced or destroyed. The payload is now read when it is sent, so `loaded` also reflects a page turn made in `ready`.
- **Cleared book.** `canTurn('prev')` stayed `true` and `turnToPrevPage()` threw. There is now nowhere to turn.
- **`once` listeners** could run twice when an earlier listener emitted the same event again. They run once.
- **Drags inside a jump or a swap.** A drag started from a listener there slipped past the refusal and turned a further page. It is refused too.
- **Overtaken swaps** announced `pagesChanged` twice, and a nested load made a later update announce `loaded` again.
- **`getPageElement`** threw for `NaN` or a fractional index. It now returns `null`.

### Fixed — React binding: controlled `page`, children and remounts

- **`page` and `children` changing together** could refuse a page that the new list contains. When a shrinking list still contains `page`, the clamp is no longer sent to `onPageChange` and no longer overwrites your value.
- **Setting `page` back to the page on screen** mid-turn let the old turn commit and overwrite the newer value. The turn is now abandoned.
- **A `page` the book does not have** was reported on every render, which looped if you stored the rejection in state. It is reported once.
- **Rotation and rebuilds** could leave a controlled book on another page or play a turn. The `page` is restored instantly, and hiding the book with `<Activity>` no longer loses the reader's place.
- **Rebuilt engines** could leave the visible page `inert`. Links and controls on it work after a remount.
- **Children.** Two mapped lists with the same keys clashed, removing every child left the old pages, and a page component that swapped its host element was not picked up. All three now follow the rendered children.
- **Refs on pages.** A cleanup returned by your ref callback was not called, and a stable ref was detached and re-attached on re-renders. Both now behave as on any React element.
- **`lazyRadius`.** A controlled jump could turn to a blank page, the window from a cover missed a leaf of the next spread, and a `data-density="hard"` page first loaded outside the window stayed soft.
- **Changing `className` on a page** no longer strips the engine's classes. Hidden pages became visible and dropped into the layout, and no later turn repaired them.
- **Turns requested during a page swap or a jump** are reported once through `onTurnRejected`; retrying from that callback overflowed the stack. A turn requested from inside `onTurnRejected` and refused again returns `false` without another report. `ref.turnToPage` returns `false` when the book does not show the page.
- **`destroy()` from a callback during a page swap,** or from `onChangeOrientation` while the book is being built, threw. It now just destroys the book.
- **A controlled book that gets its first pages late, or is emptied and refilled,** opens at `page`. `onReady` and `onLoaded` announce the first pages, already at `page`; a refill is announced by `onPagesChanged` only. `onPageChange` follows once if `page` is not where the book would have opened or, on a refill, if the book lands on another page than the one it was emptied at.
- **`pageFlip().loadFromHTML()`** detached the React pages or made unmounting throw `NotFoundError`. The rendered children are loaded again.
- **A `PageFlipError` thrown by your own handler** during `ref.turnToPage` / `flipToPage` or a controlled change was reported as a refused turn. It now reaches the caller.
- **React 18.** Every page with a `ref` logged "`ref` is not a prop" in development, and a string ref crashed the book.
- **Live region.** An inline `liveRegionText` announced on unrelated re-renders, and a controlled `page` could be announced before the book reached it. It announces the page the book is on.

### Fixed — input

- **A page's own click handlers hear mouse clicks.** The engine captured the
  pointer on every press, and the browser sends a captured pointer's `click` to
  the capturing element, so a word, image or hotspot with a handler never got
  it, nor did a button with `respectInteractiveContent: false`. A press on a
  page is now captured when it becomes a drag (more than 5 px, or leaving the
  book).
- **`respectInteractiveContent` covers controls it missed:** those inside an
  open shadow root, image-map `<area href>`, and SVG links written with
  `xlink:href`. `FLIPBOOK_INTERACTIVE_SELECTOR` changed accordingly.
- **Dragging a scrollbar inside a page no longer turns the page.** Overlay
  scrollbars cannot be detected.
- **Only the primary button turns pages, for a pen too.** The barrel button and
  the eraser did, and so did Control-click on a Mac, which opens the context
  menu.

### Fixed — rendering

- **Hard pages in a right-to-left portrait book** turned about the wrong edge
  and left the book blank during the turn. They now turn about the right edge,
  the mirror image of left-to-right.
- **Hard-page shadows** sat at the top of the block instead of the top of the
  book when the block is taller than the book.
- **The fold copy no longer competes with the page's form controls.** `name` is
  removed from its `input`, `select`, `textarea`, `button` and `details`
  elements: a copied radio unchecked the reader's, a copied open `<details>`
  closed itself, and a surrounding `<form>` submitted fields twice.
- **A book inside a page of another book** no longer lends the outer one its
  shadow elements.

### Fixed — loading and teardown

- **A second `loadFromHTML`** on a loaded book left it empty: the old book, torn
  down last, took the pages and the host's size with it. Two books on one host
  no longer strip or keep each other's host styles.
- **`destroy()` puts pages back where they were in your markup**, also after a
  reload in another order. Pages created in script come back in the
  order they were first loaded. They came back reversed or shuffled. Markup you
  move or remove meanwhile, or a partial `updateFromHtml`, can still change where
  a page lands.
- **Two books on one host.** Destroying the newer one gives the older one its
  size and touch-scroll lock back.
- **A page handed back** no longer keeps its old engine in memory.
- **Loads under Trusted Types** (`require-trusted-types-for 'script'`). The
  engine creates its elements without markup strings. The `RENDER_SETUP` error
  code is no longer thrown and stays in the type.

### Fixed — examples

- The media-pages recipe tracks page elements instead of indices, so inserting
  or removing a page stops and starts the right media. It also keeps a page that
  just left quiet when Linux WebKit restarts its sound. If you copied
  `media.ts`, copy it again.

### Changed — observable behaviour

- `onReady`, `onLoaded` and the first `onPagesChanged` of a controlled book report the spread that shows `page`; they reported the page the engine opened at (usually 0) before the jump. `onPageChange` still follows once when the two differ, after the opening jump instead of during it, so a turn requested from it is no longer refused. Keep counters up to date from `onPagesChanged` too: emptying the book now calls it.
- On an empty book the React handle reports `notReady`, not `boundary`.
- `flipToPage` returns `false` when called from inside an instant jump, no page number is judged there (`turnToPage` threw), and a turn requested from the `read` of a page swap is refused with `turnRejected` `superseded`.
- `superseded` for a turn refused during a page swap arrives after `pagesChanged` / `loaded`, and its `landedOn` describes the new book (`0` when it is empty).
- A press on a page is captured when it becomes a drag, not on `pointerdown`.
- A `turnRejected` `boundary` from `turnToNextPage` / `turnToPrevPage` is sent after the jump's refusal window closes, so its listener may start a turn.
- Spelling out the default of `hardCovers`, `initialPage` or `injectStyles` no longer remounts the React book.

## 3.2.2

### Fixed — portrait fold copy and live-face order

- **Media in the portrait clone.** A soft portrait turn replaces each cloned
  `<video>` with a canvas showing what the page shows: the poster until the
  video has played (the HTML "show poster" state), otherwise the current frame.
  Before it is dropped, each copied media element loses `src`, `autoplay` and
  its `<source>` children and is reloaded empty: `cloneNode` copies `src`,
  which starts a fetch (and, with `autoplay`, playback) even on a detached
  element. The copy therefore issues no second media request, starts no second
  decoder, and plays no audio. The canvas carries the video's attributes
  (`class`, `id`, `data-*`) and its whole resolved style inline, so layout from
  rules written against the `video` tag (`position`, `inset`, `margin`,
  `border-radius`, `object-fit`, …) survives the swap. Its backing store is the
  box × `devicePixelRatio` in the video's aspect ratio, not the native
  resolution (a 4K frame no longer allocates ~33 MB per turn); `object-fit:
none` / `scale-down` keep the native resolution because they paint it 1:1.
  `<audio>`, `<iframe>`, `<embed>` and `<object>` in the clone are replaced by
  an empty box with the same attributes and resolved style before the clone is
  attached, so nothing loads a second time and a visible `<audio controls>`
  keeps its space. A cloned `<canvas>` is unsupported (pixels are not copied).
  Media inside a shadow root or started by a custom element's
  `connectedCallback` is not handled. The original element is not paused,
  seeked, or reloaded. Landscape still folds the live leaf. A hard page still
  does not clone.
- **Interactive replaced elements.** With `respectInteractiveContent`, a pointer
  that starts on `video[controls]`, `audio[controls]`, `iframe`, `embed`, or
  `object` does not start a fold. A `<video>` without controls still swipes.
- **Clone lifetime vs `changeState`.** `user_fold` / `flipping` are emitted
  before the portrait clone is inserted. `read` is emitted after the clone
  is removed, on a completed turn and on `cancelTurn()`. Keeping the clone
  through the cancel `read` event detached a turn the listener started.
- **Selection.** The injected block rule now sets `-webkit-touch-callout: none`
  alongside `user-select: none`, on page faces and on the clone. It inherits:
  iOS no longer offers the long-press link/image preview inside pages. A host
  that wants it back sets `-webkit-touch-callout: default` on those elements.
- **The copy leaves before `flip`.** A settling turn drops its portrait copy
  before it commits, so a `flip` listener's token lookup finds one element, not
  two, and a turn chained from `onFlip` never draws beside the stale copy.
- **A turn started while the previous copy is settling keeps its own copy.**
  `flipNext()` during a snap-back, or a turn started from a `read` listener,
  re-copies the same leaf; the renderer's next frame used to delete that new
  copy, and the turn animated with no visible leaf.
- **OS-cancelled drags** (`pointercancel`, `lostpointercapture` — an iOS pan
  steal) drop the fold's render state before `read`. The renderer used to keep
  drawing a frozen half-fold, and for a portrait turn the clone stayed in the
  tree until the next turn. Existing since 3.0.
- **A refused turn over a live fold returns to `read`.** A programmatic or swipe
  turn refused while a drag or hover peel was live (for example, re-grabbing a
  `flipNext()` mid-flight and swiping toward page 0) discarded the fold but left
  the book in `user_fold` / `fold_corner` with the fold still drawn. Existing
  since 3.0.
- **`turnToPage` from a turn-setup `changeState` listener** supersedes that
  turn: the outer `flipNext()` returns `false`, and the book lands on the
  requested page instead of committing one more page on top of it. Existing
  since 3.0.
- **A leaf whose element was removed from the document** (`DETACHED_PAGE`) is
  still reported as `turnRejected`, and the book now returns to `read` rather
  than staying in `flipping`. Because the copy is taken after the
  announcement, that case emits `flipping` then `read` around the rejection.
- **Portrait `flipToPage(n)` curls the leaf on screen** to reveal page `n`. It
  used to animate a copy of the leaf next to the destination, so the first
  frame jumped to a page the reader had never seen. Landscape is unchanged.
- **Hygiene:** a completed turn drops the renderer's fold rect, as a cancelled
  one already did (Z4). No visual change.

### Fixed — React binding: controlled `page` and `lazyRadius`

All four existed since 3.0.

- **A controlled `page` change animates.** With ordinary inline children every
  consumer re-render is a new `pages` identity, which re-ran the controlled
  effect while its own turn was in flight; re-issuing `flipToPage` committed
  that turn at once, so `pageTransition: 'animate'` snapped. The binding no
  longer re-issues a turn already heading for the controlled page.
- **Fast controlled changes settle on the newest value.** Changing `page`
  mid-turn commits the outgoing turn first, and its `flip` fed that older page
  back through `onPageChange`, so the consumer's state stepped backwards
  (measured `0,1,2,1,3,2,4,3,4`). `onPageChange` is no longer called for those
  intermediate commits while the binding applies a controlled value; it still
  fires for the page the book lands on.
- **A controlled turn the engine abandons is re-issued.** A live resize (a
  scrollbar, a mobile URL bar) cancels a turn by design; nothing re-ran the
  controlled effect, so the prop said one page and the book showed another
  with nothing reported. On `read` short of the controlled page the binding
  applies the prop again. This includes an explicit `cancelTurn()` on a
  controlled book: the prop is the source of truth.
- **`lazyRadius` placeholders keep the page's `className` / `style`.** A leaf
  crossing the lazy window made React rewrite its `class` attribute, wiping the
  engine's `stf__item` / density / `--shown` classes and with them the
  `.stf__item::before` paper layer.

### Docs — React-only settings, scrubber, live faces

- README and package READMEs state which props exist only on `HTMLFlipBook`
  (`lazyRadius`, `controls`, `liveRegion`, `useKeyboard`, controlled `page` /
  `pageTransition`). Unknown keys passed to `PageFlip` are ignored. A vanilla
  host windows its own DOM.
- Scrubber contract: `turnProgress` is silent on instant and reduced-motion
  turns and on hover peel; settle with `flip` / `changeState`. React page
  children must keep a stable identity across `onTurnProgress`.
- Live-face contract documents the attribute-toggle highlight pattern, the
  two-element lookup, and that `Range` / Highlight API do not cover the clone.
  A host-owned media recipe (play from `visiblePages`, poster under reduced
  motion, WCAG pause is the host's) sits next to the known limitations.
  `respectReducedMotion` does not cover page content.

### Fixed — interrupted swipe state and probe hygiene

- `Flip.fold()`: a BACK swipe at page zero could cancel
  an in-flight forward turn and then be refused, leaving the book in `flipping`
  with no animation or calculation. A recognized swipe skips `stopMove()`, so
  only a later turn recovered it. Refused folds now return to `read` immediately.
- `Flip.runFlip()`: a rightward swipe could briefly fold
  FORWARD, then request a refused BACK turn at page zero. The book reported
  `user_fold` with no calculation and kept an orphaned visual clone. A refused
  turn now cancels that drag, removes its clone and returns to `read`.
- `docs/requests/VIDEO-PAGES-REQUIREMENTS.md:285-286`: a frozen video snapshot
  cannot stay within one frame of a playing original 35% into a turn, and a
  browser may make several legitimate range requests for one video. The
  acceptance tests now check clone-time fidelity and requests caused by turns.
- `docs/requests/video-pages/probe.mjs:29`: the browser probe was linted as
  Node source, so its Playwright callbacks' `window` and `document` globals
  failed `quality:ci`. They are declared for that file's browser callbacks.
- `docs/requests/video-pages/probe.mjs:88`: a navigation failure printed an
  error but left the browser open and never failed the command, making probe
  failures look inconclusive or successful. It now closes on failure and sets
  a nonzero exit status.

## 3.2.0

### Fixed — mobile branch adversarial audit

- **Rotation during a turn:** wrapper geometry and the spread cursor now agree
  before cancellation announces READ. A callback starting the next turn from
  landscape page 4 after portrait rotation lands on page 5, not page 3. Both
  observed resizing and explicit settings changes use the corrected ordering.
- **Keyboard navigation:** ArrowLeft/ArrowRight/Home/End work while the reader's
  own Previous/Next buttons have focus, retaining that focus. Content widgets,
  nested books and modified browser shortcuts retain their own keys.
- **Mobile demo:** the reduced-motion control now sets actual turn duration;
  normal mode still honors the operating system's reduced-motion preference.
- **Dependency audit:** removing the synthetic canary no longer hides real
  lodash vulnerabilities at other installed versions. A verified canary must
  have a known severity and an advisory range covering the injected version.
- **Browser regressions:** exact drag destinations, a unique original-cover
  locator and atomic post-clone highlighting replace invalid/racy assertions.
- **Size correction:** a clean archive build of `f91a654` is **65,650 B raw /
  15,984 B brotli / 18,096 B gzip**. The earlier 64.16/15.75/17.74 kB report
  was inaccurate. This audit adds **196 / 34 / 31 B**, yielding **65,846 /
  16,018 / 18,127 B** using Node zlib defaults (size-limit reports 18.07 kB
  gzip with its settings). The owner approved **66 / 16.1 / 18.2 kB** ceilings.

### Fixed — `updateSettings` pipeline, pointer steal, dead React shell

- **`updateSettings`.** Stamp host + Render bounds, abandon the original fold, remirror (`pages.show` unless a nested turn is live), then rebind pointers. `{ pointerInput, width }` no longer abandons against the old box. Direction-only no longer remirrors while the curl is still installed. `maxHeight` is in the fold-invalidating set (omissions are a type error). Engine-initiated `releasePointerCapture` is not treated as an OS steal, so a nested `flipNext` from the first READ is not killed.
- **Pointer capture.** `lostpointercapture` that is not our own release abandons the fold (iOS pan steal). `pointerup` still commits. Touch move listeners are `{passive:false}`. `allowTouchScroll: false` sets `--lock-touch-scroll` (`touch-action: pinch-zoom`); pan is CSS, `preventDefault` only once a fold is live so pinch-zoom stays. Destroy restores the lock class.
- **React destroy-without-unmount.** `FlipBookHandle.destroy()` retires the shell (portal dropped, Next/Prev `aria-disabled`, further turns `code: 'DESTROYED'`). Unmount reports `NOT_LOADED` on a captured handle. `pageFlip()?.destroy()` tears the engine down; the shell retires on the next render. No `flushSync`, no wrapping of `PageFlip.destroy`. `pagesChanged` with `pageCount: 0` notifies `usePageFlip`.
- **Size.** The portrait media snapshot measures **67,058 B raw / 16,339 B brotli / 18,493 B gzip** against the previous 66 / 16.1 / 18.2 kB ceilings. Ceilings are now **68 / 16.5 / 18.6 kB**. The growth is the snapshot plus announcing `changeState` before the clone exists.

### Tests — fixture honesty

Mobile-reader e2e now requires current-leaf BACK clone text, original **and** clone highlight, lazy window movement after a turn, computed font-family, touch **move** `preventDefault`, and a mid-fold host-width cancel. Not a physical WKWebView sign-off.

### Fixed — `updateSettings` mid-turn nested turns see new geometry

`updateSettings` now stamps host size and Render bounds before abandoning the
fold, matching F03. A trailing abandon only runs if that original calc is still
live (direction-only). A nested animated `flipNext` on the new geometry is not
killed. Instant nested width-driven portrait lands 0→1, not landscape 0→2.

### Fixed — destroy-without-unmount no longer crashes the React binding

`pageFlip().destroy()` while `<HTMLFlipBook>` stays mounted left `engineRef`
pointing at a dead engine. The next children update called `getBlockElement()`
and threw `DESTROYED` out of an effect. The binding now retires that instance
(nulls the ref, drops the portal target). Keyboard turns also ignore a
destroyed engine. `cancelTurn` after unmount / destroy-without-unmount stays
`false` and does not emit `onTurnRejected`.

### Added — mobile live-HTML fixture, mid-turn resize cancel, `cancelTurn`

- **F01.** `examples/mobile-reader/` is a live-HTML picture-book fixture (cover,
  inside cover, story text, delayed local font, SVG illustration, RTL sample,
  token-id highlight clock, drag-only settings). Playwright:
  `e2e/mobile-live-html.spec.ts`. Not a physical WKWebView/Android sign-off.
- **F03.** A mid-turn `ResizeObserver` / `visualViewport` bounds change now
  cancels to the last committed page (same abandon path as `updateSettings`)
  instead of leaving `FlipCalculation` frozen at the old page width. Silent at
  rest; zero-size hide/reveal unchanged. `visualViewport` resizes that do not
  change the container box stay no-ops.
- **F04.** `docs/LIVE-PAGE-FACES.md` — clone is a snapshot; highlight with a
  document stylesheet on `data-token-id`. No engine MutationObserver.
- **F05.** `PageFlip.cancelTurn(): boolean` and the same method on the React
  handle. Abandons drag / programmed curl / snap-back / hover fold without
  committing; `false` when idle, unloaded, destroyed, or before mount. Not
  finish, pause, resume, or jump. Does not emit `flip`.
- **Size.** F03+F05 plus reentrancy guards spent ~0.68 kB raw (63.38 → 64.07 kB).
  Ceilings raised 63.5→64.1 / 15.6→15.8 / 17.6→17.8 kB (correctness + public API,
  AGENTS.md §2).

## 3.1.0

### Docs / package metadata (OSS polish)

- README: npm version + types badges (packages are on the registry), install
  one-liners, browser support table (Chromium + WebKit gated; Firefox expected).
- `engines.node: ">=22.18.0"` on both published packages (matches root / `.nvmrc`).
- Keywords tightened (react package discoverability; core keeps `html`).
- `ROADMAP.md` points at the post-3.0 backlog without burying WebGL.
- Sponsor button: `.github/FUNDING.yml` + `funding` on both packages →
  https://github.com/sponsors/atifgul99
- Issue **forms** (YAML) replace the free-text markdown templates — required
  package / version / repro fields and a package dropdown.

### Fixed — CI typecheck on a clean tree; SSR colour-shape ReDoS

- `quality:ci` / `quality:examples` now `pnpm build` before typecheck. React
  and the examples resolve `@gullabs/flipbook-core` through `node_modules` to
  `dist` (tsup reads `packages/react/tsconfig.json`, which deliberately has no
  `paths` mapping), so a fresh checkout with no `dist/` failed `TS2307` before
  the build step ever ran. Local greenery with a leftover `dist/` hid it.
- SSR fallback for `pageBackground` no longer uses a nested-quantifier colour
  shape regex (CodeQL `js/polynomial-redos` on library input). Linear scan +
  256-char cap; same grammar, no backtracking. Packed HTML engine **61.69 kB**
  raw / **15.21 kB** brotli (was 61.37 / 15.12) — correctness headroom.

### Changed — `flip` announces a page change, not a repaint (ADR 0003)

`flip` (React: `onFlip` / `onPageChange`) fired on every spread repaint,
inherited verbatim from upstream `page-flip@2.0.7`. It now fires only when
`getCurrentPageIndex()` changes.

- **No longer emitted:** mounting a book that opens at page 0 (previously
  twice), `updateSettings` on a setting that cannot move the page,
  `turnToPage(n)` for a page already on screen, an orientation change that
  preserves the spread head, and abandoning an in-flight fold — which announced
  a turn that never committed.
- **Still emitted, exactly once:** every real turn, and an orientation change
  that genuinely moves the head.
- **Seeding initial state from the first `flip` no longer works** — use `init` /
  `onInit`, which carries the resolved index. See `MIGRATION.md`.
- Safe by construction: within one spread table, spread index and head index are
  in bijection, so "the spread changed" and "the index changed" are the same
  predicate. The guard cannot suppress a real turn.
- No React binding change was needed — it already re-derives from the engine on
  `collectionRebuild`.

### Fixed — a mid-turn `direction` change no longer splits the book

`PageCollection.showSpread` re-mirrors the static spread immediately, but the
fold is stamped once at turn start (`Render.direction`, `FlipCalculation`), so
toggling `direction` mid-turn left the resting pages in one reading and the
curl, underside, shadows and z-order in the other until the animation snapped.
`updateSettings` now settles the fold — `cancelAnimation()` + `abandon()`, the
same pair every other state-invalidating path uses.

### Removed — canvas mode (ADR 0002)

Owner decision: canvas mode is gone. HTML mode stays; renderer abstractions stay
for a future renderer.

- **Deleted:** `CanvasRender`, `CanvasUI`, `ImagePageCollection`, `ImagePage`,
  `canvasLeaf`, `imageFit`, `canvas-loader`, `ImageFlipBook`, canvas unit/e2e
  suites, fixtures, and vanilla canvas demos.
- **Settings:** `imageFit` / `imageInset` removed.
- **API:** `loadFromImages` / `updateFromImages` **deleted** (no stubs, no
  `'CANVAS_REMOVED'` code). TypeScript fails on the call — see MIGRATION.md
  breaking table.
- **Removed:** `getPageAltText` / `getPageAltTexts`, `INVALID_IMAGE_SOURCE`,
  `CANVAS_LOAD`, and dead exports `portraitBackCurl` / `portraitForwardCurl`.
- **Size:** HTML engine re-measured after removal — **56_015 B raw / 13.73 kB
  brotli / 15.40 kB gzip**. Ceilings lowered from 62 / 15.5 / 17.5 kB to
  **57 / 14 / 16 kB**.

### Added — `once()`, strict booleans, hard back cover

- **`PageFlip.once(event, fn)`** — one-shot listener, detached before `fn` runs.
  `off(event, fn)` cancels it by the same reference you passed to `once`.
- **Boolean settings throw** `INVALID_BOOLEAN` unless the value is a real
  boolean. `'false'` / `0` / `1` no longer sneak through as truthy.
- **`showCover: true` hardens the back cover regardless of page-count parity.**
  A five-page book and a six-page book both get a hard last leaf. `showCover:
false` still never hardens a terminal leaf (that path is the portrait
  back-curl fix).

### Historical — canvas work that was then deleted (ADR 0002)

The bullets below describe work that landed on this branch and was then removed
with canvas mode. They are not current features. Do not restore `ImageFlipBook`,
canvas fixtures, or a 3.1 canvas binding from these notes.

### Added — canvas fixtures, Phase 2 e2e harness, examples, `ImageFlipBook`

- **`scripts/gen-canvas-fixtures.mjs`** grows fit/blank/error fixtures:
  `square`, `stripe`, `corrupt` (undecodable PNG), `empty`, plus the existing
  identity / tall / wide / transparent set. Written into both
  `examples/vanilla/public` and `examples/vite-react/public`.
- **`e2e/canvas-phase2.spec.ts`** — real-pixel tests for `contain` / `cover` /
  `fill`, fractional inset, blank leaves, 404/corrupt error paths, and a
  negative-control probe on every visual assertion. Suites that need Phase 2
  engine surface **skip cleanly** until `imageFit` / descriptors land, so CI
  stays green while the contract is already encoded.
- **`examples/vanilla/canvas-demo.html`** — public canvas/images showcase
  (defect F3). The pixel harness remains `canvas.html`.
- **`examples/vite-react`** — controlled `page`, `usePageFlip()`, `onFlip` /
  `onChangeState` / `onTurnRejected`, `direction: 'rtl'`, and `ImageFlipBook`.
- **`ImageFlipBook`** in `@gullabs/react-flipbook` — separate component, no
  children, `images: ImagePageLeaf[]`, semantic alt mirror. Tries ADR
  descriptors then falls back to `string[]` until core Phase 2 lands.
- **Read-only bug hunt** (2026-08-29; git history) (failed-image
  spinner routes, A3 still live, no blank leaf yet). No core patches from this
  lane.

### Fixed — pointer coordinates under a transformed ancestor

- **The fold followed the finger at the wrong ratio inside any `transform:
scale()` ancestor** — a zoom-to-fit shell, a responsive wrapper, a CSS zoom on
  a presentation page. `getMousePos` produced a VISUAL-pixel offset (a
  `PointerEvent` is measured through every ancestor transform) and handed it to
  geometry measured in LAYOUT pixels by `offsetWidth`. The drift is proportional
  to distance from the origin, so it is worst at the outer edge — exactly where
  folds start. Pointer offsets are now divided by the element's own
  visual-per-layout ratio, per axis, landing in the same space `Render` uses.
- `z-index:;` — an invalid declaration — is no longer written into every leaf's
  `cssText` on every frame. The CSSOM discarded it, so it was harmless, but it
  was emitted sixty times a second.

### Fixed — a canvas page that will never load no longer spins forever

- **A cached 404 left the loader arc turning for the life of the session.** When
  an image had already settled as a failure, `load()` correctly saw it was not
  drawable and then fell through to arm an `onload` that can never fire again —
  so the leaf promised a page that was never coming. A slow 404 was no better:
  nothing was listening for `error` at all.
- **A `load` event with a zero-size bitmap counted as success.** The page was
  drawn as loaded, producing a blank leaf beside siblings that look fine, with
  nothing reporting it.

  A failed leaf painted paper. Canvas mode — and this path — was then removed
  (ADR 0002).

### Fixed — a tall narrow leaf started its turn already past the spine

- **The curl's corner inset was derived from height alone.** On a valid 20×300
  leaf that put the start point at `x = -10` — beyond the spine before the first
  frame, which the calculation reads as roughly three-quarters of the turn
  already done, so a programmatic turn jumped most of the way instantly instead
  of animating. Settings permit any positive dimensions; the geometry tests only
  ever used ordinary ratios.
- **A refused canvas context left the host dirty.** `CanvasUI`'s constructor
  mutates the host — wrapper, block, styles, class, handlers — and
  `CanvasRender` acquiring a 2D context is the next thing that can fail
  (browsers cap live contexts). With no cleanup bracket the wrapper stayed in the
  consumer's DOM and a retry built a second UI on top of the first.

### Changed — `ImageFlipBook` was never part of 3.0.0 (then canvas was removed)

- **The React canvas binding was never exported**, and canvas mode was then
  deleted entirely (ADR 0002). There is no 3.1 canvas binding in plan. Use HTML
  pages with `<img>`.

### Fixed — `pointsBetween` could loop without bound

- **A non-finite endpoint froze the tab.** The loop count is derived from caller
  data, so an `Infinity` coordinate made it `Infinity` and the loop allocated
  points until the heap died — measured at ~4 GB in 6 s under Node, which in a
  browser is a frozen tab. It returns a single point now, the same degenerate
  answer a `NaN` endpoint already gave, so there is one degenerate behaviour
  instead of two. No engine path can reach this today — `Settings` rejects
  non-finite dimensions — so it is a bound on the loop rather than a live defect.

### Internal — `FlipCalculation` does less work per frame

- Page borders, bounds rect and the diagonal are built once in the constructor
  instead of on every animation frame, and a point is rotated with one
  `cos`/`sin` pair instead of two. **Bit-for-bit identical output**, pinned by a
  2,400-frame digest across twelve page geometries; about 17% less work per
  frame and 130 bytes smaller raw.

### Fixed — the density class contradicted the density

- **An engine-inferred hard page carried `--soft`.** `setDrawingDensity` syncs
  the `--soft` / `--hard` class on the element; `setDensity` — which writes the
  page's permanent density and is what makes a `showCover` cover hard — did not.
  Measured: a cover with `getDensity() === 'hard'` and
  `class="stf__item --soft --right"`. Consumer CSS on `.stf__item.--hard` never
  matched a cover, and `--soft` matched a leaf the engine draws through
  `drawHard`. The class is engine _output_ — `data-density` is the input — so
  publishing the true value is the fix.

### Security — the release workflow could be triggered by a fork PR

- **A fork PR whose branch was named `main` could reach the publish job.** The
  Release workflow runs on `workflow_run`, which executes in the base repository
  with full secrets, and it fires for CI runs triggered by `pull_request` — which
  CI accepts from anywhere. The `branches: [main]` filter does not help: on a
  `workflow_run` it matches `head_branch`, and for a fork PR that is the _fork's_
  branch name. The job's only condition was that CI had passed, and the attacker
  controls the tests. Their commit would then be checked out and built —
  `pnpm install --frozen-lockfile` with their lockfile, `tsup` with their config
  — inside a job holding `NPM_TOKEN` and `contents: write`.

  The job now additionally requires the triggering run to be a `push`, from this
  repository, on `main`. `scripts/check-workflow-guards.mjs` asserts all four
  statically and fails the build if any is dropped, since GitHub Actions cannot
  be exercised locally.

- **`SECURITY.md` claimed OIDC trusted publishing with no long-lived token.**
  The workflow injects an npm automation token; provenance is OIDC-signed, but
  publishing is not. A false claim in a security policy is worse than no claim.

### Fixed — two more reentrancy holes

- **`collectionRebuild` could announce a collection that no longer existed.**
  `update` dispatches to consumer code, and a listener may replace the
  collection from it; the second half of the pair then fired anyway with the
  numbers captured before the swap. Measured: an `update` listener calling
  `updateFromHtml` again left `collectionRebuild` arriving last with
  `pageCount: 4` for a book that ends with two pages. Both halves were still
  delivered — atomicity held — but the last thing a consumer saw was wrong, so a
  "page N of M" display stayed permanently desynced.
- **`updateSettings` threw a raw `TypeError` if a listener destroyed the book
  mid-call.** `refreshHandlers()` dispatches, a listener nulls the UI, and the
  next line dereferenced it — an untyped error out of a method the `destroy()`
  contract lists as a safe no-op.

### Fixed — accessibility: zoom, browser shortcuts, and focus on a turn

- **Pinch-to-zoom was disabled across the entire book.**
  `.stf__parent{touch-action:pan-y}` tells the browser vertical panning is the
  only gesture it may handle, which silently kills two-finger zoom over the whole
  book. For a low-vision reader magnification _is_ how they read, and a picture
  book is the archetypal zoom target — WCAG 1.4.4 / 1.4.10, and disabling zoom is
  the textbook failure. Now `pan-y pinch-zoom`; single-finger horizontal drags,
  the only gesture `pan-y` existed to protect, still reach the engine.
- **The book swallowed modified browser shortcuts.** The keydown handler tested
  `event.key` with no modifier check and called `preventDefault()`, so with the
  book focused **Alt+Left / Cmd+Left (Back)** and **Ctrl+Home / Ctrl+End** — the
  standard way a screen-reader user escapes a widget — turned a page _and_ were
  cancelled.
- **Arrow-key ownership was decided by the wrong list.** The handler deferred to
  a selector built for _pointer_ targets, which under-matches badly as a keyboard
  rule: a `tabindex="0"` scroll region, `<video controls>`, `<audio>`, an
  `<iframe>` or any custom focusable widget is not on it, so the book stole and
  cancelled its arrow keys. Focus is the authority now.
- **A page turn dropped focus to `<body>`.** When `inert` lands on an ancestor of
  the active element the browser blurs it, so any turn while focus sat on a
  control in the outgoing leaf silently teleported the keyboard user to the top
  of the document and the next Tab restarted from there (WCAG 2.4.3). Focus is
  rescued to the book root before `inert` is applied, and only when the leaf
  losing its freedom actually contains the active element.

### Fixed — the load path dispatches too

- **A listener on the book's first `flip` could leave a zombie render loop.**
  `Render.start()` calls `update()` before installing the loop, and on a fresh
  render that always reports an orientation change — which emits `flip` first.
  So consumer code runs mid-`start()`, and the method then installed a loop
  regardless. Measured: `destroy()` from that listener let one frame run after
  teardown and throw `DESTROYED`; `loadFromHTML()` from it revived the old,
  detached renderer, which hid every page of the newly loaded book — a
  permanently blank book until a resize or a turn.
- **A turn interrupted by a teardown reported success.** The reentrancy guards
  keyed on a counter only a new turn bumped, so a `changeState` listener calling
  `destroy()` or `clear()` left `flipNext()` returning `true` with no
  `turnRejected`, against a documented contract of `false` plus
  `code: 'DESTROYED'` — and left a ghost animation on a stopped renderer.

### Fixed — four ownership failures across the lifecycle methods

- **`attachMode` did not abandon the outgoing turn**, so a turn's destination
  could be applied to a collection loaded after it. `replacePages`,
  `updateFromHtml` and `clear` all abandon; this path leaned on the UI cancelling
  the gesture, which only happens while a pointer is down — and a programmatic
  turn has none. Measured: `flip(5)` with `flippingTime: 0` and a
  `changeState` listener that swaps in a four-page book threw
  `Invalid spread index 4 (have 4)` out of the animation callback.
- **`clear()` could be aborted half-way by a throwing listener.** It announced
  `read` before releasing the DOM, so a throwing `changeState` handler left the
  book reporting `pageCount: 0` with every leaf still parented to the engine's
  block and neither collection event emitted. All destructive work now happens
  before any announcement; the error stays synchronous.
- **`destroy()`'s error deferral was permanent rather than scoped**, which
  contradicted the documented guarantee that `on()` after `destroy()` still
  registers and receives `turnRejected` — errors from such a listener are
  outside teardown and must stay synchronous.
- **Two engines mounted on one host fought over `stf__parent`.** The first
  recorded that the class was absent and the second that it was present, so
  destroying the first stripped it from a host the second was still rendering
  into. Ownership is reference-counted now, and only the last engine out removes
  it.

### Fixed — `updateFromHtml` left engine classes on the consumer's element

- **A page added after the initial load kept `stf__item` and `--soft` / `--hard`
  forever.** `HTMLUI` records which engine classes a leaf already carried so
  `destroy()` can hand back a node the consumer authored without stripping a
  `--hard` they wrote themselves — but `updateFromHtml` constructed the pages
  (whose constructor stamps those classes) _before_ the UI adopted them, so the
  snapshot recorded the engine's own classes as pre-existing and release
  honoured it. Measured: an element added this way still read
  `class="my-page stf__item --soft"` after `destroy()`, where a leaf present at
  the initial load cleans to `class=""`. This is the one path the React binding
  uses for every page a book grows.

### Fixed — the flagship portrait bug was reachable again through spread construction

- **`showCover: false` no longer makes the last page of an odd-length book a hard
  page.** `PageCollection.createSpread` hardened the final leaf whenever
  landscape page-count parity left it alone in a spread, and `setDensity` writes
  the page's _permanent_ density — the one portrait mode reads. In portrait that
  put the BACK turn from the last page back onto upstream's previous-leaf
  slide-in (`newTemporaryCopy()` returns `this` for a hard page) and then skipped
  the bottom page, because the mover _was_ the bottom page. That is the §4.1
  regression this fork exists to remove, reachable in HTML mode on any
  odd-length book without a cover. Books with `showCover: true` are unchanged;
  declare a hard leaf explicitly with `data-density="hard"`.
- **A `showCover` book with exactly one page drew its cover on the left half of
  the spread.** A single-leaf landscape spread was placed by
  `index === pageCount - 1`, which is also true of the cover when the book has
  one page. The cover now wins the tie and draws to the right of the spine, as
  in every longer book.
- **`PageCollection.destroy()` now clears the spread tables.** A destroyed
  collection answered `getSpreadCount()` and `getSpreadIndexByPage()` for pages
  it had already disposed while `getPageCount()` reported 0.

### Fixed — `destroy()` could be aborted by a consumer's own event listener

- **A listener that read engine state threw out of `destroy()` itself.**
  Teardown sets `destroyed` and then emits — `ui.destroy()` abandons an
  in-flight gesture and `abandon()` announces `read` — so a `changeState`
  listener reading `getPageCollection()` got exactly the `DESTROYED` error the
  contract promises it, and that error came straight back out of `destroy()`,
  skipping the rest of the cleanup. Under React that is a `useEffect` cleanup
  throwing on unmount because of a listener that worked a moment earlier.

  Listener errors raised **during teardown** are now reported on a later task
  instead of thrown. This is not silencing — they still reach `window.onerror` /
  `uncaughtException` — and it is scoped to teardown only: outside it, the first
  listener error is still thrown synchronously, so
  `try { book.updateFromHtml(…) } catch` is unchanged.

### Fixed — host ownership and redundant frames

- **`destroy()` stripped a `stf__parent` class the caller owned.** The teardown
  promises to hand the host back unchanged and records its inline styles to do
  so, but removed the class unconditionally — so a consumer who styles their own
  container with it, or mounts two books through one wrapper, lost it. Only the
  class the engine added is removed now.
- **The engine wrote `display: block` inline on the host**, at construction and
  again on every `updateSettings`. It was redundant — `.stf__parent` already
  declares it — and unbeatable, because an inline style outranks the consumer's
  own stylesheet where the class does not. A host styled `display: flex` for the
  consumer's own layout was silently reset with no way to win, while `width` and
  `maxWidth` were guarded against exactly that. The write is gone; the class
  does the job.
- **A frame action could run more than once for the same frame.** The
  at-most-once guarantee its own type documents was enforced only on the
  overshoot and forced-commit paths, so several ticks landing on one index
  replayed it — measured, two frames over 1000 ms ticked at 0 ms and 100 ms
  played `[0, 0]`. Output was unaffected (a frame action is idempotent) but each
  replay re-ran the fold maths and forced another draw of identical pixels,
  which under the parked loop is the difference between one draw per frame and
  one per tick.

### Fixed — an interrupted turn no longer leaves its destination behind

- **A drag that grabs a `flip(page)` mid-flight landed on that page instead of
  making its own turn.** Cancelling the programmatic turn reset the calculation
  but left the absolute destination behind, so the reader's one-step turn
  consumed a destination they never asked for: catching the leaf of a `flip(5)`
  and carrying it across the spine landed on page 5, not page 1.
- **The phantom spread index was observable from `changeState`.** It exists only
  so the engine picks the destination leaves, and it was installed across the
  whole turn setup — including the synchronous `changeState('flipping')`
  dispatch. A turn started from that listener therefore chose its own pages from
  a spread the book was not on, and under `flippingTime: 0` committed off it,
  leaving `getCurrentPageIndex()` and `getCurrentSpreadIndex()` contradicting
  each other. Its lifetime is now the one call that needs it.
- **A `changeState('user_fold')` listener's turn was dragged by the finger that
  woke it.** The fold's own `do()` moved the nested turn's calculation before it
  had rendered a frame.
- **A `changeState('fold_corner')` listener's turn was force-finished by the
  hover.** The resumed hover committed the listener's turn — a page turned by an
  affordance that must never commit anything — and left a ghost animation
  scheduled against a null calculation.

### Fixed — the render loop no longer runs forever on an untouched book

- **`drawFrame()` ran on every animation frame for the life of the page**,
  whether or not anything had changed, in HTML mode as much as canvas. Measured
  in Chromium on the vanilla example: **73 rAF callbacks per second on an idle
  book, now 0**. It is a permanent battery and CPU cost on every page that
  embeds a book, paid by readers who are not touching it.

  The loop now parks when there is nothing to draw and is woken by every input
  that can change what is on screen: a turn, a drag, a corner hover, a
  `ResizeObserver` / `visualViewport` / window resize, an orientation change,
  `update()`, `updateSettings()`, `replacePages` / `updateFromHtml` / `clear`,
  and an instant turn under `flippingTime: 0` or `prefers-reduced-motion`. A
  turn still gets every one of its frames, and the park decision is taken only
  after a frame has been drawn, so the pose a turn lands on is always painted.

  Canvas mode used to need a continuous loop for its loader spinner; that
  renderer is gone (ADR 0002). `needsContinuousFrames()` remains on `Render` for
  a future subclass.

### Changed — `PageFlipError.code` is a union, and two overloaded codes are split

- **`code` was typed `string`**, so a consumer could not narrow on it — the one
  thing a code exists to do. It is now `PageFlipErrorCode`, exported, so
  `switch (err.code)` is exhaustive and a typo in a comparison is a compile
  error.
- **`INVALID_SIZE` covered three different failures** — the `size` enum, the
  `width`/`height` pair, and the min/max bounds — separable only by reading the
  human-readable message, which is the one part of an error a library is free to
  reword. It is now the enum only; the others are `INVALID_DIMENSIONS` and
  `INVALID_BOUNDS`.
- **`INVALID_PAGE` covered both** "that page number is out of range" and "that
  page exists but is in no spread". The second is now `PAGE_NOT_IN_SPREAD`,
  which is also what `flipToPage` throws for the same condition (it used
  `FLIP_SETUP`).

Done now because neither package is published, so it costs nothing today and
would be a breaking change the moment it is.

### Added — public type surface

- **`FlipbookEventName` is exported.** The union of event names existed in the
  module and never reached the published `.d.ts`, so a consumer writing a helper
  that takes "an event name" had no type to give the parameter.

### Removed — the engine-to-engine wiring seams are no longer public

- **`PageFlip.updatePageIndex`, `PageFlip.updateState`,
  `PageFlip.updateOrientation`, `UI.setOrientationStyle` and
  `PageCollection.setCurrentSpreadIndex` are gone from the public surface.**
  Each existed only because its caller (`Flip`, `Render`, `PageCollection`) is
  a separate class, and each is harmful from outside — they announce a state
  the engine is not in, fabricate a `flip` for a page nobody turned to, restyle
  the book for an orientation the renderer has not adopted, or leave the
  collection displaying one spread while believing it is on another. They are
  now keyed by module-private symbols and cannot be named.

  An earlier entry here said these were merely marked `@internal`, with "no
  runtime change". That was true when written and is no longer: `@internal`
  survives into the emitted `.d.ts`, so it documented the hazard without
  closing it. See `MIGRATION.md` for each method's replacement.

  `Render`'s public mutators are deliberately NOT included. Calling
  `releasePages()` from outside blanks the book, which is destructive but
  honest: every getter still reports the truth and no event is invented. The
  rule for this boundary is in `packages/core/src/internal.ts`.

### Fixed — settings and error surface

- **A non-string `pageBackground` threw a bare `TypeError` instead of a
  `PageFlipError`.** `pageBackground: 0` / `{}` / `[]` — reachable from untyped
  JS — hit `.trim()` and came out of the `PageFlip` constructor as
  `pageBackground.trim is not a function`, the only input in `getSettings` that
  did not produce a typed error. A wrong-typed value now takes the route `null`
  always did and falls back to the opaque default. The same guard is on the
  **draw-time** path, where it matters more: `foldFill` runs every frame against
  the live settings object, so assigning a number to `getSettings().pageBackground`
  crashed the render loop on the next frame — the book stopped mid-turn, nowhere
  near the assignment. CSS-safety and opacity checks are unchanged and still
  separate.
- **Stretch bounds could be left inverted.** `size: 'stretch'` with a `minWidth`
  above 2000 and no `maxWidth` filled `maxWidth` with a flat `2000` — below the
  declared minimum. `Render` then chose portrait under `minWidth * 2` and
  clamped `pageWidth` to `maxWidth`, so the book could never reach its own
  declared minimum and nothing was reported. The fallback is now
  `Math.max(2000, minWidth)`, and the same for height.
- **`PageFlipError.cause` is now declared on the class.** The constructor has
  always attached it, but `lib: ES2020` predates `Error.cause`, so the published
  `.d.ts` denied a property that existed at runtime and `err.cause` did not
  compile without a cast. Additive; the old cast still works.
- **The `updateSettings` refusal warning survives minification.** Terser's
  `drop_console: true` stripped it from every published build, so a refused
  construction-time setting was completely silent in production: the value was
  refused, `getSettings()` honestly reported the old one, and nothing said why.

### Fixed — event dispatch: one listener can no longer alter or abort another

- **`trigger` iterated the live listener array**, so one dispatch had two
  different mutation semantics and one non-terminating case: a handler calling
  `on(sameEvent, …)` pushed onto the array being iterated and the new listener
  ran inside the same emit — a handler that re-registers itself never
  terminated — while a handler calling `off(sameEvent)` deleted the map entry
  but left the loop holding the old array, so the rest still ran. The listener
  set is now snapshotted when the dispatch starts: a listener added during a
  dispatch runs from the next emit, and one removed during a dispatch still runs
  for the current one (Node `EventEmitter` semantics).
- **The first throwing listener aborted every later listener for that event.**
  Two `flip` handlers meant one consumer defect silently disabled the other
  handler. Every listener now runs. The first error is still thrown
  synchronously, so `try { … } catch` at the call site is unchanged; a second or
  later error is rethrown on a fresh task, reaching `window.onerror` /
  `uncaughtException` rather than being dropped. Listener errors are never
  swallowed.
- **`off(event, callback)` detaches a single listener.** `off(event)` still
  removes all of them. Matching is by reference, and registering the same
  function twice then calling `off` once leaves one registration.
- **A misspelled event name is a compile error.** The permissive
  `on(eventName: string, …)` overload is gone, so `book.on('flpi', …)` — which
  used to register against a name nothing emits and never fire — no longer
  type-checks.

### Fixed — re-entrancy from the engine's own synchronous events

- **A turn started from `changeState('flipping')` could be overrun the same
  way, through a window the first guard cannot reach.** `setState` dispatches
  between `start()` installing a calculation and `animateFlippingTo` installing
  an animation, so a listener's `flipNext()` found a live `calc` with nothing to
  finish, concluded it had superseded nothing, and took the book from a call
  still holding the calculation it replaced. Measured: the first `flipNext()`
  returned `true`, committed page 1 and left `state: read` with a ghost
  animation; the next committed page 2 immediately and page 3 at completion.
- **A turn started from an `onFlip` handler could be overwritten by the call
  that finished it.** `finishAnimation()` commits the outgoing turn and emits
  `flip` synchronously, and a listener is entitled to start the next turn from
  it (auto-advance, a controlled `page` prop). The caller then carried on and
  clobbered that nested turn's `calc` and `pendingTarget`, handed its running
  animation the caller's own destination, and committed on top. Measured on the
  built engine: the book landed on page 3 with events `[1, 2, 3]` — two page
  turns for one request. The nested turn is the later intent, so it wins and
  the outer call is refused.
- **`turnRejected` gained `reason: 'superseded'`** for exactly that refusal.
  Reporting it as `boundary` told consumers the book was at its end while it was
  mid-turn — the shape of failure that disables a "next" button.
- **`flip(page)` no longer throws `FLIP_SETUP` when a nested turn overtakes
  it.** Nothing about the request was invalid; the book is moving, just not
  where that call asked.
- **`changeState` announced the state the book was LEAVING.** `updateState`
  fired before the field was assigned, so a `changeState('read')` listener read
  `fold_corner` from `getState()` — and `UI.onPointerMove` reads the same field
  to decide whether to `preventDefault()`.
- **A turn started from the `read` announcement was destroyed immediately.**
  `setState(READ)` ran before the turn's own `reset()`, so the listener's fresh
  `calc`, flipping page and animation were all torn down on the next line. The
  nested `flipNext()` returned `true` and nothing moved.
- **The FORWARD corner band was clamped to the BACK band's bound.** Portrait's
  direction split is asymmetric (2/5 back, 3/5 forward), so one shared
  `min(operatingDistance, splitOffset)` shrank a band that had no defect: on a
  100x200 leaf a point 43 px in from the right edge is unambiguously forward and
  was refused, which under `disableFlipByClick` is a corner that will not turn
  the page. Each edge now takes the bound that actually constrains it — the
  split on the left, the midline on the right — which also keeps the two bands
  from meeting.

### Changed — `destroy()` releases event listeners

- **`PageFlip.destroy()` now releases every registered event listener.** Handlers
  are closures — under React they capture component state, refs and DOM — and
  the listener map was the one reference the teardown kept after it nulled
  `pages`, `render`, `ui` and `flipController`. A consumer holding a destroyed
  engine held all of it.
- **Behaviour change:** a listener registered _before_ `destroy()` no longer
  receives the `turnRejected` (`code: 'DESTROYED'`) that a post-destroy
  `flipNext()` / `flipPrev()` emits. The `false` return value — what the API
  tells callers to read — is unchanged. `on()` after `destroy()` still
  registers, and such a listener does receive it.

### Fixed — engine lifecycle

- `clear()` now announces the emptied book. It emits `update` (`page: 0`) and
  `collectionRebuild` (`page: 0, pageCount: 0`) — the same pair
  `updateFromHtml` / `replacePages` emit — so a consumer has a signal that the
  book emptied instead of silently holding a stale page number.
- `clear()` cancels the `init` still pending from a load. Loading and clearing
  in the same tick used to emit `init` a millisecond later, announcing a
  non-zero page for a book with no pages in it.
- `getCurrentPageIndex()` returns `0` for an empty book instead of the index it
  held before the collection was emptied.
- `loadFromHTML()` on a destroyed engine is a no-op. It previously built the
  whole `.stf__parent` / `.stf__wrapper` / `.stf__block` shell and moved the
  caller's page elements into it before tearing it back down — and the teardown
  returns adopted nodes to the engine HOST, not to the parent they came from,
  so the consumer's DOM was permanently relocated. That is the ownership churn
  that surfaces as `NotFoundError` under React.
- `updateSettings()` no longer merges `showCover` or `startPage`. Both are read
  once while the book is built, so accepting them only made `getSettings()`
  report a value in force nowhere. A changed value is refused and reported once;
  passing the current value — as spreading a whole settings object does — stays
  silent.

### Fixed — settings validation

- **A non-finite dimension is now an error, not a blank book.** The checks were
  `value <= 0`, which is **false for `NaN`** — so `{ width: undefined }` (or any
  binding forwarding an optional prop) produced a `NaN` bounds rect and
  `min-width: NaNpx`, and the book rendered nothing with nothing in the console.
  An explicit `undefined` now means "not supplied" and falls back to the default
  instead of clobbering it.
- **`swipeDistance: -5` is rejected** instead of silently making swipes
  impossible: the comparison is `distY < -swipeDistance`, which a negative
  threshold can never satisfy.
- `startZIndex` must be an INTEGER. Negative stays legal — that is valid CSS
  and someone may deliberately want the book behind a sibling — but `z-index:5.5`
  is discarded by the browser exactly as quietly as `z-index:NaN`.
- `maxShadowOpacity` is validated against its declared `[0, 1]` range. Rejecting
  only negatives let `2` through to produce alphas above 1, which browsers clamp
  silently — so the setting looked inert past 1 rather than invalid.
- `limitToCircle` returned `NaN` (and, in another branch, a fabricated
  coordinate with the sign discarded) for a perfectly vertical clamp; the guard
  tested the wrong quantity.
- `pointsBetween` never emitted its destination for a fractional delta, so every
  animation landed up to 1px short per axis.
- `angleBetweenSegments` returned `NaN` for a zero-length segment and had no
  `acos` domain clamp — currently unreachable because a guard two files away
  catches it first, which is exactly why it is worth pinning.
- `PageCollection.nextBy` returned `pages[0]` for a page not in the collection,
  where `prevBy` correctly returned `null`.

### Fixed — input, pointer and teardown

- **`flipToPage` no longer leaks a phantom index.** It parked a speculative
  spread index for the whole animation and let the commit land it, so a second
  call read the phantom as current: `flip(5)` then `flip(2)` finished on page 3,
  and in between `getCurrentPageIndex()` and `getCurrentSpreadIndex()`
  disagreed. The index is now borrowed only for the instant `start()` needs it,
  and the destination travels separately. A second call while one is in flight
  finishes the outgoing turn and starts again from the real index, so the last
  page you asked for is where you end up — refusing would have silently dropped
  navigations from a controlled `page` prop, which is the normal way this engine
  is driven.

_These landed inside commit 295fa85, whose message described only part of the
work it carried. Recorded here rather than left implicit._

- **`destroy()` no longer deletes the caller's pages.** `UI.destroy()` removed
  `.stf__block`, which holds the page elements the engine ADOPTED from the host —
  so after `loadFromHTML(pages); destroy()` the consumer's DOM was gone and
  `host.children.length === 0`. React survived only because its pages are
  portalled rather than adopted. Release now runs through a `releaseNodes()`
  hook backed by `HTMLUI`'s existing record of what it adopted, so
  framework-owned nodes are still never touched.
- **A refused turn no longer wedges the state machine.** `fold()` entered
  `USER_FOLD` before `start()` could refuse it; on refusal nothing put it back,
  so corner hover died for the life of the book and `preventDefault()` fired on
  every touchmove — which broke mobile scrolling over the book.
- **Pointer events are filtered by id.** Any pointer could drive a gesture
  another had started, so a two-finger pinch over the book folded the page and
  lifting either finger could commit a turn nobody asked for. Hover, which has
  no active pointer, still works.
- **A gesture interrupted by `updateSettings` or `updateItems` is cancelled**
  rather than left half-live. `removeHandlers()` released pointer capture but
  left the fold state set, so a later button-less hover kept dragging the page.
- **The swipe corner is computed in book space.** It compared an
  element-relative y against a book-local midpoint, so every upper-half swipe on
  a vertically-centred book was mis-classified. `flipNext` / `flipPrev` had the
  mirror-image error and the two masked each other; both are fixed.
- **`clickEventForward` applies to hover, not only to press** — the corner used
  to fold up over the link the reader was reaching for.
- **`flipToPage` no longer mis-lands.** It pre-mutated the spread index and let
  the animation commit it, so a second call read a phantom index: `flip(5)` then
  `flip(2)` landed on page 3.
- **The landscape density fix-up is restored after a turn.** It marked pages
  `HARD` and never undid it, and because the getter returned the mutated value
  it never re-marked — so a page silently became a hard page for the rest of the
  session and could never curl again.

### Fixed — canvas renderer (first-class work, ahead of the phased plan)

Found by the pre-3.0 canvas audit (git history), then reviewed by Codex
(`task-mtey3c3u-wlsgsc`, REQUEST_CHANGES) and corrected.

Every fix has a unit test observed failing with the fix reverted. That claim was
**overstated when first written** — G11 and A5 had no test at all, and the G1 and
G2 tests passed against subtly wrong implementations (G1 asserted a clip before
the _last_ paint, but `drawBookShadow` clips and paints after the leaves; G2 was
satisfied by `simpleDraw`'s fill, so deleting only the turning leaf's fill still
passed). Both are now discriminating, and the missing tests exist.

- Canvas frame state no longer leaks between frames. The portrait clip was
  applied at the _end_ of `drawFrame()` with no `restore()`, so it could not
  affect the frame that set it — it constrained every later frame, including
  that frame's `clear()`, leaving stale pixels outside the clip. The frame is
  now bracketed by `save()`/`restore()` (guaranteed by `finally`) and the clip
  is established before anything is painted, which is what upstream intended.
- A turning image leaf is opaque paper. `ImagePage` painted its bitmap straight
  onto the already-drawn page beneath, so a transparent PNG read through the
  fold — the same §4.2 bug `pageBackground` exists to prevent, fixed for HTML
  and missed for canvas. Both the turning and static paths now fill with
  `pageBackground` first.
- The loading placeholder no longer flashes white. `drawLoader` hardcoded
  `rgb(255, 255, 255)`, which sat over a custom `pageBackground` for as long as
  the image took to arrive.
- `PageFlip.clear()` works in canvas mode. It cast the active UI to `HTMLUI`
  unconditionally; `CanvasUI` has no `clear()`, so a public method threw a
  TypeError in one of the two supported modes.
- A slow `loadFromImages` can no longer replace a newer mode. Both image entry
  points await a dynamic import and guarded only `destroyed`, so a load started
  first could resolve later and call `attachMode()` over a newer
  `loadFromHTML`. Every mode-replacing operation now bumps a load generation
  that stale continuations must still match.
- `attachMode()` releases the previous page collection instead of overwriting
  the reference — for canvas that leaked every decoded image on a second load
  or a mode switch. Releasing it means something now: `PageCollection.destroy()`
  disposes each page rather than dropping an array, and `ImagePage.dispose()`
  detaches its load callback and drops its `src`.
- `clear()` stops the render loop drawing the pages it just discarded. It
  emptied the collection while `Render` kept its own left/right references, so
  the book stayed on screen.
- Cross-mode updates are refused with `PageFlipError('WRONG_MODE')` instead of
  failing deep inside. `updateFromHtml` cast `CanvasUI` to `HTMLUI`, and
  `updateFromImages` built image pages against an `HTMLRender` — a book whose
  pages drew into a 2D context that does not exist.
- A cached image is recognised as loaded. `load()` only ever attached `onload`,
  so an already-complete image could sit behind the placeholder forever;
  `naturalWidth` distinguishes a decoded image from a failed one, which is also
  `complete`.
- `ImagePage.getTemporaryCopy()` returns `null` rather than `this`. An image
  page has no temporary copy, and returning itself handed a null-checking
  caller a truthy non-copy.

### Fixed

- Canvas mode no longer paints the turning page twice. `ImagePage.newTemporaryCopy()`
  returns `this`, so the mover and the leaf beneath it are routinely the same
  object there, and `CanvasRender` drew the bottom page unconditionally — an
  unclipped copy sat under the turning image and vanished only when the turn
  finished. `HTMLRender` has guarded this since the §4.1 fix; the guard now
  applies to both. ([StPageFlip #44](https://github.com/Nodlik/StPageFlip/issues/44))
- `pageBackground` is validated against the platform's own colour parser where
  one exists (`CSS.supports`). The safe-value pattern accepts any short word as
  a named colour, but only ~148 are real, and an invented one fails silently in
  exactly the place it matters: CSS drops the declaration, leaving a
  transparent fold — the §4.2 bug the setting exists to prevent — and canvas
  keeps whatever `fillStyle` was there before.
- The platform check (`CSS.supports`) runs once, at the settings boundary,
  rather than on every draw — it parses, and the draw path runs per page per
  frame. The renderers keep the cheap pattern-and-keyword guard, because
  `getSettings()` hands back the live settings object and assigning to it
  bypasses `updateSettings` entirely.
- Canvas mode honours `pageBackground`. The setting is this fork's own and was
  wired only into the HTML renderer, so a cream-paper book came out white on
  canvas. ([StPageFlip #56](https://github.com/Nodlik/StPageFlip/issues/56))
- `clear()` releases only the leaves the engine actually adopted. It moved
  everything in `.stf__block` back to the host element, including pages a
  framework had rendered there itself — React portals its pages into that
  block, so `clear()` invalidated React's recorded parent and the next removal
  or reorder threw `NotFoundError`, the exact failure the portal prevents.

- A refused **click** now reports `turnRejected`. `userStop` discarded the
  result of the turn, so the event fired only for programmatic
  `flipNext`/`flipPrev` — the most common way a turn gets refused was silent.
- `turnRejected` can actually carry `reason: 'disabled'`. It was declared in
  the public event type and emitted by nothing, so a click blocked by
  `disableFlipByClick` produced no signal at all. The policy check moved from
  `Flip.flip` to `PageFlip.userStop`, which is the only path that has clicks.

- `lazyRadius` combined with `renderOnlyPageLengthChange` left every page
  outside the initial window as an empty placeholder for the life of the book.
  Turning a page moves the lazy window without changing the page count, so the
  length short-circuit skipped the re-render that would have mounted the next
  page — the reader turned the page and saw blank paper.
- Flip setup no longer swallows genuine defects. `Flip.start` caught every
  error and returned `false`, so a vanished DOM node or a broken renderer made
  the book simply refuse to turn with nothing in the console — the
  silent-failure class §4.6 exists to remove. Only `PageFlipError` is soft now;
  anything else surfaces.
- `PageFlip.flip(page)` throws `PageFlipError('NOT_LOADED')` before a load
  instead of silently doing nothing. Explicit navigation that quietly no-ops is
  the §4.6 failure, and `turnToPage` already behaved this way.
- `flipNext` / `flipPrev` no longer throw for a rejected turn. They are what a swipe and an arrow
  key call, and are documented to return a boolean plus a `turnRejected`
  event, but an engine-internal `PageFlipError` escaped them and surfaced as an
  unhandled exception from a gesture handler. An engine-typed failure is now
  reported as `turnRejected` carrying its error code; a non-engine error still
  propagates, because hiding a real defect behind "the page would not turn" is
  the same bug in a different place. `turnToPage` / `flip` still
  throw, which is the §4.6 contract.
- An out-of-range `startPage` reports `onNavigationError` instead of quietly
  opening at page 0, matching what an out-of-range controlled `page` already
  did.
- A responsive `width` / `height` no longer rebuilds the engine. The React
  binding keyed the engine's identity on size, so a book sized from its
  container was destroyed and recreated on every resize step — losing the
  current page, the render loop and any in-flight turn. `UI.applyHostSize()`
  restamps the host element from `updateSettings` instead.
- `swipeDistance` is read live. It was captured in the `UI` constructor, so
  `updateSettings({ swipeDistance })` was accepted and echoed by `getSettings()`
  while gestures kept using the value from construction.

### API / accessibility (craft-audit climb)

- `PageFlip.flipNext` / `flipPrev` return `boolean` and emit `turnRejected` when a turn does not start.
- `HTMLFlipBook` `useKeyboard` defaults to `true` (Arrow/Home/End); nested form controls keep their keys.
- Optional `onNavigationError` for controlled `page` out-of-range; `onTurnRejected` mirrors core events.
- `usePageFlip().bookProps` keeps `page` / `pageCount` in sync via engine events.
- Uncontrolled `startPage` is applied once after the first real page collection load.

### Engine

- `Flip.start` no longer catches setup failures at all (superseded below): the
  engine's typed errors are classified by `PageFlip.requestTurn`, and anything
  else propagates.
- `pageBackground` opacity is checked for real. Sanitising the value for CSS
  safety had made `isOpaquePageBackground` unable to return `false`, and let
  translucent values (`rgba(…, 0.4)`, `#ffffff00`, `hsla(…, 0.2)`, `#fff8`,
  `currentColor`) through to the fold — a turning leaf you can read through,
  which is the §4.2 bug the setting exists to prevent.
- Engine state is nullable internally and guarded at the accessors: calling
  `getRender()` / `getPageCollection()` / `getPageCount()` and friends before
  `loadFromHTML` / `loadFromImages` now throws `PageFlipError` with code
  `NOT_LOADED` instead of dereferencing `undefined` deeper in. Public
  signatures are unchanged. See MIGRATION.md.
- `attachMode` disposes the previous mode before replacing it, so loading twice
  cannot leave an old UI listening on the host element, and the deferred `init`
  no longer fires after `destroy()`.
- `attachMode`, `replacePages` and `getBlock` are marked `@internal` — they are
  wiring seams for the lazily-loaded canvas chunk, not supported API.

- Core compiles under `strictNullChecks`, so the published types no longer hide
  nullability: `getFlipController()`, `getCalculation()` and `getTemporaryCopy()`
  are declared `| null`, and `Page.setArea` accepts the sparse clip areas the
  renderers already tolerated.
- `direction: 'rtl'` now applies to click, corner fold and drag as well as swipe.
  The turn direction is mirrored; pointer coordinates are not, so the fold keeps
  following the finger instead of reversing mid-gesture.
- Turns are bounded by spreads instead of page indices. In landscape with a
  two-page final spread, a forward turn used to start and then read past the end
  of the spread list (`showNext` also walked one index too far).
- Static pages paint `pageBackground` like the fold does, so a leaf cannot be
  read through at the start or end of a turn.
- `pointerleave` no longer force-finishes a fold while a pointer is still down;
  under pointer capture it fires right after `pointerup` and started a second
  snap-back animation.
- `UI.destroy()` restores the host element's class and inline styles, and
  `updateItems` no longer wipes `.stf__block` wholesale (it kept deleting the
  render's shadow elements, and nodes a framework still owned).

### Tooling

- One TypeScript across the workspace (6.0.3); the lockfile and manifests had
  diverged, so `pnpm install --frozen-lockfile` — what CI runs — failed.
- Node 24 (`.nvmrc`), `engines: >=22.18.0`. Node 20 is end-of-life and
  size-limit 13 refuses to run on it.
- The release workflow builds before publishing. With `files: ["dist"]` and no
  build step, it would have published empty tarballs; `prepack` covers manual
  publishes too.
- Canvas mode has tests (it was 0% covered), and the browser suite asserts the
  §4.1/§4.2 invariants on Chromium and WebKit in CI instead of writing
  screenshots nothing compared.

### React

- Pages are portalled into the engine's block, so React and the DOM agree on
  their parent. Removing or reordering children threw `NotFoundError` before.
- Event handlers are dispatched through a ref, and the collection is rebuilt only
  when the page nodes actually change. An inline `onFlip` used to tear down and
  rebuild the whole `PageCollection` on every turn, mid-animation.
- `renderOnlyPageLengthChange` no longer empties the collected page nodes on its
  early return, which left the next remount with a blank book.
- The live region is visually hidden. Its text ("Page 2 of 3") rendered under the
  book for every consumer.
- A consumer's own `ref` on a page element is preserved instead of overwritten.
- `updateSettings` runs for every runtime-updatable prop (`clickEventForward`,
  `mobileScrollSupport`, `maxShadowOpacity`, `startZIndex`, size bounds).

### Repo

- Initial Gul Labs monorepo: `packages/core` (StPageFlip) and `packages/react` (react-pageflip).
- Public repository under `gul-labs/flipbook` with open-source governance, CI, and branch protection.

## 3.0.0

Engine + React binding merge. Start of the maintained 3.x line.

### Fixes (in-engine, not monkey-patches)

- Portrait BACK animates a temporary copy of the **current** leaf; local curl stays `to.x = -pageWidth` so `convertToGlobal` BACK-mirror curls right. Bottom page paints unless `flippingPage === bottomPage`. ([StPageFlip #49](https://github.com/Nodlik/StPageFlip/issues/49), [#9](https://github.com/Nodlik/StPageFlip/issues/9))
- Opaque fold / temporary copy via `pageBackground` (default `#fff`).
- React `onUpdate` fires on children change (handlers attach **before** `updateFromHtml`).
- `updateFromHtml` emits typed `collectionRebuild` when `PageCollection` is replaced.
- `updateSettings(partial)` restamps `usePortrait` / `useMouseEvents` at runtime; the React binding remounts when `showCover` / size identity changes.
- `turnToPage` and `flipToPage` throw `PageFlipError` instead of a silent one-page advance.
- React types declare `react` as a peer (`>=18`) and survive pnpm isolated `node_modules`.
- `flippingTime: 0` is instant; no constructor throw.

### Modernization

- Pointer Events (one input path); ResizeObserver + `visualViewport`.
- `respectReducedMotion` default true.
- SSR-safe imports (no `window`/`document` at module scope); React pre-hydration placeholder.
- Opt-in keyboard (arrows/Home/End) and configurable live region.
- `direction: 'rtl'`.
- Controlled `page` + `onPageChange`, imperative handle, `usePageFlip()`.
- Lazy page mounting via `lazyRadius`.
- React 18/19 (`forwardRef` handle so `ref.current.pageFlip()` works on 18; Strict Mode double-mount safe).
- Typed `WidgetEvent<T>`; no `any` in the public API.
