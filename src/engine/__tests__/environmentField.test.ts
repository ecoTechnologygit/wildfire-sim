import { describe, expect, it, vi } from 'vitest';
import { SimulationEngine, type EngineOptions } from '../engine';
import type { SpreadFactor } from '../factors';
import { windFactor } from '../factors/wind';
import { moistureFactor } from '../factors/moisture';
import { defaultFactors } from '../factors/index';
import { uniformElevation, uniformFuel, zeroMoisture } from '../data/synthetic';
import {
  CellState,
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

function stateHash(state: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const value of state) {
    hash ^= value;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

class DividedField implements EnvironmentField {
  readonly mode = 'live' as const;
  resolveCalls = 0;
  sampleCalls = 0;
  readonly sampleOrder: string[] = [];

  resolveTick(_simMinutes: number): void {
    this.resolveCalls++;
  }

  sampleInto(_lat: number, lng: number, out: EnvironmentState): void {
    this.sampleCalls++;
    const region = lng < -121.95 ? 'humid' : 'hazardous';
    this.sampleOrder.push(region);
    if (region === 'humid') {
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

describe('engine environment fields', () => {
  it('keeps MANUAL constant-field behavior fixed to a deterministic regression oracle', () => {
    const engine = new SimulationEngine({
      grid: GRID,
      providers: providers(),
      factors: defaultFactors(),
      environmentField: new ConstantEnvironmentField(MANUAL),
    });
    expect(engine.ignite(16, 16)).toBe(true);
    for (let tick = 0; tick < 12; tick++) engine.step();

    expect(engine.stats()).toEqual({
      tick: 12,
      simMinutes: 11.52,
      burningCount: 1,
      burnedCount: 2,
      ignitedThisTick: 1,
      footprintHa: 1.08,
    });
    expect(stateHash(engine.grid.state)).toBe('99d05378');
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
      tuning: { maxSpreadProb: 0.9, spreadScale: 20 },
    });
    // Source iteration follows ignition order: visit the hazardous maximum first,
    // then a lower-risk humid source so last-source substitution cannot satisfy the oracle.
    expect(engine.ignite(16, 26)).toBe(true);
    expect(engine.ignite(16, 5)).toBe(true);
    weather.resolveCalls = 0;
    expect(engine.representativeSample).toBe('grid-center');
    weather.sampleCalls = 0;
    weather.sampleOrder.length = 0;

    const sin = vi.spyOn(Math, 'sin');
    const cos = vi.spyOn(Math, 'cos');
    engine.step();
    const regionalIgnitions = (row: number, col: number) => {
      const ignitions: string[] = [];
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const idx = engine.grid.idx(row + dr, col + dc);
          if (engine.grid.state[idx] !== CellState.Fuel) ignitions.push(`${dr},${dc}`);
        }
      }
      return ignitions;
    };
    expect({
      humidWest: regionalIgnitions(16, 5),
      dryWindyEast: regionalIgnitions(16, 26),
    }).toEqual({
      humidWest: [],
      dryWindyEast: ['-1,0', '-1,1', '0,1', '1,1'],
    });

    expect(weather.resolveCalls).toBe(1);
    expect(weather.sampleCalls).toBe(2);
    expect(weather.sampleOrder).toEqual(['hazardous', 'humid']);
    expect(sin).toHaveBeenCalledTimes(2);
    expect(cos).toHaveBeenCalledTimes(2);
    sin.mockRestore();
    cos.mockRestore();
    expect(influenceCalls).toBeGreaterThan(2);
    expect(windInfluences.size).toBeGreaterThan(1);
    expect(moistureInfluences.size).toBeGreaterThan(1);
    expect(engine.env).toMatchObject({ windSpeedMps: 25, relHumidityPct: 5, airTempC: 40 });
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
    expect(engine.tick).toBe(0);
    expect(engine.env.windSpeedMps).toBe(0);
  });
});
