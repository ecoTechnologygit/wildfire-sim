import { describe, expect, it } from 'vitest';
import { clampTheta, l2Penalty, trainingLossFromScores } from '../../calibration/objective';
import { CALIBRATION_SCHEMA_V1 } from '../../calibration/schema';
import type { ReplayScores } from '../../validation/types';

const PERFECT_SCORES: ReplayScores = {
  perTimestamp: [],
  macroIou: 1,
  macroSymmetricMeanBoundaryDistanceM: 0,
  arrival: { meanIntervalExceedanceMinutes: 0, withinIntervalFraction: 1, observableCells: 10 },
};

const LITERATURE_DEFAULT_THETA = Object.fromEntries(CALIBRATION_SCHEMA_V1.parameters.map((p) => [p.id, p.default]));

describe('T15 training objective: loss + L2 penalty', () => {
  it('scores a perfect replay match as zero training loss', () => {
    expect(trainingLossFromScores(PERFECT_SCORES, 60, 1)).toBe(0);
  });

  it('sums four independent normalized error terms for an imperfect replay', () => {
    const scores: ReplayScores = { perTimestamp: [], macroIou: 0.6, macroSymmetricMeanBoundaryDistanceM: 120, arrival: { meanIntervalExceedanceMinutes: 30, withinIntervalFraction: 0.5, observableCells: 10 } };
    const loss = trainingLossFromScores(scores, 60, 1);
    // (1 - 0.6) + 120/60 + 30/1 + (1 - 0.5) = 0.4 + 2 + 30 + 0.5
    expect(loss).toBeCloseTo(32.9, 10);
  });

  it('is zero at literature defaults (the L2 penalty anchor)', () => {
    expect(l2Penalty(LITERATURE_DEFAULT_THETA, CALIBRATION_SCHEMA_V1)).toBe(0);
  });

  it('grows with normalized deviation from defaults, scaled by the schema\'s recorded penalty strength', () => {
    const perturbed = { ...LITERATURE_DEFAULT_THETA, spreadScale: 2 }; // at the upper bound
    const penalty = l2Penalty(perturbed, CALIBRATION_SCHEMA_V1);
    const spreadScale = CALIBRATION_SCHEMA_V1.parameters[0];
    const deviation = (Math.log(2) - Math.log(1)) / (Math.log(spreadScale.bounds.max) - Math.log(spreadScale.bounds.min));
    expect(penalty).toBeCloseTo(CALIBRATION_SCHEMA_V1.penalty.strength * deviation * deviation, 12);
  });

  it('clamps an out-of-bounds theta vector and reports exactly which ids were clamped', () => {
    const outOfBounds = { ...LITERATURE_DEFAULT_THETA, spreadScale: 50, 'factorWeight:wind': -3 };
    const { theta, clampedIds } = clampTheta(outOfBounds, CALIBRATION_SCHEMA_V1);
    expect(theta.spreadScale).toBe(2);
    expect(theta['factorWeight:wind']).toBe(0);
    expect([...clampedIds].sort()).toEqual(['factorWeight:wind', 'spreadScale']);
  });

  it('does not clamp an in-bounds theta vector', () => {
    const { clampedIds } = clampTheta(LITERATURE_DEFAULT_THETA, CALIBRATION_SCHEMA_V1);
    expect(clampedIds).toEqual([]);
  });
});
