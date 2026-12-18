#!/usr/bin/env node
// Lint canary: proves every ESLint plugin in eslint.config.mjs still REPORTS.
//
// Why this exists. eslint-plugin-react and eslint-plugin-jsx-a11y do not
// declare ESLint 10 in their peer ranges (docs/DEPENDENCIES.md). A plugin that
// silently stops reporting looks exactly like clean code: `pnpm lint` goes
// green either way. The same is true of typescript-eslint's type-aware rules
// if type information stops reaching them (the TypeScript hold). This check
// is the positive evidence the dependency standard asks for: one known
// violation per plugin, linted through the REAL config at a REAL path, and
// each must be reported by the expected rule.
//
// The canary is written into packages/react/src for the duration of the run,
// because that is the only path every plugin's `files` glob covers (jsx-a11y
// is scoped to packages/react/src and the examples), and the typed rules need
// the file to sit inside a tsconfig's `include`. It is removed in `finally`.
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const canary = join(root, 'packages/react/src/__lint-canary__.tsx');

// One violation per plugin (two for react-hooks, whose rules fail
// independently). Each line is the only thing on it that the named rule could
// report, so a hit cannot come from somewhere else in the file.
const source = `import { useEffect, useState } from 'react';

export function Canary(props: { count: number; on: boolean }) {
  if (props.on) {
    useState(0);
  }
  const [value] = useState(0);
  useEffect(() => {
    console.warn(value);
  }, []);
  void Promise.resolve();
  Promise.resolve(1);
  return (
    <div>
      {props.count && <span />}
      <img src="canary.png" />
    </div>
  );
}
`;

const EXPECTED = [
  { rule: 'react/jsx-no-leaked-render', plugin: 'eslint-plugin-react' },
  { rule: 'react-hooks/rules-of-hooks', plugin: 'eslint-plugin-react-hooks' },
  { rule: 'react-hooks/exhaustive-deps', plugin: 'eslint-plugin-react-hooks' },
  { rule: 'jsx-a11y/alt-text', plugin: 'eslint-plugin-jsx-a11y' },
  // Type-aware: reported only if type information reaches typescript-eslint.
  { rule: '@typescript-eslint/no-floating-promises', plugin: 'typescript-eslint (typed)' },
];

if (existsSync(canary)) {
  console.error(`FAIL: ${relative(root, canary)} already exists; refusing to overwrite it.`);
  process.exit(1);
}

let failures = 0;
try {
  writeFileSync(canary, source);
  const eslint = new ESLint({ cwd: root });
  const [result] = await eslint.lintFiles([canary]);
  const messages = result?.messages ?? [];

  const fatal = messages.filter((m) => m.fatal === true);
  for (const m of fatal) {
    console.error(`FAIL: fatal lint error at ${m.line}:${m.column}: ${m.message}`);
    failures++;
  }

  const seen = new Set(messages.map((m) => m.ruleId).filter((id) => id != null));
  for (const { rule, plugin } of EXPECTED) {
    if (seen.has(rule)) {
      console.log(`ok    ${rule} (${plugin})`);
    } else {
      console.error(`FAIL  ${rule} (${plugin}) did not report its canary violation`);
      failures++;
    }
  }
  if (failures > 0) {
    console.error('\nReported instead:');
    for (const m of messages) {
      console.error(`  ${m.line}:${m.column} ${m.ruleId ?? '(no rule)'}: ${m.message}`);
    }
  }
} finally {
  rmSync(canary, { force: true });
}

if (failures > 0) {
  console.error(`\nlint canary: ${failures} failure(s). A plugin is not reporting.`);
  process.exit(1);
}
console.log('lint canary: every plugin reported its violation.');
