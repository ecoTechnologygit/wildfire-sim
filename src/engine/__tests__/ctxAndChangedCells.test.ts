import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../engine';
import type { SpreadFactor } from '../factors';
import { benchmarkDeadFuelMoisture, uniformElevation, uniformFuel } from '../data/synthetic';
import { CellState, ConstantEnvironmentField, FBFM, type EnvironmentField, type EnvironmentState } from '../types';

/**
 * T17 (continuation): dedicated coverage for two already-implemented, but
 * not yet directly unit-tested, first-pass mechanisms.
 */

class SteppedWindField implements EnvironmentField {
  readonly mode = 'manual' as const;
  private windFromDeg = 0;
  setWindFromDeg(deg: number): void {
    this.windFromDeg = deg;
  }
  resolveTick(): void {}
  sampleInto(_lat: number, _lng: number, out: EnvironmentState): void {
    out.windSpeedMps = 6;
    out.windFromDeg = this.windFromDeg;
    out.relHumidityPct = 25;
    out.airTempC = 30;
  }
}

describe('InfluenceContext field overwrite (instance-held ctx reuse)', () => {
  it('every ctx field a factor reads is freshly written before each influence() call — never stale across sources or ticks', async () => {
    const observations: { tick: number; windTowardE: number; windTowardN: number; gridMatches: boolean }[] = [];
    const wind = new SteppedWindField();
    let engineHolder: SimulationEngine | null = null;

    const probe: SpreadFactor = {
      id: 'ctx-probe',
      label: 'ctx probe',
      description: 'records ctx field values observed at every influence() call this tick',
      source: { name: 'test', mode: 'synthetic' },
      defaultWeight: 1,
      influence(ctx) {
        observations.push({
          tick: ctx.tick,
          windTowardE: ctx.windTowardE,
          windTowardN: ctx.windTowardN,
          gridMatches: ctx.grid === engineHolder!.grid,
        });
        return 1;
      },
    };

    const sim = new SimulationEngine({
      grid: { rows: 10, cols: 10, cellSizeM: 30, seed: 3, bbox: { west: -120, south: 38, east: -119.95, north: 38.05 } },
      providers: { elevation: uniformElevation(), fuel: uniformFuel(FBFM.GR2), deadFuelMoisture: benchmarkDeadFuelMoisture },
      factors: [probe],
      environmentField: wind,
    });
    engineHolder = sim;
    await sim.ready;
    expect(sim.ignite(5, 5)).toBe(true);

    const windAngles = [0, 90, 180, 270];
    for (const windFromDeg of windAngles) {
      wind.setWindFromDeg(windFromDeg);
      const tickAtCallTime = sim.tick;
      observations.length = 0;
      sim.step();
      // The frontier must still be active for this assertion to be meaningful.
      expect(observations.length).toBeGreaterThan(0);

      // Same conversion `prepareSourceWind` documents (meteorological "from" -> unit "toward" vector),
      // computed independently here — not copied from engine internals — as the live cross-check.
      const towardRad = (((windFromDeg + 180) % 360) * Math.PI) / 180;
      const expectedE = Math.sin(towardRad);
      const expectedN = Math.cos(towardRad);
      for (const obs of observations) {
        // ctx.tick reflects the step that produced this call, not a leftover from a previous step.
        expect(obs.tick).toBe(tickAtCallTime);
        // ctx.windTowardE/N reflect THIS tick's wind, not a previous tick's leftover value.
        expect(obs.windTowardE).toBeCloseTo(expectedE, 10);
        expect(obs.windTowardN).toBeCloseTo(expectedN, 10);
        // ctx.grid always resolves to the engine's live grid (the non-enumerable-getter contract).
        expect(obs.gridMatches).toBe(true);
      }
    }
  });

  it('windTowardE/N is identical across every neighbor direction of the SAME source within one tick (prepared once per source, not per neighbor)', async () => {
    const observations: { windTowardE: number; windTowardN: number }[] = [];
    const wind = new SteppedWindField();
    wind.setWindFromDeg(37);
    const probe: SpreadFactor = {
      id: 'ctx-probe-2',
      label: 'ctx probe 2',
      description: 'records windToward per influence() call to prove per-source stability within a tick',
      source: { name: 'test', mode: 'synthetic' },
      defaultWeight: 1,
      influence(ctx) {
        observations.push({ windTowardE: ctx.windTowardE, windTowardN: ctx.windTowardN });
        return 1;
      },
    };
    const sim = new SimulationEngine({
      grid: { rows: 8, cols: 8, cellSizeM: 30, seed: 9, bbox: { west: -120, south: 38, east: -119.96, north: 38.04 } },
      providers: { elevation: uniformElevation(), fuel: uniformFuel(FBFM.GR2), deadFuelMoisture: benchmarkDeadFuelMoisture },
      factors: [probe],
      environmentField: wind,
    });
    await sim.ready;
    expect(sim.ignite(4, 4)).toBe(true);
    sim.step();
    expect(observations.length).toBeGreaterThan(1); // multiple neighbor directions evaluated from the single source
    const [first, ...rest] = observations;
    for (const obs of rest) {
      expect(obs.windTowardE).toBe(first.windTowardE);
      expect(obs.windTowardN).toBe(first.windTowardN);
    }
  });
});

describe('ignitedCells/retiredCells exactness', () => {
  it('every commit-loop Fuel→Burning and Burning→Burned transition appears in exactly one list, with no extras and no omissions', async () => {
    const sim = new SimulationEngine({
      grid: { rows: 20, cols: 20, cellSizeM: 30, seed: 11, bbox: { west: -120, south: 38, east: -119.9, north: 38.1 } },
      providers: { elevation: uniformElevation(), fuel: uniformFuel(FBFM.GR2), deadFuelMoisture: benchmarkDeadFuelMoisture },
      factors: [],
      environmentField: new ConstantEnvironmentField({ windSpeedMps: 6, windFromDeg: 45, relHumidityPct: 25, airTempC: 30 }),
    });
    await sim.ready;
    expect(sim.ignite(10, 10)).toBe(true);

    let anyIgnitions = false;
    let anyRetirements = false;
    const tickBudget = sim.burnTicksFor(FBFM.GR2) + 10;
    for (let tick = 0; tick < tickBudget; tick++) {
      const before = sim.grid.state.slice();
      sim.step();
      const after = sim.grid.state;
      const expectedIgnited = new Set<number>();
      const expectedRetired = new Set<number>();
      for (let i = 0; i < after.length; i++) {
        if (before[i] === CellState.Fuel && after[i] === CellState.Burning) expectedIgnited.add(i);
        if (before[i] === CellState.Burning && after[i] === CellState.Burned) expectedRetired.add(i);
      }
      const ignited = sim.ignitedCells;
      const retired = sim.retiredCells;

      // No duplicates within either list.
      expect(new Set(ignited).size).toBe(ignited.length);
      expect(new Set(retired).size).toBe(retired.length);
      // Exact match against the real state-array transitions this tick — never a hardcoded literal.
      expect(new Set(ignited)).toEqual(expectedIgnited);
      expect(new Set(retired)).toEqual(expectedRetired);
      // Disjoint: a cell cannot both ignite and retire in the same tick.
      for (const i of ignited) expect(retired.includes(i)).toBe(false);

      if (expectedIgnited.size > 0) anyIgnitions = true;
      if (expectedRetired.size > 0) anyRetirements = true;
      if (sim.burningCells.length === 0) break;
    }
    // The fixture must actually exercise both transition kinds, or the exactness
    // assertions above would be vacuously true.
    expect(anyIgnitions).toBe(true);
    expect(anyRetirements).toBe(true);
  });

  it('a quiet tick (no burning cells) reports empty ignitedCells/retiredCells, not stale content from a previous tick', async () => {
    const sim = new SimulationEngine({
      grid: { rows: 4, cols: 4, cellSizeM: 30, seed: 5, bbox: { west: -120, south: 38, east: -119.98, north: 38.02 } },
      providers: { elevation: uniformElevation(), fuel: uniformFuel(FBFM.GR2), deadFuelMoisture: benchmarkDeadFuelMoisture },
      factors: [],
      environmentField: new ConstantEnvironmentField({ windSpeedMps: 0, windFromDeg: 0, relHumidityPct: 90, airTempC: 5 }),
    });
    await sim.ready;
    // Nothing ever ignited: the very first step() takes the early-return, empty-frontier path.
    sim.step();
    expect(sim.ignitedCells).toEqual([]);
    expect(sim.retiredCells).toEqual([]);
  });
});
