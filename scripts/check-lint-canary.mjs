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

// The source is built from rows, so each check's line number comes from its
// position here, not from parsing comments. `expect` names the rule that must
// report that line; `clean` names a rule that must NOT (a control, so a rule
// that fires on everything, or on the wrong construct, cannot pass).
const rows = [
  { code: "import { useEffect, useState } from 'react';" },
  { code: '' },
  { code: 'export function Canary(props: { count: number; on: boolean }) {' },
  { code: '  if (props.on) {' },
  { code: '    useState(0);', expect: 'react-hooks/rules-of-hooks' },
  { code: '  }' },
  { code: '  const [value] = useState(0);' },
  { code: '  useEffect(() => {' },
  { code: '    console.warn(value);' },
  { code: '  }, []);', expect: 'react-hooks/exhaustive-deps' },
  { code: '  void Promise.resolve();', clean: '@typescript-eslint/no-floating-promises' },
  { code: '  Promise.resolve(1);', expect: '@typescript-eslint/no-floating-promises' },
  { code: '  return (' },
  { code: '    <div>' },
  { code: '      {props.count && <span />}', expect: 'react/jsx-no-leaked-render' },
  { code: '      <img src="canary.png" />', expect: 'jsx-a11y/alt-text' },
  { code: '    </div>' },
  { code: '  );' },
  { code: '}' },
];
const source = `${rows.map((r) => r.code).join('\n')}\n`;

const PLUGIN = {
  'react/jsx-no-leaked-render': 'eslint-plugin-react',
  'react-hooks/rules-of-hooks': 'eslint-plugin-react-hooks',
  'react-hooks/exhaustive-deps': 'eslint-plugin-react-hooks',
  'jsx-a11y/alt-text': 'eslint-plugin-jsx-a11y',
  '@typescript-eslint/no-floating-promises': 'typescript-eslint (type-aware)',
};

const expected = rows.flatMap((r, i) => (r.expect ? [{ rule: r.expect, line: i + 1 }] : []));
const clean = rows.flatMap((r, i) => (r.clean ? [{ rule: r.clean, line: i + 1 }] : []));
const covered = new Set(expected.map((e) => e.rule));
for (const rule of Object.keys(PLUGIN)) {
  if (!covered.has(rule)) throw new Error(`canary has no expected violation for ${rule}`);
}
if (clean.length === 0) throw new Error('canary has no clean control');
// A control is only meaningful for a rule that is also shown to fire: a
// misspelt rule id would never be reported, so its control would always pass.
for (const { rule } of clean) {
  if (!covered.has(rule)) throw new Error(`clean control names ${rule}, which nothing expects`);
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
