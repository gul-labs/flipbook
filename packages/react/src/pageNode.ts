/**
 * What a page element is asked, read past the element itself. A custom element
 * can define any of these as its own, and a form's fields shadow the form's
 * members (`<input name="contains">`).
 */
export const { get } = Reflect as { get: <T>(target: object, name: string, receiver: Node) => T };

export const parentOf = (page: Node): ParentNode | null => get(Node.prototype, 'parentNode', page);

export const isAttached = (page: Node): boolean => get(Node.prototype, 'isConnected', page);

export const holds = (page: Node, node: Node | null): boolean =>
  Node.prototype.contains.call(page, node);

/** An attribute of it, or `null`. */
export const attributeOf = (page: Element, name: string): string | null =>
  Element.prototype.getAttribute.call(page, name);

export const dropAttribute = (page: Element, name: string): void => {
  Element.prototype.removeAttribute.call(page, name);
};

/** Out of reach: of the pointer, the Tab key and `focus()`. */
export const makeInert = (page: Element): void => {
  Element.prototype.setAttribute.call(page, 'inert', '');
};
