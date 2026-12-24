/**
 * Drive the React fixture (`examples/react-fixture`, port 4176).
 *
 * Time stands still in the page unless a test moves it: `play()` runs animation
 * frames and timers, so a turn is caught at the same point on a slow runner as
 * on a fast one. React does not wait for that clock. Its work runs between two
 * steps, as it does between two frames.
 */
import { expect, test as base, type Page } from '@playwright/test';

import type { BookConfig, Lab } from '../examples/react-fixture/src/main';

const URL = 'http://127.0.0.1:4176/';

export class ReactLab {
  readonly errors: string[] = [];

  constructor(readonly page: Page) {
    page.on('pageerror', (error) => this.errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') this.errors.push(message.text());
    });
  }

  /** @param clock `real` leaves time alone, for a test of the real thing. */
  async open(
    config: BookConfig,
    clock: 'stopped' | 'real' = 'stopped',
    width = 340,
  ): Promise<void> {
    const { page } = this;
    await page.setViewportSize({ width, height: 440 });
    await page.goto(URL);
    await page.waitForFunction(() => 'lab' in window);
    if (clock === 'stopped') {
      await page.clock.install({ time: 0 });
      await page.clock.pauseAt(3_600_000);
    }
    await page.evaluate((own) => window.lab.mount(own), config);
    await expect.poll(() => this.held()).toHaveLength(config.count);
    if (clock === 'stopped') await this.play(40);
  }

  /** Let `ms` pass, a frame at a time. */
  async play(ms: number): Promise<void> {
    for (let passed = 0; passed < ms; passed += 20) await this.page.clock.runFor(20);
  }

  /** Play until the book is at rest and React has nothing left to do for it. */
  async rest(): Promise<void> {
    await expect
      .poll(async () => {
        await this.play(200);
        return this.state();
      })
      .toBe('read');
    await this.play(100);
  }

  state(): Promise<string> {
    return this.page.evaluate(() => window.lab.book().pageFlip()?.getState() ?? 'none');
  }

  at(): Promise<number> {
    return this.page.evaluate(() => window.lab.book().pageFlip()?.getCurrentPageIndex() ?? -1);
  }

  held(): Promise<string> {
    return this.page.evaluate(() => window.lab.held());
  }

  flipNext(): Promise<boolean> {
    return this.page.evaluate(() => window.lab.book().flipNext());
  }

  /** A point on the page being read, as fractions of its width and height. */
  point(x: number, y: number): Promise<{ x: number; y: number }> {
    return this.page.evaluate(
      ([fx, fy]) => {
        const engine = window.lab.book().pageFlip()!;
        const block = engine.getBlockElement().getBoundingClientRect();
        const bounds = engine.getBoundsRect();
        const left = bounds.left + bounds.width - bounds.pageWidth;
        return {
          x: block.left + left + bounds.pageWidth * fx,
          y: block.top + bounds.top + bounds.height * fy,
        };
      },
      [x, y] as const,
    );
  }

  async move(x: number, y: number): Promise<void> {
    const to = await this.point(x, y);
    await this.page.mouse.move(to.x, to.y);
  }
}

/** A lab whose page must not have reported any error by the end of the test. */
export const test = base.extend<{ lab: ReactLab }>({
  lab: async ({ page }, provide) => {
    const lab = new ReactLab(page);
    await provide(lab);
    expect(lab.errors).toEqual([]);
  },
});

export { expect };
export type { Lab };
