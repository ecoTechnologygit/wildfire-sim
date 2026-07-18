/**
 * `npm run calibrate` — offline, deterministic parameter-fitting harness.
 *
 * Fits the T15 calibratable schema (spreadScale + registered-factor weights)
 * against T7's committed training fixture ONLY (never the held-out fixture —
 * see `src/engine/calibration/trainingFixture.ts`) plus an L2 penalty toward
 * literature defaults. Emits a byte-reproducible candidate parameter
 * manifest, training report, and one-at-a-time sensitivity table on stdout
 * (one canonical JSON document per line); a human summary on stderr.
 *
 * This is NOT adoption. A candidate here is a review artifact only; fitted
 * values become defaults exclusively through the reviewed commit path in
 * `src/engine/calibration/adoptedManifest.ts` + `adoptionGate.ts`.
 *
 * Accepts an OPTIONAL 3rd argv: a JSON-encoded `CalibrationRunConfig`
 * override. Used only by `runCalibration.test.ts` so its one real
 * subprocess-spawning end-to-end test can run against a fast iteration
 * budget; plain `npm run calibrate` (no extra argv) is unaffected and still
 * runs the production default budget.
 */
import { runCalibration, type CalibrationRunConfig } from '../src/engine/calibration/runCalibration';
import { canonicalJson } from '../src/engine/data/runManifest';
import { conciseHumanSummary } from '../src/engine/calibration/report';

const configOverrideJson = process.argv[3];
const configOverride = configOverrideJson ? (JSON.parse(configOverrideJson) as CalibrationRunConfig) : undefined;
const { manifest, report, sensitivity } = await runCalibration(configOverride);

process.stdout.write(`${canonicalJson(manifest)}\n`);
process.stdout.write(`${canonicalJson(report)}\n`);
process.stdout.write(`${canonicalJson(sensitivity)}\n`);
process.stderr.write(`${conciseHumanSummary(report)}\n`);
