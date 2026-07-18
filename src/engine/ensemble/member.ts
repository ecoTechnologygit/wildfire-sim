import { SimulationEngine } from '../engine';
import { snapshotProviders, buildMemberEnvironmentField } from './snapshotProviders';
import { ARRIVAL_NEVER, type EnsembleMemberResult, type EnsembleScenario, type EnsembleSnapshot } from './types';

/**
 * Runs one deterministic ensemble member standalone from a frozen snapshot.
 * Pure w.r.t. (snapshot, scenario, memberSeed) — no RNG, I/O, or timing
 * enters beyond the seeded simulation stream — so this is the SAME function
 * the worker handler and any direct in-thread call (tests, inline fallback,
 * replay) run. "Member i constructed standalone... bit-identical to member i
 * inside the ensemble" holds by construction, not by convention.
 */
export async function runEnsembleMember(
  snapshot: EnsembleSnapshot,
  scenario: EnsembleScenario,
  memberSeed: number,
): Promise<EnsembleMemberResult> {
  const engine = new SimulationEngine({
    grid: {
      rows: snapshot.rows,
      cols: snapshot.cols,
      cellSizeM: snapshot.cellSizeM,
      bbox: snapshot.bbox,
      seed: snapshot.seed,
      simSeed: memberSeed,
    },
    tuning: { spreadScale: snapshot.spreadScale, maxSpreadProb: snapshot.maxSpreadProb, minutesPerTick: snapshot.minutesPerTick },
    environmentField: buildMemberEnvironmentField(snapshot),
    providers: snapshotProviders(snapshot),
    factors: [],
    spottingEnabled: snapshot.spottingEnabled,
  });
  await engine.ready;

  // ALL ignitions land at tick 0 (T12 decided: scenario = {ignition cells, horizon}).
  for (const cell of scenario.ignitionCells) {
    engine.ignite(engine.grid.rowOf(cell), engine.grid.colOf(cell));
  }
  for (let t = 0; t < scenario.horizonTicks; t++) engine.step();

  const cellCount = engine.grid.size;
  const arrivalTicks = new Uint16Array(cellCount);
  const { ignitionTick } = engine.grid;
  for (let i = 0; i < cellCount; i++) {
    const tick = ignitionTick[i]!;
    // Still-burning-at-horizon counts as ignited: `ignitionTick` is set once
    // at ignition and never reset by burnout, so this check alone captures
    // "ignited by horizon" for both extinguished and still-burning cells.
    arrivalTicks[i] = tick >= 0 ? tick : ARRIVAL_NEVER;
  }
  return { memberSeed, arrivalTicks };
}
