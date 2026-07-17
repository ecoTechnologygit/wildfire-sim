/**
 * `npm run validate` — offline historical-fire replay validation.
 *
 * Runs the ordinary SimulationEngine from the committed, hash-pinned fixture
 * manifests, scores prediction against observed GeoMAC progression truth on
 * each manifest's common raster, and enforces the committed held-out ratchet.
 * Every input is committed; nothing here touches the network. Emits the
 * machine-readable report on stdout and a human summary on stderr; exits
 * non-zero when any independent held-out bound is violated.
 */
import { readFileSync } from 'node:fs';
import { evaluateHeldOutRatchet, validateHeldOutRatchet } from '../src/engine/validation/ratchet';
import { buildHistoricalValidationReport, conciseHumanSummary, stableMachineReport } from '../src/engine/validation/report';
import type { HeldOutRatchet } from '../src/engine/validation/types';
import { loadCatalog, scoreFixture } from './historicalFixtures';

const catalog = loadCatalog();
const ratchet = JSON.parse(readFileSync(catalog.ratchetPath, 'utf8')) as HeldOutRatchet;
validateHeldOutRatchet(ratchet);
if (ratchet.fixtureHashes.join(',') !== catalog.heldOut.manifestSha256) {
  process.stderr.write(`FAIL historical replay validation: committed held-out baseline is pinned to fixture hash ${ratchet.fixtureHashes.join(',')} but the committed held-out manifest hashes to ${catalog.heldOut.manifestSha256}; baselines change only through an explicit reviewed ratchet update.\n`);
  process.exit(1);
}

const trainingScores = await scoreFixture(catalog.training);
const heldOutScores = await scoreFixture(catalog.heldOut);
const heldOutResult = evaluateHeldOutRatchet(heldOutScores, ratchet);
const report = buildHistoricalValidationReport(
  catalog.training.manifest,
  trainingScores,
  catalog.heldOut.manifest,
  heldOutScores,
  ratchet,
);

process.stdout.write(stableMachineReport(report));
process.stderr.write(`${conciseHumanSummary(report)}\n`);
if (!heldOutResult.passed) process.exit(1);
