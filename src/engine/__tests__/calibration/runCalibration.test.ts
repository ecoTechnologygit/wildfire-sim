import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseCandidateParameterManifest } from '../../calibration/candidate';
import { buildTrainingObjective } from '../../calibration/objective';
import { runCalibration, type CalibrationRunConfig, type CalibrationRunResult } from '../../calibration/runCalibration';
import { CALIBRATION_SCHEMA_V1 } from '../../calibration/schema';
import { loadTrainingFixture } from '../../calibration/trainingFixture';

const execFileAsync = promisify(execFile);
const REPO_ROOT = join(__dirname, '..', '..', '..', '..');

/**
 * Test-only iteration budget. `runCalibration.test.ts` proves structural
 * properties (determinism, manifest/report/sensitivity shape, objective
 * reproducibility) — none of that depends on how *good* the fit is, only on
 * every run through the real replay + real optimizer being byte-identical
 * given identical inputs. Fit-quality/parameter-recovery coverage against a
 * synthetic (fixture-free) objective already lives in `optimizer.test.ts`
 * with a much larger budget appropriate for proving convergence. Here one
 * sweep is enough to exercise a real (memoized-by-spreadScale) historical
 * replay without paying for a production-depth search.
 */
const SMALL_CONFIG: CalibrationRunConfig = { seed: 42, maxSweeps: 1, initialStepFraction: 0.25, stepShrinkFactor: 0.5, minStepFraction: 0.02, sensitivityPerturbationFraction: 0.05 };

describe('T15 npm run calibrate: determinism, objective reproducibility, manifest/report/sensitivity', () => {
  // Two SMALL_CONFIG runs (for the byte-identical determinism check) are the
  // ONLY in-process `runCalibration()` calls this file makes; every other
  // assertion below reuses `a` instead of re-spawning a fresh real-fixture
  // replay per assertion. The one genuinely separate real invocation is the
  // CLI subprocess in the final test, which is compared against `a` because
  // determinism (proved above) guarantees it would equal a fresh direct call
  // anyway.
  let a: CalibrationRunResult;
  let b: CalibrationRunResult;

  beforeAll(async () => {
    [a, b] = await Promise.all([runCalibration(SMALL_CONFIG), runCalibration(SMALL_CONFIG)]);
  }, 60_000);

  it('emits byte-identical candidate manifest, report, and sensitivity table across two runs from identical inputs', () => {
    expect(JSON.stringify(a.manifest)).toBe(JSON.stringify(b.manifest));
    expect(JSON.stringify(a.report)).toBe(JSON.stringify(b.report));
    expect(JSON.stringify(a.sensitivity)).toBe(JSON.stringify(b.sensitivity));
    expect(a.manifest.id).toBe(b.manifest.id);
  });

  it('the candidate manifest carries no wall-clock timestamp (determinism is unconditional, not "same day")', () => {
    const { manifest } = a;
    expect(Object.keys(manifest)).not.toContain('capturedAtMs');
    expect(Object.keys(manifest)).not.toContain('createdMs');
    expect(JSON.stringify(manifest)).not.toMatch(/"20\d\d-\d\d-\d\dT/); // no ISO timestamp anywhere
  });

  it('records everything needed to recompute the exact objective value, and a fresh recompute matches exactly', async () => {
    const { manifest } = a;
    expect(manifest.seed).toBe(SMALL_CONFIG.seed);
    expect(manifest.maxSweeps).toBe(SMALL_CONFIG.maxSweeps);
    expect(manifest.penaltyStrength).toBe(CALIBRATION_SCHEMA_V1.penalty.strength);

    const fixture = loadTrainingFixture();
    expect(manifest.trainingFixture.manifestSha256).toBe(fixture.manifestSha256);
    expect(manifest.trainingFixture.incidentId).toBe(fixture.manifest.incidentId);

    const objective = buildTrainingObjective(fixture, CALIBRATION_SCHEMA_V1);
    const recomputed = await objective(manifest.candidate);
    expect(recomputed).toEqual(manifest.objective);
  }, 30_000);

  it('the candidate manifest round-trips through strict parsing and its id matches its canonical content', () => {
    const { manifest } = a;
    const roundTripped = parseCandidateParameterManifest(JSON.parse(JSON.stringify(manifest)));
    expect(roundTripped).toEqual(manifest);
  });

  it('the training report discloses training-only scope honestly (no cross-validation / held-out claim)', () => {
    const { report } = a;
    expect(report.scope).toContain('n=1 training fire');
    expect(report.scope.toLowerCase()).toContain('no cross-validation claim');
    expect(report.candidateId).toMatch(/^cal1-[a-f0-9]{24}$/);
  });

  it('the sensitivity table has exactly one row per schema parameter, each with the schema\'s perturbation fraction recorded', () => {
    const { sensitivity } = a;
    expect(sensitivity).toHaveLength(CALIBRATION_SCHEMA_V1.parameters.length);
    expect(sensitivity.map((row) => row.parameterId).sort()).toEqual(CALIBRATION_SCHEMA_V1.parameters.map((p) => p.id).sort());
    for (const row of sensitivity) expect(row.perturbationFraction).toBe(SMALL_CONFIG.sensitivityPerturbationFraction);
  });

  it('`npm run calibrate` runs end-to-end and its stdout is three canonical JSON documents matching a direct runCalibration() call', async () => {
    // `scripts/calibrate.ts` accepts an optional 3rd argv as a JSON-encoded
    // CalibrationRunConfig override, used ONLY here so the one real
    // subprocess-spawning end-to-end test stays fast; `npm run calibrate`
    // with no extra argv is untouched and still uses production defaults.
    const { stdout } = await execFileAsync(
      'node',
      ['scripts/run.mjs', 'scripts/calibrate.ts', JSON.stringify(SMALL_CONFIG)],
      { cwd: REPO_ROOT, encoding: 'utf8', timeout: 60_000, maxBuffer: 16 * 1024 * 1024 },
    );
    const lines = stdout.trim().split('\n');
    expect(lines).toHaveLength(3);
    const [cliManifest, cliReport, cliSensitivity] = lines.map((line) => JSON.parse(line));
    expect(cliManifest).toEqual(a.manifest);
    expect(cliReport).toEqual(a.report);
    expect(cliSensitivity).toEqual(a.sensitivity);
  }, 60_000);
});
