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
export const INTENDED = [
  {
    id: 'FB-D16',
    after: '3.2.5',
    summary:
      'a page that is soft now loses the --hard the engine gave it while it was a cover; its copy too',

    watch({ authoredClass }) {
      /** `p3`, also for its copy: `engine element 4 (p3(copy))`. */
      const pageIn = (what) =>
        /^class of (?:engine element \d+ \()?(p\d+)(?:\(copy\)\))?$/.exec(what)?.[1];
      const authoredHard = (page) => words(authoredClass.get(page)).includes('--hard');
      /** Both density classes at once: what the release leaves on a former cover. */
      const stale = (text) => words(text).includes('--hard') && words(text).includes('--soft');

      return {
        step() {},
        allows({ what, word, before, now, step }) {
          const page = pageIn(what);
          return (
            page !== undefined &&
            word === '--hard' &&
            before === 1 &&
            now === 0 &&
            !authoredHard(page) &&
            stale(step.before.seen.get(what)) &&
            words(step.now.seen.get(what)).includes('--soft')
          );
        },
        missing({ now: next }) {
          return [...next.seen]
            .filter(([what, text]) => {
              const page = pageIn(what);
              return page !== undefined && !authoredHard(page) && stale(text);
            })
            .map(([what]) => ({ what, expected: 'no --hard beside --soft' }));
        },
      };
    },
  },
];
