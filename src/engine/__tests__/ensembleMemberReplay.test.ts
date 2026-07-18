import { describe, expect, it } from 'vitest';
import { runEnsembleMember } from '../ensemble/member';
import { runEnsembleMembers } from '../workers/ensembleWorker';
import { deriveMemberSeeds } from '../ensemble/seedSchedule';
import { fixtureSnapshot } from './ensembleFixtures';

describe('T12 exact member replay', () => {
  it('the same (snapshot, scenario, memberSeed) triple is bit-identical run to run', async () => {
    const { snapshot, scenario } = fixtureSnapshot();
    const first = await runEnsembleMember(snapshot, scenario, 12345);
    const second = await runEnsembleMember(snapshot, scenario, 12345);
    expect(Array.from(first.arrivalTicks)).toEqual(Array.from(second.arrivalTicks));
  });

  it('a member run standalone matches the identical member run inside an ensemble dispatch', async () => {
    const { snapshot, scenario } = fixtureSnapshot();
    const seeds = deriveMemberSeeds(snapshot.seed, 5);
    const standalone = await Promise.all(seeds.map((seed) => runEnsembleMember(snapshot, scenario, seed)));
    const ensemble = await runEnsembleMembers(snapshot, scenario, seeds, { forceInline: true });
    for (let i = 0; i < seeds.length; i++) {
      expect(ensemble[i]!.memberSeed).toBe(standalone[i]!.memberSeed);
      expect(Array.from(ensemble[i]!.arrivalTicks)).toEqual(Array.from(standalone[i]!.arrivalTicks));
    }
  });

  it('different member seeds diverge in at least one cell', async () => {
    const { snapshot, scenario } = fixtureSnapshot({ windSpeedMps: 8 });
    const seeds = deriveMemberSeeds(snapshot.seed, 8);
    const results = await Promise.all(seeds.map((seed) => runEnsembleMember(snapshot, scenario, seed)));
    const serialized = results.map((r) => r.arrivalTicks.join(','));
    expect(new Set(serialized).size).toBeGreaterThan(1);
  });
});
