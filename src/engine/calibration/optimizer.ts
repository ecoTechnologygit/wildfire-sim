/**
 * T15 — deterministic, derivative-free coordinate pattern search (Hooke-
 * Jeeves family). Every parameter is searched in a normalized unit interval
 * [0, 1] (log-mapped for `scale: 'log'` parameters, linear otherwise) so
 * step sizes are comparable across parameters of very different physical
 * scale. `seed` fixes the (otherwise irrelevant to correctness) coordinate
 * visiting order, so a changed seed yields a different but still fully
 * deterministic trajectory, per the T15 card's "fixed seed" requirement.
 *
 * No RNG drives the search itself — coordinate moves are accepted only when
 * they strictly improve the objective — so results are reproducible byte-
 * for-byte given identical inputs (`runCalibration.test.ts` proves this).
 */
import { mulberry32 } from '../rng';
import type { CalibrationParameterSpec } from './schema';

export interface OptimizerConfig {
  readonly seed: number;
  readonly maxSweeps: number;
  readonly initialStepFraction: number;
  readonly stepShrinkFactor: number;
  readonly minStepFraction: number;
}

export interface TrajectoryPoint {
  readonly sweep: number;
  readonly theta: Readonly<Record<string, number>>;
  readonly objective: number;
}

export interface OptimizerResult {
  readonly theta: Record<string, number>;
  readonly objective: number;
  readonly trajectory: readonly TrajectoryPoint[];
  readonly clampedProposals: number;
  readonly sweepsUsed: number;
  /** Parameter ids whose final normalized position sits within 1e-6 of a bound — flagged suspect, per the T15 card. */
  readonly boundarySuspect: readonly string[];
}

function normalize(parameter: CalibrationParameterSpec, value: number): number {
  if (parameter.scale === 'log') {
    const lo = Math.log(parameter.bounds.min);
    const hi = Math.log(parameter.bounds.max);
    return (Math.log(value) - lo) / (hi - lo);
  }
  return (value - parameter.bounds.min) / (parameter.bounds.max - parameter.bounds.min);
}

function denormalize(parameter: CalibrationParameterSpec, u: number): number {
  const clampedU = Math.min(1, Math.max(0, u));
  if (parameter.scale === 'log') {
    const lo = Math.log(parameter.bounds.min);
    const hi = Math.log(parameter.bounds.max);
    return Math.exp(lo + clampedU * (hi - lo));
  }
  return parameter.bounds.min + clampedU * (parameter.bounds.max - parameter.bounds.min);
}

function toTheta(parameters: readonly CalibrationParameterSpec[], u: readonly number[]): Record<string, number> {
  const theta: Record<string, number> = {};
  parameters.forEach((parameter, index) => {
    theta[parameter.id] = denormalize(parameter, u[index]);
  });
  return theta;
}

/** Deterministic Fisher-Yates over [0, count) seeded by `seed`; fixes the per-sweep coordinate visiting order. */
function seededOrder(count: number, seed: number): readonly number[] {
  const order = Array.from({ length: count }, (_, index) => index);
  const rng = mulberry32(seed >>> 0);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

export async function runDerivativeFreeSearch(
  parameters: readonly CalibrationParameterSpec[],
  initialTheta: Readonly<Record<string, number>>,
  objective: (theta: Readonly<Record<string, number>>) => Promise<number>,
  config: OptimizerConfig,
): Promise<OptimizerResult> {
  if (parameters.length === 0) throw new Error('optimizer requires at least one parameter');
  const order = seededOrder(parameters.length, config.seed);
  let u = parameters.map((parameter) => Math.min(1, Math.max(0, normalize(parameter, initialTheta[parameter.id]))));
  let currentTheta = toTheta(parameters, u);
  let currentObjective = await objective(currentTheta);
  const trajectory: TrajectoryPoint[] = [{ sweep: 0, theta: currentTheta, objective: currentObjective }];

  let step = config.initialStepFraction;
  let clampedProposals = 0;
  let sweep = 0;
  while (sweep < config.maxSweeps && step >= config.minStepFraction) {
    sweep++;
    let improvedThisSweep = false;
    for (const index of order) {
      for (const direction of [1, -1] as const) {
        const raw = u[index] + direction * step;
        const proposed = Math.min(1, Math.max(0, raw));
        if (proposed !== raw) clampedProposals++;
        if (proposed === u[index]) continue;
        const trial = u.slice();
        trial[index] = proposed;
        const theta = toTheta(parameters, trial);
        const candidateObjective = await objective(theta);
        if (candidateObjective < currentObjective) {
          u = trial;
          currentObjective = candidateObjective;
          currentTheta = theta;
          improvedThisSweep = true;
          break;
        }
      }
    }
    trajectory.push({ sweep, theta: currentTheta, objective: currentObjective });
    if (!improvedThisSweep) step *= config.stepShrinkFactor;
  }

  const boundarySuspect = parameters.filter((_, index) => u[index] <= 1e-6 || u[index] >= 1 - 1e-6).map((parameter) => parameter.id);
  return { theta: currentTheta, objective: currentObjective, trajectory, clampedProposals, sweepsUsed: sweep, boundarySuspect };
}
