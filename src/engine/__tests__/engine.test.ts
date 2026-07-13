import { describe, expect, it } from 'vitest';
import { SimulationEngine, type EngineOptions } from '../engine';
import type { SpreadFactor } from '../factors';
import { bboxFromCenter, gridConfigFromBBox } from '../grid';
import {
  defaultDeadFuelMoisture,
  rampElevation,
  syntheticFuel,
  uniformDeadFuelMoisture,
  uniformElevation,
  uniformFuel,
} from '../data/synthetic';
import { CellState, ConstantEnvironmentField, DEFAULT_ENV, FBFM, type EnvironmentState } from '../types';

const SIZE = 48;

function manualField(patch: Partial<EnvironmentState> = {}): ConstantEnvironmentField {
  return new ConstantEnvironmentField({ ...DEFAULT_ENV, ...patch });
}

function flatFuel(
  fuelCode = FBFM.GR2,
  moisture = defaultDeadFuelMoisture,
  elevation = uniformElevation(500),
): EngineOptions['providers'] {
  return { elevation, fuel: uniformFuel(fuelCode), deadFuelMoisture: moisture };
}

function makeEngine(opts: {
  seed?: number;
  env?: Partial<EnvironmentState>;
  providers?: EngineOptions['providers'];
  factors?: SpreadFactor[];
} = {}): SimulationEngine {
  const bbox = bboxFromCenter(39.76, -121.6, SIZE * 60);
  return new SimulationEngine({
    grid: gridConfigFromBBox(bbox, opts.seed ?? 42, SIZE),
    factors: opts.factors ?? [],
    environmentField: manualField({ windSpeedMps: 0, windFromDeg: 0, ...opts.env }),
    providers: opts.providers ?? flatFuel(),
  });
}

function igniteBlock(engine: SimulationEngine, row: number, col: number): void {
  engine.ignite(row, col);
  engine.ignite(row, col + 1);
  engine.ignite(row + 1, col);
  engine.ignite(row + 1, col + 1);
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

  it.each([
    ['NaN', Number.NaN],
    ['infinite', Number.POSITIVE_INFINITY],
    ['negative', -1],
    ['above the percent-dry-mass contract', 301],
  ])('rejects %s moisture during preparation', async (_label, bad) => {
    const sim = makeEngine({ providers: flatFuel(FBFM.TL8, uniformDeadFuelMoisture(bad, 7, 8)) });
    await expect(sim.ready).rejects.toThrow(/1-hour dead-fuel moisture/);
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
    const sim = makeEngine({ providers: flatFuel(FBFM.GR2, defaultDeadFuelMoisture, rampElevation(8, 'north')) });
    igniteBlock(sim, 24, 24);
    for (let tick = 0; tick < 45; tick++) sim.step();
    expect(footprint(sim).length).toBeGreaterThan(4);
    expect(centroid(sim).row).toBeLessThan(24.5);
  });

  it('ambient RH and air temperature cannot change production spread', () => {
    const dryAir = makeEngine({ seed: 9, env: { relHumidityPct: 1, airTempC: 45, windSpeedMps: 4, windFromDeg: 270 } });
    const humidAir = makeEngine({ seed: 9, env: { relHumidityPct: 99, airTempC: -10, windSpeedMps: 4, windFromDeg: 270 } });
    igniteBlock(dryAir, 24, 24);
    igniteBlock(humidAir, 24, 24);
    for (let tick = 0; tick < 35; tick++) { dryAir.step(); humidAir.step(); }
    expect(stateHash(dryAir.grid.state)).toBe(stateHash(humidAir.grid.state));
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
    const providers = (): EngineOptions['providers'] => ({ elevation: uniformElevation(), fuel: syntheticFuel, deadFuelMoisture: defaultDeadFuelMoisture });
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
