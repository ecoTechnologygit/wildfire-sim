import { describe, expect, it } from 'vitest';
import { evaluateAdoptionCandidate } from '../../calibration/adoptionGate';
import type { HeldOutRatchet, ReplayScores } from '../../validation/types';

const HASH = 'a'.repeat(64);
const T1 = '2018-09-05T22:01:00.000Z';

const OLD_SCORES: ReplayScores = {
  perTimestamp: [{ timestamp: T1, iou: 0.5, symmetricMeanBoundaryDistanceM: 100 }],
  macroIou: 0.5,
  macroSymmetricMeanBoundaryDistanceM: 100,
  arrival: { meanIntervalExceedanceMinutes: 50, withinIntervalFraction: 0.5, observableCells: 10 },
};

const RATCHET: HeldOutRatchet = {
  version: 1,
  fixtureHashes: [HASH],
  iou: { macroFloor: 0.4, perTimestampFloors: { [T1]: 0.4 } },
  boundaryDistanceM: { macroCeiling: 120, perTimestampCeilings: { [T1]: 120 } },
  arrival: { meanIntervalExceedanceCeilingMinutes: 60, withinIntervalFractionFloor: 0.4 },
};

function scores(overrides: Partial<ReplayScores>): ReplayScores {
  return { ...OLD_SCORES, ...overrides };
}

describe('T15 adoption gate: held-out improvement AND ratchet bounds', () => {
  it('adopts a candidate that strictly improves one metric and regresses none, and passes the ratchet', () => {
    const newScores = scores({ macroIou: 0.6, perTimestamp: [{ timestamp: T1, iou: 0.6, symmetricMeanBoundaryDistanceM: 100 }] });
    const result = evaluateAdoptionCandidate({ candidateManifestId: 'cal1-x', oldHeldOutScores: OLD_SCORES, newHeldOutScores: newScores }, RATCHET);
    expect(result).toEqual({ adoptable: true, improved: true, ratchetPassed: true, reasons: [] });
  });

  it('rejects a candidate that is identical to the old score (no strict improvement anywhere)', () => {
    const result = evaluateAdoptionCandidate({ candidateManifestId: 'cal1-x', oldHeldOutScores: OLD_SCORES, newHeldOutScores: OLD_SCORES }, RATCHET);
    expect(result.adoptable).toBe(false);
    expect(result.improved).toBe(false);
    expect(result.reasons.join(' ')).toContain('does not improve');
  });

  it('rejects a candidate that trades a better IoU for a worse boundary distance (any single-metric regression disqualifies)', () => {
    const newScores = scores({ macroIou: 0.9, macroSymmetricMeanBoundaryDistanceM: 150, perTimestamp: [{ timestamp: T1, iou: 0.9, symmetricMeanBoundaryDistanceM: 150 }] });
    const result = evaluateAdoptionCandidate({ candidateManifestId: 'cal1-x', oldHeldOutScores: OLD_SCORES, newHeldOutScores: newScores }, RATCHET);
    expect(result.improved).toBe(false);
    expect(result.adoptable).toBe(false);
  });

  it('rejects an improved-but-ratchet-failing candidate — improvement alone is not adoptable', () => {
    const strictRatchet: HeldOutRatchet = { ...RATCHET, iou: { macroFloor: 0.99, perTimestampFloors: { [T1]: 0.99 } } };
    const improvedScores = scores({ macroIou: 0.6, perTimestamp: [{ timestamp: T1, iou: 0.6, symmetricMeanBoundaryDistanceM: 100 }] });
    const result = evaluateAdoptionCandidate({ candidateManifestId: 'cal1-x', oldHeldOutScores: OLD_SCORES, newHeldOutScores: improvedScores }, strictRatchet);
    expect(result.improved).toBe(true);
    expect(result.ratchetPassed).toBe(false);
    expect(result.adoptable).toBe(false);
    expect(result.reasons.some((reason) => reason.includes('IoU'))).toBe(true);
  });

  it('reuses T7\'s evaluateHeldOutRatchet unchanged — an invalid ratchet document still throws', () => {
    const malformed = { ...RATCHET, version: 2 } as unknown as HeldOutRatchet;
    expect(() => evaluateAdoptionCandidate({ candidateManifestId: 'cal1-x', oldHeldOutScores: OLD_SCORES, newHeldOutScores: OLD_SCORES }, malformed)).toThrow();
  });
});
