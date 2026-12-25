// Fails when the working tree holds a file that only `.git/info/exclude` hides.
//
// `.git/info/exclude` hides a file from `git status` on one machine and from
// nothing else. `prettier --check .`, ESLint and every other tool that walks
// the tree still read it. A handoff note excluded that way sat in the repo
// root for a month; it never appeared in `git status`, and it failed
// `quality:ci` in the primary checkout with a formatting error about a file
// nobody could see. Local notes belong in `.local/`, which `.gitignore` covers
// and which those tools therefore skip.
//
// A clean clone has no such file, so this is silent in CI.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const list = (text) => text.split('\0').filter(Boolean);

const exclude = git('rev-parse', '--path-format=absolute', '--git-path', 'info/exclude');

// Hidden by info/exclude ...
const hidden = existsSync(exclude)
  ? list(git('ls-files', '--others', '--ignored', '-z', `--exclude-from=${exclude}`))
  : [];
// ... but not by a committed .gitignore, which is what the other tools honour.
// Asked only about the hidden files: the whole ignored set includes node_modules.
const covered = new Set(
  hidden.length > 0
    ? list(
        git(
          'ls-files',
          '--others',
          '--ignored',
          '-z',
          '--exclude-per-directory=.gitignore',
          '--',
          ...hidden.map((file) => `:(literal)${file}`),
        ),
      )
    : [],
);
const stray = hidden.filter((file) => !covered.has(file));

if (stray.length > 0) {
  console.error(
    'Local-only files are hidden from git by .git/info/exclude but are still read\n' +
      'by prettier, ESLint and the rest of the gate:\n',
  );
  for (const file of stray) console.error(`  ${file}`);
  console.error(
    '\nMove them into .local/ (ignored by .gitignore, so every tool skips it) or\n' +
      'delete them, and remove their lines from .git/info/exclude. If one of them\n' +
      'is not yours, ask its owner first (AGENTS.md, "Workflow").',
  );
  process.exit(1);
}
console.log('local files: none hidden only by .git/info/exclude');
