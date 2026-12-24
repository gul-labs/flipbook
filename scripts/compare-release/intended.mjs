/**
 * Differences from the last release that are meant.
 *
 * An entry names the defect or the changelog line, and `after`: the last release
 * that does NOT have the change. Once the baseline is newer than that, the entry
 * is switched off, and should be deleted.
 *
 * `watch(session)` returns three functions. `step(record)` sees every step before
 * it is judged. `allows(difference)` says whether a difference is this change;
 * pin BOTH sides, the old value and the new one, to what the change predicts,
 * because "something about the order changed" would hide every later defect in the
 * order. `missing(record)` lists the places where the change was due and is not
 * there, which `allows` never hears about: the engines are then simply equal.
 *
 * A step has the logs `before` (the release) and `now`, and `after`: the release
 * one step later, for a change that only does something sooner.
 *
 * A class difference is one class of one element: `word`, and how often the
 * element had it `before` and has it `now`.
 */

const words = (text) => (text ?? '').split(' ').filter(Boolean);
const isCopy = (name) => name.endsWith('(copy)');
const isEngines = (name) => name.startsWith('stf__');
const pageOf = (what) => /^class of (p\d+)$/.exec(what)?.[1];

/** In the step of an `updateFromHtml`: the pages on screen after it. Else none. */
function shownByUpdate({ call, now }) {
  const visible = now.seen.get('getVisiblePages');
  return call?.method === 'updateFromHtml' && visible.startsWith('[')
    ? JSON.parse(visible).map((index) => call.pages[index])
    : [];
}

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
      // The copy of a turning page is always the last child.
      const withCopies = (order, seen) => [...order, ...words(seen).filter(isCopy)].join(' ');

      return {
        step({ call, before: old }) {
          if (call === null) return;
          const list = call.pages;

          if (call.method === 'loadFromHTML') {
            // A new block: the pages, then the engine's four shadows. The same in both.
            const shadows = words(old.seen.get('order in block')).filter(
              (name) => isEngines(name) && !isCopy(name),
            );
            before = [...list, ...shadows];
            now = [...before];
          } else if (call.method === 'updateFromHtml') {
            const stays = (name) => isEngines(name) || list.includes(name);
            before = before.filter(stays);
            before.push(...list.filter((page) => !before.includes(page)));
            now = now.filter(stays);
            list.forEach((page, i) => {
              if (now.includes(page)) return;
              now.splice(i === 0 ? 0 : now.indexOf(list[i - 1]) + 1, 0, page);
            });
          } else if (call.method === 'clear' || call.method === 'destroy') {
            before = before.filter(isEngines);
            now = now.filter(isEngines);
          }
        },
        allows({ what, before: old, now: next }) {
          return (
            what === 'order in block' &&
            old === withCopies(before, old) &&
            next === withCopies(now, old)
          );
        },
        missing({ now: next }) {
          const order = next.seen.get('order in block');
          const expected = withCopies(now, order);
          return order === undefined || order === expected
            ? []
            : [{ what: 'order in block', expected }];
        },
      };
    },
  },
  {
    id: 'CHANGELOG 3.2.4, "Focus after updateFromHtml"',
    after: '3.2.3',
    summary: 'the pages on screen have --shown when updateFromHtml returns, not one frame later',

    watch() {
      /** The pages on screen, in the one step the change is about. */
      let onScreen = [];

      return {
        step(step) {
          onScreen = shownByUpdate(step);
        },
        allows({ what, word, before, now }) {
          return word === '--shown' && before === 0 && now === 1 && onScreen.includes(pageOf(what));
        },
        missing({ now: next }) {
          return onScreen
            .map((page) => `class of ${page}`)
            .filter((what) => !words(next.seen.get(what)).includes('--shown'))
            .map((what) => ({ what, expected: '--shown' }));
        },
      };
    },
  },
  {
    id: 'CHANGELOG 3.2.4, "updateFromHtml from a requestAnimationFrame or ResizeObserver callback"',
    after: '3.2.3',
    summary:
      'the pages on screen are drawn when updateFromHtml returns, exactly as 3.2.3 draws them one frame later',

    watch() {
      let onScreen = [];
      /** The release after its next frame. Every scripted update has one frame of its own. */
      let drawn = null;

      return {
        step(step) {
          onScreen = shownByUpdate(step);
          drawn = step.after?.seen;
        },
        allows({ what, word, before, now }) {
          const [, kind, page] = /^(class|style|attributes) of (p\d+)$/.exec(what) ?? [];
          if (!onScreen.includes(page)) return false;
          if (kind === 'class') {
            return (
              word === '--simple' &&
              before === 0 &&
              now === 1 &&
              words(drawn.get(what)).includes(word)
            );
          }
          if (now !== drawn.get(what)) return false;
          // Of the attributes, only `style` is new.
          return (
            kind === 'style' ||
            before ===
              words(now)
                .filter((a) => a !== 'style')
                .join(' ')
          );
        },
        missing({ now: next }) {
          return onScreen.flatMap((page) => [
            ...['style', 'attributes']
              .map((kind) => `${kind} of ${page}`)
              .filter((what) => next.seen.get(what) !== drawn.get(what))
              .map((what) => ({ what, expected: drawn.get(what) })),
            ...[`class of ${page}`]
              .filter((what) => !words(next.seen.get(what)).includes('--simple'))
              .map((what) => ({ what, expected: '--simple' })),
          ]);
        },
      };
    },
  },
  {
    id: 'CHANGELOG 3.2.4, "Pages handed back during a turn"',
    after: '3.2.3',
    summary: 'clear() and destroy() during a landscape turn leave no --hard / --soft on a page',

    watch({ book, authoredClass }) {
      const DENSITY = ['--hard', '--soft'];
      /** Page to the density classes the old engine got wrong on it. */
      const wrong = new Map();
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
        allows({ what, word, before, now, step }) {
          const page = pageOf(what);
          if (page === undefined || !DENSITY.includes(word)) return false;
          if (step.now.seen.get(`parent of ${page}`) === 'stf__block') return false;

          // As the author wrote it now, and not before.
          const authored = words(authoredClass.get(page)).includes(word) ? 1 : 0;
          if (now !== authored || before !== 1 - authored) return false;

          if (handedBackMidTurn) wrong.set(page, [...(wrong.get(page) ?? []), word]);
          return wrong.get(page)?.includes(word) === true;
        },
        missing({ now: next }) {
          if (!handedBackMidTurn) return [];
          return [...authoredClass].flatMap(([page, authored]) => {
            const what = `class of ${page}`;
            const density = (text) =>
              DENSITY.filter((word) => words(text).includes(word)).join(' ');
            const expected = density(authored);
            return density(next.seen.get(what)) === expected
              ? []
              : [{ what, expected: expected || 'no density class' }];
          });
        },
      };
    },
  },
  {
    id: 'CHANGELOG 3.2.4, "Pages handed back": your own --hard / --soft',
    after: '3.2.3',
    summary:
      'a page handed back, or loaded again after an interrupted turn, has the --hard / --soft its author wrote on it, as after a first load',

    watch({ authoredClass }) {
      const DENSITY = ['--hard', '--soft'];
      /** In a book before, and loaded again since: it starts from its author's classes. */
      const reloaded = new Set();
      const loaded = new Set();
      let there = new Set();
      const inBook = (seen, page) => seen.get(`parent of ${page}`) === 'stf__block';

      return {
        step({ call, before: old }) {
          for (const page of call?.pages ?? []) {
            const handedOver = call.method === 'loadFromHTML' || !there.has(page);
            if (loaded.has(page) && handedOver) reloaded.add(page);
          }
          there = new Set([...authoredClass.keys()].filter((page) => inBook(old.seen, page)));
          for (const page of there) loaded.add(page);
        },
        allows({ what, word, before, now, step }) {
          const page = pageOf(what);
          return (
            page !== undefined &&
            DENSITY.includes(word) &&
            before === 0 &&
            now === 1 &&
            (!inBook(step.now.seen, page) || reloaded.has(page)) &&
            words(authoredClass.get(page)).includes(word)
          );
        },
        missing({ now: next }) {
          return [...authoredClass].flatMap(([page, authored]) => {
            const what = `class of ${page}`;
            const has = words(next.seen.get(what));
            return DENSITY.filter(
              (word) =>
                words(authored).includes(word) && !inBook(next.seen, page) && !has.includes(word),
            ).map((word) => ({ what, expected: word }));
          });
        },
      };
    },
  },
];
