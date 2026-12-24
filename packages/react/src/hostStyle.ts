import type { CSSProperties } from 'react';

/** What the engine snapshots on its host when it is built, and puts back. */
export const HOST_STYLES = ['width', 'maxWidth', 'minWidth', 'minHeight', 'display'] as const;

type HostStyle = (typeof HOST_STYLES)[number];

/** As React writes these: a bare number is pixels, and anything else unusable is absent. */
const cssText = (value: unknown): string => {
  if (typeof value === 'number') return `${value}px`;
  return typeof value === 'string' ? value : '';
};

/**
 * Write the consumer's own `style` back over what the engine restored.
 *
 * The engine puts back what it found when it was BUILT. React has written to
 * the same element since, and writes only what changes, so a value restored
 * over its latest one stays wrong. Styles the consumer has not changed are left
 * to the engine: their owner may be somebody other than this `style`.
 */
export function restoreOwnStyle(
  host: HTMLElement,
  built: CSSProperties | undefined,
  latest: CSSProperties | undefined,
  names: readonly HostStyle[],
): void {
  for (const name of names) {
    const own = cssText(latest?.[name]);
    if (own !== cssText(built?.[name])) host.style[name] = own;
  }
}
