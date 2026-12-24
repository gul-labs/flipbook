/**
 * Host-owned media playback (`examples/media-pages`, port 4175).
 *
 * Proves the documented recipe (`examples/media-pages/media.ts`,
 * `docs/MEDIA-PAGES.md`) against the real engine in a real browser: sound
 * pauses when a turn starts and before the portrait copy is taken, an
 * abandoned turn resumes it, pages that leave the screen stop, muted loops
 * run on arrival, and the fold never holds a second player.
 */
import { expect, test, type Page } from '@playwright/test';

const URL = 'http://127.0.0.1:4175/';

interface Demo {
  book: {
    flipNext(): boolean;
    turnToPage(page: number): void;
    updateFromHtml(items: HTMLElement[]): void;
    getCurrentPageIndex(): number;
    getState(): string;
    on(event: string, cb: (e: { data: unknown }) => void): unknown;
    getBoundsRect(): { left: number; top: number; width: number; height: number };
    getBlockElement(): HTMLElement;
  };
  detach(): void;
  attach(): () => void;
  loop: HTMLVideoElement;
  clip: HTMLVideoElement;
  narration: HTMLAudioElement;
}

async function open(page: Page, query = ''): Promise<void> {
  // Narrow viewport: portrait, one leaf per spread, so turns use the fold copy.
  await page.setViewportSize({ width: 460, height: 820 });
  await page.goto(URL + query);
  await page.waitForFunction(() => 'mediaDemo' in window);
}

async function goTo(page: Page, index: number): Promise<void> {
  await page.evaluate((i) => {
    (window as unknown as { mediaDemo: Demo }).mediaDemo.book.turnToPage(i);
  }, index);
}

async function startClip(page: Page): Promise<void> {
  await goTo(page, 2);
  // A real click: the user gesture that allows sound.
  await page.click('#unlock');
  await page.waitForFunction(
    () => !(window as unknown as { mediaDemo: Demo }).mediaDemo.clip.paused,
  );
}

test('a turn pauses sound before the fold copy exists, and the fold holds no second player', async ({
  page,
}) => {
  await open(page);
  await startClip(page);

  const atFlipping = await page.evaluate(
    () =>
      new Promise<{ clipPaused: boolean; clones: number; frames: number; players: number }>(
        (resolve) => {
          const { book, clip } = (window as unknown as { mediaDemo: Demo }).mediaDemo;
          const block = book.getBlockElement();
          book.on('changeState', ({ data }) => {
            if ((data as { state: string }).state !== 'flipping') return;
            // Next microtask: the clone is taken right after this dispatch.
            queueMicrotask(() =>
              resolve({
                clipPaused: clip.paused,
                clones: block.querySelectorAll('[data-stf-clone]').length,
                frames: block.querySelectorAll('[data-stf-clone] canvas[data-stf-frame]').length,
                players: block.querySelectorAll('[data-stf-clone] video, [data-stf-clone] audio')
                  .length,
              }),
            );
          });
          book.flipNext();
        },
      ),
  );
  expect(atFlipping).toEqual({ clipPaused: true, clones: 1, frames: 1, players: 0 });

  await page.waitForFunction(
    () => (window as unknown as { mediaDemo: Demo }).mediaDemo.book.getState() === 'read',
  );
  const after = await page.evaluate(() => {
    const { book, clip } = (window as unknown as { mediaDemo: Demo }).mediaDemo;
    return { page: book.getCurrentPageIndex(), clipPaused: clip.paused };
  });
  expect(after).toEqual({ page: 3, clipPaused: true });
});

test('an abandoned drag resumes the sound it paused', async ({ page }) => {
  await open(page, '?flippingTime=300');
  await startClip(page);

  const box = await page.evaluate(() =>
    (window as unknown as { mediaDemo: Demo }).mediaDemo.book.getBoundsRect(),
  );
  const y = box.top + box.height - 12;
  const x0 = box.left + box.width - 6;
  await page.mouse.move(x0, y);
  await page.mouse.down();
  await page.mouse.move(x0 - 30, y, { steps: 4 });
  await page.mouse.move(x0 - 60, y, { steps: 4 });
  expect(
    await page.evaluate(() => (window as unknown as { mediaDemo: Demo }).mediaDemo.clip.paused),
  ).toBe(true);
  await page.mouse.move(x0 - 20, y, { steps: 4 });
  await page.mouse.up();

  await page.waitForFunction(
    () => (window as unknown as { mediaDemo: Demo }).mediaDemo.book.getState() === 'read',
  );
  await page.waitForFunction(
    () => !(window as unknown as { mediaDemo: Demo }).mediaDemo.clip.paused,
  );
  expect(
    await page.evaluate(() =>
      (window as unknown as { mediaDemo: Demo }).mediaDemo.book.getCurrentPageIndex(),
    ),
  ).toBe(2);
});

test('a muted loop starts on arrival, runs through the turn, and stops when its page leaves', async ({
  page,
}) => {
  await open(page);
  await goTo(page, 1);
  await page.waitForFunction(
    () => !(window as unknown as { mediaDemo: Demo }).mediaDemo.loop.paused,
  );

  const midTurn = await page.evaluate(
    () =>
      new Promise<{ loopPaused: boolean; frames: number }>((resolve) => {
        const { book, loop } = (window as unknown as { mediaDemo: Demo }).mediaDemo;
        book.on('changeState', ({ data }) => {
          if ((data as { state: string }).state !== 'flipping') return;
          queueMicrotask(() =>
            resolve({
              loopPaused: loop.paused,
              frames: book.getBlockElement().querySelectorAll('canvas[data-stf-frame]').length,
            }),
          );
        });
        book.flipNext();
      }),
  );
  expect(midTurn).toEqual({ loopPaused: false, frames: 1 });

  await page.waitForFunction(() => {
    const { book, loop } = (window as unknown as { mediaDemo: Demo }).mediaDemo;
    return book.getState() === 'read' && loop.paused;
  });
});

/**
 * Start the loop the way a platform does: not through the policy. Resolves only
 * once `play` fired, so a browser that refused the start fails the test instead
 * of looking like a loop that was stopped.
 */
async function startLoopUnasked(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { loop } = (window as unknown as { mediaDemo: Demo }).mediaDemo;
    const started = new Promise((resolve) => {
      loop.addEventListener('play', resolve, { once: true });
    });
    // Rejects with AbortError when the policy pauses it again.
    loop.play().catch(() => {});
    await started;
  });
}

const loopPaused = (page: Page): Promise<boolean> =>
  page.evaluate(() => (window as unknown as { mediaDemo: Demo }).mediaDemo.loop.paused);

test('reduced motion: the loop does not start on its own', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await goTo(page, 1);
  // Linux WebKit starts a MediaStream video by itself the moment it has a
  // frame (`canplay`), so the check only means something after that.
  await page.waitForFunction(
    () => (window as unknown as { mediaDemo: Demo }).mediaDemo.loop.readyState >= 3,
  );
  await page.waitForTimeout(300);
  expect(await loopPaused(page)).toBe(true);

  // Same start, forced, so every browser exercises it and not only the one
  // that does it by itself.
  await startLoopUnasked(page);
  await expect.poll(() => loopPaused(page)).toBe(true);
});

test('a loop started by anything but the policy is stopped while its page is hidden', async ({
  page,
}) => {
  await open(page);
  expect(
    await page.evaluate(() =>
      (window as unknown as { mediaDemo: Demo }).mediaDemo.book.getCurrentPageIndex(),
    ),
  ).toBe(0);
  await startLoopUnasked(page);
  await expect.poll(() => loopPaused(page)).toBe(true);

  // On arrival the policy starts it itself, and that start stands.
  await goTo(page, 1);
  await expect.poll(() => loopPaused(page)).toBe(false);
});

test('attaching the policy stops a loop that was already running on a hidden page', async ({
  page,
}) => {
  await open(page);
  // One step: once detached, WebKit may start the loop before a second call.
  await page.evaluate(async () => {
    const { loop, detach } = (window as unknown as { mediaDemo: Demo }).mediaDemo;
    detach();
    if (loop.paused) await loop.play();
  });
  expect(await loopPaused(page)).toBe(false);
  await page.evaluate(() => {
    (window as unknown as { mediaDemo: Demo }).mediaDemo.attach();
  });
  expect(await loopPaused(page)).toBe(true);
});

test('a page that IS the video gets the same loop rules', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { book, loop, detach, attach } = (window as unknown as { mediaDemo: Demo }).mediaDemo;
    detach();
    const video = document.createElement('video');
    video.className = 'page';
    video.id = 'video-page';
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.srcObject = loop.srcObject;
    const pages = [...book.getBlockElement().querySelectorAll<HTMLElement>('.page')];
    book.updateFromHtml(pages.map((el, i) => (i === 1 ? video : el)));
    if (video.paused) await video.play();
    attach();
  });
  const paused = (): Promise<boolean> =>
    page.evaluate(() => document.querySelector<HTMLVideoElement>('#video-page')?.paused ?? false);
  expect(await paused()).toBe(true);
  await goTo(page, 1);
  await expect.poll(paused).toBe(false);
  await goTo(page, 0);
  await expect.poll(paused).toBe(true);
});

test('a page inserted before the current one: playback follows the pages, not their numbers', async ({
  page,
}) => {
  await open(page);
  await startClip(page);

  // The book stays on index 2, which now shows the leaf that was at 1.
  await page.evaluate(() => {
    const { book } = (window as unknown as { mediaDemo: Demo }).mediaDemo;
    const added = document.createElement('div');
    added.className = 'page';
    book.updateFromHtml([added, ...document.querySelectorAll<HTMLElement>('.page')]);
  });

  // Polled from here, not once per animation frame in the page: on a busy
  // runner WebKit can go long without one. A failure names both players.
  const paused = (): Promise<{ clip: boolean; loop: boolean }> =>
    page.evaluate(() => {
      const { clip, loop } = (window as unknown as { mediaDemo: Demo }).mediaDemo;
      return { clip: clip.paused, loop: loop.paused };
    });
  await expect.poll(paused, { timeout: 10_000 }).toEqual({ clip: true, loop: false });
});

test("a clip the platform restarts as its page leaves stays quiet; a later start is the host's", async ({
  page,
}) => {
  await open(page);
  await startClip(page);

  // Linux WebKit starts a stream again, unasked, up to 240 ms after `pause()`
  // when its audio was still coming up. Done by hand here, for every browser.
  const played = await page.evaluate(async () => {
    const { book, clip } = (window as unknown as { mediaDemo: Demo }).mediaDemo;
    const next = (type: string): Promise<unknown> =>
      new Promise((resolve) => clip.addEventListener(type, resolve, { once: true }));
    const stopped = next('pause');
    book.turnToPage(0);
    await stopped;
    const restarted = next('play');
    clip.play().catch(() => {});
    await restarted;
    await new Promise((resolve) => setTimeout(resolve, 100));
    return !clip.paused;
  });
  expect(played).toBe(false);

  await page.waitForTimeout(1000);
  const playedLater = await page.evaluate(async () => {
    const { clip } = (window as unknown as { mediaDemo: Demo }).mediaDemo;
    await clip.play();
    await new Promise((resolve) => setTimeout(resolve, 100));
    return !clip.paused;
  });
  expect(playedLater).toBe(true);
});

test('the current page is taken out of the book: its sound stops', async ({ page }) => {
  await open(page);
  await startClip(page);

  const paused = await page.evaluate(() => {
    const { book, clip } = (window as unknown as { mediaDemo: Demo }).mediaDemo;
    const pages = [...document.querySelectorAll<HTMLElement>('.page')];
    book.updateFromHtml(pages.filter((leaf) => !leaf.contains(clip)));
    return clip.paused;
  });
  expect(paused).toBe(true);
});
