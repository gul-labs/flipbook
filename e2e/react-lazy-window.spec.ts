/**
 * `lazyRadius` with component pages, in a real browser (FB-D8 of
 * `docs/TODO.md`). A page component is another element than its placeholder, so
 * moving the window means loading pages, and a load ends whatever the reader is
 * doing. jsdom cannot show the parts that need layout, a real pointer or a real
 * focus.
 */
import { expect, test } from './react-lab';

const lazy = { props: { lazyRadius: 1, flippingTime: 400 } };

test('a second turn made during the first is not lost', async ({ lab }) => {
  await lab.open({ ...lazy, count: 8 });
  await lab.flipNext();
  await lab.play(100);
  await lab.flipNext();
  await lab.play(100);
  expect(await lab.state()).toBe('flipping');
  await lab.rest();
  expect(await lab.at()).toBe(2);
  expect(await lab.held()).toBe('-123----');
});

test('a press held as the turn before it lands is still a click', async ({ lab }) => {
  await lab.open({ ...lazy, count: 8 });
  await lab.flipNext();
  await lab.play(100);
  await lab.move(0.9, 0.5);
  await lab.page.mouse.down();
  await lab.play(500);
  expect(await lab.at()).toBe(1);
  await lab.page.mouse.up();
  await lab.rest();
  expect(await lab.at()).toBe(2);
  expect(await lab.held()).toBe('-123----');
});

test('a drag begun with that press turns the page', async ({ lab }) => {
  await lab.open({ ...lazy, count: 8 });
  await lab.flipNext();
  await lab.play(100);
  await lab.move(0.9, 0.9);
  await lab.page.mouse.down();
  await lab.play(500);
  expect(await lab.at()).toBe(1);
  await lab.move(0.6, 0.85);
  await lab.play(400);
  expect(await lab.state()).toBe('user_fold');
  // Longer than a press may hold the window back: the drag itself does.
  await lab.play(1200);
  await lab.move(-0.6, 0.85);
  expect(await lab.state()).toBe('user_fold');
  await lab.page.mouse.up();
  await lab.rest();
  expect(await lab.at()).toBe(2);
  expect(await lab.held()).toBe('-123----');
});

test('a mouse that peels the corner as the turn lands leaves no page blank', async ({ lab }) => {
  await lab.open({ ...lazy, count: 8 });
  for (const [index, held] of ['012-----', '-123----', '--234---'].entries()) {
    // The turn lands, and the mouse moves before React has rendered that.
    await lab.page.evaluate(
      (corner) => {
        const engine = window.lab.book().pageFlip()!;
        let done = false;
        engine.on('changeState', ({ data }) => {
          if (data.state !== 'read' || done) return;
          done = true;
          queueMicrotask(() => {
            engine.getBlockElement().dispatchEvent(
              new PointerEvent('pointermove', {
                bubbles: true,
                pointerId: 1,
                pointerType: 'mouse',
                isPrimary: true,
                clientX: corner.x,
                clientY: corner.y,
              }),
            );
            document.body.dataset['peeled'] = engine.getState();
          });
        });
      },
      await lab.point(0.97, 0.97),
    );
    await lab.flipNext();
    await lab.play(1000);
    await expect(lab.page.locator('body')).toHaveAttribute('data-peeled', 'fold_corner');
    expect(await lab.at()).toBe(index + 1);
    expect(await lab.held()).toBe(held);
    await lab.page.evaluate(() => delete document.body.dataset['peeled']);
  }
});

test('clicking through with the mouse on a corner always ends on a real page', async ({ lab }) => {
  // The same with a real mouse. Pages this slow to render leave it time to move
  // between the landing and the moment React gets to the book.
  await lab.open({ ...lazy, count: 8, cost: 40 });
  const corner = await Promise.all([0.95, 0.96, 0.97].map((x) => lab.point(x, 0.97)));
  const fidget = async () => {
    for (const { x, y } of [...corner, ...corner]) await lab.page.mouse.move(x, y);
  };
  await fidget();
  await lab.play(200);
  for (const [index, held] of ['012-----', '-123----', '--234---', '---345--'].entries()) {
    await lab.page.mouse.down();
    await lab.page.mouse.up();
    await lab.play(340);
    expect(await lab.at()).toBe(index);
    await Promise.all([lab.page.clock.runFor(100), fidget()]);
    await lab.play(400);
    expect(await lab.at()).toBe(index + 1);
    await expect.poll(() => lab.held()).toBe(held);
    // And the corner is still there to be clicked.
    await fidget();
    expect(await lab.state()).toBe('fold_corner');
    await lab.play(200);
  }
});

test('a page waiting for the turn to end stays hidden, whatever it renders', async ({ lab }) => {
  await lab.open({ ...lazy, count: 7, strict: true, props: { lazyRadius: 2, flippingTime: 400 } });
  await lab.flipNext();
  await lab.play(100);
  await lab.flipNext();
  // Page 3 is mounted, and the engine still holds its placeholder.
  await expect(lab.page.locator('[data-n="3"]')).toHaveCount(1);
  for (let frame = 0; frame < 12; frame += 1) {
    await lab.page.evaluate((k) => {
      window.lab.restyle(3, {
        className: `own-${String(k)}`,
        style: { position: 'relative', display: k % 2 === 0 ? 'flex' : 'grid' },
      });
    }, frame);
    await expect(lab.page.locator('[data-n="3"]')).toHaveClass(new RegExp(`own-${String(frame)}`));
    await lab.play(20);
    const seen = await lab.page.evaluate(() => {
      const page = document.querySelector<HTMLElement>('[data-n="3"]')!;
      const button = page.querySelector('button')!;
      button.focus();
      return {
        boxes: page.getClientRects().length,
        focusable: document.activeElement === button,
        inert: page.inert,
      };
    });
    expect(await lab.state()).toBe('flipping');
    expect(seen).toEqual({ boxes: 0, focusable: false, inert: true });
  }
  await lab.rest();
  expect(await lab.held()).toBe('01234--');
  await lab.page.evaluate(() => window.lab.book().turnToPage(3));
  await lab.play(100);
  await expect(lab.page.locator('[data-n="3"]')).toBeVisible();
  await expect(lab.page.locator('[data-n="3"]')).toHaveClass(/own-11/);
});

test('page keys that look like a placeholder key keep one element per page', async ({ lab }) => {
  // Page 0 is the placeholder: with its key, it could pass for page 1.
  const props = { initialPage: 1 };
  const keys = ['chapter', 'chapter/lazy'];
  await lab.open({ count: 2, keys, props: { ...props, lazyRadius: 0 } });
  const leaves = lab.page.locator('.stf__block > .stf__item');
  await expect(leaves).toHaveCount(2);
  for (const [lazyRadius, held] of [
    [5, '01'],
    [0, '-1'],
    [5, '01'],
    [0, '-1'],
  ] as const) {
    await lab.page.evaluate((next) => window.lab.update({ props: next }), { ...props, lazyRadius });
    await expect.poll(() => lab.held()).toBe(held);
    await expect(leaves).toHaveCount(2);
  }
});

for (const where of ['iframe', 'shadow root'] as const) {
  test.describe(`rendered into ${where}`, () => {
    const config = { ...lazy, count: 6, where };
    /** Playwright looks through a shadow root by itself, but not into a frame. */
    const scope = (page: import('@playwright/test').Page) =>
      where === 'iframe' ? page.frameLocator('iframe') : page.locator('#root');

    test('the window goes on following after a click', async ({ lab }) => {
      await lab.open(config);
      await scope(lab.page).getByRole('button', { name: 'go 0' }).click();
      await lab.play(100);
      for (const [index, held] of ['012---', '-123--'].entries()) {
        await lab.flipNext();
        await lab.rest();
        expect(await lab.at()).toBe(index + 1);
        // Well inside the second after which a press is given up on.
        expect(await lab.held()).toBe(held);
      }
    });

    test('the focus stays in the book when its page turns away', async ({ lab }) => {
      // In real time: the browser takes the focus off a hidden page by itself,
      // at the end of the frame that hides it, and React comes after that.
      await lab.open(config, 'real');
      await scope(lab.page).getByRole('button', { name: 'go 0' }).focus();
      await lab.flipNext();
      await expect.poll(() => lab.held()).toBe('012---');
      expect(
        await lab.page.evaluate(
          () => window.lab.tree().activeElement === window.lab.container().firstElementChild,
        ),
      ).toBe(true);
    });
  });
}

// The iframe has its own `HTMLElement`, which the control is an instance of.
test('in an iframe, the arrow keys turn the page from its controls', async ({ lab }) => {
  await lab.open({ ...lazy, count: 6, where: 'iframe' });
  await lab.page.frameLocator('iframe').getByRole('button', { name: /next/i }).press('ArrowRight');
  await lab.rest();
  expect(await lab.at()).toBe(1);
});

test('a press that jumps to a far page shows it at once', async ({ lab }) => {
  await lab.open({ ...lazy, count: 10 });
  await lab.page.evaluate(() => {
    const { container, book } = window.lab;
    const jump = () => void book().turnToPage(8);
    container().querySelector('[data-n="0"]')!.addEventListener('pointerdown', jump);
  });
  const { x, y } = await lab.point(0.5, 0.5);
  await lab.page.mouse.move(x, y);
  await lab.page.mouse.down();
  await lab.play(100);
  // Still pressed.
  expect(await lab.at()).toBe(8);
  expect(await lab.held()).toBe('-------789');
  await lab.page.mouse.up();
});

test('a book with a repeated page key comes to rest', async ({ lab }) => {
  await lab.open({ count: 6, keys: ['a', 'b', 'c', 'd', 'a', 'e'], props: lazy.props }, 'real');
  await expect.poll(() => lab.held()).toBe('01----');
  const mutations = () =>
    lab.page.evaluate(async () => {
      let count = 0;
      const observer = new MutationObserver((records) => (count += records.length));
      observer.observe(window.lab.container(), {
        subtree: true,
        childList: true,
        attributes: true,
      });
      for (let frame = 0; frame < 20; frame += 1) await new Promise(requestAnimationFrame);
      observer.disconnect();
      return count;
    });
  await expect.poll(mutations).toBe(0);
});

test('an observer that shows hidden pages does not hang the tab', async ({ lab }) => {
  await lab.open({ ...lazy, count: 8 });
  await lab.page.evaluate(() => {
    const undone = Object.assign(window, { undone: 0 });
    new MutationObserver((records) => {
      for (const { target } of records) {
        const page = target as HTMLElement;
        if (!page.dataset['n'] || page.style.display !== 'none') continue;
        undone.undone += 1;
        // Instead of a tab that has to be killed.
        if (undone.undone < 20_000) page.style.display = 'block';
      }
    }).observe(window.lab.container(), { subtree: true, attributeFilter: ['style'] });
  });
  await lab.flipNext();
  await lab.play(100);
  await lab.flipNext();
  await lab.play(100);
  await expect(lab.page.locator('[data-n="2"]')).toBeAttached();
  await expect(lab.page.locator('[data-n="2"]')).not.toBeVisible();
  await lab.rest();
  expect(await lab.at()).toBe(2);
  expect(await lab.held()).toBe('-123----');
  expect(
    await lab.page.evaluate(() => (window as unknown as { undone: number }).undone),
  ).toBeLessThan(3000); // Two pages wait, and the book gives up on each after 1,000.
});

test('turning on steadily never leaves the reader on a blank page', async ({ lab }) => {
  await lab.open({ ...lazy, count: 16 }, 'real');
  await lab.page.evaluate(() => {
    const counts = { run: 0, longest: 0, turns: 0 };
    Object.assign(window, { counts });
    const look = (): void => {
      const engine = window.lab.book().pageFlip()!;
      const blank = engine
        .getVisiblePages()
        .some((page) => engine.getPageElement(page)!.textContent === '');
      counts.run = blank ? counts.run + 1 : 0;
      counts.longest = Math.max(counts.longest, counts.run);
      requestAnimationFrame(look);
    };
    window.lab.changes.length = 0;
    requestAnimationFrame(look);
  });
  for (let turn = 0; turn < 9; turn += 1) {
    await lab.flipNext();
    await lab.page.waitForTimeout(150);
  }
  await lab.page.waitForTimeout(700);
  const [longest, turns] = await lab.page.evaluate(() => [
    (window as unknown as { counts: { longest: number } }).counts.longest,
    window.lab.changes.length,
  ]);
  // One frame in which React has yet to render. A loaded machine takes a few;
  // the pages used to be blank for the rest of the run, some 60 frames.
  expect(longest).toBeLessThanOrEqual(5);
  // 5 in 3.2.3.
  expect(turns).toBeGreaterThanOrEqual(6);
});
