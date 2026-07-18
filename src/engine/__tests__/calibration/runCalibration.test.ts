import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { parseCandidateParameterManifest } from '../../calibration/candidate';
import { buildTrainingObjective } from '../../calibration/objective';
import { runCalibration, type CalibrationRunConfig } from '../../calibration/runCalibration';
import { CALIBRATION_SCHEMA_V1 } from '../../calibration/schema';
import { loadTrainingFixture } from '../../calibration/trainingFixture';

const execFileAsync = promisify(execFile);
const REPO_ROOT = join(__dirname, '..', '..', '..', '..');
const SMALL_CONFIG: CalibrationRunConfig = { seed: 42, maxSweeps: 6, initialStepFraction: 0.25, stepShrinkFactor: 0.5, minStepFraction: 0.02, sensitivityPerturbationFraction: 0.05 };

describe('T15 npm run calibrate: determinism, objective reproducibility, manifest/report/sensitivity', () => {
  it('emits byte-identical candidate manifest, report, and sensitivity table across two runs from identical inputs', async () => {
    const [a, b] = await Promise.all([runCalibration(SMALL_CONFIG), runCalibration(SMALL_CONFIG)]);
    expect(JSON.stringify(a.manifest)).toBe(JSON.stringify(b.manifest));
    expect(JSON.stringify(a.report)).toBe(JSON.stringify(b.report));
    expect(JSON.stringify(a.sensitivity)).toBe(JSON.stringify(b.sensitivity));
    expect(a.manifest.id).toBe(b.manifest.id);
  }, 60_000);

  it('the candidate manifest carries no wall-clock timestamp (determinism is unconditional, not "same day")', async () => {
    const { manifest } = await runCalibration(SMALL_CONFIG);
    expect(Object.keys(manifest)).not.toContain('capturedAtMs');
    expect(Object.keys(manifest)).not.toContain('createdMs');
    expect(JSON.stringify(manifest)).not.toMatch(/"20\d\d-\d\d-\d\dT/); // no ISO timestamp anywhere
  }, 30_000);

  it('records everything needed to recompute the exact objective value, and a fresh recompute matches exactly', async () => {
    const { manifest } = await runCalibration(SMALL_CONFIG);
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

  it('the candidate manifest round-trips through strict parsing and its id matches its canonical content', async () => {
    const { manifest } = await runCalibration(SMALL_CONFIG);
    const roundTripped = parseCandidateParameterManifest(JSON.parse(JSON.stringify(manifest)));
    expect(roundTripped).toEqual(manifest);
  }, 30_000);

  it('the training report discloses training-only scope honestly (no cross-validation / held-out claim)', async () => {
    const { report } = await runCalibration(SMALL_CONFIG);
    expect(report.scope).toContain('n=1 training fire');
    expect(report.scope.toLowerCase()).toContain('no cross-validation claim');
    expect(report.candidateId).toMatch(/^cal1-[a-f0-9]{24}$/);
  }, 30_000);

  it('the sensitivity table has exactly one row per schema parameter, each with the schema\'s perturbation fraction recorded', async () => {
    const { sensitivity } = await runCalibration(SMALL_CONFIG);
    expect(sensitivity).toHaveLength(CALIBRATION_SCHEMA_V1.parameters.length);
    expect(sensitivity.map((row) => row.parameterId).sort()).toEqual(CALIBRATION_SCHEMA_V1.parameters.map((p) => p.id).sort());
    for (const row of sensitivity) expect(row.perturbationFraction).toBe(SMALL_CONFIG.sensitivityPerturbationFraction);
  }, 30_000);

  it('`npm run calibrate` runs end-to-end and its stdout is three canonical JSON documents matching a direct runCalibration() call', async () => {
    const direct = await runCalibration();
    const { stdout } = await execFileAsync('node', ['scripts/run.mjs', 'scripts/calibrate.ts'], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 120_000, maxBuffer: 16 * 1024 * 1024 });
    const lines = stdout.trim().split('\n');
    expect(lines).toHaveLength(3);
    const [cliManifest, cliReport, cliSensitivity] = lines.map((line) => JSON.parse(line));
    expect(cliManifest).toEqual(direct.manifest);
    expect(cliReport).toEqual(direct.report);
    expect(cliSensitivity).toEqual(direct.sensitivity);
  }, 120_000);
});
