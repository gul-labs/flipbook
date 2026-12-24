/**
 * The FB-D defects of docs/TODO.md that only a real browser can answer: focus
 * order, state that survives a move, real scrolling, stylesheets that apply, and
 * controls in another document.
 */
import { expect, test, type Page } from '@playwright/test';
import type { PageFlip } from '@gullabs/flipbook-core';

import { BOOK_ORIGIN, mountBook } from './custom-book';

type Fixture = { flipbook: PageFlip };

const order = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    Array.from(
      document.querySelectorAll('.stf__block > .stf__item:not([data-stf-clone])'),
      (leaf) => leaf.id,
    ),
  );

test('FB-D5: Tab goes through the pages in page order after an insert', async ({ page }) => {
  const field = (name: string) => `<input id="in-${name}">`;
  await mountBook(page, { pages: [field('a'), field('b'), field('c')], hostWidth: 600 });
  await page.evaluate((html) => {
    const added = document.createElement('div');
    added.id = 'new';
    added.innerHTML = html;
    const leaves = ['p0', 'p1', 'p2'].map((id) => document.getElementById(id) as HTMLElement);
    (window as unknown as Fixture).flipbook.updateFromHtml([added, ...leaves]);
  }, field('new'));
  await expect(page.locator('#new')).toHaveClass(/--shown/);

  await page.locator('#in-new').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('#in-a')).toBeFocused();
  expect(await order(page)).toEqual(['new', 'p0', 'p1', 'p2']);
});

test('FB-D5: a reorder never reloads an iframe, or loses focus or a scroll offset', async ({
  page,
}) => {
  const body = '<iframe srcdoc="<p>x</p>"></iframe><div class="s"><p></p><input></div>';
  await mountBook(page, { pages: [body, body, body, body], hostWidth: 600 });
  await page.addStyleTag({ content: '.s{height:60px;overflow:auto}.s p{height:900px;margin:0}' });
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('iframe')).every(
      (frame) => frame.contentDocument?.querySelector('p') != null,
    ),
  );

  const result = await page.evaluate(async () => {
    const w = window as unknown as Fixture;
    const leaf = (id: string) => document.getElementById(id) as HTMLElement;
    const frames = Array.from(document.querySelectorAll('iframe'));
    for (const frame of frames) {
      (frame.contentWindow as unknown as { mark: boolean }).mark = true;
    }
    // Page 1 has the focus, in a field that is scrolled out of view.
    (leaf('p1').querySelector('input') as HTMLElement).focus({ preventScroll: true });
    const scrollers = Array.from(document.querySelectorAll('.s'));
    scrollers.forEach((scroller, i) => {
      scroller.scrollTop = 100 + i;
    });

    w.flipbook.updateFromHtml(['p3', 'p1', 'p0', 'p2'].map(leaf));
    await new Promise((resolve) => setTimeout(resolve, 200));

    return {
      native: 'moveBefore' in Element.prototype,
      kept: frames.every((f) => (f.contentWindow as unknown as { mark?: boolean }).mark === true),
      scroll: scrollers.map((scroller) => scroller.scrollTop),
      focus: document.activeElement?.closest('.stf__item')?.id,
    };
  });

  expect(result).toMatchObject({ kept: true, scroll: [100, 101, 102, 103], focus: 'p1' });
  // Without `moveBefore` there is no way to move them that keeps all that.
  expect(await order(page)).toEqual(
    result.native ? ['p3', 'p1', 'p0', 'p2'] : ['p0', 'p1', 'p2', 'p3'],
  );
});

test('FB-D6: the fold copy keeps scroll offsets and form state', async ({ page }) => {
  const html =
    '<div class="s"><p>text</p></div><video></video>' +
    '<select class="one"><option>a<option>b<option>c</select>' +
    '<select class="many" multiple><option>a<option>b<option>c</select>' +
    '<input class="text" value="a"><textarea>a</textarea>' +
    '<input class="box" type="checkbox"><input class="mixed" type="checkbox">' +
    '<div style="height:900px"></div>';
  await mountBook(page, { pages: [html, 'b', 'c'], options: { flippingTime: 4000 } });
  await page.addStyleTag({
    content:
      '#p0{overflow:auto}*{scroll-behavior:smooth}' +
      '.s{height:60px;width:100px;overflow:auto}.s p{height:900px;width:900px;margin:0}',
  });

  const [original, copy] = await page.evaluate(() => {
    const leaf = document.getElementById('p0') as HTMLElement;
    const get = <T extends Element>(root: Element, selector: string) =>
      root.querySelector(selector) as unknown as T;
    const to = { behavior: 'instant' } as const;
    leaf.scrollTo({ top: 40, ...to });
    get(leaf, '.s').scrollTo({ top: 300, left: 120, ...to });
    get<HTMLSelectElement>(leaf, '.one').selectedIndex = 2;
    for (const i of [0, 2]) {
      (get<HTMLSelectElement>(leaf, '.many').options[i] as HTMLOptionElement).selected = true;
    }
    get<HTMLInputElement>(leaf, '.text').value = 'typed';
    get<HTMLTextAreaElement>(leaf, 'textarea').value = 'typed';
    get<HTMLInputElement>(leaf, '.box').checked = true;
    get<HTMLInputElement>(leaf, '.mixed').indeterminate = true;

    const state = (root: Element) => ({
      page: root.scrollTop,
      scroller: [get(root, '.s').scrollTop, get(root, '.s').scrollLeft],
      one: get<HTMLSelectElement>(root, '.one').value,
      many: Array.from(get<HTMLSelectElement>(root, '.many').selectedOptions, (o) => o.index),
      text: get<HTMLInputElement>(root, '.text').value,
      area: get<HTMLTextAreaElement>(root, 'textarea').value,
      box: get<HTMLInputElement>(root, '.box').checked,
      mixed: get<HTMLInputElement>(root, '.mixed').indeterminate,
    });
    (window as unknown as Fixture).flipbook.flipNext();
    return new Promise<Array<ReturnType<typeof state>>>((resolve) => {
      // Two frames in: the engine has styled and drawn the copy by then.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const clone = document.querySelector('[data-stf-clone]') as Element;
          resolve([state(leaf), state(clone)]);
        }),
      );
    });
  });

  expect(original).toEqual({
    page: 40,
    scroller: [300, 120],
    one: 'c',
    many: [0, 2],
    text: 'typed',
    area: 'typed',
    box: true,
    mixed: true,
  });
  expect(copy).toEqual(original);
});

for (const where of ['shadow root', 'iframe'] as const) {
  test(`FB-D7: a book in ${where === 'iframe' ? 'an' : 'a'} ${where} is styled, and its controls do not turn it`, async ({
    page,
  }) => {
    await mountBook(page, { pages: ['x'] });
    await page.evaluate(
      ({ inFrame, origin }) => {
        const w = window as unknown as Fixture;
        const Engine = w.flipbook.constructor as typeof PageFlip;
        w.flipbook.destroy();
        for (const style of document.querySelectorAll('style')) style.remove();

        const shell = document.createElement(inFrame ? 'iframe' : 'div');
        shell.id = 'shell';
        shell.style.cssText = `position:absolute;left:${origin}px;top:${origin}px;width:600px;height:400px;border:0`;
        document.body.replaceChildren(shell);
        const doc = (shell as HTMLIFrameElement).contentDocument ?? document;
        if (inFrame) doc.body.style.margin = '0';
        const root = inFrame ? doc.body : shell.attachShadow({ mode: 'open' });
        const host = root.appendChild(doc.createElement('div'));
        const pages = Array.from({ length: 6 }, (_, i) => {
          const leaf = doc.createElement('div');
          leaf.innerHTML = `<button style="position:absolute;left:100px;top:100px;width:80px;height:40px">${i}</button>`;
          return leaf;
        });
        host.append(...pages);
        w.flipbook = new Engine(host, {
          width: 300,
          height: 400,
          sizing: 'fixed',
          respectReducedMotion: false,
        });
        w.flipbook.loadFromHTML(pages);
      },
      { inFrame: where === 'iframe', origin: BOOK_ORIGIN },
    );

    const read = () =>
      page.evaluate(() => {
        const { flipbook } = window as unknown as Fixture;
        const hidden = flipbook.getPageElement(4) as HTMLElement;
        return {
          block: getComputedStyle(flipbook.getBlockElement()).position,
          hidden: getComputedStyle(hidden).visibility,
          visible: flipbook.getVisiblePages(),
          state: flipbook.getState(),
        };
      });
    await expect
      .poll(read)
      .toEqual({ block: 'absolute', hidden: 'hidden', visible: [0, 1], state: 'read' });

    // The button of the right-hand page, dragged: nothing folds.
    const button = { x: BOOK_ORIGIN + 300 + 140, y: BOOK_ORIGIN + 120 };
    await page.mouse.move(button.x, button.y);
    await page.mouse.down();
    await page.mouse.move(button.x - 60, button.y, { steps: 4 });
    expect((await read()).state).toBe('read');
    await page.mouse.up();

    // The page beside it does.
    await page.mouse.move(button.x, button.y + 150);
    await page.mouse.down();
    await page.mouse.move(button.x - 60, button.y + 150, { steps: 4 });
    expect((await read()).state).toBe('user_fold');
    await page.mouse.up();
  });
}

test('FB-D2: a finger drags its own way while the mouse rests on a corner', async ({ page }) => {
  await mountBook(page, {
    pages: ['0', '1', '2', '3', '4', '5'],
    hostWidth: 600,
    options: { flippingTime: 100, initialPage: 2 },
  });
  const state = () => page.evaluate(() => (window as unknown as Fixture).flipbook.getState());
  const parked = () => page.evaluate(() => (window as unknown as Fixture).flipbook.isAnimating());

  await page.mouse.move(BOOK_ORIGIN + 580, BOOK_ORIGIN + 20);
  await expect.poll(state).toBe('fold_corner');
  await expect.poll(parked).toBe(false);

  const directions = await page.evaluate((origin) => {
    const { flipbook } = window as unknown as Fixture;
    const seen = new Set<string>();
    flipbook.on('turnProgress', (e) => seen.add(e.data.direction));
    const target = document.getElementById('p2') as HTMLElement;
    const send = (type: string, x: number) =>
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 77,
          pointerType: 'touch',
          clientX: origin + x,
          clientY: origin + 200,
        }),
      );
    send('pointerdown', 20);
    for (const x of [40, 80, 160]) send('pointermove', x);
    return [...seen];
  }, BOOK_ORIGIN);
  expect(directions).toEqual(['prev']);
});

test('FB-D2: a mouse drag from the hovered corner goes on with the same fold', async ({ page }) => {
  await mountBook(page, { pages: ['0', '1', '2', '3'], options: { flippingTime: 100 } });
  const corner = { x: BOOK_ORIGIN + 270, y: BOOK_ORIGIN + 30 };
  const read = () =>
    page.evaluate(() => {
      const copies = document.querySelectorAll('[data-stf-clone]');
      const w = window as unknown as Fixture & { copy?: Element | undefined };
      const same = w.copy === undefined || w.copy === copies[0];
      w.copy = copies[0];
      const { state, moving } = {
        state: w.flipbook.getState(),
        moving: w.flipbook.isAnimating(),
      };
      return { count: copies.length, same, state, moving };
    });

  await page.mouse.move(corner.x, corner.y);
  await expect.poll(read).toEqual({ count: 1, same: true, state: 'fold_corner', moving: false });
  await page.mouse.down();
  await page.mouse.move(corner.x - 10, corner.y + 4, { steps: 2 });
  expect(await read()).toEqual({ count: 1, same: true, state: 'user_fold', moving: false });
  await page.mouse.move(BOOK_ORIGIN - 10, corner.y, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Fixture).flipbook.getCurrentPageIndex()))
    .toBe(1);
});

for (const readingDirection of ['ltr', 'rtl'] as const) {
  test(`FB-D14: a fast mouse drag across the spine goes the way it was pressed (${readingDirection})`, async ({
    page,
  }) => {
    await mountBook(page, {
      pages: ['0', '1', '2', '3', '4', '5'],
      hostWidth: 600,
      options: { flippingTime: 0, initialPage: 2, readingDirection, foldCornerOnHover: false },
    });
    await page.evaluate(() => {
      const w = window as unknown as Fixture & { seen: string[] };
      w.seen = [];
      w.flipbook.on('turnProgress', (e) => w.seen.push(e.data.direction));
    });
    const y = BOOK_ORIGIN + 200;
    const spine = BOOK_ORIGIN + 300;
    await page.mouse.move(spine + 10, y);
    await page.mouse.down();
    // One browser move for the whole flick: the first the engine sees.
    await page.mouse.move(spine - 40, y);
    await page.mouse.move(spine - 120, y);
    const right = readingDirection === 'ltr' ? 'next' : 'prev';
    expect(
      await page.evaluate(() => [...new Set((window as unknown as { seen: string[] }).seen)]),
    ).toEqual([right]);
    // Held for longer than a swipe, so the release is the drag's own.
    await page.waitForTimeout(300);
    await page.mouse.up();
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as Fixture).flipbook.getCurrentPageIndex()),
      )
      .toBe(right === 'next' ? 4 : 0);
  });
}

test('FB-D5: without moveBefore the book works in full after a reorder', async ({ page }) => {
  // What WebKit does by nature; in Chromium the method is taken away.
  await mountBook(page, {
    pages: [0, 1, 2, 3, 4, 5].map((i) => `<input id="in-${i}"><button>b${i}</button>`),
    hostWidth: 600,
    options: { flippingTime: 100 },
  });
  await page.evaluate(() => {
    delete (Element.prototype as unknown as { moveBefore?: unknown }).moveBefore;
    const w = window as unknown as Fixture & { clicks: string[] };
    w.clicks = [];
    document.addEventListener('click', (e) => {
      const button = (e.target as Element).closest('button');
      if (button) w.clicks.push(button.textContent);
    });
    const leaves = [5, 3, 1, 0, 2, 4].map((i) => document.getElementById(`p${i}`) as HTMLElement);
    w.flipbook.updateFromHtml(leaves);
  });
  expect(await order(page)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5']);

  const shown = () =>
    page.evaluate(() => {
      const { flipbook } = window as unknown as Fixture;
      return flipbook.isAnimating()
        ? null
        : flipbook.getVisiblePages().map((i) => flipbook.getPageElement(i)?.id);
    });
  const spreads = [
    ['p5', 'p3'],
    ['p1', 'p0'],
    ['p2', 'p4'],
  ];
  const visit = async (spread: string[]) => {
    await expect.poll(shown).toEqual(spread);
    const inDom = [...spread].sort();
    for (const [i, id] of spread.entries()) {
      const n = id.slice(1);
      // The page is on its own side, and takes a click.
      const box = await page.locator(`#${id}`).boundingBox();
      expect(box?.x).toBe(BOOK_ORIGIN + i * 300);
      await page.getByRole('button', { name: `b${n}` }).click();
      expect(
        await page.evaluate(() => (window as unknown as { clicks: string[] }).clicks.pop()),
      ).toBe(`b${n}`);
    }
    // Tab reaches both pages: in DOM order, which is the limitation.
    const fields = inDom.map((id) => `#in-${id.slice(1)}`);
    await page.locator(fields[0] as string).focus();
    // Safari leaves buttons out of the Tab order unless the user asks for them.
    for (let i = 0; i < 2; i += 1) {
      await page.keyboard.press('Tab');
      if (await page.locator(fields[1] as string).evaluate((el) => el === document.activeElement))
        break;
    }
    await expect(page.locator(fields[1] as string)).toBeFocused();
  };

  // Forward by click and by drag, back by click.
  const y = BOOK_ORIGIN + 300;
  const drag = async (from: number, to: number) => {
    await page.mouse.move(BOOK_ORIGIN + from, y);
    await page.mouse.down();
    await page.mouse.move(BOOK_ORIGIN + to, y, { steps: 10 });
    await page.waitForTimeout(300);
    await page.mouse.up();
  };
  await visit(spreads[0] as string[]);
  await page.mouse.click(BOOK_ORIGIN + 580, y);
  await visit(spreads[1] as string[]);
  await drag(580, 40);
  await visit(spreads[2] as string[]);
  await page.mouse.click(BOOK_ORIGIN + 20, y);
  await visit(spreads[1] as string[]);
  await drag(20, 560);
  await visit(spreads[0] as string[]);
});

test('FB-D9: the newest load wins when a page starts one, with the same pages', async ({
  page,
}) => {
  await mountBook(page, { pages: ['0', '1', '2', '3'] });
  const result = await page.evaluate(() => {
    const { flipbook } = window as unknown as Fixture;
    let run: (() => void) | null = null;
    customElements.define(
      'loading-page',
      class extends HTMLElement {
        connectedCallback(): void {
          const once = run;
          run = null;
          once?.();
        }
      },
    );
    const pages = ['p0', 'p1', 'p2', 'p3'].map((id) => document.getElementById(id) as HTMLElement);
    const loader = document.createElement('loading-page');
    loader.id = 'loader';
    pages.splice(1, 0, loader);
    run = () => {
      flipbook.loadFromHTML(pages);
    };
    flipbook.loadFromHTML(pages);
    return {
      count: flipbook.getPageCount(),
      blocks: document.querySelectorAll('.stf__block').length,
      leaves: Array.from(flipbook.getBlockElement().querySelectorAll('.stf__item'), (l) => l.id),
    };
  });
  expect(result).toEqual({
    count: 5,
    blocks: 1,
    leaves: ['p0', 'loader', 'p1', 'p2', 'p3'],
  });
});

test('FB-D9: a load from the class callback of a page being loaded wins', async ({ page }) => {
  await mountBook(page, { pages: ['a', 'b', 'c', 'd'], options: { flippingTime: 100 } });
  const result = await page.evaluate(() => {
    const { flipbook } = window as unknown as Fixture;
    const make = (tag: string, count: number, prefix: string) =>
      Array.from({ length: count }, (_, i) => {
        const el = document.createElement(tag);
        el.id = `${prefix}${i}`;
        return el;
      });
    const six = make('div', 6, 'six');
    let asked = false;
    customElements.define(
      'asks-on-class',
      class extends HTMLElement {
        static observedAttributes = ['class'];
        attributeChangedCallback(): void {
          if (asked) return;
          asked = true;
          flipbook.updateFromHtml(six);
        }
      },
    );
    flipbook.loadFromHTML([...make('asks-on-class', 1, 'old'), ...make('div', 2, 'late')]);
    return { asked, count: flipbook.getPageCount(), turned: flipbook.flipNext() };
  });
  expect(result).toEqual({ asked: true, count: 6, turned: true });
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Fixture).flipbook.getCurrentPageIndex()))
    .toBeGreaterThan(0);
  expect(await order(page)).toEqual(['six0', 'six1', 'six2', 'six3', 'six4', 'six5']);
});

test('FB-D6: a page with members of its own turns, is dropped and is handed back', async ({
  page,
}) => {
  await mountBook(page, { pages: ['a', 'b', 'c'], options: { flippingTime: 100 } });
  const result = await page.evaluate(async () => {
    const { flipbook } = window as unknown as Fixture;
    const Engine = flipbook.constructor as typeof PageFlip;
    flipbook.destroy();
    const names = ['remove', 'insertBefore', 'setAttribute', 'removeAttribute', 'matches'];
    customElements.define('own-members', class extends HTMLElement {});
    for (const name of [
      ...names,
      'querySelectorAll',
      'parentNode',
      'parentElement',
      'nextSibling',
    ]) {
      Object.defineProperty(customElements.get('own-members')?.prototype, name, {
        get(this: HTMLElement) {
          return Element.prototype.querySelector.call(this, 'button');
        },
      });
    }
    // As a form's fields do.
    const form = document.createElement('form');
    form.innerHTML = names.map((name) => `<input name="${name}">`).join('');
    const custom = document.createElement('own-members');
    custom.innerHTML = '<button>x</button>';
    const out: unknown[] = [];
    for (const odd of [form, custom]) {
      // The engine gives the host itself a width of 100%.
      const narrow = document.body.appendChild(document.createElement('div'));
      narrow.style.width = '300px';
      const home = narrow.appendChild(document.createElement('section'));
      const others = [1, 2, 3].map(() => document.createElement('div'));
      home.append(odd, ...others);
      const book = new Engine(home, {
        width: 300,
        height: 400,
        sizing: 'fixed',
        usePortrait: true,
        flippingTime: 100,
      });
      const inHome = () => Array.from(home.children).indexOf(odd);
      book.loadFromHTML([odd, ...others]);
      const portrait = book.getOrientation();
      const turned = book.flipNext();
      const copies = home.querySelectorAll('[data-stf-clone]').length;
      await new Promise((resolve) => setTimeout(resolve, 500));
      const after = [book.getState(), book.getCurrentPageIndex()];
      const left = home.querySelectorAll('[data-stf-clone]').length;
      book.clear();
      const cleared = [document.contains(odd), book.getBlockElement().contains(odd), inHome() >= 0];
      book.loadFromHTML([odd, ...others]);
      book.updateFromHtml(others);
      const dropped = document.contains(odd);
      home.prepend(odd);
      book.loadFromHTML([odd, ...others]);
      book.destroy();
      out.push({ portrait, turned, copies, after, left, cleared, dropped, home: inHome() });
      narrow.remove();
    }
    return out;
  });
  const fine = {
    portrait: 'portrait',
    turned: true,
    copies: 1,
    after: ['read', 1],
    left: 0,
    cleared: [true, false, true],
    dropped: false,
    home: 0,
  };
  expect(result).toEqual([fine, fine]);
});

test('FB-D6: no page content stops a portrait turn', async ({ page }) => {
  const names = ['matches', 'namespaceURI', 'scrollTop', 'scrollLeft', 'style', 'parentElement'];
  // A form's fields shadow the form's own members.
  const forms = names.map(
    (name) => `<form class="s"><input name="${name}"><select></select><p></p></form>`,
  );
  const foreign = ['select', 'video', 'audio'].map((tag) => `<${tag}></${tag}>`).join('');
  await mountBook(page, {
    pages: ['<div id="foreign"></div><select><option>a<option>b</select>', 'b'],
    options: { flippingTime: 4000 },
  });
  await page.addStyleTag({ content: '.s{height:30px;overflow:auto}.s p{height:900px}' });
  const result = await page.evaluate(
    ([html, shadowing]) => {
      // Added here, after the book is up: a form whose field is named
      // `parentElement` also stops Playwright's own locators (a stack overflow in
      // WebKit on Linux), and from here on the test asks the page directly.
      document.getElementById('foreign')?.insertAdjacentHTML('afterend', shadowing);
      // Parsed as XML: the HTML parser would take some of these out of the SVG.
      for (const ns of ['http://www.w3.org/2000/svg', 'http://www.w3.org/1998/Math/MathML']) {
        const root = new DOMParser().parseFromString(`<x xmlns="${ns}">${html}</x>`, 'text/xml');
        document.getElementById('foreign')?.append(document.importNode(root.documentElement, true));
      }
      for (const form of document.querySelectorAll('.s')) {
        Element.prototype.scrollTo.call(form, 0, 20);
      }
      const choice = document.querySelector('#p0 > select') as HTMLSelectElement;
      choice.selectedIndex = 1;
      const turned = (window as unknown as Fixture).flipbook.flipNext();
      const copy = document.querySelector('[data-stf-clone]') as HTMLElement;
      return {
        turned,
        foreign: copy.querySelectorAll('x > *').length,
        choice: copy.querySelector<HTMLSelectElement>(':scope > select')?.selectedIndex,
      };
    },
    [foreign, forms.join('')] as const,
  );
  expect(result).toEqual({ turned: true, foreign: 6, choice: 1 });
});

test('FB-D5: an update keeps the focus on a page that stays on screen', async ({ page }) => {
  const field = '<input>';
  await mountBook(page, { pages: [field, field, field, field], hostWidth: 600 });
  const focus = () =>
    page.evaluate(async () => {
      for (let i = 0; i < 4; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
      await new Promise((resolve) => setTimeout(resolve, 100));
      return document.activeElement?.closest('.stf__item')?.id ?? null;
    });
  await page.locator('#p1 input').focus();
  await page.evaluate(() => {
    const w = window as unknown as Fixture;
    w.flipbook.updateFromHtml(
      ['p0', 'p1', 'p2', 'p3'].map((id) => document.getElementById(id) as HTMLElement),
    );
  });
  expect(await focus()).toBe('p1');

  await page.evaluate(() => {
    const w = window as unknown as Fixture;
    w.flipbook.updateFromHtml(['p0', 'p1'].map((id) => document.getElementById(id) as HTMLElement));
  });
  expect(await focus()).toBe('p1');
});

test('FB-D7: in a shadow root the styles of the host win a tie', async ({ page }) => {
  await mountBook(page, { pages: ['a', 'b'], hostWidth: 600 });
  const result = await page.evaluate(async () => {
    const { flipbook } = window as unknown as Fixture;
    const PageFlip = flipbook.constructor as new (
      host: Element,
      options: object,
    ) => typeof flipbook & {
      loadFromHTML: (pages: HTMLElement[]) => void;
    };
    const outer = document.body.appendChild(document.createElement('div'));
    const root = outer.attachShadow({ mode: 'open' });
    root.innerHTML =
      '<style>.stf__block{user-select:text;-webkit-user-select:text}</style><main></main>';
    const book = new PageFlip(root.querySelector('main') as Element, { width: 200, height: 300 });
    book.loadFromHTML([document.createElement('div'), document.createElement('div')]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const block = getComputedStyle(root.querySelector('.stf__block') as Element);
    return [block.userSelect || block.getPropertyValue('-webkit-user-select'), block.position];
  });
  // The second is the engine's own: its sheet does apply.
  expect(result).toEqual(['text', 'absolute']);
});

test('FB-D6: a booking form keeps its choices, and can be a page itself', async ({ page }) => {
  const options = '<option>0<option>1<option>2';
  await mountBook(page, {
    pages: [
      `<form><select name="adults">${options}</select><select name="children">${options}</select></form>`,
      'b',
    ],
    options: { flippingTime: 4000 },
  });
  const result = await page.evaluate(() => {
    const w = window as unknown as Fixture;
    const [adults, children] = Array.from(document.querySelectorAll('select'));
    (adults as HTMLSelectElement).selectedIndex = 2;
    (children as HTMLSelectElement).selectedIndex = 1;
    w.flipbook.flipNext();
    const copied = Array.from(
      document.querySelectorAll<HTMLSelectElement>('[data-stf-clone] select'),
      (el) => el.selectedIndex,
    );
    const form = document.createElement('form');
    form.id = 'form';
    form.innerHTML = ['matches', 'nextSibling', 'compareDocumentPosition', 'querySelectorAll']
      .map((name) => `<input name="${name}">`)
      .join('');
    const [p0, p1] = ['p0', 'p1'].map((id) => document.getElementById(id) as HTMLElement);
    w.flipbook.updateFromHtml([form, p0, p1] as HTMLElement[]);
    w.flipbook.updateFromHtml([p1, form, p0] as HTMLElement[]);
    return { copied, turned: w.flipbook.flipNext(), again: w.flipbook.flipNext() };
  });
  expect(result).toEqual({ copied: [2, 1], turned: true, again: true });
});

/** What each visible page looks like, read just after a frame has been painted. */
type Painted = { id: string; left: number; width: number; height: number }[];

for (const caller of ['requestAnimationFrame', 'ResizeObserver'] as const) {
  for (const pages of ['new', 'one more in front', 'same'] as const) {
    test(`FB-D5: an update made in a ${caller} callback paints the pages in place (${pages})`, async ({
      page,
    }) => {
      await mountBook(page, { pages: ['a', 'b', 'c', 'd'], hostWidth: 600 });
      const [painted, later] = await page.evaluate(
        async ({ caller, pages }) => {
          const { flipbook } = window as unknown as Fixture;
          const frame = () =>
            new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
          const block = flipbook.getBlockElement();
          const look = (): Painted =>
            Array.from(block.querySelectorAll('.stf__item'))
              .filter((leaf) => getComputedStyle(leaf).visibility === 'visible')
              .map((leaf) => {
                const { left, width, height } = leaf.getBoundingClientRect();
                return { id: leaf.id, left, width, height };
              });
          const fresh = (count: number) =>
            Array.from({ length: count }, (_, i) => {
              const leaf = document.createElement('div');
              leaf.id = `n${i}`;
              leaf.textContent = 'new';
              return leaf;
            });
          const old = ['p0', 'p1', 'p2', 'p3'].map(
            (id) => document.getElementById(id) as HTMLElement,
          );
          const next = {
            new: () => fresh(4),
            'one more in front': () => [...fresh(1), ...old],
            same: () => old,
          }[pages]();
          await frame();
          await frame();
          const painted = await new Promise<Painted>((resolve) => {
            const update = () => {
              flipbook.updateFromHtml(next);
              // A message is handled after this frame is painted, before the next.
              const { port1, port2 } = new MessageChannel();
              port1.onmessage = () => resolve(look());
              port2.postMessage(0);
            };
            if (caller === 'requestAnimationFrame') {
              requestAnimationFrame(update);
              return;
            }
            const box = document.body.appendChild(document.createElement('div'));
            let calls = 0;
            const observer = new ResizeObserver(() => {
              calls += 1;
              if (calls === 1) {
                box.style.width = '50px';
                return;
              }
              observer.disconnect();
              update();
            });
            observer.observe(box);
          });
          await frame();
          await frame();
          return [painted, look()] as const;
        },
        { caller, pages },
      );
      expect(painted).toHaveLength(2);
      expect(painted.map(({ width, height }) => [width, height])).toEqual([
        [300, 400],
        [300, 400],
      ]);
      expect(painted).toEqual(later);
    });
  }
}

/** The book is on its last spread, and the update leaves it fewer pages, so it says `flip`. */
for (const turn of [false, true]) {
  const name = turn ? ', and a listener turns the book' : '';
  test(`FB-D5: a shorter book from a requestAnimationFrame callback is in place and keeps the focus${name}`, async ({
    page,
  }) => {
    const field = '<input>';
    await mountBook(page, {
      pages: [field, field, field, field, field, field],
      options: { flippingTime: 5000 },
      hostWidth: 600,
    });
    const result = await page.evaluate(async (turn) => {
      const { flipbook } = window as unknown as Fixture;
      const frames = async (count: number) => {
        for (let i = 0; i < count; i++) await new Promise((r) => requestAnimationFrame(r));
      };
      const leaf = (id: string) => document.getElementById(id) as HTMLElement;
      const fresh = leaf('p4').cloneNode(true) as HTMLElement;
      fresh.id = 'new';
      fresh.removeAttribute('class');
      fresh.removeAttribute('style');
      flipbook.turnToPage(4);
      await frames(3);
      const input = leaf('p5').querySelector('input') as HTMLInputElement;
      input.focus();
      let turned: boolean | null = null;
      flipbook.once('flip', () => {
        if (turn) turned = flipbook.flipPrev();
      });
      const painted = await new Promise((resolve) =>
        requestAnimationFrame(() => {
          flipbook.updateFromHtml([leaf('p0'), leaf('p1'), fresh, leaf('p5')]);
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = () =>
            resolve(
              [fresh, leaf('p5')].map((el) => {
                const { width, height } = el.getBoundingClientRect();
                return [getComputedStyle(el).visibility, width, height];
              }),
            );
          port2.postMessage(0);
        }),
      );
      await frames(4);
      return {
        painted,
        index: flipbook.getCurrentPageIndex(),
        turned,
        turning: flipbook.isAnimating(),
        focused: document.activeElement === input,
      };
    }, turn);
    expect(result).toEqual({
      painted: [
        ['visible', 300, 400],
        ['visible', 300, 400],
      ],
      index: 2,
      turned: turn ? true : null,
      turning: turn,
      focused: true,
    });
  });
}

test('FB-D7: a book in an SVG document leaves the styles of the next book alone', async ({
  page,
}) => {
  await mountBook(page, { pages: ['a', 'b'], hostWidth: 600 });
  const result = await page.evaluate(() => {
    const { flipbook } = window as unknown as Fixture;
    const Engine = flipbook.constructor as typeof PageFlip;
    flipbook.destroy();
    document.querySelectorAll('style[data-gullabs-flipbook]').forEach((sheet) => sheet.remove());
    const pages = () => [document.createElement('div'), document.createElement('div')];
    const xml = new DOMParser().parseFromString(
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject>' +
        '<div xmlns="http://www.w3.org/1999/xhtml" id="host"/>' +
        '<div xmlns="http://www.w3.org/1999/xhtml" id="shadowed"/></foreignObject></svg>',
      'image/svg+xml',
    );
    const inside = new Engine(xml.getElementById('host') as HTMLElement, {
      width: 200,
      height: 300,
    });
    inside.loadFromHTML(pages());
    const root = (xml.getElementById('shadowed') as HTMLElement).attachShadow({ mode: 'open' });
    const shadowed = root.appendChild(document.createElement('div'));
    new Engine(shadowed, { width: 200, height: 300 }).loadFromHTML(pages());
    const host = document.body.appendChild(document.createElement('div'));
    const book = new Engine(host, { width: 200, height: 300 });
    book.loadFromHTML(pages());
    const block = getComputedStyle(book.getBlockElement());
    return {
      loaded: inside.getPageCount(),
      inShadow: root.querySelector('style') instanceof HTMLStyleElement,
      position: block.position,
      sheets: document.head.querySelectorAll('style[data-gullabs-flipbook]').length,
    };
  });
  expect(result).toEqual({ loaded: 2, inShadow: true, position: 'absolute', sheets: 1 });
});
