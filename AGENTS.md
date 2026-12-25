# Agent guide

Rules for AI coding agents. [`CONTRIBUTING.md`](CONTRIBUTING.md) has the setup
details, the other scripts and the licensing of contributions.

This repository is public. Keep private paths, internal project names,
credentials and personal data out of code, docs, commits and pull requests.

## Project

A maintained fork of the abandoned `page-flip@2.0.7` and `react-pageflip@2.0.3`,
published as `@gullabs/flipbook-core` and `@gullabs/react-flipbook`. It fixes
upstream bugs inside the engine, not from outside. To see what the fork changed,
diff against the tags `upstream-page-flip-2.0.7` and
`upstream-react-pageflip-2.0.3`.

`react` depends on `core`, never the reverse. Core has zero runtime
dependencies.

- Before editing `packages/core`, read
  [`packages/core/AGENTS.md`](packages/core/AGENTS.md).
- Before editing `packages/react`, read
  [`packages/react/AGENTS.md`](packages/react/AGENTS.md).

## Commands

```bash
pnpm install       # Node 26 (.nvmrc)
pnpm quality       # fast loop: preflight, build, typecheck, lint, unit tests
pnpm quality:ci    # the merge bar; CI's `verify` job runs exactly this
pnpm exec playwright install chromium webkit   # once, before the first e2e run
pnpm test:e2e      # builds what it needs
pnpm vitest run packages/core/tests/portrait-back.test.ts
pnpm vitest run --project react -t 'reduced motion'
```

- Unit tests and the Playwright books run `src/`, through aliases. Only
  `fixtures/isolated-consumer`, `pnpm test:packed` and the Next.js example use
  the built packages, so a green unit or e2e run says nothing about `dist/`.
- CI compares the Linux golden screenshots, so new macOS ones alone fail it.
  Before regenerating any, read [`e2e/README.md`](e2e/README.md).

## Workflow

- `main` is the integration branch; there is no `develop`. Work on a short-lived
  branch and open a pull request, which is squash-merged. Only the maintainer
  merges.
- Run `pnpm quality:ci` before you push or hand back. The git hooks run less.
- Local-only files go in `.local/`. Do not hide them with `.git/info/exclude`:
  prettier and ESLint still read them, and `pnpm check:local-files` fails.
- Put every behavior change in the commit message. One that users can see also
  gets an entry in the root `CHANGELOG.md` (written by hand) and a changeset
  (`pnpm exec changeset`). An engine fix names its upstream issue.
- Every public API change, types included, gets a `MIGRATION.md` entry. Mark a
  member that is public only for internal wiring `@internal`.
- Record a defect you notice outside your task in `docs/TODO.md`, with
  `file:line` and how it fails. Do not fix it in passing.

## Tests and gates

- Revert-prove every fix: write the test, revert the fix, check that the revert
  landed, watch the test fail, restore. Then try a subtly wrong fix and confirm
  the test still fails. Put what you reverted and what the failure said in the
  commit message. Many tests here once passed against broken code.
- If you cannot make a test discriminate, say so. Do not loosen the assertion,
  and do not stub the mechanism under test.
- jsdom has passed while the live book was broken. After touching turning, the
  fold, or how React and the engine share DOM nodes, also run `pnpm test:e2e`.
- A new check goes into `quality:ci`, and you have seen it fail.
- Every published file needs a check that reads it as a user's tool would.
  "It exists" and "the option is set" are not checks.
- Coverage floors and lint severity only move toward strict.

## Maintainer decisions

Propose these, then stop. A justification in a commit message is not approval.

- Licensing. Core is MPL-2.0 and the rest MIT by the maintainer's decision; do
  not change it back. `LICENSE` and `NOTICE` keep the upstream MIT notices
  verbatim, and the README keeps its "forked from" attribution.
- Versions, release timing, publishing and deprecation.
- The public API. Published packages make every change one-way.
  [`docs/API-CONTRACT.md`](docs/API-CONTRACT.md) has the contract and, in §3,
  the ideas already rejected.
- Size ceilings, and anything that changes what a consumer is legally obliged
  to do.

Any other taste call is a recommendation, not a question that blocks the work.

## Read before changing

| Subject                                                  | Read                                                     |
| -------------------------------------------------------- | -------------------------------------------------------- |
| Any dependency, TypeScript, ESLint or pnpm setting       | [`docs/DEPENDENCIES.md`](docs/DEPENDENCIES.md)           |
| Bundle size, or a red `size` or `compare:release`        | [`docs/QUALITY.md`](docs/QUALITY.md)                     |
| Release workflow (CI publishes; never a workstation)     | [`RELEASING.md`](RELEASING.md)                           |
| Video, audio or embedded players in pages                | [`docs/MEDIA-PAGES.md`](docs/MEDIA-PAGES.md)             |
| Something that looks like a bug but may be a known limit | [`docs/KNOWN-LIMITATIONS.md`](docs/KNOWN-LIMITATIONS.md) |
