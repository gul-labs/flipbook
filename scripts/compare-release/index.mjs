#!/usr/bin/env node
/**
 * Plays the same scripted sessions on the last released engine and on this one,
 * both from source, and compares everything they do to plain pages. Exits 1 on
 * a difference that `intended.mjs` does not predict. See docs/QUALITY.md.
 *
 * Usage: pnpm compare:release [--baseline <tag or commit>] [--engine <src dir>]
 *        COMPARE_RELEASE_BASELINE=<tag or commit> pnpm compare:release
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Worker } from 'node:worker_threads';
import semver from 'semver';
import { INTENDED } from './intended.mjs';
import { BOOKS, SCRIPTS } from './sessions.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const CORE = path.join(ROOT, 'packages/core');
const TAG_PREFIX = '@gullabs/flipbook-core@';

const git = (...args) =>
  execFileSync('git', args, { cwd: ROOT, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });

function fail(message) {
  console.error(message);
  process.exit(1);
}

/**
 * The newest release tag up to the version in package.json. That version is the
 * last release until the next one is prepared, and the next one afterwards; the
 * tag on HEAD is left out, or a release would be compared with itself.
 */
function lastRelease() {
  const { version } = JSON.parse(readFileSync(path.join(CORE, 'package.json'), 'utf8'));
  const onHead = git('tag', '--points-at', 'HEAD').toString().split('\n');
  const versions = git('tag', '-l', `${TAG_PREFIX}*`)
    .toString()
    .split('\n')
    .filter((tag) => tag !== '' && !onHead.includes(tag))
    .map((tag) => tag.slice(TAG_PREFIX.length))
    .filter((v) => semver.valid(v) !== null && semver.lte(v, version));

  if (versions.length === 0) {
    fail(
      `compare:release: no release tag (${TAG_PREFIX}<version>, up to ${version}) in this checkout.\n` +
        'A shallow clone has none. Get them with `git fetch --tags`, or name a commit with --baseline.',
    );
  }
  return `${TAG_PREFIX}${semver.rsort(versions)[0]}`;
}

/** Unpack the engine source of `ref` into `directory`. */
function checkOut(ref, directory) {
  // By way of a file: `tar` may stop at the end mark, before the padding after it,
  // and writing the rest to its standard input then fails now and again (EPIPE).
  const archive = `${directory}.tar`;
  try {
    git(
      'archive',
      '--format=tar',
      `--output=${archive}`,
      ref,
      'packages/core/src',
      'packages/core/package.json',
    );
  } catch (error) {
    fail(
      `compare:release: cannot read the engine of "${ref}" from git.\n` +
        `${error.stderr ?? error}\nA shallow clone lacks it: \`git fetch --tags\`.`,
    );
  }
  mkdirSync(directory);
  execFileSync('tar', ['-xf', archive, '-C', directory]);
  return path.join(directory, 'packages/core');
}

/** esbuild is tsup's, as in scripts/quality.mjs. */
async function bundle(sourceDirectory) {
  const esbuild = createRequire(
    createRequire(path.join(CORE, 'package.json')).resolve('tsup'),
  ).resolve('esbuild');
  const { build } = await import(pathToFileURL(esbuild).href);
  const { outputFiles } = await build({
    entryPoints: [path.join(sourceDirectory, 'index.ts')],
    // The same compiler settings for both, wherever the source lies.
    tsconfig: path.join(CORE, 'tsconfig.json'),
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'flipbookEngine',
    target: 'es2020',
    logLevel: 'error',
  });
  return outputFiles[0].text;
}

let nextBook = 0;

function run(workerData) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), { workerData });
    worker.on('message', ({ result }) => {
      if (result) resolve(result);
      else worker.postMessage(nextBook < BOOKS.length ? nextBook++ : null);
    });
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error(`a worker stopped early (${code})`)));
  });
}

const { values: options } = parseArgs({
  options: { baseline: { type: 'string' }, engine: { type: 'string' } },
});
const started = performance.now();
const ref = options.baseline ?? (process.env.COMPARE_RELEASE_BASELINE || lastRelease());
const currentSource = path.resolve(options.engine ?? path.join(CORE, 'src'));

const temporary = mkdtempSync(path.join(tmpdir(), 'flipbook-compare-release-'));
// On exit, not in a `finally`: `fail` ends the process, which skips those.
process.on('exit', () => rmSync(temporary, { recursive: true, force: true }));
const directory = checkOut(ref, path.join(temporary, 'baseline'));
const { version: baselineVersion } = JSON.parse(
  readFileSync(path.join(directory, 'package.json'), 'utf8'),
);
const baseline = await bundle(path.join(directory, 'src'));
const current = await bundle(currentSource);

const active = INTENDED.filter(({ after }) => semver.lte(baselineVersion, after));
const retired = INTENDED.filter((entry) => !active.includes(entry));

const results = await Promise.all(
  Array.from({ length: Math.max(1, Math.min(8, availableParallelism())) }, () =>
    run({ baseline, current, activeIds: active.map(({ id }) => id) }),
  ),
);

const total = (key) => results.reduce((sum, result) => sum + result[key], 0);
const groups = new Map();
for (const result of results) {
  for (const [cause, group] of Object.entries(result.groups)) {
    const known = groups.get(cause);
    if (known) {
      known.count += group.count;
      known.sessions += group.sessions;
    } else groups.set(cause, { ...group });
  }
}
const unexplained = [...groups].filter(([, { intended }]) => !intended);

console.log(
  `Compared ${options.engine ?? 'packages/core/src'} with ${ref}: ` +
    `${total('sessions')} sessions, ${total('steps')} steps, ${total('differing')} sessions differ ` +
    `(${((performance.now() - started) / 1000).toFixed(1)} s).`,
);

console.log('\nIntended differences:');
for (const { id, summary } of active) {
  const { count = 0, sessions = 0 } = groups.get(id) ?? {};
  console.log(`  ${id}\n    ${summary}\n    ${count} differences in ${sessions} sessions`);
}
if (active.length === 0) console.log('  none');
for (const { id, after } of retired) {
  console.log(`  ${id}: switched off, ${after} is older than the baseline. Delete the entry.`);
}

const problems = [];

if (unexplained.length > 0) {
  console.log('\nDifferences nobody declared:');
  for (const [cause, { count, sessions, example }] of unexplained) {
    const { where } = example;
    console.log(
      `  ${cause.slice(2)}: ${count} in ${sessions} sessions. First one:\n` +
        `    session  ${where.script}\n` +
        `    book     ${JSON.stringify(where.book)}\n` +
        `    step     ${where.step}\n` +
        `    ${example.what}\n` +
        `      release  ${example.before ?? '(not there)'}\n` +
        `      now      ${example.now ?? '(not there)'}`,
    );
  }
  problems.push(
    'The engine treats plain pages differently from the last release. Fix it, or declare it in scripts/compare-release/intended.mjs.',
  );
}

const unused = active.filter(({ id }) => !groups.has(id));
if (unused.length > 0) {
  problems.push(
    `Declared but not seen: ${unused.map(({ id }) => id).join('; ')}. The change is gone, or the entry no longer describes it.`,
  );
}

// The comparison is only worth something if both books opened and turned.
const expected = BOOKS.length * Object.keys(SCRIPTS).length;
const unusable = results.flatMap((result) => result.unusable);
if (total('sessions') !== expected || total('turns') < expected || unusable.length > 0) {
  problems.push(
    `The harness is broken: ${total('sessions')} of ${expected} sessions, ${total('turns')} steps with a flip, ` +
      `${unusable.length} books did not open.\n${unusable.slice(0, 3).join('\n')}`,
  );
}

if (problems.length > 0) {
  console.error(`\n${problems.join('\n')}`);
  process.exit(1);
}
console.log('\nNo other difference.');
