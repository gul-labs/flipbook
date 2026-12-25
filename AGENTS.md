<!-- owner-policy-bootstrap: generated safety projection; full authority is shared GLOBAL.md -->

## Required owner policy

Before project work, read `~/.agent-skills/policies/GLOBAL.md` and run `python3 ~/.agent-skills/scripts/agent_policy.py context --cwd "$PWD"`. If the source or resolver is unavailable, stop and obtain the current policy packet; do not substitute memory or assume permission. While policy is unresolved, make no live Gemini/Google generative calls, expose no credential values, and perform no spending, deployment or destructive action. Use fixtures/stubs for verification. Existing project restrictions below remain binding; an absent local exception record does not revoke them.
<!-- /owner-policy-bootstrap -->

# Complete project contract

Owner-wide policy is inherited from the host. This document owns project-specific requirements. Historical global defaults quoted by project material do not override the current shared policy or its recorded scoped exceptions.

## Original AGENTS.md project requirements

# Agent standards for this repo

Rules for any AI agent (Claude, Codex, Cursor, or other) working in this
codebase. Every rule below exists because an agent broke it here during the
3.0.0 push and another agent had to find and fix the damage. Read `CLAUDE.md`
first for architecture; this file is about **how to work**, not what the code
does.

## 1. Coordination

- **Check whether another agent is active before editing.** `git status`, then
  look at file mtimes (`stat -f "%Sm" <file>`). If files you plan to touch
  changed in the last few minutes and you didn't change them, stop and ask the
  user who owns what. _What happened: two agents edited `UI.ts` concurrently
  and shipped two parallel pointer-capture implementations (`activePointerId`
  and `capturedPointerId`) in one file._
- **Never discard another agent's uncommitted work.** `git checkout -- .`,
  `git restore`, and deleting untracked files destroy changes git cannot
  recover — there is no stash, no dangling commit, nothing to `fsck` for. A
  reviewing agent wiped an in-progress relicensing this way and it had to be
  redone from scratch. If you believe uncommitted changes are wrong, stop and
  ask; if you must clear the tree, `git stash -u` first so it is recoverable.
- **Never commit another agent's uncommitted work inside your own commit.**
  Stage only paths you changed; `git add -A` is how unrelated in-flight work
  gets frozen into your commit message's story.
- **Stay in your assigned area.** If you were given the engine, don't "quickly
  fix" CI. Flag it instead.
- **Local-only files go in `.local/`, never in the repo root, and never behind
  `.git/info/exclude`.** Handoff notes, scratch plans and recovered files are
  local. `.local/` is in `.gitignore`, so git, prettier and ESLint all skip it.
  `.git/info/exclude` hides a file from `git status` on one machine and from
  nothing else: the next agent cannot see it, and `prettier --check .` still
  reads it. _What happened: a handoff note excluded that way sat in the root
  for a month after its one task was finished. It never showed in `git status`
  and it failed `quality:ci` in the primary checkout on a file nobody knew was
  there, so every gate run had to move to a spare worktree._
  `pnpm check:local-files` is the first step of `quality:ci` and names any such
  file. Delete a handoff note when its tasks are done; if it is not yours, ask
  the owner before removing it.

## 2. Correctness over green

- **A test that passes while the live behavior is broken is a liability.** Do
  not stub the exact mechanism under test (`startAnimation` as a no-op in a
  test about animation completion), and do not weaken an assertion until it
  passes. If you can't make the real assertion pass, say so. _What happened:
  golden e2e "tests" wrote screenshots and asserted nothing; a controlled-page
  test was loosened until it passed without the engine turning at all._
- **Revert-prove every fix. This is a gate, not a habit.** For each fix: write
  the test, **revert the fix**, **observe the test FAIL**, restore, observe it
  pass. Then try at least one **hostile variant** — a subtly wrong fix that a
  careless reader would accept — and confirm the test still fails. Put the
  observation in the commit message: what you reverted and what the failure
  actually said.

  A test written after a fix, never run against the broken code, proves only
  that it agrees with whatever you just wrote. **Fourteen tests in this repo
  passed against broken code**, and the root cause was identical every time: the
  fixture took a shortcut that skipped the code path the fix lived on. See §4
  for the specific traps.

  Three rules that are not negotiable, because each one has already failed here:

  1. **Verify the revert LANDED.** A scripted revert that silently no-ops turns
     "the test passed with the fix removed" into a false clean bill of health.
     This happened: an RE-4 revert-prove "passed" because the edit never
     applied. Assert the anchor count, and grep the file afterwards.
  2. **A fix to your own fix needs this MORE, not less.** RE-2 and RE-3 skipped
     it and both were regressions — a fix that "obviously" repairs a known bug
     is exactly where confidence outruns evidence. There is no such thing as a
     fix too small to revert-prove.
  3. **If you cannot make a test discriminate, say so and explain why.** An
     honestly reported gap is worth more than a green tick; a green tick over a
     gap is a lie that outlives you. Report it rather than deleting or weakening
     the assertion.

- **Edit through a tool that fails on an ambiguous anchor.** Use the editor's
  own string-replace, which errors when the anchor is not unique. Do **not**
  hand-roll edits with `sed`, or with a `python` `str.replace` that does not
  assert the match count — that is how three edits in a single day landed in the
  wrong place, one of them putting an assertion inside an unrelated test block
  where it referenced a variable that did not exist there.

  A mis-targeted edit is worse than a failed one: it produces _phantom
  findings_. Downstream review then reasons about code that was never written,
  and the wasted work compounds silently. If you must script an edit, assert
  the anchor occurs **exactly once** before replacing, and verify the result
  afterwards. Never `replace_all` on a source file without reading every site.

- **Do not raise a budget to make a gate green** — but do not delete working
  code to avoid raising one either. Both are the same mistake: treating the
  number as the goal. The size ceiling was ratcheted 35→45→47→48 by agents who
  wanted a green build, and then a later agent removed a public helper to buy
  back 40 bytes. Neither asked what the number was for.

  What the numbers actually are: the spec (§5) says **≤ 35 kB minified** and
  that target is **retired** (upstream itself is 44 kB). The packed HTML engine
  ceilings are **75.7 kB raw / 19.5 kB brotli / 22 kB gzip** (2026-12-24,
  owner-approved for the FB-D16 fix in 3.2.6), set with headroom for a real
  feature rather than pinned to wherever the code happened to sit. Closing the
  35 kB number would mean removing features (RTL, a11y, the index and null
  guards), not shaving identifiers. See `docs/QUALITY.md`.

  So, in order:

  1. **Dead code goes, always.** `foldFillCss` had no caller left; removing it
     is hygiene, not budget management, and needs no justification.
  2. **Working code never goes to buy bytes.** A public helper someone might
     reasonably call, a feature, a guard — deleting one of those to fit a
     number is trading real value for an arbitrary one. `isOpaquePageBackground`
     was removed for 40 bytes and had to be put back.
  3. **A correctness fix or a feature may spend the headroom.** Take it, and
     report the delta in the commit message. That is what headroom is for.
  4. **If the alarm fires, ask why it grew**, not what can be deleted. An
     unexplained jump is a bad import or a duplicated dependency — that is the
     accident this catches. Deliberate growth that needs more room than exists
     is a budget conversation with the owner (§5), not a reason to abandon the
     work.

  Coverage thresholds and lint severity are different: those only ratchet
  toward strict.

- **Quality gates must measure something.** A "quality" script that checks
  files exist, or two size-limit entries that both measure brotli while
  claiming one is raw, is theater. If you add a gate, prove it can fail: break
  the thing, watch the gate go red, fix it back.
- **A gate you did not wire up is not a gate.** `scripts/check-coverage-areas.mjs`
  was written with per-file floors, given an npm script, and left out of
  `quality:ci` — so nobody noticed it failed on the very code that shipped it.
  Adding a check means adding it to `quality:ci` _and_ watching it run.
- **Never push with the gate red.** `pnpm quality:ci` is the definition of done.
  It has been pushed red three separate times: an unformatted markdown file, a
  size budget the committed code already exceeded, and a coverage floor the
  committed code missed. Run it; do not assume.
- **Optimising for a number must be justified against what it costs.** Helper
  names were golfed to `iseg`/`lim`/`ang` and error messages to "Bad page" to
  chase a raw-byte budget. Measured return: **19 bytes** — because those symbols
  are module-internal and terser already mangles them. Measure the win before
  you spend readability on it, and prefer the metric consumers actually pay
  (transfer size) over a proxy.

## 3. Scope of a change

- **Every behavior change goes in the commit message and, if user-visible, in
  `CHANGELOG.md`.** _What happened: `preventDefault` on mouse pointerdown, a
  new `pointerleave` handler, and removal of the opaque background from
  `simpleDraw` all rode along unmentioned in a commit about four other fixes._
- **Every public API change gets a `MIGRATION.md` entry** — including type-level
  changes. Making `loadFromImages` return a `Promise`, or exposing
  `attachMode`/`replacePages` as public, is API. If a member is public only for
  internal wiring, mark it `@internal`.
- **Autofixes are reviewed, not trusted.** Run `eslint --fix` per-rule or
  per-file and read the diff. _What happened: a blanket `prefer-template` fix
  mangled template literals into `` `--${  density}` `` across the Page
  renderers._
- **Audit every line you read, not just the lines you change.** You have the
  file open and the context loaded; that is the cheapest a defect will ever be
  to find. _What happened: reading `ImagePage` to plan the portrait-curl fix led
  to `CanvasUI`, which sized its backing store in CSS pixels — every canvas book
  rendered at half resolution on a 2× display. (Canvas mode has since been
  removed — ADR 0002 — but the lesson stands: the file you opened is the
  cheapest a defect will ever be.)_
  - Record what you find **with `file:line` and a stated failure mode**, in the
    relevant plan doc or `CHANGELOG.md`, _before_ deciding whether to fix it.
  - Fix in place only when it is the same failure family and the fix is small.
    Otherwise it becomes its own unit of work — do not silently widen a change,
    and do not silently drop the finding either.
  - An unrecorded bug is indistinguishable from one nobody noticed. Upstream
    #44 and #56 both survived that way, in code this repo had already read.
  - **A guess recorded as a finding is worse than no finding.** No file:line, no
    finding. _What happened: an unmeasured "~27 kB" upstream baseline (really
    44,058 B) produced a "73% larger" figure, and both drove real work before
    anyone packed the tarball._

## 4. Engine-specific traps

These are the mistakes specific to this codebase. `CLAUDE.md` has the full
invariant list; these are the ones agents actually got wrong:

- **Nullability is a boundary design, not a style choice.** Internals that
  don't exist before `loadFromHTML` are `| null` **privately**; public getters
  keep non-null signatures and throw `PageFlipError('NOT_LOADED')`. Do not
  "clean up" either half: definite-assignment `!` makes the published `.d.ts`
  lie (callers get `undefined` at runtime), and nullable public getters break
  every consumer for a state they can't observe. Both directions were tried
  here; both were wrong.
- **RTL means the turn direction, never the pointer coordinates.** Mirroring x
  in `getMousePos` makes the fold run away from the finger. The inversion
  lives in `Flip.getDirectionByPoint` and `UI.swipeDirection`; programmatic
  turns pass an explicit direction. If you touch one input path, check all
  four: click, corner fold, drag, swipe.
- **React owns the page elements; the engine only borrows them.** Never
  `innerHTML = ''` inside `.stf__block`, never reparent nodes React rendered
  without going through the portal structure in `HTMLFlipBook.tsx`. Symptom of
  getting this wrong: `NotFoundError` on child removal.
- **Effect dependencies are load-bearing.** An inline `onFlip={...}` must not
  rebuild the `PageCollection` — handlers dispatch through a ref, and the
  rebuild is gated on the page **nodes** changing by reference. If your change
  makes a flip re-run `updateFromHtml`, you broke it.
- **Instant turns (`flippingTime: 0`, reduced motion) run `onAnimateEnd`
  synchronously.** State inspected after `flip()` returns is post-animation
  state; treating that as failure re-creates a shipped bug.

## 5. Decisions that are not yours to make

Some choices are the repository owner's, and an agent making them autonomously
is a defect no matter how well-reasoned the change is.

- **Licensing.** The core's move from MIT to MPL-2.0 was authorised by the
  repository owner — do not "correct" it back. What is not an agent's call is
  _initiating_ a change like it. An agent relicensed the engine, rewrote
  LICENSE and NOTICE, stamped headers across 30 files and invented trademark
  language before anyone had approved it; a reviewing agent then reverted the
  lot and destroyed uncommitted work. Both halves were wrong. Propose, get a
  yes, then implement — and if you find licensing changes you did not make,
  ask before touching them.
- **Versioning and release timing**, publishing to npm, deprecating a version.
- **Anything that changes what a consumer is legally or contractually
  obliged to do.**

If you believe one of these should change, say so and stop. A paragraph of
justification in a commit message is not authorisation.

### The public API is not on that list, and the reason matters

This section used to read "**The public API surface.** Adding a prop or an event
is a product decision; propose it, don't ship it." That was too broad, and it
stalled the whole Phase 2 gate while agents shipped public API changes anyway
under a different justification — `PageFlipError.code` became a union and three
error codes were split (25fc897) on the argument that it costs nothing before
the first publish. That argument is sound. It cannot be sound for one public
change and not another.

The line is **irreversibility**, not surface. Until the first npm publish there
is no consumer and no compatibility debt, so an API decision is a normal design
decision: make it with the same rigour as any other — Codex signoff, a domain
expert, an ADR recording the rejected alternatives — and implement it. **After**
the first publish the same decision is one-way, and it moves back under the list
above.

Two things this does not license:

- Deciding a question whose answer depends on facts only the owner has, e.g. how
  the downstream consumer actually uses the library. Go and read that repo
  first; ask only what reading cannot answer.
- Skipping the write-up. An API decided by an agent must land with its rationale
  and its rejected alternatives in `docs/`, because the next agent needs to know
  what was considered and why — that is what makes it reversible in practice and
  not just in principle.

A pure taste call with no technically better answer is still worth surfacing —
as a recommendation the owner can veto, not as a question that blocks the work.

## 6. Toolchain and releases

- **Verify version compatibility beyond "it installs".** `pnpm install`
  succeeding is not evidence. TypeScript must stay inside typescript-eslint's
  declared peer range or every type-aware lint rule silently disables — the
  preflight (`scripts/quality.mjs`) now enforces this; do not delete or bypass
  that check to "unblock" an upgrade.
- **Release mechanics get verified against a working repo, not reasoned from
  memory.** The reference is `gul-labs/any-llm` (publishes `@gullabs/*` today).
  _What happened: an agent shipped an OIDC-only publish workflow with no
  trusted publisher registered and no token — it would have failed closed after
  tagging. Another flipped a changeset from `major` to `patch` "to keep 3.0.0"
  and would have published 3.0.1._
- **Do not describe infrastructure as existing when it requires external setup
  that hasn't happened.** Docs must say "this requires X on npmjs.com first",
  not present the aspiration as current state.
- **Prove the publish artifact.** Before touching release code: delete `dist/`,
  `pnpm pack` both packages, list the tarballs, load the CJS entry in plain
  Node. Empty-tarball and broken-require bugs are found here, not on npm.
- **A build output that nothing reads has not been verified.** Every file in
  the tarball needs a check that consumes it the way a user's tool would: the
  JS is loaded, the types are compiled by `fixtures/isolated-consumer`, the
  source maps are followed by `pnpm check:source-maps`. _What happened: every
  release up to 3.2.6 shipped an engine `.map` that described the bundle before
  minification (5,900 lines of mappings beside a one-line file), and a React
  `.map` one line out because the `"use client"` banner was added after the map
  was written. Both were valid JSON with real source names in them, so every
  existence check passed, for 1.3 MB of files that sent a debugger to the wrong
  code. It was found only when a bundle inspector could map 0% of the engine._
  Two rules follow:
  1. When you add a build output, or a step that rewrites one after the bundler
     has run (a banner, a concatenation, a second minifier), add the check that
     reads the result in the same change, and prove it fails on the old output.
  2. "The file exists", "it is valid JSON" and "the option is set in the config"
     are not checks. `sourcemap: true` was set the whole time.
- **CI runs Linux; your laptop does not.** Anything platform-shaped has to be
  verified for the runner, not just locally. Screenshot baselines are named
  `<name>-<project>-<platform>.png`, so a macOS-only set fails every CI run —
  regenerate with `pnpm test:e2e:golden:update:linux`. Likewise, each CI job is
  a fresh runner: `needs:` orders jobs, it does not share `dist/`, so a job that
  needs built packages must build them itself.
- **Definite assignment (`!`) is allowed only for a constructor invariant you
  can point at, and it must be pinned by a test.** `UI.distElement!` is sound
  because `PageFlip.ui` stays null until a load completes; `packages/core/tests/
lifecycle.test.ts` is what keeps that true. Without such a test, use the
  nullable-internals / guarded-accessor pattern in §4.

## 7. Before you hand back

Run the same bar CI runs, from the actual state of the tree:

```bash
pnpm quality:ci
```

Then report honestly: what you changed, what you verified and how, what you
did **not** do, and anything you noticed but left alone. "Done" with a failing
gate, or a summary that omits a behavior change, costs more than the fix.

## Original CLAUDE.md project requirements

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> **Before making any change, read [`AGENTS.md`](AGENTS.md)** — working
> standards for AI agents in this repo, written from the actual mistakes made
> during the 3.0.0 push (coordination, test honesty, scope discipline,
> release verification). This file covers what the code is; that one covers
> how to work on it.

## What this is

A maintained fork of the abandoned [Nodlik/StPageFlip](https://github.com/Nodlik/StPageFlip) (`page-flip@2.0.7`) and [Nodlik/react-pageflip](https://github.com/Nodlik/react-pageflip) (`2.0.3`), merged into one pnpm monorepo and published by GulLabs as `@gullabs/flipbook-core` + `@gullabs/react-flipbook`, starting at **3.0.0**.

The point of the fork is to fix upstream's long-standing bugs **inside the engine** rather than by monkey-patching private methods from outside.

Upstream import points are tagged: `upstream-page-flip-2.0.7`, `upstream-react-pageflip-2.0.3`. Diff against those to see what the fork actually changed.

## Commands

```bash
pnpm install            # pnpm 12.30.1; develop on Node 26 (.nvmrc); published engines >=22.18.0
pnpm test               # vitest run, both projects
pnpm build              # tsup per package (see caveat below)
pnpm typecheck          # tsc --noEmit per package
pnpm lint               # eslint flat config, repo-wide
pnpm size               # size-limit on the packed html engine (75.7 kB raw / 19.5 kB brotli / 22 kB gzip)
pnpm lint:canary        # proves each ESLint plugin still reports (part of quality:ci)
pnpm check:source-maps  # follows each published .map back to its source (part of quality:ci; needs a build)
pnpm check:local-files  # names files hidden only by .git/info/exclude (first step of quality:ci)
node ./scripts/check-isolated-types.mjs   # pnpm-isolated consumer type fixture
```

Single test file / single test:

```bash
pnpm vitest run packages/core/tests/portrait-back.test.ts
pnpm vitest run --project react -t 'onUpdate fires'
```

Vitest uses `projects`: `core` (node env, `packages/core/tests`) and `react` (jsdom, `packages/react/tests`). Both alias `@gullabs/flipbook-core` / `@gullabs/react-flipbook` to **`src/`**, so unit tests never exercise the built `dist`.

`tsc` does **not** honour those aliases, and used to resolve the same imports
through `node_modules` to `dist/index.d.ts` — so `pnpm typecheck` graded the
test suite against whatever `pnpm build` last emitted. The three
test-including tsconfigs now carry a matching `paths` mapping. Do not add one
to `packages/react/tsconfig.json`: tsup reads it for the dts build. The
published `.d.ts` is still the contract and is still guarded, by
`fixtures/isolated-consumer`, which resolves the built `dist/index.d.ts` with
`skipLibCheck: false`. Note it LINKS the workspace (`workspace:*`) rather than
installing a packed tarball, so it proves the emitted types resolve and
typecheck — not that the `files` list or the `exports` map are correct. Only
`pnpm pack` proves those.

Playwright (`e2e/`) runs in CI on Chromium and WebKit. Its `webServer` builds
the packages and the vanilla example itself, so a bare run works:

```bash
pnpm exec playwright install --with-deps chromium webkit
pnpm test:e2e
```

Golden screenshot baselines are per-platform and both sets are committed;
CI compares against the `-linux` ones. Regenerate those in the official
Playwright image for the pinned version (a stand-in for CI's `ubuntu-latest`
runner, not the same environment) with `pnpm test:e2e:golden:update:linux`, or
compare the committed set without regenerating with `pnpm test:e2e:golden:linux`
(see `e2e/README.md`). Heavy runs on the owner's laptop go through
`/Volumes/SSD/code/work/_wt/gate-slot.sh <label> -- <command>`.

## Architecture

Two packages, one direction of dependency: `react` → `core` (`workspace:*`). Core has **zero runtime dependencies** and must stay that way.

### Core engine (`packages/core/src`)

`PageFlip` is the façade and the event emitter (extends `EventObject`). It owns four collaborators created in `loadFromHTML` (canvas mode was removed — ADR 0002; there is no `loadFromImages`):

- **`UI`** — all DOM contact. One Pointer Events path (no separate mouse/touch), `ResizeObserver` + `visualViewport`. It builds `.stf__parent > .stf__wrapper > .stf__block` and **moves the caller's page elements into `.stf__block`**. Styles are injected at runtime by `ensureFlipbookStyles()` (`styles.ts`) and also shipped as `@gullabs/flipbook-core/style.css`.
- **`Render`** — the rAF loop, layout rect, orientation detection, shadows, z-order, and the local↔global coordinate conversion.
- **`Flip`** — the flip state machine (`READ` / `FOLD_CORNER` / `USER_FOLD` / `FLIPPING`), delegating math to `FlipCalculation`.
- **`PageCollection`** — pages, spreads (portrait = 1 page per spread, landscape = 2), and which leaf is the mover vs the leaf underneath. (`HTMLPageCollection` remains a one-release internal alias.)

The former abstract/concrete pairs (`UI`/`HTMLUI`, `Page`/`HTMLPage`,
`Render`/`HTMLRender`, and `PageCollection`/`HTMLPageCollection`) are
**collapsed** — see `docs/ABSTRACTION-BOUNDARY.md`. The abstract bases were
never a renderer seam: `Render` holds ~78% of the renderer and is DOM-bound
(`offsetWidth` measurement, a `navigator.userAgent` sniff, pixel-space
conversion). Do not re-open inheritance at these lines.

`PageFlip` answers questions rather than handing out its collaborators:
`getVisiblePages()`, `canTurn(dir)`, `getBlockElement()`, `getPageElement(i)`,
`isReady()`, `isAnimating()`. The old `getRender` / `getUI` /
`getPageCollection` / `getFlipController` / `getPage` getters are symbol-keyed
internals now — they leaked a mutable model (`getPages()` returned the live
array) and forced the React binding to reimplement spread rules that then
drifted. Add a façade answer; never re-open a collaborator getter.

Input flows `UI` → `PageFlip.startUserTouch/userMove/userStop` → `Flip.fold/flip/showCorner/stopMove` → `Render.startAnimation(frames)` → per-frame `Flip.do()` → `Page.draw()`. Page turns are committed by the animation's `onAnimateEnd` calling `PageFlip.turnToNextPage/turnToPrevPage`.

The fork's fixes are factored into small, unit-testable modules so the
invariants can be locked down: `geometry.ts`, `Collection/flippingPage.ts`,
`Render/bottomPage.ts`, `Render/pageBackground.ts`, `reducedMotion.ts`,
`errors.ts`. Prefer extending those over inlining logic back into
`Flip`/`Render`. They are NO LONGER exported from the public barrel — tests
deep-import from `../src/`, and testability never justified the export.

### React binding (`packages/react/src`)

`HTMLFlipBook.tsx` is the whole binding (`forwardRef`, `'use client'`). Its structure is load-bearing and easy to break:

- children are wrapped, each page element written into an INDEX-KEYED slot
  (`slotsRef`); a null slot after commit means that child never called its ref,
  and `readNodes()` throws `DETACHED_PAGE` naming it. Append-order collection
  silently produced a SHORTER list than the page list, so every index the
  binding computed was against a different list than the engine's;
- one effect constructs/destroys the engine, keyed on `remountKeyOf(props)`
  (`hardCovers`, `initialPage` — the only genuinely construction-time settings).
  `width`/`height` are live, and so is `sizing`: it was in the key and is not,
  because `updateSettings` recalculates layout for it and remounting lost the
  current page for a change the engine absorbs;
- one effect binds event handlers **before** calling `loadFromHTML`/`updateFromHtml` — this ordering is the §4.3 `onUpdate` fix, do not reorder;
- one effect pushes runtime-updatable settings via `engine.updateSettings(partial)`;
- one effect drives the controlled `page` prop.

React owns the page elements and **portals** them into the engine's `.stf__block`, so React's recorded parent matches the real one. `UI.updateItems` adopts and releases individual leaves rather than wiping the block. Any change to how children are keyed, reordered, or removed risks a React/DOM ownership conflict — verify in a browser, not just jsdom. See "Who owns which DOM node".

## Invariants that must not regress

These encode the flagship fixes; there are unit tests for each, but the tests passed downstream while the live behavior was broken, so **verify visually too**.

- **Portrait BACK animates a temporary copy of the _current_ leaf**, not `pages[current - 1]` (`getPortraitFlippingPage`). Hard pages return `this` from `newTemporaryCopy()` and stay on the vendor previous-leaf path.
- **The local curl is identical for both directions**, ending at `to.x = -pageWidth` (`portraitCurlLocal`). BACK reads as a rightward on-screen curl only because `convertPageToGlobal` mirrors x. A "smarter" back curl with `to.x > pageWidth` re-creates the slide-in regression.
- **The bottom page is skipped only when `flippingPage === bottomPage`** (`shouldDrawBottomPage`), i.e. the hard-cover case — not "portrait AND back" as upstream did.
- **The fold is opaque** via `pageBackground` (default `#fff`), applied to the temporary copy and to `Page.draw`.
- **`flippingTime: 0` is instant, not an error**; `respectReducedMotion` (default true) makes turns instant under `prefers-reduced-motion`. Instant turns run `onAnimateEnd` synchronously inside `startAnimation` — anything that inspects `calc`/state after calling `flip()` must not treat that as failure. `Flip.flip/flipNext/flipPrev` return a boolean for exactly this reason.
- **`turnToPage` / `flipToPage` throw `PageFlipError`** instead of silently
  landing one page forward. `flip` / `Flip.flipToPage` ALSO return a boolean —
  `false` only when a newer turn overtook this one, which is not an error and
  was previously indistinguishable from success.
- **No `window`/`document` at module scope** (SSR); guard with `typeof … === 'undefined'`. `packages/core/tests/ssr-import.test.ts` runs in the node environment to enforce this.
- **Engine state is nullable inside, non-null at the boundary.** `pages`,
  `render` and `ui` only exist after a load, so they are typed `| null`; the
  public getters keep non-null signatures and throw `PageFlipError('NOT_LOADED')`.
  Do not "simplify" either half — `!` hands callers `undefined`, and `| null`
  getters break every consumer for a state they cannot observe.
- **The fold's opacity is STRUCTURAL, not validated.** There is no opacity
  check any more, deliberately: two generations of alpha parser were defeated
  in turn (the first did not understand `rgb(0 0 0 / 50%)`, the second fell to
  `calc(.5)` alphas, `color-mix(… transparent 50% …)` and `var()` fallbacks),
  and every parser is one CSS release from a syntax it has not met.
  `.stf__item::before` now composites `var(--stf-paper, #fff)` OVER an opaque
  base, so a translucent value blends with white instead of revealing the page
  underneath. `pageBackground` validation checks only injection safety and "is
  it a colour at all" — do not re-add an opacity check and do not remove the
  `::before` layer.
- **`react` stays a peer dependency (`>=18`)** and the shipped types must survive pnpm's isolated `node_modules` — that is what `fixtures/isolated-consumer` guards.
- **Turns are bounded by spreads, not page indices.** `getCurrentPageIndex()` is `spread[0]`, so in landscape it is below `pageCount - 1` even on the last spread; checking pages there let a turn start and read past the end of the spread list.
- **`readingDirection: 'rtl'` mirrors the turn direction, never the pointer coordinates.** Mirroring coordinates makes the fold run away from the finger; the inversion belongs in `Flip.getDirectionByPoint` (user input) and `UI.swipeDirection`, and programmatic turns pass an explicit direction so they stay index-ordered.
- **A setting must be read where it is used, not cached at construction.**
  `updateSettings` mutates the shared settings object in place, so `Render` and
  `UI` see changes for free — unless someone copies a value into a field.
  `swipeDistance` shipped cached and silently ignored every runtime update.
  Engine `updateSettings` refuses a changed `hardCovers` or `initialPage`
  (baked in at load), and its parameter type is `LiveSetting`, so passing one
  is a compile error rather than a runtime warning. The React binding remounts
  on `hardCovers` and `initialPage` (`remountKeyOf`).
- **Core compiles under `strictNullChecks`.** The published `.d.ts` is the contract; do not silence a null with a cast that makes a public getter lie.

## Who owns which DOM node

This is the subtlety that breaks bindings. React renders the page elements, but
the engine styles and positions them, and they physically live inside the
engine's `.stf__block`. They are therefore **portalled** into that block
(`createPortal`) rather than rendered as children of the component root: React's
recorded parent has to match the real one, or removing / reordering children
throws `NotFoundError`. Two consequences to preserve:

- The mount effect calls `engine.loadFromHTML([])` to build the DOM shell before
  any page exists, so the portal has a target. Pages arrive via `updateFromHtml`.
- `UI.updateItems` adopts and releases individual leaves; it must never wipe
  `.stf__block` wholesale (that also deletes the render's shadow elements and
  nodes React still owns).

The collection is rebuilt **only when the page nodes themselves change**
(reference comparison against `loadedNodes`). Every flip re-renders the parent
and hands the effect new React elements for the same DOM nodes; rebuilding there
tears the book down mid-animation.

## Known gaps in the current state

- **Bundle size.** The packed HTML engine after the 2026-12-23 defect fixes
  and the FB-D16 fix (3.2.6) is **74.94 kB raw / 19.32 kB brotli / 21.81 kB gzip**
  (size-limit) against owner-approved ceilings of **75.7 / 19.5 / 22 kB**
  (2026-12-24). In 3.2.4 it was 74.71 / 19.21 / 21.69 against 74.75 / 19.25 / 21.75. In
  3.2.3 it was 67.54 / 17.16 / 19.26 against 68 / 17.2 / 19.4. On
  2026-09-28 it was 68.329 / 16.712 / 18.937 against 69 / 16.8 / 19.0. The
  2026-09-27 snapshot measured 67.058 / 16.339 / 18.493 against 68 / 16.5 /
  18.6. The 2026-09-08 audit measured 65.846 /
  16.018 / 18.127 against 66 / 16.1 / 18.2. The earlier f91a654 measurement was inaccurate. An
  agent may not raise ceilings without cause (AGENTS.md §2). The older
  compressed byte counts use Node zlib defaults, which differ from size-limit's
  by about 0.06 kB gzip. Re-measure with
  `pnpm size` before quoting these. The §5 target of 35 kB minified is
  **retired**: upstream `page-flip@2.0.7` is itself 44,058 B minified (measured
  from its published tarball), so that target asked this fork to be ~20% smaller
  than the thing it forks while doing strictly more. See
  `docs/QUALITY.md` for the measured comparison, and `AGENTS.md` §2
  for the policy: dead code always goes, working code never goes to buy bytes,
  and a correctness fix may spend the headroom **and say so**.
- **Dependency holds live in `docs/DEPENDENCIES.md`**, each with its reason,
  evidence and what lifts it; recheck them at every refresh. As of 2026-12-23:
  TypeScript stays on 6.0.3 because typescript-eslint (8.77.0) supports only
  `<6.1.0` and aborts on TS 7 ("does not support TS 7.0", probed); `pnpm
preflight` enforces the peer range, so do not bump TypeScript past it.
  ESLint is on 10 although eslint-plugin-react and eslint-plugin-jsx-a11y have
  not declared it: allowed by the owner's dependency standard because
  `pnpm lint:canary` proves every plugin still reports. Keep
  `settings.react.version` explicit in `eslint.config.mjs`; `'detect'` crashes
  under ESLint 10.
- **pnpm 12.30.1** (`packageManager`), with settings only in
  `pnpm-workspace.yaml`. `minimumReleaseAge: 1440` is explicit, so it is strict:
  nothing published in the last 24 hours can enter the lockfile, and a
  just-released dependency has to wait. The lockfile has two YAML documents
  (the first locks pnpm itself); `scripts/audit.mjs` handles both.
- **Publishing uses npm trusted publishing (OIDC), with no token.** Each
  package needs a trusted publisher configured on npmjs.com; both have one
  (evidence in `RELEASING.md`). A published version must carry provenance, and the Release workflow checks that after publishing.

## Deferred design work

`docs/WEBGL_RENDERER.md` records the analysis behind a 3D renderer, deferred by
the owner on 2026-08-28. Read it before proposing one, and before proposing a
renderer plug-in system — its conclusion is that `Render` is the wrong seam and
a headless state controller is the right one, which is not the obvious answer.

## Releasing and licensing

Publishing runs from `.github/workflows/release.yml` (Changesets + npm trusted publishing; provenance verified after publish) on pushes to `main`, never from a laptop. Both packages move together (`fixed` in `.changeset/config.json`). The first 3.0.0 publish comes from the already-committed versions with no pending changeset; later releases go through `pnpm exec changeset`.

`LICENSE`/`NOTICE` must keep the upstream Nodlik MIT notices verbatim alongside GulLabs' own, and the README must keep the "forked from" attribution. Every engine fix should reference its upstream issue in `CHANGELOG.md`, and any change to the drop-in `HTMLFlipBook` prop surface must be documented in `MIGRATION.md`.
