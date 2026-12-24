// @vitest-environment jsdom
import { describe, expect, test, vi } from 'vitest';
import {
  isInteractivePointerTarget,
  FLIPBOOK_INTERACTIVE_SELECTOR,
  PageFlip,
  PageFlipError,
} from '@gullabs/flipbook-core';
import { prefersReducedMotion } from '../src/reducedMotion';
import { makeHtmlBook } from './html-book-fixture';
import { effectiveFlippingTime } from '../src/reducedMotion';

describe('isInteractivePointerTarget (shipped)', () => {
  test('detects nested control and ARIA widget', () => {
    const root = document.createElement('div');
    root.innerHTML = `<div><button type="button"><span id="inner">Go</span></button></div>`;
    document.body.appendChild(root);
    expect(isInteractivePointerTarget(root.querySelector('#inner'))).toBe(true);
    expect(isInteractivePointerTarget(root)).toBe(false);
    expect(FLIPBOOK_INTERACTIVE_SELECTOR.includes('label')).toBe(true);
    root.remove();
  });
});

describe('a press on a control never turns the page, wherever the control lives', () => {
  const XLINK = 'xmlns:xlink="http://www.w3.org/1999/xlink"';
  const MARKUP = {
    link: '<a href="#x"><b data-press>go</b></a>',
    'image map': '<map name="m"><area data-press shape="rect" coords="0,0,9,9" href="#x"></map>',
    'svg link': '<svg><a href="#x"><rect data-press /></a></svg>',
    'svg xlink': `<svg ${XLINK}><a xlink:href="#x"><rect data-press /></a></svg>`,
  };
  const TURNS = {
    text: '<b data-press>word</b>',
    'named anchor': '<a name="here"><b data-press>word</b></a>',
    'svg shape': '<svg><g><rect data-press /></g></svg>',
  };

  /** Click-turn page 0 by pressing `target`; report where the book ends up. */
  function pressed(content: string | ((page: HTMLElement) => EventTarget), settings = {}): number {
    const { book, pages, destroy } = makeHtmlBook({ hostWidth: 200, ...settings });
    let target: EventTarget;
    if (typeof content === 'string') {
      pages[0]!.innerHTML = content;
      target = pages[0]!.querySelector('[data-press]')!;
    } else {
      target = content(pages[0]!);
    }
    for (const type of ['pointerdown', 'pointerup']) {
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          composed: true,
          pointerId: 1,
          pointerType: 'mouse',
          clientX: 190,
          clientY: 150,
        }),
      );
    }
    const landed = book.getCurrentPageIndex();
    destroy();
    return landed;
  }

  /** `<my-widget>` with `inner` in its shadow root; returns the pressed node. */
  const widget =
    (inner: string) =>
    (page: HTMLElement): EventTarget => {
      const host = page.appendChild(document.createElement('my-widget'));
      const root = host.attachShadow({ mode: 'open' });
      root.innerHTML = inner;
      return root.querySelector('[data-press]')!;
    };

  test.each(Object.entries(MARKUP))('%s: stays on the page', (_, html) => {
    expect(pressed(html)).toBe(0);
    // Off means off: the same press turns when the consumer asks for it.
    expect(pressed(html, { respectInteractiveContent: false })).toBe(1);
  });

  test('a button inside a web component: stays on the page', () => {
    expect(pressed(widget('<button><i data-press>go</i></button>'))).toBe(0);
  });

  test.each(Object.entries(TURNS))('%s: turns the page', (_, html) => {
    expect(pressed(html)).toBe(1);
  });

  test('plain text inside a web component: turns the page', () => {
    expect(pressed(widget('<p data-press>word</p>'))).toBe(1);
  });
});

describe('reduced motion (shipped)', () => {
  test('matchMedia reduce forces instant when respected', () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: String(query).includes('prefers-reduced-motion'),
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
      onchange: null,
    })) as typeof window.matchMedia;
    expect(prefersReducedMotion()).toBe(true);
    expect(effectiveFlippingTime(800, true)).toBe(0);
    expect(effectiveFlippingTime(800, false)).toBe(800);
    window.matchMedia = original;
  });
});

describe('PageFlip.flipNext boolean + turnRejected (shipped)', () => {
  test('returns false and emits turnRejected at end of book', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const pages = [0, 1].map((i) => {
      const el = document.createElement('div');
      el.textContent = `p${i}`;
      return el;
    });
    const book = new PageFlip(host, {
      width: 200,
      height: 300,
      flippingTime: 0,
      usePortrait: true,
      hardCovers: false,
    });
    book.loadFromHTML(pages);
    book.turnToPage(1);
    const rejected = vi.fn();
    book.on('turnRejected', rejected);
    expect(book.flipNext()).toBe(false);
    expect(rejected).toHaveBeenCalled();
    book.destroy();
    host.remove();
  });
});

describe('PageFlip.turnToPage PageFlipError (shipped)', () => {
  test('invalid turnToPage throws PageFlipError with code', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const book = new PageFlip(host, { width: 100, height: 100, flippingTime: 0 });
    book.loadFromHTML([document.createElement('div'), document.createElement('div')]);
    expect(() => book.turnToPage(99)).toThrow(PageFlipError);
    book.destroy();
    host.remove();
  });
});
