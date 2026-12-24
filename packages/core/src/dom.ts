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
 * Whether this is the HTML element the selector names. A tag name alone also
 * matches in an SVG, MathML or other XML subtree, where `<select>` or `<video>` is
 * an unknown element with none of the members. By namespace for the reason given
 * at {@link isElement}.
 *
 * Asked past the element itself: a form's `<input name="matches">` shadows the
 * method, and a custom element can define members that throw.
 */
export function isHtml(element: Element, tags: string): element is HTMLElement {
  return (
    Reflect.get(Element.prototype, 'namespaceURI', element) === 'http://www.w3.org/1999/xhtml' &&
    Element.prototype.matches.call(element, tags)
  );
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
