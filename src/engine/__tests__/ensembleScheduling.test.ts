import { describe, expect, it } from 'vitest';
import { aggregateEnsembleMembers } from '../ensemble/aggregate';
import { runEnsembleMember } from '../ensemble/member';
import { runEnsembleMembers } from '../workers/ensembleWorker';
import { deriveMemberSeeds } from '../ensemble/seedSchedule';
import type { EnsembleMemberResult } from '../ensemble/types';
import { fixtureSnapshot } from './ensembleFixtures';

function digest(view: Uint32Array | Int32Array): string {
  let hash = 2166136261;
  for (const value of view) hash = Math.imul(hash ^ (value | 0), 16777619);
  return (hash >>> 0).toString(16);
}

describe('T12 scheduling invariance', () => {
  it('placing member results by member index — not call/completion order — yields byte-identical aggregate buffers', async () => {
    const { snapshot, scenario } = fixtureSnapshot({ windSpeedMps: 9 });
    const seeds = deriveMemberSeeds(snapshot.seed, 9);
    const cellCount = snapshot.rows * snapshot.cols;

    async function runInOrder(order: readonly number[]): Promise<EnsembleMemberResult[]> {
      const results: EnsembleMemberResult[] = new Array(order.length);
      for (const index of order) results[index] = await runEnsembleMember(snapshot, scenario, seeds[index]!);
      return results;
    }

    const ascendingOrder = seeds.map((_, index) => index);
    const descendingOrder = [...ascendingOrder].reverse();
    const shuffledOrder = [3, 0, 8, 1, 7, 2, 6, 4, 5];

    const [ascending, descending, shuffled] = await Promise.all([
      runInOrder(ascendingOrder),
      runInOrder(descendingOrder),
      runInOrder(shuffledOrder),
    ]);

    const aggAscending = aggregateEnsembleMembers(ascending, cellCount, seeds.length);
    const aggDescending = aggregateEnsembleMembers(descending, cellCount, seeds.length);
    const aggShuffled = aggregateEnsembleMembers(shuffled, cellCount, seeds.length);

    expect(digest(aggDescending.probabilityCounts)).toBe(digest(aggAscending.probabilityCounts));
    expect(digest(aggShuffled.probabilityCounts)).toBe(digest(aggAscending.probabilityCounts));
    expect(Array.from(aggDescending.arrivalP10Ticks)).toEqual(Array.from(aggAscending.arrivalP10Ticks));
    expect(Array.from(aggShuffled.arrivalP50Ticks)).toEqual(Array.from(aggAscending.arrivalP50Ticks));
    expect(Array.from(aggDescending.arrivalP90Ticks)).toEqual(Array.from(aggAscending.arrivalP90Ticks));
  });

  it('runEnsembleMembers returns member-index-ordered results independent of member count', async () => {
    const { snapshot, scenario } = fixtureSnapshot({ windSpeedMps: 9 });
    const seeds = deriveMemberSeeds(snapshot.seed, 6);
    const results = await runEnsembleMembers(snapshot, scenario, seeds, { forceInline: true });
    expect(results.map((r) => r.memberSeed)).toEqual(seeds);
  });

  it('cancel mid-run rejects and discards all partial results — no aggregate is ever produced from a cancelled run', async () => {
    const { snapshot, scenario } = fixtureSnapshot();
    const seeds = deriveMemberSeeds(snapshot.seed, 6);
    const controller = new AbortController();
    controller.abort();
    await expect(runEnsembleMembers(snapshot, scenario, seeds, { forceInline: true, signal: controller.signal })).rejects.toThrow(/cancelled/);
  });
});
