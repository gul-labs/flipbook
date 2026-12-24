---
'@gullabs/flipbook-core': patch
'@gullabs/react-flipbook': patch
---

Rebuilt on a refreshed toolchain (pnpm 12, Node 26 in CI, current dev dependencies). The toolchain refresh itself changes no API or behaviour. It leaves the shipped CSS unchanged; its only source edits in the core JavaScript are three null-checked comparisons in the renderer and the leaf-restore path, rewritten as equivalent optional chains (`a?.b === c` where `c` is never `undefined`), required by typescript-eslint's `prefer-optional-chain`. The `.d.ts` files export the same names, but list the type-only ones in a separate `export type { … }` statement (emitted by the newer bundler), and the `devDependencies` recorded in each `package.json` are newer. Release builds now check after publishing that every published version carries an npm provenance attestation.
