// @vitest-environment jsdom
/**
 * `UI.updateItems` ends by dropping the draw cache of the book as it was, not of
 * the pages it has just put in: those get new `Page` objects, with no cache.
 *
 * It matters only when the update then fails. The old book stays, with the same
 * `Page` objects, and they remember styles their elements may no longer have.
 */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { PageFlip } from '@gullabs/flipbook-core';
import { makePages, sizeElement } from './html-book-fixture';

const HEIGHT = 300;

let frames: FrameRequestCallback[] = [];
let now = 0;

function settle(): void {
  for (let i = 0; frames.length > 0 && i < 200; i++) {
    const due = frames;
    frames = [];
    now += 16;
    for (const frame of due) frame(now);
  }
}

function openBook(hostWidth: number): { book: PageFlip; pages: HTMLElement[] } {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });

  const host = document.createElement('div');
  document.body.appendChild(host);
  sizeElement(host, hostWidth, HEIGHT);
  const pages = makePages(6);
  const book = new PageFlip(host, {
    width: 200,
    height: HEIGHT,
    sizing: 'fixed',
    flippingTime: 128,
    respectReducedMotion: false,
  });
  book.loadFromHTML(pages);
  sizeElement(book.getBlockElement(), hostWidth, HEIGHT);
  book.update();
  settle();
  return { book, pages };
}

/**
 * A node the caller put into the block itself, as the React binding does, and
 * that no page can be made of: a plain XML element has no `dataset`.
 */
function notAPage(book: PageFlip): HTMLElement {
  const node = document.createElementNS('urn:not-html', 'page') as unknown as HTMLElement;
  book.getBlockElement().appendChild(node);
  return node;
}

/**
 * Peel a corner and let it fall back. The book draws its resting pages on the
 * way, and nothing else here resets a cache: a turn and a resize both would.
 */
function hoverCorner(book: PageFlip, hostWidth: number): void {
  const states: string[] = [];
  book.on('changeState', (e) => states.push(e.data.state));
  book.userMove({ x: hostWidth === 600 ? 498 : 198, y: HEIGHT - 2 }, false);
  settle();
  book.userMove({ x: hostWidth / 2, y: HEIGHT / 2 }, false);
  settle();
  expect(states).toEqual(['fold_corner', 'read']);
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe.each([
  ['landscape', 600],
  ['portrait', 200],
])('an update that fails, in %s', (_name, hostWidth) => {
  test('leaves the book drawing its pages in full', () => {
    const { book, pages } = openBook(hostWidth);
    const visible = book.getVisiblePages().map((index) => pages[index]!);
    const drawn = visible.map((page) => page.style.cssText);
    expect(drawn.every((css) => css.includes('width: 200px'))).toBe(true);

    // The caller rewrites its own inline style along with the update.
    for (const page of visible) page.style.cssText = '';
    expect(() => book.updateFromHtml([...pages, notAPage(book)])).toThrow(TypeError);

    expect(book.getPageCount()).toBe(6);
    hoverCorner(book, hostWidth);
    expect(visible.map((page) => page.style.cssText)).toEqual(drawn);
  });
});
