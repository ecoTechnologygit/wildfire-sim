import { describe, expect, it, vi } from 'vitest';
import { SimulationEngine, type EngineOptions } from '../engine';
import { benchmarkDeadFuelMoisture, uniformElevation, uniformFuel } from '../data/synthetic';
import { ConstantEnvironmentField, FBFM, type EnvironmentField, type EnvironmentState, type GridConfig } from '../types';

const GRID: GridConfig = {
  rows: 32,
  cols: 32,
  cellSizeM: 60,
  bbox: { north: 40, south: 39.9, east: -121.9, west: -122 },
  seed: 7331,
};
const MANUAL: EnvironmentState = { windSpeedMps: 7, windFromDeg: 270, relHumidityPct: 31, airTempC: 29 };

function providers(): EngineOptions['providers'] {
  return { elevation: uniformElevation(), fuel: uniformFuel(FBFM.GR2), deadFuelMoisture: benchmarkDeadFuelMoisture };
}

function stateHash(state: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const value of state) hash = Math.imul(hash ^ value, 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

class DividedField implements EnvironmentField {
  readonly mode = 'live' as const;
  resolveCalls = 0;
  sampleCalls = 0;
  readonly sampleOrder: string[] = [];

  resolveTick(_simMinutes: number): void { this.resolveCalls++; }

  sampleInto(_lat: number, lng: number, out: EnvironmentState): void {
    this.sampleCalls++;
    const region = lng < -121.95 ? 'calm-humid' : 'windy-dry';
    this.sampleOrder.push(region);
    if (region === 'calm-humid') {
      out.windSpeedMps = 0;
      out.windFromDeg = 0;
      out.relHumidityPct = 95;
      out.airTempC = 5;
    } else {
      out.windSpeedMps = 12;
      out.windFromDeg = 270;
      out.relHumidityPct = 5;
      out.airTempC = 40;
    }
  }
}

describe('engine environment fields', () => {
  it('keeps constant-field runs deterministic', () => {
    const run = () => {
      const engine = new SimulationEngine({ grid: GRID, providers: providers(), factors: [], environmentField: new ConstantEnvironmentField(MANUAL) });
      expect(engine.ignite(16, 16)).toBe(true);
      for (let tick = 0; tick < 12; tick++) engine.step();
      return { stats: engine.stats(), hash: stateHash(engine.grid.state) };
    };
    expect(run()).toEqual(run());
  });

  it('resolves once per tick and samples into caller-owned storage once per burning source', () => {
    const weather = new DividedField();
    const engine = new SimulationEngine({
      grid: GRID,
      providers: providers(),
      factors: [],
      environmentField: weather,
      tuning: { maxSpreadProb: 0.9, spreadScale: 20 },
    });
    expect(engine.ignite(16, 26)).toBe(true);
    expect(engine.ignite(16, 5)).toBe(true);
    weather.resolveCalls = 0;
    weather.sampleCalls = 0;
    weather.sampleOrder.length = 0;

    const sin = vi.spyOn(Math, 'sin');
    const cos = vi.spyOn(Math, 'cos');
    engine.step();

    expect(weather.resolveCalls).toBe(1);
    expect(weather.sampleCalls).toBe(2);
    expect(weather.sampleOrder).toEqual(['windy-dry', 'calm-humid']);
    expect(sin).toHaveBeenCalledTimes(1);
    expect(cos).toHaveBeenCalledTimes(1);
    sin.mockRestore();
    cos.mockRestore();
    expect(engine.env).toMatchObject({ windSpeedMps: 12, relHumidityPct: 5, airTempC: 40 });
    expect(engine.representativeSample).toBe('active-front');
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
    expect(engine.env.windSpeedMps).toBe(0);
    expect(engine.representativeSample).toBe('grid-center');
  });
});
