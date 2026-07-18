import { describe, expect, it } from 'vitest';
import { ARRIVAL_NEVER, type EnsembleMemberResult } from '../ensemble/types';
import { aggregateEnsembleMembers, supportThresholdFor } from '../ensemble/aggregate';

function member(seed: number, arrivalTicks: readonly number[]): EnsembleMemberResult {
  return { memberSeed: seed, arrivalTicks: Uint16Array.from(arrivalTicks) };
}

describe('T12 probability semantics', () => {
  it('P̂ equals hand-counted member ignition counts / N on a crafted fixture', () => {
    // 4 cells, 5 members. Cell 0: unburnable (never ignites, all NEVER).
    // Cell 1: ignites in members 0,1,2 (3/5). Cell 2: scenario ignition cell,
    // ignites in every member (5/5). Cell 3: never ignites (0/5).
    const NEVER = ARRIVAL_NEVER;
    const members = [
      member(1, [NEVER, 2, 0, NEVER]),
      member(2, [NEVER, 4, 0, NEVER]),
      member(3, [NEVER, 6, 0, NEVER]),
      member(4, [NEVER, NEVER, 0, NEVER]),
      member(5, [NEVER, NEVER, 0, NEVER]),
    ];
    const agg = aggregateEnsembleMembers(members, 4, 5);
    expect(Array.from(agg.probabilityCounts)).toEqual([0, 3, 5, 0]);
    expect(agg.probabilityCounts[0]! / agg.memberCount).toBe(0); // unburnable fuel = 0
    expect(agg.probabilityCounts[2]! / agg.memberCount).toBe(1); // scenario ignition cell = 1 by construction
    expect(agg.probabilityCounts[1]! / agg.memberCount).toBe(0.6);
  });

  it('still-burning-at-horizon members (a finite tick, not "never") count as ignited', () => {
    // A member result only ever carries a finite arrival tick or ARRIVAL_NEVER;
    // there is no separate "burning" vs "burned" distinction at this layer —
    // this is what makes still-burning-at-horizon count as ignited.
    const members = [member(1, [3]), member(2, [ARRIVAL_NEVER]), member(3, [3])];
    const agg = aggregateEnsembleMembers(members, 1, 3);
    expect(agg.probabilityCounts[0]).toBe(2);
  });
});

describe('T12 aggregation boundaries', () => {
  it('never-ignited cells have explicitly undefined (masked) arrival quantiles, distinguishable from arrival 0', () => {
    const members = Array.from({ length: 16 }, (_, i) => member(i, [ARRIVAL_NEVER]));
    const agg = aggregateEnsembleMembers(members, 1, 16);
    expect(agg.probabilityCounts[0]).toBe(0);
    expect(agg.arrivalP10Ticks[0]).toBe(-1);
    expect(agg.arrivalP50Ticks[0]).toBe(-1);
    expect(agg.arrivalP90Ticks[0]).toBe(-1);
  });

  it('cells below the support threshold render probability but mask arrival quantiles', () => {
    const n = 16;
    const threshold = supportThresholdFor(n); // ceil(0.1*16) = 2
    expect(threshold).toBe(2);
    // Exactly one member ignites the cell: support (1) < threshold (2).
    const members = Array.from({ length: n }, (_, i) => member(i, [i === 0 ? 5 : ARRIVAL_NEVER]));
    const agg = aggregateEnsembleMembers(members, 1, n);
    expect(agg.probabilityCounts[0]).toBe(1);
    expect(agg.arrivalP10Ticks[0]).toBe(-1);
    expect(agg.arrivalP50Ticks[0]).toBe(-1);
    expect(agg.arrivalP90Ticks[0]).toBe(-1);
  });

  it('cells exactly at the support threshold render defined quantiles', () => {
    const n = 16;
    const threshold = supportThresholdFor(n);
    const members = Array.from({ length: n }, (_, i) => member(i, [i < threshold ? 10 + i : ARRIVAL_NEVER]));
    const agg = aggregateEnsembleMembers(members, 1, n);
    expect(agg.probabilityCounts[0]).toBe(threshold);
    expect(agg.arrivalP50Ticks[0]).toBeGreaterThanOrEqual(0);
  });

  it('cells ignited in every member have all three quantiles defined and computed by nearest-rank (no interpolation)', () => {
    // 10 members, arrival ticks 1..10. Nearest-rank: p10 -> rank ceil(0.1*10)=1 -> value 1.
    // p50 -> rank 5 -> value 5. p90 -> rank 9 -> value 9.
    const members = Array.from({ length: 10 }, (_, i) => member(i, [i + 1]));
    const agg = aggregateEnsembleMembers(members, 1, 10);
    expect(agg.probabilityCounts[0]).toBe(10);
    expect(agg.arrivalP10Ticks[0]).toBe(1);
    expect(agg.arrivalP50Ticks[0]).toBe(5);
    expect(agg.arrivalP90Ticks[0]).toBe(9);
  });

  it('quantiles are order-independent over the collected member set (nearest-rank sorts first)', () => {
    const ascending = Array.from({ length: 10 }, (_, i) => member(i, [i + 1]));
    const shuffledArrival = [7, 2, 9, 4, 1, 10, 3, 8, 5, 6].map((tick, i) => member(i, [tick]));
    const aggAscending = aggregateEnsembleMembers(ascending, 1, 10);
    const aggShuffled = aggregateEnsembleMembers(shuffledArrival, 1, 10);
    expect(aggShuffled.arrivalP10Ticks[0]).toBe(aggAscending.arrivalP10Ticks[0]);
    expect(aggShuffled.arrivalP50Ticks[0]).toBe(aggAscending.arrivalP50Ticks[0]);
    expect(aggShuffled.arrivalP90Ticks[0]).toBe(aggAscending.arrivalP90Ticks[0]);
  });
});
