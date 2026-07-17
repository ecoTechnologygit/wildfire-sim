// Minimal TypeScript entry runner: fully bundles the entry (sources and
// packages) with the repo's esbuild (a vite dependency), then imports the
// self-contained bundle. Used by `npm run validate` and the fixture
// preparation script. Entries resolve repo paths from process.cwd().
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const entry = process.argv[2];
if (!entry) {
  process.stderr.write('usage: node scripts/run.mjs <entry.ts> [args...]\n');
  process.exit(2);
}

const outDir = mkdtempSync(join(tmpdir(), 'wildfire-run-'));
const outfile = join(outDir, 'entry.mjs');
try {
  await build({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    sourcemap: 'inline',
    outfile,
    logLevel: 'silent',
  });
  await import(pathToFileURL(outfile));
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
