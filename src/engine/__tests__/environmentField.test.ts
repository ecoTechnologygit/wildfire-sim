import { describe, expect, it } from 'vitest';
import { SimulationEngine, type EngineOptions } from '../engine';
import type { SpreadFactor } from '../factors';
import { uniformElevation, uniformFuel, zeroMoisture } from '../data/synthetic';
import {
  ConstantEnvironmentField,
  FBFM,
  type EnvironmentField,
  type EnvironmentState,
  type GridConfig,
} from '../types';

const GRID: GridConfig = {
  rows: 32,
  cols: 32,
  cellSizeM: 60,
  bbox: { north: 40, south: 39.9, east: -121.9, west: -122 },
  seed: 7331,
};
const MANUAL: EnvironmentState = {
  windSpeedMps: 7,
  windFromDeg: 270,
  relHumidityPct: 31,
  airTempC: 29,
};

function providers(): EngineOptions['providers'] {
  return { elevation: uniformElevation(), fuel: uniformFuel(FBFM.GR2), moisture: zeroMoisture };
}

class DividedField implements EnvironmentField {
  readonly mode = 'live' as const;
  resolveCalls = 0;
  sampleCalls = 0;

  resolveTick(_simMinutes: number): void {
    this.resolveCalls++;
  }

  sampleInto(_lat: number, lng: number, out: EnvironmentState): void {
    this.sampleCalls++;
    if (lng < -121.95) {
      out.windSpeedMps = 0;
      out.windFromDeg = 0;
      out.relHumidityPct = 95;
      out.airTempC = 5;
    } else {
      out.windSpeedMps = 25;
      out.windFromDeg = 270;
      out.relHumidityPct = 5;
      out.airTempC = 40;
    }
  }
}

const localGate: SpreadFactor = {
  id: 'local-weather-gate',
  label: 'Local weather gate',
  description: 'Test-only source-local weather response.',
  source: { name: 'test', mode: 'synthetic' },
  defaultWeight: 1,
  influence(ctx) {
    return ctx.env.relHumidityPct < 50 ? 1_000_000 : 0;
  },
};

describe('engine environment fields', () => {
  it('makes a constant field behavior-equivalent to the legacy manual constructor input', () => {
    const scalar = new SimulationEngine({ grid: GRID, providers: providers(), factors: [localGate], env: MANUAL });
    const field = new SimulationEngine({
      grid: GRID,
      providers: providers(),
      factors: [localGate],
      environmentField: new ConstantEnvironmentField(MANUAL),
    });
    expect(scalar.ignite(16, 16)).toBe(true);
    expect(field.ignite(16, 16)).toBe(true);
    for (let tick = 0; tick < 12; tick++) {
      scalar.step();
      field.step();
    }
    expect(Array.from(field.grid.state)).toEqual(Array.from(scalar.grid.state));
    expect(field.stats()).toEqual(scalar.stats());
  });

  it('resolves once per tick, samples once per burning source, and applies spatially divergent spread', () => {
    const weather = new DividedField();
    const engine = new SimulationEngine({
      grid: GRID,
      providers: providers(),
      factors: [localGate],
      environmentField: weather,
      tuning: { maxSpreadProb: 0.9, spreadScale: 1 },
    });
    expect(engine.ignite(16, 5)).toBe(true);
    expect(engine.ignite(16, 26)).toBe(true);
    weather.resolveCalls = 0;
    weather.sampleCalls = 0;

    engine.step();

    expect(weather.resolveCalls).toBe(1);
    expect(weather.sampleCalls).toBe(2);
    const westNew = engine.burningCells.filter((index) => {
      const col = engine.grid.colOf(index);
      return col < 12 && !(engine.grid.rowOf(index) === 16 && col === 5);
    });
    const eastNew = engine.burningCells.filter((index) => {
      const col = engine.grid.colOf(index);
      return col > 20 && !(engine.grid.rowOf(index) === 16 && col === 26);
    });
    expect(westNew).toHaveLength(0);
    expect(eastNew.length).toBeGreaterThan(0);
    expect(engine.env).toMatchObject({ windSpeedMps: 25, relHumidityPct: 5, airTempC: 40 });
  });

  it('rewinds field time and restores the grid-center representative on reset', () => {
    const resolvedMinutes: number[] = [];
    const field: EnvironmentField = {
      mode: 'live',
      resolveTick(minutes) { resolvedMinutes.push(minutes); },
      sampleInto(_lat, _lng, out) {
        out.windSpeedMps = resolvedMinutes.at(-1) ?? -1;
        out.windFromDeg = 0;
        out.relHumidityPct = 50;
        out.airTempC = 20;
      },
    };
    const engine = new SimulationEngine({ grid: GRID, providers: providers(), factors: [], environmentField: field });
    engine.ignite(16, 16);
    engine.step();
    engine.step();
    engine.resetFires();
    expect(resolvedMinutes.at(-1)).toBe(0);
    expect(engine.tick).toBe(0);
    expect(engine.env.windSpeedMps).toBe(0);
  });
});
