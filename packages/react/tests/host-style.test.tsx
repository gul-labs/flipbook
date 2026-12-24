/**
 * The root element's inline style across the life of an engine (FB-D10). The
 * engine records the style it finds and puts it back when it is destroyed;
 * React may have written a newer one to the same element in between.
 */
import { afterEach, describe, expect, test } from 'vitest';
import {
  Activity,
  createRef,
  StrictMode,
  useLayoutEffect,
  useRef,
  type CSSProperties,
} from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { HTMLFlipBook } from '@gullabs/react-flipbook';
import type { FlipBookHandle } from '@gullabs/react-flipbook';

afterEach(cleanup);

const before = { width: 350, display: 'block' };
const after = { width: 550, display: 'grid' };

describe.each([{ strict: false }, { strict: true }])('StrictMode: $strict', ({ strict }) => {
  /** `mode` puts the book in an `<Activity>`, which React 18 does not have. */
  type Options = { cover?: boolean; autoSize?: boolean; mode?: 'visible' | 'hidden' };
  function mount(style: CSSProperties | undefined, options: Options = {}) {
    const ref = createRef<FlipBookHandle>();
    const ui = (
      own: CSSProperties | undefined,
      { cover = false, autoSize = false, mode }: Options,
    ) => {
      const book = (
        <HTMLFlipBook
          width={200}
          height={300}
          usePortrait
          flippingTime={0}
          autoSize={autoSize}
          hardCovers={cover}
          {...(own && { style: own })}
          ref={ref}
        >
          <div>a</div>
          <div>b</div>
        </HTMLFlipBook>
      );
      const shown = mode ? <Activity mode={mode}>{book}</Activity> : book;
      return strict ? <StrictMode>{shown}</StrictMode> : shown;
    };
    const view = render(ui(style, options));
    const host = view.container.firstElementChild as HTMLElement;
    return {
      ref,
      view,
      host,
      update: (own: CSSProperties | undefined, next: Options = {}) => view.rerender(ui(own, next)),
      own: () => ({ width: host.style.width, display: host.style.display }),
    };
  }

  test('a style changed in the render that rebuilds the engine wins', () => {
    const { update, own, host, view } = mount(before);
    update(after, { cover: true });
    expect(own()).toEqual({ width: '550px', display: 'grid' });
    // The engine's own, from its settings.
    expect(host.style.minWidth).toBe('200px');

    view.unmount();
    expect(own()).toEqual({ width: '550px', display: 'grid' });
    expect([host.style.minWidth, host.style.minHeight]).toEqual(['', '']);
  });

  test('so does taking the style away', () => {
    const { update, own } = mount(before);
    update(undefined, { cover: true });
    expect(own()).toEqual({ width: '', display: '' });
  });

  test('a style changed long before the rebuild is kept', () => {
    const { update, own } = mount(before);
    update(after);
    update(after, { cover: true });
    expect(own()).toEqual({ width: '550px', display: 'grid' });
  });

  test('sizes the engine also writes are handed back as they are now', () => {
    const { update, host, view } = mount({ minWidth: 10, minHeight: 20, maxWidth: '90%' });
    update({ minWidth: 30, minHeight: 0, maxWidth: '80%' }, { cover: true });
    expect(host.style.maxWidth).toBe('80%');
    view.unmount();
    expect([host.style.minWidth, host.style.minHeight, host.style.maxWidth]).toEqual([
      '30px',
      '0px',
      '80%',
    ]);
  });

  test('leaving `autoSize` in the same render as a new style keeps the new one', () => {
    const { update, own, host } = mount(before, { autoSize: true });
    expect(host.style.width).toBe('100%');
    update(after, { autoSize: false });
    expect(own()).toEqual({ width: '550px', display: 'grid' });
    expect(host.style.maxWidth).toBe('');
  });

  test('a book under `autoSize` still fills its container after a rebuild', () => {
    const { update, host, view } = mount(before, { autoSize: true });
    update(after, { autoSize: true, cover: true });
    expect(host.style.width).toBe('100%');
    view.unmount();
    expect(host.style.width).toBe('550px');
  });

  test('hiding the book with `<Activity>` hides it, and showing it brings the style back', () => {
    const { update, own } = mount(before, { mode: 'visible' });
    update(after, { mode: 'visible' });
    update(after, { mode: 'hidden' });
    expect(own()).toEqual({ width: '550px', display: 'none' });
    update(after, { mode: 'visible' });
    expect(own()).toEqual({ width: '550px', display: 'grid' });
  });

  test('a raw destroy leaves the newest style after observer delivery', async () => {
    const { ref, update, own } = mount(before);
    update(after);
    ref.current!.pageFlip()!.destroy();
    await Promise.resolve();
    expect(own()).toEqual({ width: '550px', display: 'grid' });
  });

  test('`destroy()` on the handle leaves the newest style', () => {
    const { ref, update, own } = mount(before);
    update(after);
    act(() => ref.current!.destroy());
    expect(own()).toEqual({ width: '550px', display: 'grid' });
  });

  test('a width another owner gave the root before the engine was built comes back', () => {
    let root: HTMLElement | null = null;
    function Owner({ cover }: { cover: boolean }) {
      const box = useRef<HTMLDivElement>(null);
      useLayoutEffect(() => {
        root = box.current!.firstElementChild as HTMLElement;
        root.style.width = '420px';
      }, []);
      return (
        <div ref={box}>
          <HTMLFlipBook width={200} height={300} autoSize={false} hardCovers={cover}>
            <div>a</div>
            <div>b</div>
          </HTMLFlipBook>
        </div>
      );
    }
    const ui = (cover: boolean) =>
      strict ? (
        <StrictMode>
          <Owner cover={cover} />
        </StrictMode>
      ) : (
        <Owner cover={cover} />
      );
    const view = render(ui(false));
    view.rerender(ui(true));
    expect(root!.style.width).toBe('420px');
  });
});
