import { ARRIVAL_NEVER, type EnsembleAggregate, type EnsembleMemberResult } from './types';

/** Cells with support below this threshold render probability but mask arrival quantiles (T12 decided). */
export function supportThresholdFor(memberCount: number): number {
  return Math.ceil(0.1 * memberCount);
}

/** Nearest-rank quantile (no interpolation): 1-indexed rank = ceil(p * n) over ascending-sorted values. */
function nearestRank(sorted: Uint16Array, count: number, p: number): number {
  const rank = Math.min(count, Math.max(1, Math.ceil(p * count)));
  return sorted[rank - 1]!;
}

/**
 * Aggregates member results in fixed ascending-member-index order. Every
 * step is either an associative integer sum (probability counts) or a
 * sort+nearest-rank over each cell's own collected values (arrival
 * quantiles) — so the resulting buffers are byte-identical regardless of
 * worker count, dispatch order, or completion order, as long as callers
 * pass `members` indexed 0..N-1 by member index (never by arrival order).
 */
export function aggregateEnsembleMembers(
  members: readonly EnsembleMemberResult[],
  cellCount: number,
  memberCount: number,
): EnsembleAggregate {
  if (members.length !== memberCount) {
    throw new Error(`expected ${memberCount} completed members, received ${members.length}`);
  }
  const supportThreshold = supportThresholdFor(memberCount);
  const probabilityCounts = new Uint32Array(cellCount);
  const arrivalP10Ticks = new Int32Array(cellCount).fill(-1);
  const arrivalP50Ticks = new Int32Array(cellCount).fill(-1);
  const arrivalP90Ticks = new Int32Array(cellCount).fill(-1);
  const scratch = new Uint16Array(memberCount);

  for (let cell = 0; cell < cellCount; cell++) {
    let support = 0;
    for (let m = 0; m < memberCount; m++) {
      const tick = members[m]!.arrivalTicks[cell]!;
      if (tick !== ARRIVAL_NEVER) scratch[support++] = tick;
    }
    probabilityCounts[cell] = support;
    if (support < supportThreshold) continue;
    const values = scratch.subarray(0, support);
    values.sort();
    arrivalP10Ticks[cell] = nearestRank(values, support, 0.1);
    arrivalP50Ticks[cell] = nearestRank(values, support, 0.5);
    arrivalP90Ticks[cell] = nearestRank(values, support, 0.9);
  }

  return { memberCount, supportThreshold, cellCount, probabilityCounts, arrivalP10Ticks, arrivalP50Ticks, arrivalP90Ticks };
}
