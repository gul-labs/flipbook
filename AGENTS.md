<!-- owner-policy-bootstrap: generated safety projection; full authority is shared GLOBAL.md -->

## Required owner policy

Before project work, read `~/.agent-skills/policies/GLOBAL.md` and run `python3 ~/.agent-skills/scripts/agent_policy.py context --cwd "$PWD"`. If the source or resolver is unavailable, stop and obtain the current policy packet; do not substitute memory or assume permission. While policy is unresolved, make no live Gemini/Google generative calls, expose no credential values, and perform no spending, deployment or destructive action. Use fixtures/stubs for verification. Existing project restrictions below remain binding; an absent local exception record does not revoke them.
<!-- /owner-policy-bootstrap -->

# Agent guide

Rules for AI coding agents working in this repository. Humans: start with
[`CONTRIBUTING.md`](CONTRIBUTING.md). Each rule here exists because breaking it
caused a real defect; `git log -- AGENTS.md` has the history.

## Project

A maintained fork of the abandoned `page-flip@2.0.7` and `react-pageflip@2.0.3`
(Nodlik), published as `@gullabs/flipbook-core` and `@gullabs/react-flipbook`.
The fork fixes upstream bugs inside the engine. Tags
`upstream-page-flip-2.0.7` and `upstream-react-pageflip-2.0.3` mark the import
points; diff against them to see what the fork changed.

pnpm monorepo, two packages, one direction of dependency: `react` → `core`.
Core has zero runtime dependencies and must stay that way.

## Commands

```bash
pnpm install       # Node 26 (.nvmrc); pnpm is pinned by packageManager
pnpm quality       # fast loop: preflight, build, typecheck, lint, unit tests
pnpm quality:ci    # the merge bar; CI's `verify` job runs exactly this
pnpm test:e2e      # Playwright, Chromium and WebKit; builds what it needs
pnpm vitest run packages/core/tests/portrait-back.test.ts
pnpm vitest run --project react -t 'reduced motion'
```

[`CONTRIBUTING.md`](CONTRIBUTING.md) lists every script. What the names do not
tell you:

- **Unit tests run `src/`, never `dist/`.** Vitest aliases both packages to
  source, and the test tsconfigs carry a matching `paths` mapping. Do not add
  one to `packages/react/tsconfig.json`; tsup reads it for the types build.
  Only `quality:ci` (packed artifacts, `fixtures/isolated-consumer`, source
  maps) and Playwright exercise what is published.
- **Golden screenshots are per platform and CI is Linux.** Regenerate with
  `pnpm test:e2e:golden:update:linux`, never from macOS alone. See
  `e2e/README.md`.
- **Each CI job is a fresh runner.** `needs:` orders jobs and shares nothing; a
  job that needs `dist/` builds it.
- **`minimumReleaseAge` is strict.** A dependency published in the last 24
  hours cannot enter the lockfile. Wait; do not lower it.

## Workflow

- **`main` is the integration branch and is protected.** There is no
  `develop`. Work on a short-lived branch, open a pull request, and expect a
  squash merge. Only the maintainer merges and releases.
- **Look before you edit.** Run `git status`. If files you plan to touch
  changed recently and not by you, stop and ask who owns them.
- **Never discard uncommitted work you did not write.** `git checkout -- .`,
  `git restore` and deleting untracked files are unrecoverable. If the tree
  must be cleared, `git stash -u` first.
- **Stage only the paths you changed.** Never `git add -A`.
- **Stay in your assigned area.** Flag a problem elsewhere; do not fix it in
  passing.
- **Local-only files go in `.local/`,** which `.gitignore` covers. Never leave
  them in the repo root and never hide them with `.git/info/exclude`: prettier
  and ESLint still read such a file. `pnpm check:local-files` fails on one.
  Delete a handoff note once its tasks are done.
- **Run `pnpm quality:ci` before you push or hand back,** from the actual state
  of the tree. Then report what you changed, how you verified it, what you did
  not do, and what you noticed but left alone.

## Tests and gates

- **Revert-prove every fix.** Write the test, revert the fix, watch the test
  fail, restore, watch it pass. Then try one hostile variant, a subtly wrong
  fix a careless reader would accept, and confirm the test still fails. Put
  what you reverted and what the failure said in the commit message.
  - Check that the revert landed (grep for it). A revert that silently did not
    apply reads as a pass.
  - A fix to your own fix needs this more, not less.
  - If you cannot make a test discriminate, say so. Do not weaken or delete
    the assertion.
- **Never stub the mechanism under test,** and never loosen an assertion until
  it passes.
- **Edit with a tool that fails on a non-unique anchor.** No `sed`, and no
  scripted replace that does not assert exactly one match. Never replace-all
  on a source file without reading every site.
- **A gate must be able to fail, and must be wired in.** When you add a check,
  break the thing, watch the check go red, and add it to `quality:ci`.
- **A build output that nothing reads is unverified.** Every published file
  needs a check that consumes it as a user's tool would. "It exists", "it is
  valid JSON" and "the option is set" are not checks. If you add an output, or
  a step that rewrites one after the bundler ran, add that check in the same
  change.
- **Verify in a browser as well.** Anything that touches turning, the fold, or
  how React and the engine share DOM nodes has passed jsdom while broken live.
- **Coverage floors and lint severity only move toward strict.**

## Size budget

The packed engine has three ceilings: raw, brotli and gzip. They live in
`size-limit` in `packages/core/package.json` and in `RAW_ALARM_BYTES` in
`scripts/pack-html-engine.mjs`, and must move together. `pnpm size` measures;
[`docs/QUALITY.md`](docs/QUALITY.md) has the numbers and their history.

1. Dead code always goes.
2. Working code never goes to buy bytes: no deleted helper, guard or feature,
   and no golfed names. The minifier already shortens internal names.
3. A correctness fix or a feature may spend the headroom. Report the delta in
   the commit message.
4. If the alarm fires, find out why it grew. Raising a ceiling is the
   maintainer's decision.

## Scope of a change

- **Every behavior change goes in the commit message,** and in `CHANGELOG.md`
  if a user can see it. An engine fix names its upstream issue.
- **Every public API change gets a `MIGRATION.md` entry,** type-level changes
  included. A member that is public only for internal wiring is `@internal`.
- **Read autofix diffs.** Run `eslint --fix` per rule or per file.
- **Record what you find while reading,** with `file:line` and the failure
  mode, in `docs/TODO.md` or `CHANGELOG.md`, before deciding whether to fix it.
  Fix in place only if it is the same failure family and small. A guess with
  no `file:line` is not a finding.

## Decisions that belong to the maintainer

Propose, then stop. A justification in a commit message is not approval.

- **Licensing.** Core is MPL-2.0 by the maintainer's decision; do not change
  it back. If you find licensing edits you did not make, ask before touching
  them. `LICENSE` and `NOTICE` keep the upstream MIT notices verbatim, and the
  README keeps its "forked from" attribution.
- **Versions, release timing, publishing and deprecation.**
- **The public API.** The packages are published, so every change to the
  surface is one-way. [`docs/API-CONTRACT.md`](docs/API-CONTRACT.md) records
  the contract and the ideas already rejected; do not reopen those.
- **Size ceilings,** and anything that changes what a consumer is legally
  obliged to do.

A taste call with no technically better answer is a recommendation the
maintainer can veto, not a question that blocks the work.

## Architecture

`PageFlip` (`packages/core/src`) is the façade and the event emitter. It
creates four collaborators in `loadFromHTML`:

- **`UI`**: all DOM contact. One Pointer Events path, `ResizeObserver`,
  `visualViewport`. Builds `.stf__parent > .stf__wrapper > .stf__block` and
  moves the caller's page elements into `.stf__block`.
- **`Render`**: the animation-frame loop, layout rect, orientation, shadows,
  z-order, local↔global coordinates.
- **`Flip`**: the state machine (`READ`, `FOLD_CORNER`, `USER_FOLD`,
  `FLIPPING`); math is in `FlipCalculation`.
- **`PageCollection`**: pages and spreads (portrait one page per spread,
  landscape two), and which leaf moves.

Input flows `UI` → `PageFlip.startUserTouch/userMove/userStop` → `Flip` →
`Render.startAnimation(frames)` → per-frame `Flip.do()` → `Page.draw()`. A turn
is committed by the animation's `onAnimateEnd`.

- **Ask the façade.** `getVisiblePages()`, `canTurn(dir)`, `getBlockElement()`,
  `getPageElement(i)`, `isReady()`, `isAnimating()`. The collaborator getters
  are symbol-keyed internals. Add a façade answer; never re-expose one.
- **Do not reintroduce abstract base classes** for `UI`, `Page`, `Render` or
  `PageCollection` (`docs/ABSTRACTION-BOUNDARY.md`), or canvas mode (ADR 0002).
- **Extend the small modules** (`geometry.ts`, `Collection/flippingPage.ts`,
  `Render/bottomPage.ts`, `Render/pageBackground.ts`, `reducedMotion.ts`,
  `errors.ts`) instead of inlining logic into `Flip` or `Render`. They are not
  exported; tests deep-import them.
- **Before proposing a 3D renderer or a renderer plug-in,** read
  `docs/WEBGL_RENDERER.md`. `Render` is the wrong seam.

`packages/react/src/HTMLFlipBook.tsx` is the binding. Its effects are separate
on purpose: one constructs and destroys the engine, one binds event handlers
and then loads pages, one pushes live settings, one drives the controlled
`page` prop.

## Invariants

Each has a test, and some of those tests passed while the live behavior was
broken.

Engine:

- **Portrait BACK animates a temporary copy of the current leaf**
  (`getPortraitFlippingPage`), not `pages[current - 1]`. Hard pages return
  `this` from `newTemporaryCopy()`.
- **The local curl is identical for both directions,** ending at
  `to.x = -pageWidth` (`portraitCurlLocal`). BACK looks rightward only because
  `convertPageToGlobal` mirrors x.
- **The bottom page is skipped only when `flippingPage === bottomPage`**
  (`shouldDrawBottomPage`).
- **The fold is opaque by structure, not by validation.** `.stf__item::before`
  composites `var(--stf-paper, #fff)` over an opaque base. Do not add an
  opacity check to `pageBackground` and do not remove the `::before` layer.
- **`flippingTime: 0` and reduced motion are instant turns.** `onAnimateEnd`
  runs synchronously inside `startAnimation`, so state read after `flip()`
  returns is post-turn state, not a failure. `flip` and `flipToPage` return
  `false` only when a newer turn overtook this one.
- **`turnToPage` and `flipToPage` throw `PageFlipError`** for a bad index.
- **Turns are bounded by spreads, not page indices.** In landscape
  `getCurrentPageIndex()` is below `pageCount - 1` on the last spread.
- **RTL mirrors the turn direction, never the pointer coordinates.** The
  inversion lives in `Flip.getDirectionByPoint` and `UI.swipeDirection`. If
  you touch one input path, check all four: click, corner fold, drag, swipe.
- **Read a setting where it is used.** `updateSettings` mutates the shared
  object in place; a value copied into a field at construction ignores every
  later update. `hardCovers` and `initialPage` are fixed at load, refused by
  `updateSettings`, and excluded by its `LiveSetting` type.
- **State is nullable inside, non-null at the boundary.** `pages`, `render`
  and `ui` are `| null` privately; public getters keep non-null types and
  throw `PageFlipError('NOT_LOADED')`. Do not simplify either half. Use `!`
  only for a constructor invariant that a test pins, as
  `packages/core/tests/lifecycle.test.ts` does for `UI.distElement`.
- **No `window` or `document` at module scope.**
  `packages/core/tests/ssr-import.test.ts` enforces it.

React binding:

- **React owns the page elements; the engine borrows them.** They are
  portalled into `.stf__block` so React's recorded parent is the real one.
  Never empty `.stf__block`, and never reparent a node React rendered:
  `UI.updateItems` adopts and releases leaves one at a time. The symptom of
  getting this wrong is `NotFoundError` on child removal.
- **The mount effect calls `loadFromHTML([])` first** so the portal has a
  target; pages arrive through `updateFromHtml`.
- **Handlers are bound before pages load.** Do not reorder those two.
- **A flip must not rebuild the collection.** It is rebuilt only when the page
  nodes change by reference (`loadedNodes`); handlers dispatch through a ref.
- **Page nodes are collected into index-keyed slots** (`slotsRef`). A missing
  one throws `DETACHED_PAGE`.
- **Only `hardCovers` and `initialPage` remount the engine** (`remountKeyOf`).
  `width`, `height` and `sizing` are live.
- **`react` is a peer dependency (`>=18`),** and the shipped types must
  resolve under pnpm's isolated `node_modules`.

## Toolchain and releases

- **TypeScript stays inside typescript-eslint's peer range.** Outside it every
  type-aware lint rule switches off without an error. `pnpm preflight`
  enforces this; do not bypass it to unblock an upgrade.
- **Every dependency hold is in
  [`docs/DEPENDENCIES.md`](docs/DEPENDENCIES.md)** with its reason and what
  lifts it. Recheck them at each refresh.
- **Keep `settings.react.version` explicit** in `eslint.config.mjs`.
- **Releases run only from `.github/workflows/release.yml`** on `main`:
  Changesets and npm trusted publishing, with provenance checked after
  publish. Both packages version together. Add a changeset with
  `pnpm exec changeset`; never publish from a workstation.
  [`RELEASING.md`](RELEASING.md) has the steps.
- **Before changing release code,** delete `dist/`, `pnpm pack` both packages,
  list the tarballs, and load the CJS entry in plain Node.
- **Describe infrastructure as it is.** If something needs setup outside the
  repo, the docs say so.
