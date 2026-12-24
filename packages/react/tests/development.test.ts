// @vitest-environment node
/// <reference types="node" />
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { describe, expect, test } from 'vitest';

type Build = (options: Record<string, unknown>) => Promise<{ outputFiles: { text: string }[] }>;
const fromHere = createRequire(import.meta.url);
const { build } = createRequire(fromHere.resolve('tsup'))('esbuild') as { build: Build };

/** What `isDevelopment()` answers in a browser, which has no `process`. */
const inBrowser = async (define: Record<string, string>): Promise<unknown> => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../src/development.ts', import.meta.url))],
    bundle: true,
    write: false,
    // Its own default for browsers would replace `NODE_ENV` unasked.
    platform: 'neutral',
    format: 'iife',
    globalName: 'built',
    define,
  });
  return runInNewContext(`${outputFiles[0]!.text};built.isDevelopment()`);
};

describe('development messages, in a browser', () => {
  test.each([
    {
      bundle: 'a development bundle',
      define: { 'process.env.NODE_ENV': '"development"' },
      on: true,
    },
    {
      bundle: 'a production bundle',
      define: { 'process.env.NODE_ENV': '"production"' },
      on: false,
    },
    { bundle: 'no bundle', define: {}, on: false },
  ])('$bundle: $on', async ({ define, on }) => {
    expect(await inBrowser(define)).toBe(on);
  });
});
