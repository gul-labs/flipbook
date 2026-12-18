# Dependencies and toolchain

The package-manager settings, supply-chain rules, and every dependency held
below its latest release, with the reason and what would lift the hold. Recheck
this list at every dependency refresh. Last refresh: 2026-12-17.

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

| Package                    | Held at | Latest | Why                                                                                                                                                                                                        | Lift when                                         |
| -------------------------- | ------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `typescript`               | 6.0.3   | 7.0.2  | typescript-eslint (8.76.0, rechecked 2026-12-17) declares `typescript: <6.1.0`. TS 7 would install cleanly and then silently disable every type-aware lint rule; `pnpm preflight` enforces the peer range. | A stable typescript-eslint declares TypeScript 7. |
| `next` (`examples/nextjs`) | 16.5.2  | 16.5.3 | 16.5.3 was under the 24-hour `minimumReleaseAge` on 2026-12-17.                                                                                                                                            | The next refresh.                                 |

tsup 9 no longer injects `baseUrl` into its declaration build, so the old
`ignoreDeprecations` workaround is gone from `tsconfig.base.json`.

## Known peer mismatch: ESLint 10

`eslint-plugin-react` 7.37.5 and `eslint-plugin-jsx-a11y` 6.10.2 are the latest
releases, and neither lists ESLint 10 in its peer range, so `pnpm peers check`
reports them. The repository has run ESLint 10 since 3.0.0. Holding ESLint back
is not a clean option: the last 9.x (9.39.5) is deprecated on npm as no longer
supported. Both plugins were verified on 2026-12-17 to report violations under
ESLint 10, with one exception that is worked around. React's
`settings.react.version: 'detect'` called `context.getFilename()`, which ESLint
10 removed, and crashed the whole lint run on any JSX `&&`. `eslint.config.mjs`
therefore passes the installed React version instead. Whether to keep this or
move to plugins that declare ESLint 10 is an owner decision. Lift it when both
plugins declare ESLint 10.
