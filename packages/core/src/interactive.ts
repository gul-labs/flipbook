/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { isElement } from './dom';

/**
 * Interactive targets that should not start a page fold (UX-003).
 *
 * `*|href` covers the links inside an SVG as well: `xlink:href` lives in a
 * namespace, and a plain `[href]` matches only attributes without one.
 */
export const FLIPBOOK_INTERACTIVE_SELECTOR =
  'a[*|href],area[href],button,input,textarea,select,summary,label,[contenteditable],[role=button],[role=link],[role=tab],[role=checkbox],[role=radio],[role=switch],[role=slider],[role=textbox],[role=combobox],video[controls],audio[controls],iframe,embed,object';

export function isInteractivePointerTarget(t: EventTarget | null): boolean {
  return isElement(t) && !!Element.prototype.closest.call(t, FLIPBOOK_INTERACTIVE_SELECTOR);
}
