// Proves each published source map describes the file it sits beside.
//
// 3.2.6 and earlier shipped `index.js.map` for the engine as esbuild wrote it
// for the UNMINIFIED bundle (about 5,900 lines), next to a one-line minified
// `index.js`. Nothing failed: the map was valid JSON with real sources in it,
// and a debugger simply landed on the wrong code. A map can only be checked by
// following it, so this does that: it takes string literals from the generated
// file, follows the map to the original line, and requires the same text there.
//
// Run after `pnpm build`. No dependencies; the decoder below is the whole of
// the source-map v3 `mappings` format.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const FILES = [
  'packages/core/dist/index.js',
  'packages/core/dist/index.cjs',
  'packages/react/dist/index.js',
  'packages/react/dist/index.cjs',
];

// A literal has to be long enough to be unlikely on the wrong line by chance.
const MIN_LITERAL = 12;
// Minifiers join constant strings and move code, so a few literals have no
// original line holding the same text. A stale map resolves almost none.
const MIN_RESOLVED = 0.9;
const MIN_SAMPLES = 20;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Decodes `mappings` into one array of [genCol, source, origLine] per line. */
function decode(mappings) {
  const lines = [];
  let source = 0;
  let origLine = 0;
  for (const line of mappings.split(';')) {
    const segments = [];
    let genCol = 0;
    for (const segment of line.split(',')) {
      if (segment === '') continue;
      const fields = [];
      let value = 0;
      let shift = 0;
      for (const char of segment) {
        const digit = B64.indexOf(char);
        if (digit < 0) throw new Error(`bad base64 character ${JSON.stringify(char)}`);
        value += (digit & 31) << shift;
        if (digit & 32) {
          shift += 5;
        } else {
          fields.push(value & 1 ? -(value >> 1) : value >> 1);
          value = 0;
          shift = 0;
        }
      }
      genCol += fields[0];
      if (fields.length >= 4) {
        source += fields[1];
        origLine += fields[2];
        segments.push([genCol, source, origLine]);
      }
    }
    lines.push(segments);
  }
  return lines;
}

/** The last segment at or before `col`, which is how a debugger reads a map. */
function lookup(segments, col) {
  let low = 0;
  let high = segments.length - 1;
  let found = null;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (segments[mid][0] <= col) {
      found = segments[mid];
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

export function checkSourceMap(code, map) {
  const problems = [];
  const generated = code.split('\n');
  const decoded = decode(map.mappings);

  if (!Array.isArray(map.sourcesContent) || map.sourcesContent.length !== map.sources.length) {
    return {
      problems: ['the map carries no sourcesContent to check against'],
      resolved: 0,
      samples: 0,
    };
  }
  const sources = map.sourcesContent.map((text) => (text ?? '').split('\n'));

  decoded.forEach((segments, index) => {
    if (segments.length === 0) return;
    const line = generated[index];
    if (line === undefined) {
      problems.push(`the map describes line ${index + 1}; the file has ${generated.length}`);
      return;
    }
    const last = segments[segments.length - 1][0];
    if (last > line.length) {
      problems.push(
        `the map points at column ${last} of line ${index + 1}, which has ${line.length}`,
      );
    }
  });
  if (problems.length > 0) return { problems: problems.slice(0, 5), resolved: 0, samples: 0 };

  let samples = 0;
  let resolved = 0;
  // Plain words only. A pattern that allowed punctuation paired the closing
  // quote of one string with the opening quote of the next in minified code
  // (`",INVALID_PAGE:"`) and so tested text that is not a literal at all.
  const literal = /(["'])([A-Za-z][\w .-]{11,})\1/g;
  generated.forEach((line, index) => {
    const segments = decoded[index] ?? [];
    for (const match of line.matchAll(literal)) {
      const text = match[2];
      if (text.length < MIN_LITERAL) continue;
      samples += 1;
      const segment = lookup(segments, match.index);
      if (segment === null) continue;
      const original = sources[segment[1]]?.[segment[2]];
      if (original !== undefined && original.includes(text)) resolved += 1;
    }
  });

  if (samples < MIN_SAMPLES) {
    problems.push(`only ${samples} string literals to follow; need ${MIN_SAMPLES} for a verdict`);
  } else if (resolved / samples < MIN_RESOLVED) {
    problems.push(
      `${resolved} of ${samples} string literals lead to an original line holding the same text ` +
        `(need ${Math.round(MIN_RESOLVED * 100)}%)`,
    );
  }
  return { problems, resolved, samples };
}

function main() {
  let failed = false;
  for (const file of FILES) {
    const path = join(root, file);
    const label = relative(root, path);
    if (!existsSync(path) || !existsSync(`${path}.map`)) {
      console.error(`${label}: missing the file or its .map. Run \`pnpm build\` first.`);
      failed = true;
      continue;
    }
    const code = readFileSync(path, 'utf8');
    const map = JSON.parse(readFileSync(`${path}.map`, 'utf8'));
    const { problems, resolved, samples } = checkSourceMap(code, map);
    if (problems.length > 0) {
      failed = true;
      console.error(`${label}: the source map does not describe this file.`);
      for (const problem of problems) console.error(`  ${problem}`);
    } else {
      console.log(`${label}: source map follows ${resolved} of ${samples} string literals`);
    }
  }
  if (failed) {
    console.error(
      '\nA published map that points at the wrong code is worse than none. For the\n' +
        'engine, see `sourceMap` in packages/core/tsup.config.ts.',
    );
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
