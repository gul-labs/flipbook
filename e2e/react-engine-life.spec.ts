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

for (const where of ['page', 'iframe', 'shadow root'] as const) {
  test(`a consumer that focuses something else on a turn keeps it there (${where})`, async ({
    lab,
  }) => {
    await lab.open({ count: 6, where, props: { flippingTime: 200 } }, 'real');
    await lab.page.evaluate(() => {
      const { lab: book } = window;
      const outside = document.createElement('button');
      outside.id = 'outside';
      document.body.prepend(outside);
      const control = book.container().querySelector<HTMLElement>('[data-n="0"] button')!;
      control.focus();
      book.onTurn = () => {
        control.remove();
        outside.focus();
      };
      book.book().flipNext();
    });
    await expect.poll(() => lab.at()).toBe(1);
    await expect.poll(() => lab.state()).toBe('read');
    await lab.page.waitForTimeout(100);
    await expect(lab.page.locator('#outside')).toBeFocused();
  });
}

for (const { what, turn, onTurn, onBlur, changes, at, focus } of [
  {
    what: 'turning on from `blur`',
    turn: 'turnToPage',
    onTurn: null,
    onBlur: 3,
    changes: [1, 3],
    at: 3,
    focus: '#root > *',
  },
  {
    what: 'turning back from `onPageChange`',
    turn: 'flipNext',
    onTurn: 0,
    onBlur: null,
    changes: [1, 0],
    at: 0,
    focus: '[data-n="0"] button',
  },
  {
    what: 'turning back from `blur`',
    turn: 'flipNext',
    onTurn: null,
    onBlur: 0,
    changes: [1, 0],
    at: 0,
    focus: '#root > *',
  },
] as const) {
  test(`${what} is not undone by a render inside \`onPageChange\``, async ({ lab }) => {
    const props = { flippingTime: 200 };
    await lab.open({ count: 6, controlledFrom: 0, renderAtOnce: true, props }, 'real');
    const control = lab.page.getByRole('button', { name: 'go 0' });
    await control.focus();
    await control.evaluate(
      (button, plan) => {
        const { lab: book } = window;
        let blurs = 0;
        button.addEventListener('blur', () => {
          blurs += 1;
          button.dataset['blurs'] = String(blurs);
          if (plan.onBlur !== null && blurs === 1) book.book().turnToPage(plan.onBlur);
        });
        const { onTurn } = plan;
        if (onTurn !== null) book.onTurn = (page) => page === 1 && book.book().turnToPage(onTurn);
        book.changes.length = 0;
        if (plan.turn === 'flipNext') book.book().flipNext();
        else book.book().turnToPage(1);
      },
      { turn, onTurn, onBlur },
    );
    await expect.poll(() => lab.page.evaluate(() => window.lab.changes)).toEqual(changes);
    await lab.page.waitForTimeout(300);
    expect(await lab.at()).toBe(at);
    await expect(lab.page.locator(focus)).toBeFocused();
    const blurs = await lab.page.evaluate(
      () => document.querySelector<HTMLElement>('[data-blurs]')?.dataset['blurs'] ?? null,
    );
    expect(blurs).toBe(onBlur === null ? null : '1');
  });
}

// From inside a shadow root, its host gets the focus without an event to tell.
test('a consumer that focuses the shadow host around the book keeps it there', async ({ lab }) => {
  const props = { flippingTime: 200 };
  await lab.open({ count: 6, where: 'shadow root', props }, 'real');
  await lab.page.evaluate(() => {
    const { lab: book } = window;
    const host = document.getElementById('root')!;
    host.tabIndex = -1;
    book.container().querySelector<HTMLElement>('[data-n="0"] button')!.focus();
    book.onTurn = () => host.focus();
    book.book().flipNext();
  });
  await expect.poll(() => lab.at()).toBe(1);
  await expect.poll(() => lab.state()).toBe('read');
  await lab.page.waitForTimeout(100);
  const inside = () => (window.lab.tree() as ShadowRoot).activeElement === null;
  expect(await lab.page.evaluate(inside)).toBe(true);
  expect(await lab.page.evaluate(() => document.activeElement?.id)).toBe('root');
});

test('a control that turns the book as it gets the focus and as it loses it', async ({ lab }) => {
  await lab.open({ count: 6, props: { flippingTime: 200 } }, 'real');
  await lab.page.getByRole('button', { name: 'go 0' }).evaluate((button) => {
    const { lab: book } = window;
    button.addEventListener('focus', () => {
      if (book.changes.length < 12) book.book().turnToPage(1);
    });
    button.addEventListener('blur', () => void book.book().turnToPage(0));
    button.focus();
  });
  await lab.page.waitForTimeout(500);
  expect(await lab.page.evaluate(() => window.lab.changes)).toEqual([1, 0]);
  await expect(lab.page.locator('#root > *')).toBeFocused();
});

for (const turn of ['turnToPage', 'flipNext'] as const) {
  for (const flippingTime of [0, 200]) {
    test(`the focus moves with the render that follows ${turn}() (${String(flippingTime)} ms)`, async ({
      lab,
    }) => {
      await lab.open({ count: 6, controlledFrom: 0, props: { flippingTime } }, 'real');
      await lab.page.getByRole('button', { name: 'go 0' }).focus();
      await lab.page.evaluate((name) => {
        const book = window.lab.book();
        if (name === 'flipNext') book.flipNext();
        else book.turnToPage(1);
      }, turn);
      await expect.poll(() => lab.at()).toBe(1);
      await expect(lab.page.locator('#root > *')).toBeFocused();
      await lab.page.waitForTimeout(100);
      await expect(lab.page.locator('#root > *')).toBeFocused();
      expect(await lab.page.evaluate(() => window.lab.changes)).toEqual([1]);
      // The browser may be first, for no reason of ours. The book is not early.
      const early = await lab.page.evaluate(() =>
        window.lab.blurs.filter(({ at, toBook }) => toBook && at !== 1),
      );
      expect(early).toEqual([]);
    });
  }
}

// Not with `flippingTime: 0`: the engine shows that page with its next frame, and
// no browser focuses what is `visibility: hidden`. As in 3.2.3.
for (const editor of ['autoFocus', 'useLayoutEffect', 'useEffect'] as const) {
  test(`an editor on the page turned to takes the focus by ${editor}`, async ({ lab }) => {
    await lab.open({ count: 6, controlledFrom: 0, editor, props: { flippingTime: 200 } }, 'real');
    await lab.page.getByRole('button', { name: 'go 0' }).focus();
    await lab.page.evaluate(() => void window.lab.book().flipNext());
    await expect.poll(() => lab.at()).toBe(1);
    await expect(lab.page.getByLabel('editor')).toBeFocused();
    await lab.page.waitForTimeout(100);
    await expect(lab.page.getByLabel('editor')).toBeFocused();
    expect(await lab.page.evaluate(() => window.lab.changes)).toEqual([1]);
  });
}
