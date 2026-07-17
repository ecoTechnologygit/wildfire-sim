/**
 * Explicit, one-time held-out baseline seeding — THE documented path for
 * establishing the initial ratchet, never a hidden update:
 *
 *   node scripts/run.mjs scripts/seedHeldOutBaseline.ts
 *
 * Measures the held-out fixture once through the ordinary engine, then writes
 * `ratchet.json` beside the fixture manifests with the measured scores pinned
 * to the held-out manifest hash and small documented tolerances. Refuses to
 * run when a baseline already exists: committed bounds only ever tighten, via
 * the reviewed `proposeTightenedHeldOutRatchet` path. Training output is
 * deliberately never read here.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { validateHeldOutRatchet } from '../src/engine/validation/ratchet';
import type { HeldOutRatchet } from '../src/engine/validation/types';
import { loadCatalog, scoreFixture } from './historicalFixtures';

const catalog = loadCatalog();
if (existsSync(catalog.ratchetPath)) {
  process.stderr.write('refusing to overwrite the committed held-out baseline; ratchet updates must go through the reviewed tighten-only proposal path.\n');
  process.exit(1);
}

const measured = await scoreFixture(catalog.heldOut);

// Tolerances guard only cross-platform floating-point wiggle in an otherwise
// bit-deterministic replay. They are RELATIVE so every bound stays a live,
// violable constraint even at small measured magnitudes: floors sit 10%
// under measured (never 0 when measured is positive), ceilings 10% over.
const floor6 = (value: number) => Math.round(value * 0.9 * 1e6) / 1e6;
const ceiling2 = (value: number) => Math.round(value * 1.1 * 100) / 100;
const ratchet: HeldOutRatchet = {
  version: 1,
  fixtureHashes: [catalog.heldOut.manifestSha256],
  iou: {
    macroFloor: floor6(measured.macroIou),
    perTimestampFloors: Object.fromEntries(measured.perTimestamp.map((score) => [score.timestamp, floor6(score.iou)])),
  },
  boundaryDistanceM: {
    macroCeiling: ceiling2(measured.macroSymmetricMeanBoundaryDistanceM),
    perTimestampCeilings: Object.fromEntries(measured.perTimestamp.map((score) => [score.timestamp, ceiling2(score.symmetricMeanBoundaryDistanceM)])),
  },
  arrival: {
    meanIntervalExceedanceCeilingMinutes: ceiling2(measured.arrival.meanIntervalExceedanceMinutes),
    withinIntervalFractionFloor: floor6(measured.arrival.withinIntervalFraction),
  },
};
validateHeldOutRatchet(ratchet);
writeFileSync(catalog.ratchetPath, `${JSON.stringify(ratchet, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ seededBaseline: ratchet, measuredHeldOutScores: measured }, null, 2)}\n`);
process.stderr.write(`held-out baseline seeded at ${catalog.ratchetPath}\n`);
