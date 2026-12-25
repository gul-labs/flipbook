import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'packages/react/dist');
const banner = '"use client";\n';
for (const name of ['index.js', 'index.cjs']) {
  const file = join(dist, name);
  if (!existsSync(file)) continue;
  const src = readFileSync(file, 'utf8');
  if (src.startsWith('"use client"') || src.startsWith("'use client'")) continue;
  writeFileSync(file, banner + src);
  // The banner pushes every line down by one. A source map's `mappings` holds
  // one `;`-separated group per generated line, so a leading `;` moves the map
  // down with the code. Without it every position was one line out
  // (`scripts/check-source-maps.mjs` guards this).
  const mapFile = `${file}.map`;
  if (existsSync(mapFile)) {
    const map = JSON.parse(readFileSync(mapFile, 'utf8'));
    map.mappings = `;${map.mappings}`;
    writeFileSync(mapFile, JSON.stringify(map));
  }
  console.log('bannered', file);
}
