/**
 * Differences from the last release that are meant.
 *
 * An entry names the defect or the changelog line, and `after`: the last release
 * that does NOT have the change. Once the baseline is newer than that, the entry
 * is switched off, and should be deleted.
 *
 * `watch(session)` returns `{ step, allows }`. `step(record)` sees every step
 * before its differences are judged; `allows(difference)` says whether one is
 * this change. Pin BOTH sides, the old value and the new one, to what the change
 * predicts. "Something about the order changed" would hide every later defect in
 * the order. An entry that explains nothing fails the run.
 */

const words = (text) => (text ?? '').split(' ').filter(Boolean);
const sameWords = (a, b) => [...a].sort().join(' ') === [...b].sort().join(' ');
const isCopy = (name) => name.endsWith('(copy)');

export const INTENDED = [
  {
    id: 'FB-D5',
    after: '3.2.3',
    summary: 'a page added by updateFromHtml goes in at its place, not after everything else',

    // Both orders are predicted from the page lists alone. jsdom has no
    // `moveBefore`, so pages already in the book keep their order.
    watch() {
      let before = [];
      let now = [];

      return {
        step({ call, before: old }) {
          if (call === null) return;
          const list = call.pages;

          if (call.method === 'loadFromHTML') {
            // A new block: the pages, then the engine's four shadows. The same in both.
            const shadows = words(old.seen.get('order in block')).filter(
              (name) => name.startsWith('stf__') && !isCopy(name),
            );
            before = [...list, ...shadows];
            now = [...before];
          } else if (call.method === 'updateFromHtml') {
            const stays = (name) => name.startsWith('stf__') || list.includes(name);
            before = before.filter(stays);
            before.push(...list.filter((page) => !before.includes(page)));
            now = now.filter(stays);
            list.forEach((page, i) => {
              if (now.includes(page)) return;
              now.splice(i === 0 ? 0 : now.indexOf(list[i - 1]) + 1, 0, page);
            });
          } else if (call.method === 'clear' || call.method === 'destroy') {
            before = before.filter((name) => name.startsWith('stf__'));
            now = now.filter((name) => name.startsWith('stf__'));
          }
        },
        allows({ what, before: old, now: next }) {
          if (what !== 'order in block') return false;
          // The copy of a turning page is always the last child.
          const copies = words(old).filter(isCopy);
          return old === [...before, ...copies].join(' ') && next === [...now, ...copies].join(' ');
        },
      };
    },
  },
  {
    id: 'CHANGELOG 3.2.4, "Pages handed back during a turn"',
    after: '3.2.3',
    summary: 'clear() and destroy() during a landscape turn leave no --hard / --soft on a page',

    watch({ book, authoredClass }) {
      /** Page to the class the old engine left on it. */
      const left = new Map();
      let handedBackMidTurn = false;
      let turning = false;

      return {
        step({ call, before: old }) {
          handedBackMidTurn =
            turning &&
            book.orientation === 'landscape' &&
            (call?.method === 'clear' || call?.method === 'destroy');
          turning = old.seen.get('isAnimating') === 'true';
        },
        allows({ what, before: old, now: next, step }) {
          const page = /^class of (p\d+)$/.exec(what)?.[1];
          if (page === undefined) return false;

          const inBook = step.now.seen.get(`parent of ${page}`) === 'stf__block';
          if (inBook) {
            // Refilled: the class that was left is still there, so the engine's
            // own come after it. Same classes, other order.
            return left.has(page) && sameWords(words(old), words(next));
          }

          // Handed back: what it has now is the author's, and it had exactly one
          // class more. (An authored engine name may be missing, in both alike.)
          const own = words(next);
          const authored = words(authoredClass.get(page));
          const extra = words(old).filter((name) => !own.includes(name));
          if (extra.length !== 1 || !['--hard', '--soft'].includes(extra[0])) return false;
          if (authored.includes(extra[0]) || !own.every((name) => authored.includes(name))) {
            return false;
          }
          if (!sameWords(words(old), [...own, extra[0]])) return false;

          if (handedBackMidTurn) left.set(page, extra[0]);
          return left.get(page) === extra[0];
        },
      };
    },
  },
];
