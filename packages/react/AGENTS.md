# React binding rules

For `packages/react`. The root [`AGENTS.md`](../../AGENTS.md) applies too. If the
change relies on turn, RTL or settings behavior, also read
[`packages/core/AGENTS.md`](../core/AGENTS.md).

- React owns the page elements; the engine borrows them. They are portalled into
  `.stf__block` so that React's recorded parent is the real one. Never empty
  `.stf__block` or reparent a node React rendered: `UI.updateItems` adopts and
  releases leaves one at a time. The symptom of getting this wrong is
  `NotFoundError` when a child is removed.
- The mount effect calls `loadFromHTML([])` first, so the portal has a target.
  Pages arrive through `updateFromHtml`, after the event handlers are bound. Do
  not reorder these.
- The effects in `HTMLFlipBook.tsx` that build the engine, load pages, push live
  settings and drive the controlled `page` prop are separate on purpose.
- A re-render with the same page nodes must not rebuild the collection: every
  flip re-renders the parent, and a rebuild tears the book down mid-turn. It is
  rebuilt only when the nodes change by reference (`loadedNodes`); handlers
  dispatch through a ref.
- Page nodes are collected into index-keyed slots (`slotsRef`), not in call
  order. A missing one throws `DETACHED_PAGE`.
- Only `hardCovers`, `initialPage` and `injectStyles` remount the engine
  (`remountKeyOf`). `width`, `height` and `sizing` are live.
- `react` and `react-dom` stay peer dependencies (`>=18`), and the shipped types
  must resolve under pnpm's isolated `node_modules`.
- Do not add a `paths` mapping to `tsconfig.json`: tsup reads it for the types
  build. The mapping to `src/` belongs in `tsconfig.tests.json`.
