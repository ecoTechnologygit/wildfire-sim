/**
 * T15 — the ONLY fixture-loading module the calibration objective/optimizer
 * path may import. It is structurally incapable of returning held-out data:
 * it opens exactly one hardcoded manifest path (the committed training
 * fixture) and never reads, references, or names the held-out fixture's
 * directory anywhere in this file. This is the "module separation" that
 * `calibrationHygiene.test.ts` proves (source-text + behavioral), not a
 * comment-only convention.
 *
 * The one-shot held-out comparison required for adoption lives ONLY in
 * `scripts/seedCalibrationAdoption.ts`, which imports T7's own
 * `scripts/historicalFixtures.ts` (training + held-out) directly — that
 * script is never imported by anything under `src/engine/calibration/`.
 *
 * Read-only reuse of T7's validation primitives (manifest type/validator);
 * no forked manifest definition.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateHistoricalReplayManifest } from '../validation/manifest';
import type { HistoricalReplayManifest } from '../validation/types';

export const CALIBRATION_FIXTURE_ROOT = join(process.cwd(), 'src', 'engine', '__fixtures__', 'historical');

/** The single fixture this module can ever load. Committed by T7 with `role: 'training'`. */
const TRAINING_MANIFEST_RELATIVE_PATH = 'hirz-2018/manifest.json';

export interface TrainingFixture {
  readonly manifest: HistoricalReplayManifest;
  /** Directory containing the manifest; relative artifact paths inside it resolve here. */
  readonly root: string;
  /** SHA-256 of the committed manifest bytes; pins every referenced artifact hash for the candidate manifest. */
  readonly manifestSha256: string;
}

/** Loads and validates the T7 training fixture only. Throws if the committed manifest is not role 'training'. */
export function loadTrainingFixture(): TrainingFixture {
  const manifestPath = join(CALIBRATION_FIXTURE_ROOT, TRAINING_MANIFEST_RELATIVE_PATH);
  const bytes = readFileSync(manifestPath);
  const manifest = JSON.parse(bytes.toString('utf8')) as HistoricalReplayManifest;
  validateHistoricalReplayManifest(manifest);
  if (manifest.role !== 'training') {
    throw new Error('calibration training fixture must have role training; the committed hirz-2018 manifest changed unexpectedly');
  }
  return {
    manifest,
    root: join(manifestPath, '..'),
    manifestSha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
