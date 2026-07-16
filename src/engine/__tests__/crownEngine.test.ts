import { describe, expect, it } from 'vitest';
import { CROWN_MIXED_VINTAGE_PROVENANCE, CrownClassification } from '../crown';
import { benchmarkDeadFuelMoisture, uniformElevation, uniformFuel } from '../data/synthetic';
import { SimulationEngine } from '../engine';
import { bboxFromCenter, gridConfigFromBBox } from '../grid';
import { CellState, ConstantEnvironmentField, DEFAULT_ENV, FBFM } from '../types';

function crownEngine(options: {
  readonly canopyBaseHeightM?: number;
  readonly crownFailure?: Error;
  readonly seed?: number;
  readonly spreadScale?: number;
  readonly spotting?: boolean;
} = {}): SimulationEngine {
  const canopyBaseHeightM = options.canopyBaseHeightM;
  const crown = options.crownFailure
    ? {
        id: 'cbh-failure',
        source: { name: 'LF2022 CBH failure fixture', mode: 'synthetic' as const },
        fill: async () => { throw options.crownFailure; },
      }
    : canopyBaseHeightM === undefined
      ? undefined
      : {
          id: 'cbh-fixture',
          source: { name: 'LF2022 CBH fixture', mode: 'synthetic' as const },
          fill(grid: SimulationEngine['grid']) { grid.canopyBaseHeightM.fill(canopyBaseHeightM); },
        };
  return new SimulationEngine({
    grid: gridConfigFromBBox(bboxFromCenter(39.76, -121.6, 480), options.seed ?? 73, 8),
    factors: [],
    environmentField: new ConstantEnvironmentField({ ...DEFAULT_ENV, windSpeedMps: 8, windFromDeg: 270 }),
    tuning: { spreadScale: options.spreadScale ?? 100, maxSpreadProb: 1 },
    spottingEnabled: options.spotting ?? false,
    providers: {
      elevation: uniformElevation(500),
      fuel: uniformFuel(FBFM.TL3),
      deadFuelMoisture: benchmarkDeadFuelMoisture,
      ...(crown ? { crown } : {}),
      ...(options.spotting ? {
        spottingEligibility: {
          id: 'evt-fixture',
          source: { name: 'LF2024 EVT fixture', mode: 'synthetic' as const },
          fill(grid: SimulationEngine['grid']) { grid.evt.fill(7035); },
        },
      } : {}),
    },
  });
}

function stateSnapshot(engine: SimulationEngine) {
  return {
    state: [...engine.grid.state],
    burnTimer: [...engine.grid.burnTimer],
    ignitionTick: [...engine.grid.ignitionTick],
    ignitionAttribution: [...engine.grid.ignitionAttribution],
    localSourceCell: [...engine.grid.localSourceCell],
    emberSourceCell: [...engine.grid.emberSourceCell],
    stats: engine.stats(),
  };
}

describe('frozen-frontier crown initiation diagnostics', () => {
  it('classifies each source once in deterministic sorted order and records the source raster', async () => {
    const forward = crownEngine({ canopyBaseHeightM: 5, spreadScale: 0 });
    const reverse = crownEngine({ canopyBaseHeightM: 5, spreadScale: 0 });
    await Promise.all([forward.ready, forward.crownReady, reverse.ready, reverse.crownReady]);
    expect(forward.ignite(2, 2)).toBe(true);
    expect(forward.ignite(5, 5)).toBe(true);
    expect(reverse.ignite(5, 5)).toBe(true);
    expect(reverse.ignite(2, 2)).toBe(true);
    forward.step();
    reverse.step();

    expect(reverse.crownEvents.entries()).toEqual(forward.crownEvents.entries());
    const events = forward.crownEvents.entries();
    expect(events.map((event) => event.sourceCell)).toEqual([18, 45]);
    expect(events.every((event) => event.provenance === CROWN_MIXED_VINTAGE_PROVENANCE)).toBe(true);
    for (const event of events) {
      expect(forward.grid.crownSourceCell[event.sourceCell]).toBe(event.sourceCell);
      expect(forward.grid.crownEvaluationTick[event.sourceCell]).toBe(0);
      expect(forward.grid.crownClassification[event.sourceCell]).toBe(event.classification);
    }
  });

  it('does not evaluate same-tick ignitions until they belong to the next frozen frontier', async () => {
    const engine = crownEngine({ canopyBaseHeightM: 5, spreadScale: 1_000 });
    await Promise.all([engine.ready, engine.crownReady]);
    const originalSource = engine.grid.idx(4, 4);
    expect(engine.ignite(4, 4)).toBe(true);
    engine.step();
    expect(engine.crownEvents.entries().map((event) => event.sourceCell)).toEqual([originalSource]);
    expect(engine.stats().ignitedThisTick).toBeGreaterThan(0);
    engine.step();
    expect(new Set(engine.crownEvents.entries().slice(1).map((event) => event.sourceCell)).size).toBeGreaterThan(1);
  });

  it('fails crown classification closed when CBH is missing while ordinary surface simulation stays runnable', async () => {
    const engine = crownEngine({ crownFailure: new Error('CBH offline'), spreadScale: 1_000 });
    await engine.ready;
    await expect(engine.crownReady).rejects.toThrow('CBH offline');
    expect(engine.readiness).toBe('ready');
    expect(engine.crownStatus).toBe('unavailable');
    expect(engine.ignite(4, 4)).toBe(true);
    engine.step();
    expect(engine.stats().ignitedThisTick).toBeGreaterThan(0);
    expect(engine.crownEvents.entries()).toEqual([
      expect.objectContaining({ sourceCell: engine.grid.idx(4, 4), reason: 'canopy-data-unavailable', classification: CrownClassification.Rejected }),
    ]);
  });

  it('preserves surface state, probabilities, ember attribution, and transitions byte-for-byte', async () => {
    const withoutCrown = crownEngine({ seed: 991, spreadScale: 100 });
    const withCrown = crownEngine({ seed: 991, spreadScale: 100, canopyBaseHeightM: 5 });
    await Promise.all([withoutCrown.ready, withCrown.ready, withCrown.crownReady]);
    expect(withoutCrown.ignite(4, 4)).toBe(true);
    expect(withCrown.ignite(4, 4)).toBe(true);
    for (let tick = 0; tick < 4; tick++) {
      withoutCrown.step();
      withCrown.step();
      expect(stateSnapshot(withCrown)).toEqual(stateSnapshot(withoutCrown));
    }
    expect(withCrown.crownEvents.size).toBeGreaterThan(0);
    expect([...withCrown.grid.state].some((state) => state === CellState.Burning)).toBe(true);
  });

  it('preserves active ember proposals and event evidence exactly', async () => {
    const withoutCrown = crownEngine({ seed: 307, spreadScale: 1_000, spotting: true });
    const withCrown = crownEngine({ seed: 307, spreadScale: 1_000, spotting: true, canopyBaseHeightM: 5 });
    await Promise.all([
      withoutCrown.ready, withoutCrown.spottingReady,
      withCrown.ready, withCrown.spottingReady, withCrown.crownReady,
    ]);
    withoutCrown.ignite(4, 4);
    withCrown.ignite(4, 4);
    withoutCrown.step();
    withCrown.step();
    expect(stateSnapshot(withCrown)).toEqual(stateSnapshot(withoutCrown));
    expect(withCrown.emberEvents.entries()).toEqual(withoutCrown.emberEvents.entries());
  });

  it('clears retained crown source diagnostics without changing provider canopy data', async () => {
    const engine = crownEngine({ canopyBaseHeightM: 5, spreadScale: 0 });
    await Promise.all([engine.ready, engine.crownReady]);
    engine.ignite(4, 4);
    engine.step();
    const canopyBeforeReset = [...engine.grid.canopyBaseHeightM];
    engine.resetFires();
    expect(engine.crownEvents.size).toBe(0);
    expect([...engine.grid.crownClassification].every((value) => value === CrownClassification.Unevaluated)).toBe(true);
    expect([...engine.grid.crownSourceCell].every((value) => value === -1)).toBe(true);
    expect([...engine.grid.crownEvaluationTick].every((value) => value === -1)).toBe(true);
    expect([...engine.grid.canopyBaseHeightM]).toEqual(canopyBeforeReset);
  });
});
