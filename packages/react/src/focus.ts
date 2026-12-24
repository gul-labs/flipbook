import { get } from './pageNode';

type Tree = Document | ShadowRoot;
/** A tree, and the element it hangs on in the next one: a shadow host or an iframe. */
type Trees = ReadonlyArray<{ tree: Tree; host: Element | null }>;

const isDocument = (tree: Node): tree is Document => get(Node.prototype, 'nodeType', tree) === 9;

const hostOf = (tree: Tree): Element | null => {
  if (!isDocument(tree)) return get(ShadowRoot.prototype, 'host', tree);
  try {
    return get<Window | null>(Document.prototype, 'defaultView', tree)?.frameElement ?? null;
  } catch {
    return null; // The page around it is of another origin.
  }
};

/** The tree an attached `node` is in, and those around it. */
export function treesAround(node: Node): Trees {
  const trees: Array<{ tree: Tree; host: Element | null }> = [];
  let at: Node | null = node;
  while (at !== null) {
    const tree = Node.prototype.getRootNode.call(at) as Tree;
    const host = hostOf(tree);
    trees.push({ tree, host });
    at = host;
  }
  return trees;
}

/** What a tree says has the focus. A document whose focus is nowhere names its `body`. */
const activeIn = (tree: Tree): Element | null => {
  if (!isDocument(tree)) return get(ShadowRoot.prototype, 'activeElement', tree);
  const active = get<Element | null>(Document.prototype, 'activeElement', tree);
  return active === get(Document.prototype, 'body', tree) ? null : active;
};

/**
 * The element of the innermost tree that has the focus; `null` if nothing has,
 * `undefined` if something around that tree has.
 */
export function focusIn(trees: Trees): Element | null | undefined {
  let own: Element | null | undefined;
  let inner: { tree: Tree; host: Element | null; active: Element | null } | undefined;
  for (const next of trees) {
    const active = activeIn(next.tree);
    if (inner === undefined) own = active;
    else if (active === inner.host) {
      // The way in to the book, unless a shadow host has the focus itself. An
      // iframe is named also when nothing in its document has it.
      if (inner.active === null && !isDocument(inner.tree)) return undefined;
    } else if (active !== null || inner.active !== null) {
      // Something else; or an iframe goes on naming what it had.
      return undefined;
    }
    inner = { ...next, active };
  }
  // A frame that may not see the page around it can still tell that it has lost
  // the focus. The topmost document says so too when its window is not in use.
  const outermost = inner?.tree;
  if (outermost !== undefined && isDocument(outermost)) {
    const view = get<Window | null>(Document.prototype, 'defaultView', outermost);
    const isFrame = view !== null && view.parent !== view;
    if (isFrame && !Document.prototype.hasFocus.call(outermost)) return undefined;
  }
  return own;
}
