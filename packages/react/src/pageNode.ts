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
