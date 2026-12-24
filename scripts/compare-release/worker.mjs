/** Plays its share of the sessions on both engines and judges the differences. */
import { parentPort, workerData } from 'node:worker_threads';
import { JSDOM } from 'jsdom';
import { INTENDED } from './intended.mjs';
import { BOOKS, SCRIPTS, play, prepareWindow } from './sessions.mjs';

const { baseline, current, activeIds, share, shares } = workerData;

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

function record(cause, difference, where) {
  const kind = difference.what.replace(/\bp\d+/g, 'a page').replace(/element \d+/, 'element');
  const group = (result.groups[cause ?? `? ${kind}`] ??= {
    intended: cause !== null,
    count: 0,
    sessions: 0,
    lastSession: -1,
    example: { ...difference, where, step: undefined },
  });
  group.count += 1;
  if (group.lastSession !== result.sessions) {
    group.lastSession = result.sessions;
    group.sessions += 1;
  }
}

BOOKS.forEach((book, i) => {
  if (i % shares !== share) return;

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
      const step = { name: old.name, call: old.call, before: old, now: next };
      for (const watcher of watchers) watcher.step(step);
      result.steps += 1;
      if (next.seen.get('events').includes('flip {')) result.turns += 1;

      for (const what of new Set([...old.seen.keys(), ...next.seen.keys()])) {
        const difference = { what, before: old.seen.get(what), now: next.seen.get(what), step };
        if (difference.before === difference.now) continue;
        differs = true;
        const cause = watchers.find((watcher) => watcher.allows(difference));
        record(cause?.id ?? null, difference, {
          script: name,
          book,
          step: `${n + 1}, ${old.name}`,
        });
      }
    });
    if (differs) result.differing += 1;
  }
});

parentPort.postMessage(result);
