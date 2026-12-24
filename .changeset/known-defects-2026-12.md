---
'@gullabs/flipbook-core': patch
'@gullabs/react-flipbook': patch
---

Fixes for the defects the 3.2.3 audit had only recorded.

Core: a drag folds the page it was pressed on, also after a fast flick or with the mouse resting on another corner; the portrait fold copy keeps scroll offsets and `<select>` choices; Tab and screen-reader order follows the page order after `updateFromHtml` (kept pages are reordered only where the browser has `moveBefore`); books in a shadow root or an iframe get their styles and recognise controls; each listener gets its own event data; a `PageFlipError` thrown by a listener during `flipNext` / `flipPrev` reaches the caller; `destroy()` from a listener during a load no longer throws; a page that loads other pages while it is adopted no longer loses pages; `updateSettings` ignores `undefined` for construction-time settings.

React: instant turns requested from the opening `onPageChange` are refused instead of being shown and undone; a `style` changed together with `hardCovers` wins; `lazyRadius` with component pages no longer loses a quick second turn, a drag or a press while the pages on screen are loaded.

The HTML engine grows to 74.71 kB raw / 19.21 kB brotli / 21.69 kB gzip.
