/**
 * T15 — training objective: T7's replay metrics scalarized into one loss,
 * plus an L2 penalty toward literature defaults (overfitting guard at n=1
 * training fire — see the T15 card's "Reporting honesty" decision).
 *
 * `buildTrainingObjective` is the ONLY place calibration code touches T7's
 * training fixture, via `trainingFixture.ts` + `replayAdapter.ts`. It memoizes
 * the (expensive) replay by `spreadScale`: `factorWeight:*` parameters do not
 * reach `runHeadlessReplay` at all (T7's replay hardcodes `factors: []`,
 * and no wind/slope/fuel/moisture `SpreadFactor` is registered anywhere in
 * this repo — see schema.ts's header comment), so re-replaying for a
 * factor-weight-only perturbation would be wasted, identical work.
 */
import type { ReplayScores } from '../validation/types';
import { scoreTrainingReplay } from './replayAdapter';
import { clampToParameterBounds, type CalibrationParameterSpec, type CalibrationSchema } from './schema';
import type { TrainingFixture } from './trainingFixture';

export interface ObjectiveBreakdown {
  readonly trainingLoss: number;
  readonly penalty: number;
  readonly total: number;
}

/**
 * Sum of four normalized error terms (each 0 at a perfect match): 1 − macro
 * IoU, mean boundary distance in grid cells, mean arrival exceedance in
 * ticks, and 1 − within-interval arrival fraction. A deliberately
 * transparent, untuned scalarization — not a literature-validated composite
 * score (T7's own `ReplayScores` keeps every metric independent for exactly
 * this reason).
 */
export function trainingLossFromScores(scores: ReplayScores, cellSizeM: number, tickMinutes: number): number {
  return (
    (1 - scores.macroIou) +
    scores.macroSymmetricMeanBoundaryDistanceM / cellSizeM +
    scores.arrival.meanIntervalExceedanceMinutes / tickMinutes +
    (1 - scores.arrival.withinIntervalFraction)
  );
}

function normalizedDeviation(parameter: CalibrationParameterSpec, value: number): number {
  if (parameter.scale === 'log') {
    const lo = Math.log(parameter.bounds.min);
    const hi = Math.log(parameter.bounds.max);
    return (Math.log(value) - Math.log(parameter.default)) / (hi - lo);
  }
  return (value - parameter.default) / (parameter.bounds.max - parameter.bounds.min);
}

/** L2 penalty toward literature defaults, normalized per-parameter by its bound range so no scalar dominates by unit alone. */
export function l2Penalty(theta: Readonly<Record<string, number>>, schema: CalibrationSchema): number {
  let sumSquares = 0;
  for (const parameter of schema.parameters) {
    const deviation = normalizedDeviation(parameter, theta[parameter.id]);
    sumSquares += deviation * deviation;
  }
  return schema.penalty.strength * sumSquares;
}

export type Objective = (theta: Readonly<Record<string, number>>) => Promise<ObjectiveBreakdown>;

/** Clamps every parameter in `theta` into schema bounds; returns the clamped vector plus which ids required clamping. */
export function clampTheta(theta: Readonly<Record<string, number>>, schema: CalibrationSchema): { theta: Record<string, number>; clampedIds: readonly string[] } {
  const clampedTheta: Record<string, number> = {};
  const clampedIds: string[] = [];
  for (const parameter of schema.parameters) {
    const { value, clamped } = clampToParameterBounds(parameter, theta[parameter.id]);
    clampedTheta[parameter.id] = value;
    if (clamped) clampedIds.push(parameter.id);
  }
  return { theta: clampedTheta, clampedIds };
}

/** Builds the training objective bound to one fixture + schema. Out-of-bounds proposals are clamped before scoring. */
export function buildTrainingObjective(fixture: TrainingFixture, schema: CalibrationSchema): Objective {
  const replayLossCache = new Map<number, number>();
  async function trainingLossForSpreadScale(spreadScale: number): Promise<number> {
    const cached = replayLossCache.get(spreadScale);
    if (cached !== undefined) return cached;
    const scores = await scoreTrainingReplay(fixture, spreadScale);
    const loss = trainingLossFromScores(scores, fixture.manifest.grid.cellSizeM, fixture.manifest.tickMinutes);
    replayLossCache.set(spreadScale, loss);
    return loss;
  }
  return async (theta) => {
    const { theta: clamped } = clampTheta(theta, schema);
    const trainingLoss = await trainingLossForSpreadScale(clamped.spreadScale);
    const penalty = l2Penalty(clamped, schema);
    return { trainingLoss, penalty, total: trainingLoss + penalty };
  };
}
