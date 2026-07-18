import { describe, expect, it } from 'vitest';
import { runDerivativeFreeSearch } from '../../calibration/optimizer';
import { CALIBRATION_SCHEMA_V1, type CalibrationParameterSpec } from '../../calibration/schema';

const RECOVERY_CONFIG = { seed: 7, maxSweeps: 60, initialStepFraction: 0.4, stepShrinkFactor: 0.5, minStepFraction: 1e-4 };

function normalizedDistance(parameter: CalibrationParameterSpec, value: number, target: number): number {
  if (parameter.scale === 'log') {
    const lo = Math.log(parameter.bounds.min);
    const hi = Math.log(parameter.bounds.max);
    return (Math.log(value) - Math.log(target)) / (hi - lo);
  }
  return (value - target) / (parameter.bounds.max - parameter.bounds.min);
}

/** Pure quadratic bowl centered at `target` — deliberately independent of any fixture or replay. */
function syntheticObjective(target: Readonly<Record<string, number>>) {
  return async (theta: Readonly<Record<string, number>>): Promise<number> => {
    let sumSquares = 0;
    for (const parameter of CALIBRATION_SCHEMA_V1.parameters) {
      const distance = normalizedDistance(parameter, theta[parameter.id], target[parameter.id]);
      sumSquares += distance * distance;
    }
    return sumSquares;
  };
}

const DEFAULTS = Object.fromEntries(CALIBRATION_SCHEMA_V1.parameters.map((p) => [p.id, p.default]));

describe('T15 deterministic derivative-free optimizer — parameter recovery', () => {
  it('recovers an interior theta* within tolerance, starting from the (perturbed-relative-to-target) literature defaults, without any historical fixture', () => {
    const target: Record<string, number> = { spreadScale: 1.4, 'factorWeight:wind': 0.7, 'factorWeight:slope': 0.3, 'factorWeight:fuel': 0.9, 'factorWeight:moisture': 0.1 };
    return runDerivativeFreeSearch(CALIBRATION_SCHEMA_V1.parameters, DEFAULTS, syntheticObjective(target), RECOVERY_CONFIG).then((result) => {
      expect(result.objective).toBeLessThan(1e-4);
      for (const parameter of CALIBRATION_SCHEMA_V1.parameters) {
        const recovered = result.theta[parameter.id];
        const tolerance = (parameter.bounds.max - parameter.bounds.min) * 0.02;
        expect(Math.abs(recovered - target[parameter.id])).toBeLessThan(tolerance);
      }
    });
  });

  it('logs a monotonically non-increasing trajectory (only strictly-improving coordinate moves are accepted)', async () => {
    const target = { spreadScale: 0.8, 'factorWeight:wind': 0.2, 'factorWeight:slope': 0.6, 'factorWeight:fuel': 0.4, 'factorWeight:moisture': 0.5 };
    const result = await runDerivativeFreeSearch(CALIBRATION_SCHEMA_V1.parameters, DEFAULTS, syntheticObjective(target), RECOVERY_CONFIG);
    expect(result.trajectory.length).toBeGreaterThan(1);
    for (let i = 1; i < result.trajectory.length; i++) {
      expect(result.trajectory[i].objective).toBeLessThanOrEqual(result.trajectory[i - 1].objective);
    }
    expect(result.trajectory.at(-1)!.objective).toBe(result.objective);
  });

  it('flags a parameter suspect when the true optimum sits exactly on a schema bound', async () => {
    const target = { spreadScale: 2, 'factorWeight:wind': 1, 'factorWeight:slope': 0.5, 'factorWeight:fuel': 0.5, 'factorWeight:moisture': 0.5 };
    const result = await runDerivativeFreeSearch(CALIBRATION_SCHEMA_V1.parameters, DEFAULTS, syntheticObjective(target), RECOVERY_CONFIG);
    expect(result.boundarySuspect).toContain('spreadScale');
    expect(result.boundarySuspect).toContain('factorWeight:wind');
    expect(result.boundarySuspect).not.toContain('factorWeight:slope');
  });

  it('counts a clamped proposal when a coordinate step would overshoot past a bound', async () => {
    // A target already at the lower bound with a coarse first step forces the very first proposal to clamp.
    const target = { spreadScale: 0.5, 'factorWeight:wind': 0, 'factorWeight:slope': 0, 'factorWeight:fuel': 0, 'factorWeight:moisture': 0 };
    const result = await runDerivativeFreeSearch(CALIBRATION_SCHEMA_V1.parameters, DEFAULTS, syntheticObjective(target), { ...RECOVERY_CONFIG, initialStepFraction: 0.9 });
    expect(result.clampedProposals).toBeGreaterThan(0);
  });

  it('is deterministic: identical parameters/initial theta/objective/config produce a byte-identical result', async () => {
    const target = { spreadScale: 1.1, 'factorWeight:wind': 0.55, 'factorWeight:slope': 0.25, 'factorWeight:fuel': 0.75, 'factorWeight:moisture': 0.35 };
    const [a, b] = await Promise.all([
      runDerivativeFreeSearch(CALIBRATION_SCHEMA_V1.parameters, DEFAULTS, syntheticObjective(target), RECOVERY_CONFIG),
      runDerivativeFreeSearch(CALIBRATION_SCHEMA_V1.parameters, DEFAULTS, syntheticObjective(target), RECOVERY_CONFIG),
    ]);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
