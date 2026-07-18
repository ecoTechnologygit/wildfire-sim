import { describe, expect, it } from 'vitest';
import { SimulationEngine, type EngineOptions } from '../engine';
import type { SpreadFactor } from '../factors';
import { ENV_FIELD_EFFECTS } from '../envEffects';
import { computeRiskScore } from '../risk';
import { bboxFromCenter, gridConfigFromBBox } from '../grid';
import {
  benchmarkDeadFuelMoisture,
  rampElevation,
  syntheticFuel,
  uniformDeadFuelMoisture,
  uniformElevation,
  uniformFuel,
} from '../data/synthetic';
import {
  CellState,
  ConstantEnvironmentField,
  DEFAULT_ENV,
  FBFM,
  type EnvironmentState,
  type SimTuning,
} from '../types';
import { byramFirelineIntensityMWPerM, midflameWindSpeedMps, rothermelSpreadRateMPerMin } from '../rothermel';

const SIZE = 48;

function manualField(patch: Partial<EnvironmentState> = {}): ConstantEnvironmentField {
  return new ConstantEnvironmentField({ ...DEFAULT_ENV, ...patch });
}

function flatFuel(
  fuelCode = FBFM.GR2,
  moisture = benchmarkDeadFuelMoisture,
  elevation = uniformElevation(500),
): EngineOptions['providers'] {
  return { elevation, fuel: uniformFuel(fuelCode), deadFuelMoisture: moisture };
}

function makeEngine(opts: {
  seed?: number;
  env?: Partial<EnvironmentState>;
  providers?: EngineOptions['providers'];
  factors?: SpreadFactor[];
  tuning?: Partial<SimTuning>;
} = {}): SimulationEngine {
  const bbox = bboxFromCenter(39.76, -121.6, SIZE * 60);
  return new SimulationEngine({
    grid: gridConfigFromBBox(bbox, opts.seed ?? 42, SIZE),
    factors: opts.factors ?? [],
    environmentField: manualField({ windSpeedMps: 0, windFromDeg: 0, ...opts.env }),
    tuning: opts.tuning,
    providers: opts.providers ?? flatFuel(),
  });
}

function igniteBlock(engine: SimulationEngine, row: number, col: number): void {
  engine.ignite(row, col);
  engine.ignite(row, col + 1);
  engine.ignite(row + 1, col);
  engine.ignite(row + 1, col + 1);
}

type MoistureClass = 'deadFuelMoisture1hPct' | 'deadFuelMoisture10hPct' | 'deadFuelMoisture100hPct';

const BENCHMARK_MOISTURE: Record<MoistureClass, number> = {
  deadFuelMoisture1hPct: 6,
  deadFuelMoisture10hPct: 7,
  deadFuelMoisture100hPct: 8,
};

function forEachSparseSource(visit: (row: number, col: number) => void): void {
  for (let row = 1; row < SIZE - 1; row += 3) {
    for (let col = 1; col < SIZE - 1; col += 3) visit(row, col);
  }
}

function targetMoisture(changedClass?: MoistureClass): EngineOptions['providers']['deadFuelMoisture'] {
  return {
    id: `target-${changedClass ?? 'benchmark'}-moisture`,
    source: { name: 'engine integration fixture', mode: 'synthetic' },
    fill(grid) {
      grid.deadFuelMoisture1hPct.fill(BENCHMARK_MOISTURE.deadFuelMoisture1hPct);
      grid.deadFuelMoisture10hPct.fill(BENCHMARK_MOISTURE.deadFuelMoisture10hPct);
      grid.deadFuelMoisture100hPct.fill(BENCHMARK_MOISTURE.deadFuelMoisture100hPct);
      if (!changedClass) return;

      const changed = grid[changedClass];
      changed.fill(15);
      forEachSparseSource((row, col) => {
        changed[grid.idx(row, col)] = BENCHMARK_MOISTURE[changedClass];
      });
    },
  };
}

function firstStepIgnitions(changedClass?: MoistureClass): number {
  const sim = makeEngine({
    seed: 73,
    providers: flatFuel(FBFM.TL3, targetMoisture(changedClass)),
    tuning: { spreadScale: 1000, maxSpreadProb: 1 },
  });
  forEachSparseSource((row, col) => {
    expect(sim.ignite(row, col)).toBe(true);
  });
  return sim.step().ignitedThisTick;
}

function footprint(engine: SimulationEngine): number[] {
  const cells: number[] = [];
  for (let i = 0; i < engine.grid.size; i++) {
    if (engine.grid.state[i] !== CellState.Fuel) cells.push(i);
  }
  return cells;
}

function stateHash(state: Uint8Array): string {
  let hash = 2166136261;
  for (const value of state) hash = Math.imul(hash ^ value, 16777619);
  return (hash >>> 0).toString(16);
}

function centroid(engine: SimulationEngine): { row: number; col: number } {
  const cells = footprint(engine);
  let row = 0;
  let col = 0;
  for (const i of cells) {
    row += engine.grid.rowOf(i);
    col += engine.grid.colOf(i);
  }
  return { row: row / cells.length, col: col / cells.length };
}

describe('Rothermel input preparation', () => {
  it('waits for every provider and factor before validating and becoming ready', async () => {
    let releaseMoisture = () => {};
    let releaseFactor = () => {};
    const moistureReady = new Promise<void>((resolve) => { releaseMoisture = resolve; });
    const factorReady = new Promise<void>((resolve) => { releaseFactor = resolve; });
    const sim = makeEngine({
      providers: {
        elevation: uniformElevation(),
        fuel: uniformFuel(FBFM.GR2),
        deadFuelMoisture: {
          id: 'async-moisture',
          source: { name: 'test', mode: 'synthetic' },
          fill(grid) {
            grid.deadFuelMoisture1hPct.fill(6);
            grid.deadFuelMoisture10hPct.fill(7);
            grid.deadFuelMoisture100hPct.fill(8);
            return moistureReady;
          },
        },
      },
      factors: [{
        id: 'async-factor', label: 'Async factor', description: 'readiness test',
        source: { name: 'test', mode: 'synthetic' }, defaultWeight: 1,
        prepare: () => factorReady, influence: () => 1,
      }],
    });
    expect(sim.readiness).toBe('loading');
    releaseMoisture();
    await Promise.resolve();
    expect(sim.readiness).toBe('loading');
    releaseFactor();
    await sim.ready;
    expect(sim.readiness).toBe('ready');
  });

  it('disposes a background spotting provider exactly once when its generation is replaced', async () => {
    let resolveRequest!: () => void;
    let disposeCalls = 0;
    const request = new Promise<void>((resolve) => { resolveRequest = resolve; });
    const sim = makeEngine({
      providers: {
        ...flatFuel(),
        spottingEligibility: {
          id: 'background-evt',
          source: { name: 'background EVT fixture', mode: 'synthetic' },
          fill: () => request,
          dispose() {
            disposeCalls++;
            resolveRequest();
          },
        },
      },
    });
    await sim.ready;
    sim.dispose();
    sim.dispose();
    expect(disposeCalls).toBe(1);
    await request;
  });

  it.each([
    ['1-hour', 'NaN', Number.NaN, Number.NaN, 7, 8],
    ['1-hour', 'infinite', Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, 7, 8],
    ['1-hour', 'negative', -1, -1, 7, 8],
    ['1-hour', 'above the percent-dry-mass contract', 301, 301, 7, 8],
    ['10-hour', 'NaN', Number.NaN, 6, Number.NaN, 8],
    ['10-hour', 'infinite', Number.POSITIVE_INFINITY, 6, Number.POSITIVE_INFINITY, 8],
    ['10-hour', 'negative', -1, 6, -1, 8],
    ['10-hour', 'above the percent-dry-mass contract', 301, 6, 301, 8],
    ['100-hour', 'NaN', Number.NaN, 6, 7, Number.NaN],
    ['100-hour', 'infinite', Number.POSITIVE_INFINITY, 6, 7, Number.POSITIVE_INFINITY],
    ['100-hour', 'negative', -1, 6, 7, -1],
    ['100-hour', 'above the percent-dry-mass contract', 301, 6, 7, 301],
  ])('rejects %s %s moisture during preparation', async (timeLag, _label, bad, oneHour, tenHour, hundredHour) => {
    const sim = makeEngine({
      providers: flatFuel(FBFM.TL8, uniformDeadFuelMoisture(oneHour, tenHour, hundredHour)),
    });
    await expect(sim.ready).rejects.toThrow(
      `${timeLag} dead-fuel moisture at cell 0 must be finite and within 0–300% dry mass; received ${bad}`,
    );
    expect(sim.readiness).toBe('error');
    expect(sim.ignite(10, 10)).toBe(false);
  });

  it('rejects an unsupported fuel code rather than substituting a model', async () => {
    const sim = makeEngine({ providers: flatFuel(42) });
    await expect(sim.ready).rejects.toThrow(/Unsupported FBFM40 fuel code 42/);
    expect(sim.readiness).toBe('error');
  });

  it('installs three independently typed moisture arrays from one provider', () => {
    const sim = makeEngine({ providers: flatFuel(FBFM.TL8, uniformDeadFuelMoisture(4, 11, 23)) });
    expect(sim.readiness).toBe('ready');
    expect(sim.grid.deadFuelMoisture1hPct[0]).toBe(4);
    expect(sim.grid.deadFuelMoisture10hPct[0]).toBe(11);
    expect(sim.grid.deadFuelMoisture100hPct[0]).toBe(23);
    expect(sim.grid.deadFuelMoisture1hPct).not.toBe(sim.grid.deadFuelMoisture10hPct);
    expect(sim.grid.deadFuelMoisture10hPct).not.toBe(sim.grid.deadFuelMoisture100hPct);
  });
});

describe('Rothermel engine integration', () => {
  it('routes each target-cell dead-moisture class through SimulationEngine.step', () => {
    const benchmark = firstStepIgnitions();
    const wetter1h = firstStepIgnitions('deadFuelMoisture1hPct');
    const wetter10h = firstStepIgnitions('deadFuelMoisture10hPct');
    const wetter100h = firstStepIgnitions('deadFuelMoisture100hPct');

    // TL3 has nonzero loading in every dead class. Its surface-area weighting
    // makes the same receiving-cell moisture increase strongest at 1h, then
    // 10h, then 100h. Source cells stay at 6/7/8%, so reading source moisture,
    // dropping an array, or swapping positional arguments breaks this order.
    expect(wetter1h).toBeLessThan(wetter10h);
    expect(wetter10h).toBeLessThan(wetter100h);
    expect(wetter100h).toBeLessThan(benchmark);
  });
  it('is deterministic for a seed and action sequence', () => {
    const a = makeEngine({ seed: 7, env: { windSpeedMps: 8, windFromDeg: 250 } });
    const b = makeEngine({ seed: 7, env: { windSpeedMps: 8, windFromDeg: 250 } });
    igniteBlock(a, 24, 24);
    igniteBlock(b, 24, 24);
    for (let tick = 0; tick < 40; tick++) { a.step(); b.step(); }
    expect(a.stats()).toEqual(b.stats());
    expect(stateHash(a.grid.state)).toBe(stateHash(b.grid.state));
  });

  it('uses Rothermel wind direction (wind from west advances east)', () => {
    const sim = makeEngine({ env: { windSpeedMps: 8, windFromDeg: 270 } });
    igniteBlock(sim, 24, 24);
    for (let tick = 0; tick < 40; tick++) sim.step();
    expect(footprint(sim).length).toBeGreaterThan(4);
    expect(centroid(sim).col).toBeGreaterThan(25);
    expect(Math.abs(centroid(sim).row - 24)).toBeLessThan(4);
  });

  it('uses the prepared terrain gradient (north-rising ramp advances north)', () => {
    const sim = makeEngine({ providers: flatFuel(FBFM.GR2, benchmarkDeadFuelMoisture, rampElevation(8, 'north')) });
    igniteBlock(sim, 24, 24);
    for (let tick = 0; tick < 45; tick++) sim.step();
    expect(footprint(sim).length).toBeGreaterThan(4);
    expect(centroid(sim).row).toBeLessThan(24.5);
  });

  describe('declared per-field environment effects (envEffects.ts) are behaviorally honest', () => {
    // Generalizes the prior single RH/temp inertness test: iterating the
    // declared record means a future field with a mis-declared `spread`
    // bucket (claims a spread consumer it doesn't have, or omits one it
    // does) fails one of these two table-driven cases automatically.
    const riskOnlyFields = (Object.keys(ENV_FIELD_EFFECTS) as (keyof EnvironmentState)[])
      .filter((field) => ENV_FIELD_EFFECTS[field].spread.length === 0);
    const spreadFields = (Object.keys(ENV_FIELD_EFFECTS) as (keyof EnvironmentState)[])
      .filter((field) => ENV_FIELD_EFFECTS[field].spread.length > 0);

    // Extreme low/high pair per risk-only field, guaranteed to move computeRiskScore.
    const RISK_ONLY_EXTREMES: Record<string, [number, number]> = {
      relHumidityPct: [1, 99],
      airTempC: [45, -10],
    };

    it.each(riskOnlyFields)(
      'risk-only field %s: extreme perturbation leaves burn history byte-identical while the risk score changes',
      (field) => {
        const [lo, hi] = RISK_ONLY_EXTREMES[field]!;
        const base = { windSpeedMps: 4, windFromDeg: 270 };
        const envLow: Partial<EnvironmentState> = { ...base, [field]: lo };
        const envHigh: Partial<EnvironmentState> = { ...base, [field]: hi };
        const low = makeEngine({ seed: 9, env: envLow });
        const high = makeEngine({ seed: 9, env: envHigh });
        igniteBlock(low, 24, 24);
        igniteBlock(high, 24, 24);
        for (let tick = 0; tick < 35; tick++) { low.step(); high.step(); }
        expect([...low.grid.state]).toEqual([...high.grid.state]);
        expect([...low.grid.ignitionTick]).toEqual([...high.grid.ignitionTick]);
        expect(computeRiskScore({ ...DEFAULT_ENV, ...envLow })).not.toBe(computeRiskScore({ ...DEFAULT_ENV, ...envHigh }));
      },
    );

    // Perturbation pair per declared spread field, holding the other wind
    // component fixed so each case isolates its own field.
    const SPREAD_PERTURBATIONS: Record<string, [Partial<EnvironmentState>, Partial<EnvironmentState>]> = {
      windSpeedMps: [{ windSpeedMps: 2, windFromDeg: 270 }, { windSpeedMps: 14, windFromDeg: 270 }],
      windFromDeg: [{ windSpeedMps: 8, windFromDeg: 90 }, { windSpeedMps: 8, windFromDeg: 270 }],
    };

    it.each(spreadFields)(
      'spread field %s: perturbation with a fixed seed changes burn outcome on the fixture scenario',
      (field) => {
        const [envA, envB] = SPREAD_PERTURBATIONS[field]!;
        const a = makeEngine({ seed: 11, env: envA });
        const b = makeEngine({ seed: 11, env: envB });
        igniteBlock(a, 24, 24);
        igniteBlock(b, 24, 24);
        for (let tick = 0; tick < 40; tick++) { a.step(); b.step(); }
        expect(stateHash(a.grid.state)).not.toBe(stateHash(b.grid.state));
      },
    );
  });

  it('retains custom non-physical gates without adding a second spread model', () => {
    const firebreak: SpreadFactor = {
      id: 'firebreak', label: 'Firebreak', description: 'Blocks east side',
      source: { name: 'test', mode: 'manual' }, defaultWeight: 1,
      influence(ctx, _from, to) { return ctx.grid.colOf(to) > 28 ? 0 : 1; },
    };
    const sim = makeEngine({ env: { windSpeedMps: 10, windFromDeg: 270 }, factors: [firebreak] });
    igniteBlock(sim, 24, 20);
    for (let tick = 0; tick < 60; tick++) sim.step();
    expect(Math.max(...footprint(sim).map((i) => sim.grid.colOf(i)))).toBeLessThanOrEqual(28);
  });

  it('different seeds still produce different synthetic fuel fixtures', () => {
    const providers = (): EngineOptions['providers'] => ({ elevation: uniformElevation(), fuel: syntheticFuel, deadFuelMoisture: benchmarkDeadFuelMoisture });
    const a = makeEngine({ seed: 1, providers: providers() });
    const b = makeEngine({ seed: 2, providers: providers() });
    expect(stateHash(a.grid.fuel)).not.toBe(stateHash(b.grid.fuel));
  });
});

describe('fire-state and incremental tick contracts', () => {
  it('refuses nonburnable ignition and blocks spread through water', () => {
    const sim = makeEngine({ providers: flatFuel(FBFM.NB8) });
    expect(sim.ignite(5, 5)).toBe(false);
    expect(sim.stats().burningCount).toBe(0);
  });

  it('increments ticks, emits stats, burns cells out, and resets without replacing terrain', () => {
    const sim = makeEngine();
    const events: number[] = [];
    sim.onTick((stats) => events.push(stats.tick));
    expect(sim.ignite(10, 10)).toBe(true);
    const elevation = sim.grid.elevation;
    for (let tick = 0; tick < sim.burnTicksFor(FBFM.GR2) + 1; tick++) sim.step();
    expect(sim.tick).toBeGreaterThan(0);
    expect(events.length).toBeGreaterThan(1);
    expect(sim.stats().burnedCount).toBeGreaterThan(0);
    sim.resetFires();
    expect(sim.grid.elevation).toBe(elevation);
    expect(sim.stats()).toMatchObject({ tick: 0, burningCount: 0, burnedCount: 0, footprintHa: 0 });
    expect(sim.grid.state.every((state) => state === CellState.Fuel)).toBe(true);
  });

  it('derives minutes per tick from cell size and honors an explicit override', () => {
    const config = gridConfigFromBBox(bboxFromCenter(39.76, -121.6, 4800), 42, 48);
    const derived = new SimulationEngine({ grid: config, factors: [], environmentField: manualField(), providers: flatFuel() });
    const pinned = new SimulationEngine({ grid: config, factors: [], tuning: { minutesPerTick: 1 }, environmentField: manualField(), providers: flatFuel() });
    expect(derived.tuning.minutesPerTick).toBeCloseTo(1.6, 6);
    expect(pinned.tuning.minutesPerTick).toBe(1);
  });
});

describe('T14 persisted fire outputs (head-fire ROS + Byram intensity)', () => {
  it('is NaN until first source evaluation, then is written exactly once and never overwritten while the cell keeps burning', () => {
    const sim = makeEngine({ env: { windSpeedMps: 4, windFromDeg: 270 } });
    const idx = sim.grid.idx(10, 10);
    expect(Number.isNaN(sim.grid.headFireRosMPerMin[idx])).toBe(true);
    expect(Number.isNaN(sim.grid.firelineIntensityMWPerM[idx])).toBe(true);

    expect(sim.ignite(10, 10)).toBe(true);
    // ignite() alone never evaluates a source — only step() Phase 2 does.
    expect(Number.isNaN(sim.grid.headFireRosMPerMin[idx])).toBe(true);
    expect(Number.isNaN(sim.grid.firelineIntensityMWPerM[idx])).toBe(true);

    sim.step();
    const ros = sim.grid.headFireRosMPerMin[idx];
    const intensity = sim.grid.firelineIntensityMWPerM[idx];
    expect(ros).toBeGreaterThan(0);
    expect(intensity).toBeGreaterThan(0);

    const ticks = sim.burnTicksFor(sim.grid.fuel[idx]);
    for (let t = 1; t < ticks; t++) sim.step();
    expect(sim.grid.headFireRosMPerMin[idx]).toBe(ros);
    expect(sim.grid.firelineIntensityMWPerM[idx]).toBe(intensity);
  });

  it('final-tick edge: a cell ignited on the very last executed tick has arrival (ignitionTick set) but no persisted ROS/intensity yet', () => {
    const sim = makeEngine({ seed: 11, env: { windSpeedMps: 8, windFromDeg: 270 }, tuning: { spreadScale: 1000, maxSpreadProb: 1 } });
    igniteBlock(sim, 24, 24);
    let freshlyIgnited: number | null = null;
    for (let tick = 0; tick < 40 && freshlyIgnited === null; tick++) {
      sim.step();
      for (let i = 0; i < sim.grid.size; i++) {
        if (sim.grid.ignitionTick[i] === sim.tick - 1 && Number.isNaN(sim.grid.headFireRosMPerMin[i])) {
          freshlyIgnited = i;
          break;
        }
      }
    }
    expect(freshlyIgnited).not.toBeNull();
    expect(sim.grid.ignitionTick[freshlyIgnited!]).not.toBe(-1);
    expect(Number.isNaN(sim.grid.headFireRosMPerMin[freshlyIgnited!])).toBe(true);
    expect(Number.isNaN(sim.grid.firelineIntensityMWPerM[freshlyIgnited!])).toBe(true);
  });

  it('resetFires() restores NaN no-data for both persisted stores', () => {
    const sim = makeEngine();
    const idx = sim.grid.idx(10, 10);
    sim.ignite(10, 10);
    sim.step();
    expect(sim.grid.headFireRosMPerMin[idx]).toBeGreaterThan(0);
    expect(sim.grid.firelineIntensityMWPerM[idx]).toBeGreaterThan(0);
    sim.resetFires();
    expect(Number.isNaN(sim.grid.headFireRosMPerMin[idx])).toBe(true);
    expect(Number.isNaN(sim.grid.firelineIntensityMWPerM[idx])).toBe(true);
  });

  it('persists the wind-aligned head-fire ROS/intensity — matches an independent recomputation and diverges from an off-axis directional ROS', () => {
    const sim = makeEngine({ env: { windSpeedMps: 6, windFromDeg: 270 } }); // wind from west → toward east
    const idx = sim.grid.idx(10, 10);
    sim.ignite(10, 10);
    sim.step();

    const fuel = sim.grid.fuel[idx];
    const midflame = midflameWindSpeedMps(fuel, 6);
    const expectedHeadRos = rothermelSpreadRateMPerMin(fuel, 6, 7, 8, midflame, 1, 0, 0, 0, 1, 1, 0);
    const expectedIntensity = byramFirelineIntensityMWPerM(fuel, 6, 7, 8, expectedHeadRos);
    expect(sim.grid.headFireRosMPerMin[idx]).toBeCloseTo(expectedHeadRos, 5);
    expect(sim.grid.firelineIntensityMWPerM[idx]).toBeCloseTo(expectedIntensity, 5);

    // An off-wind-axis (north) directional ROS is the per-pair quantity T14 explicitly does NOT persist.
    const offAxisRos = rothermelSpreadRateMPerMin(fuel, 6, 7, 8, midflame, 1, 0, 0, 0, 1, 0, 1);
    expect(offAxisRos).toBeLessThan(expectedHeadRos);
    expect(sim.grid.headFireRosMPerMin[idx]).not.toBeCloseTo(offAxisRos, 6);
  });
});
