/** Plays the books it is given on both engines and judges the differences. */
import { parentPort, workerData } from 'node:worker_threads';
import { JSDOM } from 'jsdom';
import { INTENDED } from './intended.mjs';
import { BOOKS, SCRIPTS, play, prepareWindow } from './sessions.mjs';

const { baseline, current, activeIds } = workerData;

/** Each engine gets a window of its own, so neither can lean on the other's. */
function stage(code) {
  const { window } = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
  const screen = prepareWindow(window);
  // The bundle is strict code, whose top-level names stay inside the `eval`.
  const { PageFlip } = window.eval(`${code}\nflipbookEngine;`);
  return { window, screen, PageFlip };
}

const stages = { before: stage(baseline), now: stage(current) };
const active = INTENDED.filter(({ id }) => activeIds.includes(id));

const result = { sessions: 0, steps: 0, turns: 0, differing: 0, unusable: [], groups: {} };

/** How often each word occurs. A lost, added or doubled class shows; the order does not. */
function countWords(text) {
  const counts = new Map();
  for (const word of (text ?? '').split(/\s+/).filter(Boolean)) {
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return counts;
}

/** What differs in one step. Classes are judged one by one, the rest as a whole. */
function* differences(old, next) {
  for (const what of new Set([...old.keys(), ...next.keys()])) {
    const [before, now] = [old.get(what), next.get(what)];
    if (before === now) continue;

    if (what.startsWith('class of ') && before !== undefined && now !== undefined) {
      const [had, has] = [countWords(before), countWords(now)];
      for (const word of new Set([...had.keys(), ...has.keys()])) {
        if (had.get(word) === has.get(word)) continue;
        yield {
          what,
          word,
          before: had.get(word) ?? 0,
          now: has.get(word) ?? 0,
          old: before,
          next: now,
        };
      }
    } else yield { what, before, now };
  }
}

function record(cause, difference, where) {
  const kind = difference.what.replace(/\bp\d+/g, 'a page').replace(/element \d+/, 'element');
  const name = difference.word === undefined ? kind : `${kind}, ${difference.word}`;
  const group = (result.groups[cause ?? `? ${name}`] ??= {
    intended: cause !== null,
    count: 0,
    sessions: 0,
    lastSession: -1,
    example: {
      what: difference.what,
      before: difference.old ?? difference.before,
      now: difference.next ?? difference.now,
      where,
    },
  });
  group.count += 1;
  if (group.lastSession !== result.sessions) {
    group.lastSession = result.sessions;
    group.sessions += 1;
  }
}

function compare(book) {
  for (const [name, script] of Object.entries(SCRIPTS)) {
    const before = play(stages.before, book, script);
    const now = play(stages.now, book, script);
    result.sessions += 1;

    // A harness whose book never opens compares nothing with nothing.
    for (const [which, { steps }] of Object.entries({ before, now })) {
      const [opened] = steps;
      const count = opened.seen.get('getPageCount');
      if (opened.seen.get('returned').startsWith('throws') || count !== String(book.count)) {
        result.unusable.push(`${which}: ${name} ${JSON.stringify(book)}`);
      }
    }

    const watchers = active.map(({ id, watch }) => ({
      id,
      ...watch({ book, authoredClass: before.authoredClass }),
    }));
    let differs = false;

    // Both logs come from the same script, so they have the same steps.
    before.steps.forEach((old, n) => {
      const next = now.steps[n];
      const after = before.steps[n + 1];
      const step = { name: old.name, call: old.call, before: old, now: next, after };
      for (const watcher of watchers) watcher.step(step);
      result.steps += 1;
      if (next.seen.get('events').includes('flip {')) result.turns += 1;

      const where = { script: name, book, step: `${n + 1}, ${old.name}` };
      for (const difference of differences(old.seen, next.seen)) {
        differs = true;
        const cause = watchers.find((watcher) => watcher.allows({ ...difference, step }));
        record(cause?.id ?? null, difference, where);
      }

      // And the other way round: a declared change that is missing here leaves
      // the two engines equal, which would pass for "no difference".
      for (const watcher of watchers) {
        for (const { what, expected } of watcher.missing(step)) {
          differs = true;
          record(
            null,
            {
              what: `${what}, without the change ${watcher.id}`,
              before: `expected ${expected}`,
              now: next.seen.get(what),
            },
            where,
          );
        }
      }
    });
    if (differs) result.differing += 1;
  }
}

// One book at a time, asked for when the last is done: they differ in length.
parentPort.on('message', (index) => {
  if (index === null) {
    parentPort.postMessage({ result });
    parentPort.close();
    return;
  }
  compare(BOOKS[index]);
  parentPort.postMessage({});
});
parentPort.postMessage({});
