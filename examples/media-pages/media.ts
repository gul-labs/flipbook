/**
 * Host-owned media policy for a flipbook — the recipe `docs/MEDIA-PAGES.md`
 * documents. Copy it; it is not part of the library.
 *
 * The engine never plays, pauses, seeks or reloads your media (ADR 0004). It
 * tells you when a turn starts and which pages are on screen; this module turns
 * that into playback:
 *
 * - **Turn start** (`changeState` → `user_fold` / `flipping`): pause every
 *   AUDIBLE `<video>` / `<audio>` on the pages being turned. This runs before
 *   the engine copies a portrait leaf, so the fold shows the paused frame.
 *   Muted loops keep running; the fold copy freezes their frame on its own.
 * - **Turn abandoned** (`read` with no `flip` since the turn started — a
 *   snap-back, `cancelTurn()`, an OS pointer cancel): resume exactly what the
 *   turn paused. The reader did not leave the page.
 * - **Page change** (`flip`, `changeOrientation`, `pagesChanged`): pause
 *   everything, muted loops and embeds included, on pages that left the
 *   screen, so a hidden page stops decoding (R-6). `turnToPage` jumps have no
 *   turn and no `changeState`, so this is also what covers them.
 * - **Arrival**: start muted decorative loops (`muted` + `loop`) on pages that
 *   came on screen, unless the reader prefers reduced motion. This
 *   module never starts sound, only resumes what a turn paused (WCAG 1.4.2).
 * - **Stray loops**: a decorative loop (no `controls`) that something else
 *   started is paused again on a hidden page or under reduced motion.
 * - **Restarts**: anything that starts within a second of its page leaving the
 *   screen is paused again. A platform can undo the pause.
 */
import type { PageFlip } from '@gullabs/flipbook-core';

export interface MediaPolicyOptions {
  /**
   * Start `muted loop` media when its page arrives, and stop decorative loops
   * that start elsewhere. `false` leaves starting loops to you. Default `true`.
   */
  autoplayMutedLoops?: boolean;
}

/** YouTube / Vimeo accept a `pause` command over `postMessage`. */
const EMBED_PAUSE: ReadonlyArray<[RegExp, string]> = [
  [
    /^https:\/\/www\.youtube(-nocookie)?\.com$/,
    JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }),
  ],
  [/^https:\/\/player\.vimeo\.com$/, JSON.stringify({ method: 'pause' })],
];

/**
 * How long a page that left the screen is kept quiet, in ms. Restarts were
 * measured up to 240 ms after the pause.
 */
const SETTLE_MS = 1000;

/** `root` itself included: a page may BE the `<video>` or the `<iframe>`. */
function within<T extends Element>(root: ParentNode, selector: string): T[] {
  const found = Array.from(root.querySelectorAll<T>(selector));
  if (root instanceof Element && root.matches(selector)) found.unshift(root as T);
  return found;
}

function mediaIn(root: ParentNode): HTMLMediaElement[] {
  return within<HTMLMediaElement>(root, 'video, audio');
}

function isAudible(media: HTMLMediaElement): boolean {
  // A MediaStream without an audio track, or a file with none, is silent too,
  // but only `muted` / `volume` are cheap and portable to read.
  return !media.muted && media.volume > 0;
}

/**
 * Ask YouTube / Vimeo players on `root` to pause. YouTube needs
 * `enablejsapi=1` on the embed URL; without it the message is ignored. The
 * target origin is always the frame's exact origin, never `'*'`.
 */
export function pauseEmbeds(root: ParentNode): void {
  for (const frame of within<HTMLIFrameElement>(root, 'iframe[src]')) {
    let origin: string;
    try {
      origin = new URL(frame.src).origin;
    } catch {
      continue;
    }
    const command = EMBED_PAUSE.find(([pattern]) => pattern.test(origin))?.[1];
    if (command !== undefined) frame.contentWindow?.postMessage(command, origin);
  }
}

export function attachMediaPolicy(book: PageFlip, options: MediaPolicyOptions = {}): () => void {
  const autoplayMutedLoops = options.autoplayMutedLoops ?? true;
  const reducedMotion =
    typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

  // The leaves on screen, as ELEMENTS. An index names another page once pages
  // are inserted or removed before it, and none at all once it is removed.
  const visibleLeaves = (): HTMLElement[] =>
    book
      .getVisiblePages()
      .map((i) => book.getPageElement(i))
      .filter((el): el is HTMLElement => el !== null);

  let shown = visibleLeaves();
  let turning = false;
  let turned = false;
  const pausedByTurn = new Set<HTMLMediaElement>();
  /** When the page of each player last left the screen. */
  const leftAt = new WeakMap<HTMLMediaElement, number>();

  // A decorative loop: no sound, and no controls for the reader to start it.
  const isDecorativeLoop = (media: HTMLMediaElement): boolean =>
    media.muted && media.loop && !media.controls;

  const startLoops = (leaves: readonly HTMLElement[]): void => {
    if (!autoplayMutedLoops || reducedMotion?.matches === true) return;
    for (const leaf of leaves) {
      for (const media of mediaIn(leaf)) {
        if (media.muted && media.loop && media.paused) {
          // Rejected when the platform refuses (Low Power Mode, a WebView that
          // requires a gesture). The poster stays up; nothing to recover.
          media.play().catch(() => {});
        }
      }
    }
  };

  const onChangeState = ({ data }: { data: { state: string } }): void => {
    if (data.state === 'user_fold' || data.state === 'flipping') {
      if (turning) return;
      turning = true;
      turned = false;
      for (const leaf of shown) {
        for (const media of mediaIn(leaf)) {
          if (!media.paused && isAudible(media)) {
            media.pause();
            pausedByTurn.add(media);
          }
        }
      }
      return;
    }
    if (data.state !== 'read') return;

    // `fold_corner` (a hover peel) is not a turn: pausing on every hover
    // would stop the video under the reader's mouse.
    if (turning && !turned) {
      for (const media of pausedByTurn) {
        // Resuming media the reader already started is allowed once the page
        // has had a user gesture; if the platform refuses, it stays paused.
        if (media.isConnected) media.play().catch(() => {});
      }
    }
    pausedByTurn.clear();
    turning = false;
  };

  const reconcile = (): void => {
    turned = true;
    const now = visibleLeaves();
    const left = shown.filter((leaf) => !now.includes(leaf));
    const arrived = now.filter((leaf) => !shown.includes(leaf));
    for (const leaf of left) {
      for (const media of mediaIn(leaf)) {
        leftAt.set(media, performance.now());
        if (!media.paused) media.pause();
      }
      pauseEmbeds(leaf);
    }
    shown = now;
    startLoops(arrived);
  };

  // Not calling `play()` is not enough to keep a loop still: a platform can
  // start it. Linux WebKit (Playwright 1.66) starts a `<video>` whose
  // `srcObject` is a MediaStream once it has a frame, with no `autoplay`
  // attribute and no script call; an author's `autoplay` does the same. So a
  // decorative loop that starts, whoever started it, is paused again unless
  // its page is current and motion is welcome. During a turn that means the
  // outgoing page: its loop keeps running. The incoming page may already show
  // under the fold, but its loop waits until the turn completes.
  //
  // Media with sound or controls is left alone. The reader or a host button
  // may have started it, and a `play` event does not say who did.
  const isOnScreen = (media: HTMLMediaElement): boolean =>
    shown.some((leaf) => leaf.contains(media));
  const stopStrayLoop = (media: HTMLMediaElement): void => {
    // `autoplayMutedLoops: false` leaves starting loops to the host.
    if (!autoplayMutedLoops || media.paused || !isDecorativeLoop(media)) return;
    if (!isOnScreen(media) || reducedMotion?.matches === true) media.pause();
  };
  // The exception: just after its page left, a start is the platform undoing
  // the pause. Linux WebKit does that to a stream whose audio was still coming
  // up, and the reader would hear a page that is gone.
  const stopRestart = (media: HTMLMediaElement): void => {
    const left = leftAt.get(media);
    if (left === undefined || performance.now() - left > SETTLE_MS) return;
    if (!media.paused && !isOnScreen(media)) media.pause();
  };
  const onPlay = (event: Event): void => {
    if (!(event.target instanceof HTMLMediaElement)) return;
    stopStrayLoop(event.target);
    stopRestart(event.target);
  };
  const block = book.getBlockElement();
  // `play` does not bubble; capture sees it on every leaf in the block.
  block.addEventListener('play', onPlay, true);
  // Loops that started before this policy was attached.
  mediaIn(block).forEach(stopStrayLoop);

  book.on('changeState', onChangeState);
  book.on('flip', reconcile);
  book.on('changeOrientation', reconcile);
  book.on('pagesChanged', reconcile);
  startLoops(shown);

  return () => {
    block.removeEventListener('play', onPlay, true);
    book.off('changeState', onChangeState);
    book.off('flip', reconcile);
    book.off('changeOrientation', reconcile);
    book.off('pagesChanged', reconcile);
    pausedByTurn.clear();
  };
}
