/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * One of the engine's own boxes.
 *
 * Never from markup: a page that enforces Trusted Types refuses
 * `insertAdjacentHTML`, and looking the box up again by class afterwards can
 * find that of another book nested in one of the pages.
 */
export function engineDiv(name: string): HTMLElement {
  const div = document.createElement('div');
  div.className = `stf__${name}`;
  return div;
}

/**
 * `instanceof Element` for any document. Each iframe has its own classes, so for
 * a book inside one, driven from outside, `instanceof` is always false.
 */
export function isElement(target: EventTarget | null | undefined): target is Element {
  return (target as Node | null | undefined)?.nodeType === 1;
}

/**
 * ClassList mutators that no-op when the class is already present/absent
 * (PLAN-3.1 B3.4). Per-frame draw paths used unconditional add/remove, which
 * the write recorder counts even when the DOM attribute is unchanged.
 * Do NOT use these in setOrientation/setDensity/setDrawingDensity — those are
 * per-event and their remove-then-add pattern is load-bearing.
 */
export function addClass(el: HTMLElement, cls: string): void {
  if (!el.classList.contains(cls)) el.classList.add(cls);
}

export function removeClass(el: HTMLElement, cls: string): void {
  if (el.classList.contains(cls)) el.classList.remove(cls);
}
