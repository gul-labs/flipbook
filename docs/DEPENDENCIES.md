# Dependencies and toolchain

The package-manager settings, supply-chain rules, and every dependency held
below its latest release, with the reason and what would lift the hold. Recheck
this list at every dependency refresh. Last refresh: 2026-12-17; holds rechecked 2026-12-18.

## Toolchain

- **pnpm 12** (`packageManager` in the root `package.json`, currently 12.29.0).
  pnpm settings live only in `pnpm-workspace.yaml`: pnpm 11+ ignores the `pnpm`
  field in `package.json`, reads `.npmrc` only for registry and auth, and pnpm
  12 rejects unknown workspace keys. Build scripts are allowed through
  `allowBuilds` (pnpm 11 removed `onlyBuiltDependencies`); `pnpm preflight`
  pins that set.
- **`minimumReleaseAge: 1440` is explicit**, which makes it strict. Nothing
  published less than 24 hours ago may enter the lockfile, direct or
  transitive: resolution fails rather than falling back to an older version,
  and frozen installs re-check every lockfile entry. `.github/dependabot.yml`
  sets `cooldown.default-days: 2` so version updates never propose such a
  release. Security updates ignore that cooldown, so one for a fix under a day
  old fails CI's install until it ages, or until the version is listed in
  `minimumReleaseAgeExclude`. Do not lower the setting.
- **Two-document lockfile.** pnpm 12 writes a `pnpm-lock.yaml` whose first
  document locks pnpm itself. `scripts/audit.mjs` classifies the documents by
  content, audits both (as `pnpm audit` does), and fails closed if the shape is
  ambiguous.
- **Node 26** for development and CI (`.nvmrc`). The published packages declare
  their own `engines` (`>=22.18.0`); CI's `engines-minimum` job loads the packed
  packages on exactly that Node. `@types/node` is a root devDependency on the
  same major as `.nvmrc` (26) and moves with it. See `CONTRIBUTING.md`.

## Holds

| Package                    | Held at | Latest | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Lift when                                              |
| -------------------------- | ------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `typescript`               | 6.0.3   | 7.1.2  | Known to break, not just out of range. typescript-eslint 8.76.0 (latest, rechecked 2026-12-18) declares `typescript: <6.1.0`, and TypeScript 7's `require('typescript')` exports only `version` and `versionMajorMinor`, no compiler API. Probed 2026-12-18 with 7.0.2 + typescript-eslint 8.76.0 + ESLint 10.17.0: the lint run aborts with "typescript-eslint does not support TS 7.0"; the same probe on 6.0.3 reports `no-floating-promises`. 7.1.2 was also under the 24-hour cooldown. `pnpm preflight` enforces the peer range. | A stable typescript-eslint declares TypeScript 7.      |
| `next` (`examples/nextjs`) | 16.5.2  | 16.5.3 | 16.5.3 was published 2026-12-17 05:48 UTC, still under the 24-hour `minimumReleaseAge` when rechecked at 2026-12-18 01:18 UTC.                                                                                                                                                                                                                                                                                                                                                                                                         | The next refresh (eligible from 2026-12-18 05:49 UTC). |

tsup 9 no longer injects `baseUrl` into its declaration build, so the old
`ignoreDeprecations` workaround is gone from `tsconfig.base.json`.

## Peer range behind, proven working: ESLint 10

`eslint-plugin-react` 7.37.5 and `eslint-plugin-jsx-a11y` 6.10.2 are the latest
releases, and neither lists ESLint 10 in its peer range, so `pnpm peers check`
reports them. ESLint stays on the latest release (10.17.0) under the owner's
dependency standard (master-config `release-and-dependency-standard.md` §4a
rule 1, 2026-12-17): a peer range that lags is not a hold when there is positive
evidence that the combination works. The last 9.x (9.39.5) is deprecated on npm
in any case. `eslint-plugin-react-hooks` 7.1.1 and typescript-eslint 8.76.0
declare ESLint 10.

**Evidence, kept current by the gate.** `pnpm lint:canary`
(`scripts/check-lint-canary.mjs`, part of `quality:ci`) lints a file with one
known violation per plugin through the real `eslint.config.mjs`, and fails
unless each is reported by the expected rule: `react/jsx-no-leaked-render`,
`react-hooks/rules-of-hooks`, `react-hooks/exhaustive-deps`,
`jsx-a11y/alt-text` and the type-aware `@typescript-eslint/no-floating-promises`.
Verified 2026-12-18 on ESLint 10.17.0 with the versions above: all five report.
The canary was shown to fail when any one of those rules is turned off, when the
jsx-a11y rule set is removed, when type information is switched off, and when
`settings.react.version` goes back to `'detect'`.

That last case is the one known incompatibility, and it is worked around rather
than tolerated. `'detect'` calls `context.getFilename()`, which ESLint 10
removed, and it crashes the whole lint run on a rule that asks for the React
version, such as `react/jsx-no-leaked-render` on a JSX `count && …` (a
`!!count && …` never reaches the lookup). `eslint.config.mjs`
therefore passes the installed React version. Remove the workaround and this
section when both plugins declare ESLint 10.
