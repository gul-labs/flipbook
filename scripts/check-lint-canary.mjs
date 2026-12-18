#!/usr/bin/env node
// Lint canary: proves every ESLint plugin in eslint.config.mjs still REPORTS.
//
// Why this exists. eslint-plugin-react and eslint-plugin-jsx-a11y do not
// declare ESLint 10 in their peer ranges (docs/DEPENDENCIES.md). A plugin that
// silently stops reporting looks exactly like clean code: `pnpm lint` goes
// green either way. The same is true of typescript-eslint's type-aware rules
// if type information stops reaching them (the TypeScript hold). This check
// is the positive evidence the dependency standard asks for: one known
// violation per plugin, linted through the REAL config, and each must be
// reported by the expected rule ON THE EXPECTED LINE, with a clean control
// line that must stay clean.
//
// Nothing is written to disk. The source is linted with `lintText` under the
// path of an existing file in packages/react/src: the only directory every
// plugin's `files` glob covers (jsx-a11y is scoped to packages/react/src and
// the examples), and one inside a tsconfig `include`, so the typed rules get
// type information for the text given here, not for the file on disk.
import { existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const hostPath = join(root, 'packages/react/src/HTMLFlipBook.tsx');

// Each `// @expect <rule>` marks the line that rule must be reported on.
// `// @clean <rule>` marks a line it must NOT be reported on: a control, so a
// rule that fires on everything (or on the wrong construct) cannot pass.
const source = `import { useEffect, useState } from 'react';

export function Canary(props: { count: number; on: boolean }) {
  if (props.on) {
    useState(0); // @expect react-hooks/rules-of-hooks
  }
  const [value] = useState(0);
  useEffect(() => {
    console.warn(value);
  }, []); // @expect react-hooks/exhaustive-deps
  void Promise.resolve(); // @clean @typescript-eslint/no-floating-promises
  Promise.resolve(1); // @expect @typescript-eslint/no-floating-promises
  return (
    <div>
      {props.count && <span />} {/* @expect react/jsx-no-leaked-render */}
      <img src="canary.png" /> {/* @expect jsx-a11y/alt-text */}
    </div>
  );
}
`;

const PLUGIN = {
  'react/jsx-no-leaked-render': 'eslint-plugin-react',
  'react-hooks/rules-of-hooks': 'eslint-plugin-react-hooks',
  'react-hooks/exhaustive-deps': 'eslint-plugin-react-hooks',
  'jsx-a11y/alt-text': 'eslint-plugin-jsx-a11y',
  '@typescript-eslint/no-floating-promises': 'typescript-eslint (type-aware)',
};

function markers(kind) {
  const out = [];
  source.split('\n').forEach((text, i) => {
    for (const m of text.matchAll(new RegExp(`@${kind} (\\S+?)(?=\\s|\\*/|$)`, 'g'))) {
      out.push({ rule: m[1], line: i + 1 });
    }
  });
  return out;
}

const expected = markers('expect');
const clean = markers('clean');
const covered = new Set(expected.map((e) => e.rule));
for (const rule of Object.keys(PLUGIN)) {
  if (!covered.has(rule)) throw new Error(`canary source has no @expect for ${rule}`);
}
if (!existsSync(hostPath)) {
  throw new Error(`${relative(root, hostPath)} is gone; point the canary at another file there.`);
}

const eslint = new ESLint({ cwd: root });
const [result] = await eslint.lintText(source, { filePath: hostPath });
const messages = result?.messages ?? [];
const at = (rule, line) => messages.some((m) => m.ruleId === rule && m.line === line);

let failures = 0;
for (const m of messages.filter((msg) => msg.fatal === true)) {
  console.error(`FAIL  fatal lint error at ${m.line}:${m.column}: ${m.message}`);
  failures++;
}
for (const { rule, line } of expected) {
  if (at(rule, line)) {
    console.log(`ok    ${rule} on line ${line} (${PLUGIN[rule]})`);
  } else {
    console.error(`FAIL  ${rule} (${PLUGIN[rule]}) did not report line ${line}`);
    failures++;
  }
}
for (const { rule, line } of clean) {
  if (at(rule, line)) {
    console.error(`FAIL  ${rule} reported the clean control on line ${line}`);
    failures++;
  } else {
    console.log(`ok    ${rule} leaves the control on line ${line} alone`);
  }
}

if (failures > 0) {
  console.error('\nReported:');
  for (const m of messages) {
    console.error(`  ${m.line}:${m.column} ${m.ruleId ?? '(no rule)'}: ${m.message}`);
  }
  console.error(`\nlint canary: ${failures} failure(s). A plugin is not reporting as expected.`);
  process.exit(1);
}
console.log('lint canary: every plugin reported its violation on the expected line.');
