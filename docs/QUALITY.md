# Quality gates and bundle size

Working rules: [`AGENTS.md`](../AGENTS.md).

Lint / type strictness climb (Phases A–D: `no-unsafe-*`,
`noUncheckedIndexedAccess`, `no-unnecessary-condition`, optional ratchets) is
**done**. Current floors only move **up**. Run `pnpm quality:ci` — that is the
definition of done.

## Bundle size

### Measured baseline (post canvas removal)

Both artifacts are terser-minified. Upstream measured from its published
tarball (`npm pack page-flip@2.0.7`).

|                                                          | raw (min) |   gzip | brotli |
| -------------------------------------------------------- | --------: | -----: | -----: |
| `page-flip@2.0.7` (upstream)                             |    44,058 | 10,360 |  9,261 |
| `@gullabs/flipbook-core` HTML engine (early post-canvas) |    56,015 | 15,395 | 13,734 |

Re-measure with `pnpm size` before quoting current numbers. Owner-approved
ceilings as of 2026-12-24: **75.7 kB raw / 19.5 kB brotli / 22 kB gzip**
(FB-D16 fix in 3.2.6; 74.75 / 19.25 / 21.75 earlier that day for the 3.2.4
defect fixes; 68 / 17.2 / 19.4 on 2026-12-23 for the audit fixes
in 3.2.3; 69 / 16.8 / 19.0 on 2026-09-28 for the portrait-clone media
hardening, 68 / 16.5 / 18.6 on 2026-09-27, 66 / 16.1 /
18.2 on 2026-09-08).

**The old "≤ 35 kB minified" target is retired.** Upstream itself is 44 kB;
that target asked this fork to be smaller while doing more.

### Policy

The three ceilings (raw, brotli, gzip) are in `size-limit` in
`packages/core/package.json`. `RAW_ALARM_BYTES` in
`scripts/pack-html-engine.mjs` repeats the raw one and must equal it.

1. Dead code always goes. Dead means no caller anywhere; an exported symbol is
   public API, not dead code.
2. Working code never goes to buy bytes: no deleted helper, guard or feature.
3. A correctness fix or feature may spend the headroom — and say so in the
   commit message, with the delta.
4. If a size gate fires, ask **why it grew**, not what can be deleted. Raising a
   ceiling is the maintainer's decision.

`scripts/pack-html-engine.mjs` concatenates shipped chunks into one envelope.
That is a **drift signal** (accidental dependency, broken tree-shake), not the
per-consumer payload a bundler emits for `import { PageFlip }`.

Helper-name golf and error-message shortening buy almost nothing after terser
mangles module-internal symbols — measure before spending readability.

### Peer context

At ~19 kB gzip the engine sits between Splide (~11 kB) and Swiper (20–47 kB),
above headless carousels that leave controls to the host. Reasonable for a
widget that owns page geometry, curl rendering, DOM ownership, pointer input
and responsive layout.

Splitting RTL / reduced motion behind opt-in subpaths was considered and
rejected: they are small conditionals threaded through `Flip` / `UI` /
`Render`, not separable modules.

## Comparison with the last release

`pnpm compare:release` plays the same scripted sessions on the engine of the
last release and on the one in `packages/core/src`, and compares a full log
after every step: class, inline style, attributes with their values, order and
parent of every page and of the engine's own elements, the content of pages and
of their copies, plus events, return values and what the public queries answer. The release comes from its git tag; nothing is
downloaded.

There are 5,312 sessions: 83 scripts (turns, jumps, cancelled turns, a drag, a
hover, resizes, settings, and every kind of reload, update, `clear` and
`destroy`, each before, between and during turns) on 64 books (`hardCovers`, odd
and even page counts, both reading directions, portrait and landscape, instant
and animated, with and without classes and inline styles of the page author,
the engine's own class names included).

**What it proves:** on these sessions the engine treats plain pages as the last
release did, except for the differences declared in
[`scripts/compare-release/intended.mjs`](../scripts/compare-release/intended.mjs).

**What it does not:**

- It runs in jsdom. There is no layout, no paint and no `moveBefore`; the size
  of the book and the frame clock are supplied. It says nothing about how a
  browser looks or behaves.
- The pages are plain elements. Custom elements with callbacks, iframes, shadow
  roots, listeners that call back into the book, and React are not covered.
- Drags and hovers call `startUserTouch` / `userMove` / `userStop`. The pointer
  listeners in `UI` are not exercised.
- A defect that both versions have is not a difference.
- The order of names inside `class` is not compared. It decides nothing in CSS
  or `classList`; only code that compares the whole `className` string, or an
  exact `[class="…"]` selector, can see it. Every name is compared on its own
  with the number of times it occurs, so a lost, added or doubled class is a
  difference and has to be declared by name.

**When it goes red**, it prints the first session, step and value of each kind
of difference. If the change is not meant, fix the engine. If it is, add an
entry to `intended.mjs`: the defect id or changelog line, `after` (the last
release without the change), and two checks. `allows` predicts both the old value
and the new one; a check that only recognises the kind of difference would hide
later defects of that kind. `missing` names the places where the change is due
but absent: there the two engines are equal, so nothing else would report it. A
change that only does something sooner compares with `after`, what the release has
one step later. An entry that explains nothing also fails the run. After the next release its
entries switch themselves off; delete them then.

To see it fail, copy `packages/core/src`, break the copy and pass it with
`pnpm compare:release --engine <copy>`. `--baseline <tag or commit>`, or
`COMPARE_RELEASE_BASELINE`, picks another release. The default is the newest
`@gullabs/flipbook-core@` tag up to the version in `package.json`, not counting
one on the current commit.

**It is part of `quality:ci`.** It costs about 60 seconds of processor time,
spread over up to 8 workers. It needs the release tags: the CI job checks out
with `fetch-depth: 0`, which brings them. A clone without them stops with a
message (`git fetch --tags`).

## Open: frame-time gate

Bytes are gated to high precision; **frame cost during a curl is not measured**.
That is the wrong priority for a flipbook.

Proposed (not built — see [TODO.md](./TODO.md)): deterministic Playwright
fixture on pinned Chromium, ordinary HTML pages, scripted forward/back flip:

| Metric                                      | Threshold |
| ------------------------------------------- | --------- |
| p95 rAF interval during a flip              | ≤ 20 ms   |
| p99 rAF interval during a flip              | ≤ 33 ms   |
| Long Animation Frames > 50 ms during a flip | 0         |
| Pointer/key to first visual response        | ≤ 100 ms  |

Do **not** claim the library "passes INP". INP is a field metric for the host
page. This repo can honestly claim a bounded frame profile in its own fixture.
