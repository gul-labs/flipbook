/**
 * What the React binding does as an engine opens, is rebuilt and is reloaded
 * (FB-D10 and FB-D12 of `docs/TODO.md`), in a real browser.
 */
import { expect, test } from './react-lab';

test('a new size given together with `hardCovers` wins', async ({ lab }) => {
  const props = { autoSize: false, sizing: 'responsive' } as const;
  await lab.open({ count: 4, props: { ...props, style: { width: 220 } } });
  const box = () =>
    lab.page.evaluate(() => {
      const host = window.lab.container().firstElementChild!;
      return {
        host: host.getBoundingClientRect().width,
        block: window.lab.book().pageFlip()?.getBlockElement().getBoundingClientRect().width,
      };
    });
  expect(await box()).toEqual({ host: 220, block: 220 });
  await lab.page.evaluate(
    (own) => window.lab.update({ props: { ...own, hardCovers: true, style: { width: 300 } } }),
    props,
  );
  await expect
    .poll(() => lab.page.evaluate(() => window.lab.book().pageFlip()?.getSettings().hardCovers))
    .toBe(true);
  await expect.poll(box).toEqual({ host: 300, block: 300 });
});

test('an instant turn from the opening `onPageChange` is refused, once', async ({ lab }) => {
  await lab.open({
    count: 6,
    controlledFrom: 3,
    turnOnOpening: true,
    props: { flippingTime: 0 },
  });
  await lab.rest();
  const { changes, rejected, openingTurn } = await lab.page.evaluate(() => ({
    changes: window.lab.changes,
    rejected: window.lab.rejected,
    openingTurn: window.lab.openingTurn,
  }));
  expect({ changes, openingTurn, at: await lab.at() }).toEqual({
    changes: [3],
    openingTurn: false,
    at: 3,
  });
  expect(rejected).toEqual([
    { reason: 'superseded', direction: null, targetPage: null, landedOn: 3 },
  ]);
});

test('an animated turn from there runs', async ({ lab }) => {
  await lab.open({
    count: 6,
    controlledFrom: 3,
    turnOnOpening: true,
    props: { flippingTime: 300 },
  });
  await lab.rest();
  expect(
    await lab.page.evaluate(() => ({
      changes: window.lab.changes,
      rejected: window.lab.rejected,
      openingTurn: window.lab.openingTurn,
    })),
  ).toEqual({ changes: [3, 4], rejected: [], openingTurn: true });
  expect(await lab.at()).toBe(4);
});

for (const given of ['other elements', "the engine's own elements"] as const) {
  for (const strict of [false, true]) {
    test(`loadFromHTML() with ${given} leaves React its lazy pages (StrictMode: ${String(strict)})`, async ({
      lab,
    }) => {
      const props = { lazyRadius: 1, flippingTime: 400 };
      await lab.open({ count: 6, strict, props });
      await lab.page.evaluate((own) => {
        const engine = window.lab.book().pageFlip()!;
        engine.loadFromHTML(
          own
            ? Array.from({ length: engine.getPageCount() }, (_, i) => engine.getPageElement(i)!)
            : Array.from({ length: 3 }, () => document.createElement('section')),
        );
      }, given !== 'other elements');
      await lab.play(100);

      await lab.page.evaluate(() => window.lab.update({ count: 8 }));
      await expect.poll(() => lab.held()).toBe('01------');
      await lab.flipNext();
      await lab.rest();
      expect(await lab.held()).toBe('012-----');
      await expect(lab.page.locator('.stf__block > .stf__item')).toHaveCount(8);
      await expect(lab.page.getByRole('heading', { name: 'page 1' })).toBeVisible();

      await lab.page.evaluate(() => window.lab.unmount());
      await expect(lab.page.locator('#root')).toBeEmpty();
    });
  }
}

for (const { layout, width } of [
  { layout: 'portrait', width: 340 },
  { layout: 'landscape', width: 900 },
]) {
  for (const turn of ['flipNext', 'flipPrev'] as const) {
    for (const flippingTime of [0, 200]) {
      test(`${turn}() keeps the focus in the book (${layout}, ${String(flippingTime)} ms)`, async ({
        lab,
      }) => {
        // In real time: see the same test in `react-lazy-window.spec.ts`.
        const props = { flippingTime, initialPage: 2 };
        await lab.open({ count: 8, props }, 'real', width);
        await expect.poll(() => lab.at()).toBe(2);
        await lab.page.getByRole('button', { name: 'go 2' }).focus();
        await lab.page.evaluate((name) => window.lab.book()[name](), turn);
        await expect.poll(() => lab.at()).not.toBe(2);
        await expect(lab.page.locator('[data-n="2"]')).toHaveAttribute('inert');
        await expect(lab.page.locator('#root > *')).toBeFocused();
      });
    }
  }
}

test('a turn made by the control that loses the focus wins', async ({ lab }) => {
  await lab.open({ count: 6, controlledFrom: 0, props: { flippingTime: 200 } }, 'real');
  const control = lab.page.getByRole('button', { name: 'go 0' });
  await control.focus();
  await control.evaluate((button) => {
    const turn = () => void window.lab.book().turnToPage(3);
    button.addEventListener('blur', turn, { once: true });
    window.lab.changes.length = 0;
    window.lab.book().flipNext();
  });
  await expect.poll(() => lab.at()).toBe(3);
  await expect(lab.page.locator('[data-n="0"]')).toHaveAttribute('inert');
  expect(await lab.page.evaluate(() => window.lab.changes)).toEqual([1, 3]);
  await expect(lab.page.locator('#root > *')).toBeFocused();
});
