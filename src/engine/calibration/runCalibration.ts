/**
 * T15 — top-level offline calibration orchestrator. `scripts/calibrate.ts`
 * calls this directly (no extra logic between them beyond stdout
 * formatting), and so do the determinism/recovery/reproducibility tests —
 * matching T7's own direct-import test convention (no CLI subprocess
 * spawning needed to prove correctness).
 */
import { finalizeCandidateManifest, type CandidateParameterManifest } from './candidate';
import { buildTrainingObjective } from './objective';
import { runDerivativeFreeSearch, type OptimizerConfig } from './optimizer';
import { buildCalibrationTrainingReport, type CalibrationTrainingReport } from './report';
import { CALIBRATION_SCHEMA_V1, type CalibrationSchema } from './schema';
import { buildSensitivityTable, type SensitivityRow } from './sensitivity';
import { loadTrainingFixture } from './trainingFixture';

export interface CalibrationRunConfig {
  readonly seed: number;
  readonly maxSweeps: number;
  readonly initialStepFraction: number;
  readonly stepShrinkFactor: number;
  readonly minStepFraction: number;
  readonly sensitivityPerturbationFraction: number;
}

/**
 * Production defaults for `npm run calibrate`. Tests that only need to prove
 * determinism/recovery/reproducibility (not fit quality) pass a smaller
 * `maxSweeps` to keep the real-fixture replay cost bounded — the algorithm
 * exercised is identical either way.
 */
export const DEFAULT_CALIBRATION_RUN_CONFIG: CalibrationRunConfig = {
  seed: 20180809, // Hirz Fire ignition date (2018-08-09) — arbitrary but fixed and traceable, not tuned.
  maxSweeps: 20,
  initialStepFraction: 0.25,
  stepShrinkFactor: 0.5,
  minStepFraction: 0.01,
  sensitivityPerturbationFraction: 0.05,
};

export interface CalibrationRunResult {
  readonly manifest: CandidateParameterManifest;
  readonly report: CalibrationTrainingReport;
  readonly sensitivity: readonly SensitivityRow[];
}

export async function runCalibration(
  config: CalibrationRunConfig = DEFAULT_CALIBRATION_RUN_CONFIG,
  schema: CalibrationSchema = CALIBRATION_SCHEMA_V1,
): Promise<CalibrationRunResult> {
  const fixture = loadTrainingFixture();
  const objective = buildTrainingObjective(fixture, schema);
  const scalarObjective = async (theta: Readonly<Record<string, number>>) => (await objective(theta)).total;

  const initialTheta = Object.fromEntries(schema.parameters.map((parameter) => [parameter.id, parameter.default]));
  const optimizerConfig: OptimizerConfig = {
    seed: config.seed,
    maxSweeps: config.maxSweeps,
    initialStepFraction: config.initialStepFraction,
    stepShrinkFactor: config.stepShrinkFactor,
    minStepFraction: config.minStepFraction,
  };
  const optimized = await runDerivativeFreeSearch(schema.parameters, initialTheta, scalarObjective, optimizerConfig);
  const finalBreakdown = await objective(optimized.theta);
  const sensitivity = await buildSensitivityTable(schema, optimized.theta, finalBreakdown.total, scalarObjective, config.sensitivityPerturbationFraction);

  const manifest = finalizeCandidateManifest({
    schemaVersion: 1,
    seed: config.seed,
    maxSweeps: config.maxSweeps,
    penaltyStrength: schema.penalty.strength,
    trainingFixture: { incidentId: fixture.manifest.incidentId, manifestSha256: fixture.manifestSha256 },
    candidate: optimized.theta,
    objective: finalBreakdown,
    trajectory: optimized.trajectory,
    clampedProposals: optimized.clampedProposals,
    sweepsUsed: optimized.sweepsUsed,
    boundarySuspect: optimized.boundarySuspect,
  });
  const report = buildCalibrationTrainingReport(manifest);
  return { manifest, report, sensitivity };
}
