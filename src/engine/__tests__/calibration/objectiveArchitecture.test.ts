import { describe, expect, it } from 'vitest';
import { buildTrainingObjective } from '../../calibration/objective';
import { CALIBRATION_SCHEMA_V1 } from '../../calibration/schema';
import { loadTrainingFixture } from '../../calibration/trainingFixture';

describe('T15 objective architecture: factor weights do not reach T7\'s replay — honest, not a bug', () => {
  it('training loss is invariant to any factorWeight perturbation at fixed spreadScale; only the L2 penalty term reacts', async () => {
    const fixture = loadTrainingFixture();
    const objective = buildTrainingObjective(fixture, CALIBRATION_SCHEMA_V1);
    const base = Object.fromEntries(CALIBRATION_SCHEMA_V1.parameters.map((p) => [p.id, p.default]));
    const baseline = await objective(base);
    const perturbed = { ...base, 'factorWeight:wind': 0.1, 'factorWeight:slope': 0.9, 'factorWeight:fuel': 0, 'factorWeight:moisture': 1 };
    const result = await objective(perturbed);
    expect(result.trainingLoss).toBe(baseline.trainingLoss);
    expect(result.penalty).not.toBe(baseline.penalty);
    expect(result.total).not.toBe(baseline.total);
    expect(result.total - result.trainingLoss).toBeCloseTo(result.penalty, 10);
  }, 30_000);

  it('training loss DOES change with spreadScale (the one parameter that actually reaches the replay)', async () => {
    const fixture = loadTrainingFixture();
    const objective = buildTrainingObjective(fixture, CALIBRATION_SCHEMA_V1);
    const base = Object.fromEntries(CALIBRATION_SCHEMA_V1.parameters.map((p) => [p.id, p.default]));
    const baseline = await objective(base);
    const scaled = await objective({ ...base, spreadScale: 1.8 });
    expect(scaled.trainingLoss).not.toBe(baseline.trainingLoss);
  }, 30_000);
});
