import { describe, expect, it, vi } from 'vitest';
import { SimulationEngine, type EngineOptions } from '../engine';
import type { SpreadFactor } from '../factors';
import { windFactor } from '../factors/wind';
import { moistureFactor } from '../factors/moisture';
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
      out.windSpeedMps = 5;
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
  it('keeps independent constant fields deterministic through the field-only constructor', () => {
    const scalar = new SimulationEngine({
      grid: GRID,
      providers: providers(),
      factors: [localGate],
      environmentField: new ConstantEnvironmentField(MANUAL),
    });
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

  it('samples and prepares weather once per source while production wind and RH influences diverge', () => {
    const weather = new DividedField();
    const windInfluences = new Set<number>();
    const moistureInfluences = new Set<number>();
    let influenceCalls = 0;
    const observedProductionWeather: SpreadFactor = {
      id: 'observed-production-weather',
      label: 'Observed production weather',
      description: 'Runs the production wind and moisture factors while recording their outputs.',
      source: { name: 'test', mode: 'synthetic' },
      defaultWeight: 1,
      influence(ctx, from, to, dir) {
        influenceCalls++;
        const wind = windFactor.influence(ctx, from, to, dir);
        const moisture = moistureFactor.influence(ctx, from, to, dir);
        windInfluences.add(Math.round(wind * 1_000_000));
        moistureInfluences.add(Math.round(moisture * 1_000_000));
        return wind * moisture;
      },
    };
    const engine = new SimulationEngine({
      grid: GRID,
      providers: providers(),
      factors: [observedProductionWeather],
      environmentField: weather,
      tuning: { maxSpreadProb: 0.9, spreadScale: 1 },
    });
    expect(engine.ignite(16, 5)).toBe(true);
    expect(engine.ignite(16, 26)).toBe(true);
    weather.resolveCalls = 0;
    expect(engine.representativeSample).toBe('grid-center');
    weather.sampleCalls = 0;

    const sin = vi.spyOn(Math, 'sin');
    const cos = vi.spyOn(Math, 'cos');
    engine.step();

    expect(weather.resolveCalls).toBe(1);
    expect(weather.sampleCalls).toBe(2);
    expect(sin).toHaveBeenCalledTimes(2);
    expect(cos).toHaveBeenCalledTimes(2);
    sin.mockRestore();
    cos.mockRestore();
    expect(influenceCalls).toBeGreaterThan(2);
    expect(windInfluences.size).toBeGreaterThan(1);
    expect(moistureInfluences.size).toBeGreaterThan(1);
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
