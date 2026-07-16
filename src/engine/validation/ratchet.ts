import type { HeldOutRatchet, HeldOutRatchetResult, ReplayScores } from './types';

function boundedFraction(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError(`${label} must be between 0 and 1`);
}

function nonNegative(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`${label} must be finite and non-negative`);
}

export function validateHeldOutRatchet(ratchet: HeldOutRatchet): void {
  if (ratchet.version !== 1) throw new Error('held-out ratchet version must be 1');
  if (ratchet.fixtureHashes.length === 0) throw new Error('held-out ratchet requires fixture hashes');
  for (const hash of ratchet.fixtureHashes) {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('held-out ratchet fixture hash is invalid');
  }
  boundedFraction(ratchet.iou.macroFloor, 'iou.macroFloor');
  for (const [timestamp, floor] of Object.entries(ratchet.iou.perTimestampFloors)) {
    if (!timestamp) throw new Error('iou per-timestamp floor has an empty timestamp');
    boundedFraction(floor, `iou floor ${timestamp}`);
  }
  nonNegative(ratchet.boundaryDistanceM.macroCeiling, 'boundaryDistanceM.macroCeiling');
  for (const [timestamp, ceiling] of Object.entries(ratchet.boundaryDistanceM.perTimestampCeilings)) {
    if (!timestamp) throw new Error('boundary distance per-timestamp ceiling has an empty timestamp');
    nonNegative(ceiling, `boundary distance ceiling ${timestamp}`);
  }
  nonNegative(ratchet.arrival.meanIntervalExceedanceCeilingMinutes, 'arrival.meanIntervalExceedanceCeilingMinutes');
  boundedFraction(ratchet.arrival.withinIntervalFractionFloor, 'arrival.withinIntervalFractionFloor');
}

/** Every metric is checked independently; no composite score exists. */
export function evaluateHeldOutRatchet(scores: ReplayScores, ratchet: HeldOutRatchet): HeldOutRatchetResult {
  validateHeldOutRatchet(ratchet);
  const failures: string[] = [];
  if (scores.macroIou < ratchet.iou.macroFloor) failures.push(`macro IoU ${scores.macroIou} is below floor ${ratchet.iou.macroFloor}`);
  if (scores.macroSymmetricMeanBoundaryDistanceM > ratchet.boundaryDistanceM.macroCeiling) {
    failures.push(`macro boundary distance ${scores.macroSymmetricMeanBoundaryDistanceM}m exceeds ceiling ${ratchet.boundaryDistanceM.macroCeiling}m`);
  }
  if (scores.arrival.meanIntervalExceedanceMinutes > ratchet.arrival.meanIntervalExceedanceCeilingMinutes) {
    failures.push(`arrival interval exceedance ${scores.arrival.meanIntervalExceedanceMinutes}m exceeds ceiling ${ratchet.arrival.meanIntervalExceedanceCeilingMinutes}m`);
  }
  if (scores.arrival.withinIntervalFraction < ratchet.arrival.withinIntervalFractionFloor) {
    failures.push(`arrival within-interval fraction ${scores.arrival.withinIntervalFraction} is below floor ${ratchet.arrival.withinIntervalFractionFloor}`);
  }

  const timestamps = new Map(scores.perTimestamp.map((score) => [score.timestamp, score]));
  for (const [timestamp, floor] of Object.entries(ratchet.iou.perTimestampFloors)) {
    const score = timestamps.get(timestamp);
    if (!score) failures.push(`missing IoU timestamp ${timestamp}`);
    else if (score.iou < floor) failures.push(`IoU at ${timestamp} ${score.iou} is below floor ${floor}`);
  }
  for (const [timestamp, ceiling] of Object.entries(ratchet.boundaryDistanceM.perTimestampCeilings)) {
    const score = timestamps.get(timestamp);
    if (!score) failures.push(`missing boundary-distance timestamp ${timestamp}`);
    else if (score.symmetricMeanBoundaryDistanceM > ceiling) failures.push(`boundary distance at ${timestamp} ${score.symmetricMeanBoundaryDistanceM}m exceeds ceiling ${ceiling}m`);
  }
  return { passed: failures.length === 0, failures };
}

export interface HeldOutRatchetProposal {
  kind: 'held-out-ratchet-update';
  fixtureHashes: readonly string[];
  oldBaseline: HeldOutRatchet;
  newBaseline: HeldOutRatchet;
  oldHeldOutScores: ReplayScores;
  newHeldOutScores: ReplayScores;
}

/**
 * Produces reviewable evidence only when all independent bounds tighten. The
 * caller persists this proposal; training scores are intentionally absent.
 */
export function proposeTightenedHeldOutRatchet(
  oldBaseline: HeldOutRatchet,
  newBaseline: HeldOutRatchet,
  oldHeldOutScores: ReplayScores,
  newHeldOutScores: ReplayScores,
): HeldOutRatchetProposal {
  validateHeldOutRatchet(oldBaseline);
  validateHeldOutRatchet(newBaseline);
  if (oldBaseline.fixtureHashes.join(',') !== newBaseline.fixtureHashes.join(',')) {
    throw new Error('ratchet update fixture hashes must be unchanged');
  }
  if (newBaseline.iou.macroFloor < oldBaseline.iou.macroFloor) throw new Error('ratchet updates may not lower macro IoU floors');
  if (newBaseline.boundaryDistanceM.macroCeiling > oldBaseline.boundaryDistanceM.macroCeiling) throw new Error('ratchet updates may not raise macro boundary-distance ceilings');
  if (newBaseline.arrival.meanIntervalExceedanceCeilingMinutes > oldBaseline.arrival.meanIntervalExceedanceCeilingMinutes) throw new Error('ratchet updates may not raise arrival error ceilings');
  if (newBaseline.arrival.withinIntervalFractionFloor < oldBaseline.arrival.withinIntervalFractionFloor) throw new Error('ratchet updates may not lower arrival fraction floors');

  for (const [timestamp, oldFloor] of Object.entries(oldBaseline.iou.perTimestampFloors)) {
    const next = newBaseline.iou.perTimestampFloors[timestamp];
    if (next === undefined || next < oldFloor) throw new Error(`ratchet updates may not lower IoU floor at ${timestamp}`);
  }
  for (const [timestamp, oldCeiling] of Object.entries(oldBaseline.boundaryDistanceM.perTimestampCeilings)) {
    const next = newBaseline.boundaryDistanceM.perTimestampCeilings[timestamp];
    if (next === undefined || next > oldCeiling) throw new Error(`ratchet updates may not raise boundary-distance ceiling at ${timestamp}`);
  }
  return {
    kind: 'held-out-ratchet-update',
    fixtureHashes: [...oldBaseline.fixtureHashes],
    oldBaseline,
    newBaseline,
    oldHeldOutScores,
    newHeldOutScores,
  };
}
