/**
 * Where a page's own ref is read from. React 19 keeps it in `props`; React 18
 * keeps it on the element. Each defines a getter in the other place that warns,
 * so the binding has to read the right one, and only that one.
 *
 * React 18 is not installed here. Its case mocks `version` and gives the binding
 * an element shaped as React 18's development build makes them.
 */
import { afterEach, expect, test, vi } from 'vitest';
import { createRef, isValidElement, type ReactElement } from 'react';
import { cleanup, render } from '@testing-library/react';

afterEach(() => {
  cleanup();
  vi.doUnmock('react');
  vi.resetModules();
  vi.restoreAllMocks();
});

async function loadBinding(version?: string) {
  vi.resetModules();
  if (version !== undefined) {
    vi.doMock('react', async () => ({
      ...(await vi.importActual<Record<string, unknown>>('react')),
      version,
    }));
  }
  return (await import('@gullabs/react-flipbook')).HTMLFlipBook;
}

/** An element as React 18 creates it: `ref` beside `props`, whose getter warns. */
function react18Element(ref: unknown): ReactElement {
  const element = <div>a</div>;
  const props = { ...(element.props as object) };
  Object.defineProperty(props, 'ref', {
    configurable: true,
    get() {
      throw new Error('`ref` is not a prop');
    },
  });
  const old = Object.create(
    Object.getPrototypeOf(element) as object,
    Object.getOwnPropertyDescriptors(element),
  ) as ReactElement;
  return Object.defineProperties({} as ReactElement, {
    ...Object.getOwnPropertyDescriptors(old),
    props: { value: props, enumerable: true },
    ref: { value: ref, enumerable: true },
  });
}

test('React 19: a page ref is read from props, and `element.ref` is not touched', async () => {
  const HTMLFlipBook = await loadBinding();
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const pageRef = createRef<HTMLDivElement>();
  render(
    <HTMLFlipBook width={200} height={300}>
      <div ref={pageRef}>a</div>
      <div>b</div>
    </HTMLFlipBook>,
  );
  expect(pageRef.current?.textContent).toBe('a');
  // "Accessing element.ref was removed in React 19."
  expect(errors).not.toHaveBeenCalled();
});

test('React 18: a page ref is read from the element, and `props.ref` is not touched', async () => {
  const HTMLFlipBook = await loadBinding('18.3.1');
  const pageRef = createRef<HTMLDivElement>();
  const page = react18Element(pageRef);
  expect(isValidElement(page)).toBe(true);
  render(
    <HTMLFlipBook width={200} height={300}>
      {page}
    </HTMLFlipBook>,
  );
  expect(pageRef.current?.textContent).toBe('a');
});

test('React 18: a string ref does not break the book', async () => {
  const HTMLFlipBook = await loadBinding('18.3.1');
  const view = render(
    <HTMLFlipBook width={200} height={300}>
      {react18Element('legacy')}
    </HTMLFlipBook>,
  );
  expect(view.container.querySelector('.stf__item')?.textContent).toBe('a');
});
