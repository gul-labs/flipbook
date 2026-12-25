# Contributing

Thanks for looking. This monorepo holds the page-flip core and React wrapper maintained by [Gul Labs](https://github.com/gul-labs).

Only [@atifgul99](https://github.com/atifgul99) can push or merge to `main`. Everyone else works on a fork or a feature branch and opens a pull request.

## Dev setup

**Developing this repo: Node 26** (`.nvmrc`), which is what CI runs and what
the toolchain is verified on. The private root `package.json` declares the
range the locked dev tools support, `^22.22.2 || ^24.15.0 || >=26.0.0` (the
intersection of their own `engines`; jsdom, tsup, vitest and size-limit skip
the odd lines), but only 26 is exercised. Use `nvm use` / `fnm use` so local
Node matches CI. This is separate from what the **published** packages need:
`@gullabs/flipbook-core` and `@gullabs/react-flipbook` declare their own
`engines` (`>=22.18.0`), unchanged. CI's `engines-minimum` job builds on
Node 26 and then loads the packed packages on exactly Node 22.18.0 (Node ESM,
CJS and a `tsc` consumer), so that floor is exercised, not just declared.

Package manager is **pnpm 12.30.1** (see `packageManager` in the root
`package.json`; any pnpm on your PATH switches to it). pnpm settings live only
in `pnpm-workspace.yaml`. It refuses versions published less than a day ago
(`minimumReleaseAge`), so a just-released dependency cannot be added until it
has aged. Scripts do not install for you: with `verifyDepsBeforeRun: error`,
`pnpm <script>`, `pnpm exec`, the git hooks and the e2e web server stop with
`ERR_PNPM_VERIFY_DEPS_BEFORE_RUN` when `node_modules` is out of date (for
example after switching branches). Run `pnpm install` and retry.

```bash
pnpm install
pnpm build              # packages only
pnpm build:examples     # vanilla / vite-react / nextjs demos
pnpm build:all          # packages + examples
pnpm typecheck          # packages + examples
pnpm lint               # ESLint flat config, --max-warnings=0 (incl. examples)
pnpm test               # Vitest unit (core + react projects)
pnpm test:coverage      # v8 coverage + global floors (see vitest.config.ts)
pnpm test:coverage-areas  # per-file floors on Flip/UI/Render/React critical paths
pnpm compare:release    # plain pages behave as in the last release, except as declared (needs the release tags)
pnpm quality            # fast local: preflight + typecheck + lint + test
pnpm quality:ci         # **merge bar**: workflow guards + format + comparison with the last release + coverage + areas + build + size + isolated types + packed artifacts
pnpm quality:examples   # demo builds only
pnpm quality:full       # quality:ci + examples + full audit
```

### Which quality command?

| Command                 | When                                                                          |
| ----------------------- | ----------------------------------------------------------------------------- |
| `pnpm quality`          | Day-to-day while iterating on packages                                        |
| `pnpm quality:ci`       | Before opening a PR / ready-for-review — **same packages bar as CI `verify`** |
| `pnpm quality:examples` | When you touch `examples/*`                                                   |
| `pnpm quality:full`     | Optional full local sweep                                                     |

CI runs **`verify`** (`quality:ci` on packages) and a separate **`examples`** job (`quality:examples`). The release gate uses the packages bar only.

The Next.js example can flake on Node versions other than `.nvmrc`; pin Node 26 before blaming the library.

Demo-only Next lint rules (`@next/eslint-plugin-next`) are intentionally **not** in the monorepo ESLint config — examples share the React/TS bar (LINT-007).

## AI agents

If you are (or are directing) an AI coding agent, [`AGENTS.md`](AGENTS.md) is
mandatory reading: it holds the working standards this repo enforces, the
architecture and the invariants. `CLAUDE.md` only imports it.

## Principles

- Keep the public surface small. Breaking changes follow SemVer.
- Prefer focused diffs. One concern per PR.
- Do not commit secrets, live credentials, or customer payloads.
- Preserve upstream MIT attribution in `LICENSE` / `NOTICE`.
- Core stays **zero runtime dependencies**.

## Licensing of contributions

This repository is licensed per package: `packages/core` is **MPL-2.0**,
`packages/react` and everything else is **MIT**.

Contributions are inbound=outbound: by opening a pull request you agree your
contribution is licensed under the same license as the files it touches —
MPL-2.0 for `packages/core`, MIT elsewhere. There is no CLA.

New files under `packages/core/src` must carry the MPL Exhibit A header:

```ts
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
```

## Pull requests

1. Branch from `main` (or fork).
2. Keep the diff focused.
3. Run `pnpm quality:ci` locally when the change touches packages.
4. Fill in the PR template.
5. Wait for CI `verify` (and `examples` if you touched demos) to go green.

## Code owners

See [`CODEOWNERS`](./CODEOWNERS). Default owner is `@atifgul99`.

## Conduct

Participation is governed by [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md).
