import { existsSync } from 'node:fs';

// Deliberately fail closed until the task's required public EGP source evidence
// can be pinned. This command never fetches data and never substitutes a final
// perimeter or fabricated progression for time-resolved EGP truth.
const manifestIndex = new URL('../src/engine/__fixtures__/historical/index.json', import.meta.url);
if (!existsSync(manifestIndex)) {
  const report = {
    schemaVersion: 1,
    status: 'fixture-preparation-failed',
    reason: 'No evidence-backed EGP historical fixture catalog is committed. Validation refuses to fetch, synthesize, or substitute perimeter truth.',
  };
  process.stdout.write(`${JSON.stringify(report)}\n`);
  process.stderr.write('FAIL historical replay validation: evidence-backed EGP fixtures are unavailable; no network or fallback was used.\n');
  process.exitCode = 1;
} else {
  throw new Error('Fixture catalog execution is not enabled without a reviewed EGP source-evidence handoff');
}
