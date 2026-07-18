/**
 * `npm run docs:tables` — regenerates the marked data tables inside
 * `docs/MODEL_CARD.md` from PUBLIC_SOURCES, FUEL_MODELS, DEFAULT_TUNING +
 * REFERENCE_CELL_M, and ENGINE_IDENTITY (see `scripts/docTables.ts`).
 *
 * `npm run docs:tables -- --check` regenerates in memory only and exits
 * non-zero if the committed file would change — the anti-drift gate the
 * docs-consistency Vitest suite also runs.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkModelCard, regenerateModelCard } from './docTables';

const modelCardPath = join(process.cwd(), 'docs', 'MODEL_CARD.md');
const check = process.argv.includes('--check');
const current = readFileSync(modelCardPath, 'utf8');

if (check) {
  const result = checkModelCard(current);
  if (!result.ok) {
    process.stderr.write(`FAIL docs:tables --check: docs/MODEL_CARD.md generated tables are stale.\n${result.diffSummary}\nRun \`npm run docs:tables\` to regenerate.\n`);
    process.exit(1);
  }
  process.stderr.write('OK docs:tables --check: docs/MODEL_CARD.md generated tables match source.\n');
} else {
  const next = regenerateModelCard(current);
  if (next === current) {
    process.stderr.write('docs/MODEL_CARD.md generated tables already up to date.\n');
  } else {
    writeFileSync(modelCardPath, next);
    process.stderr.write('docs/MODEL_CARD.md generated tables regenerated.\n');
  }
}
