/**
 * What has the focus, as seen from the tree `root` is in: an element of that
 * tree, or the one that has it in a tree around it, or `null` for nobody.
 *
 * `activeElement` of one tree does not tell. A shadow root answers `null` and an
 * iframe its `body` both when nobody has the focus and when an element outside
 * does. So each tree around has to agree that the focus is in this one.
 */
export function focusOwner(root: Node): Element | null {
  let scope = root.getRootNode() as Document | ShadowRoot;
  let owner = somebody(scope.activeElement);
  for (;;) {
    const host = 'defaultView' in scope ? frameOf(scope) : (scope.host as Element | undefined);
    if (host == null) return owner;
    scope = host.getRootNode() as Document | ShadowRoot;
    const active = somebody(scope.activeElement);
    // Not in here. Nobody in this tree either: it may still be further out.
    if (active === host) continue;
    if (active !== null) return active;
    owner = null;
  }
}

/** The iframe a document is in, if this page may know it. */
const frameOf = (tree: Document): Element | null => tree.defaultView?.frameElement ?? null;

/** A document whose focus is nowhere names its `body`, or its root element. */
const somebody = (active: Element | null | undefined): Element | null => {
  if (active == null) return null;
  const { body, documentElement } = active.ownerDocument;
  return active === body || active === documentElement ? null : active;
};
