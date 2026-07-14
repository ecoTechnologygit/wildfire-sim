import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FBFM, type EnvironmentField, type EnvironmentState } from '../types';

const mocks = vi.hoisted(() => ({ fetchWeather: vi.fn() }));

vi.mock('../data/openMeteo', () => ({ fetchOpenMeteoField: mocks.fetchWeather }));
vi.mock('../data/landfire', () => ({
  landfireFuel: () => ({
    id: 'fuel-test',
    source: { name: 'test fuel', mode: 'synthetic' },
    fill(grid: { fuel: Uint8Array }) { grid.fuel.fill(102); },
  }),
}));
vi.mock('../data/usgs3dep', () => ({
  usgs3depElevation: (onStatus?: (status: { mode: 'ready'; detail: string }) => void) => ({
    id: 'elevation-test',
    source: { name: 'test elevation', mode: 'live' },
    fill(grid: { elevation: Float32Array }) {
      grid.elevation.fill(500);
      onStatus?.({ mode: 'ready', detail: '100% test coverage' });
    },
  }),
}));

vi.mock('../data/liveDeadFuelMoisture', () => ({
  liveDeadFuelMoisture: () => ({
    id: 'moisture-test',
    source: { name: 'test moisture', mode: 'synthetic' },
    fill(grid: { deadFuelMoisture1hPct: Float32Array; deadFuelMoisture10hPct: Float32Array; deadFuelMoisture100hPct: Float32Array }) {
      grid.deadFuelMoisture1hPct.fill(6);
      grid.deadFuelMoisture10hPct.fill(7);
      grid.deadFuelMoisture100hPct.fill(8);
    },
  }),
}));

import { getEngine, useSimStore } from '../../state/store';

class TrackingField implements EnvironmentField {
  readonly mode = 'live' as const;
  readonly resolved: number[] = [];

  resolveTick(minutes: number): void {
    this.resolved.push(minutes);
  }

  sampleInto(_lat: number, _lng: number, out: EnvironmentState): void {
    out.windSpeedMps = 12;
    out.windFromDeg = 350;
    out.relHumidityPct = 18;
    out.airTempC = 36;
  }
}

describe('weather store transitions', () => {
  beforeEach(() => {
    mocks.fetchWeather.mockReset();
    const state = useSimStore.getState();
    state.resetFires();
    state.setEnvField({ windSpeedMps: 6, windFromDeg: 240, relHumidityPct: 28, airTempC: 31 });
  });

  afterEach(() => {
    getEngine().dispose();
  });

  it('activates LIVE atomically, freezes displayed values on edit, and preserves state on failure', async () => {
    const first = new TrackingField();
    mocks.fetchWeather.mockResolvedValueOnce(first);
    await useSimStore.getState().fetchLiveWeather();
    let state = useSimStore.getState();
    expect(state.environmentMode).toBe('live');
    expect(state.weatherStatus).toBe('live');
    expect(state.env).toEqual({ windSpeedMps: 12, windFromDeg: 350, relHumidityPct: 18, airTempC: 36 });
    expect(state.factors).toEqual([]);

    state.setEnvField({ airTempC: 41 });
    state = useSimStore.getState();
    expect(state.environmentMode).toBe('manual');
    expect(state.env).toEqual({ windSpeedMps: 12, windFromDeg: 350, relHumidityPct: 18, airTempC: 41 });
    expect(state.factors).toEqual([]);

    const second = new TrackingField();
    mocks.fetchWeather.mockResolvedValueOnce(second);
    await state.fetchLiveWeather();
    const beforeFailure = useSimStore.getState();
    const preservedEnv = beforeFailure.env;
    const preservedField = getEngine().environmentField;
    mocks.fetchWeather.mockRejectedValueOnce(new Error('offline'));
    await beforeFailure.fetchLiveWeather();
    state = useSimStore.getState();
    expect(state.environmentMode).toBe('live');
    expect(state.weatherStatus).toBe('error');
    expect(state.weatherError).toBe('offline');
    expect(state.env).toBe(preservedEnv);
    expect(getEngine().environmentField).toBe(preservedField);
  });

  it('lets a manual edit deterministically defeat an older deferred LIVE fetch', async () => {
    let completeFetch: (field: EnvironmentField) => void = () => {
      throw new Error('fetch resolver was not installed');
    };
    const deferred = new Promise<EnvironmentField>((resolve) => {
      completeFetch = resolve;
    });
    mocks.fetchWeather.mockReturnValueOnce(deferred);
    const request = useSimStore.getState().fetchLiveWeather();
    useSimStore.getState().setEnvField({ airTempC: 44 });
    completeFetch(new TrackingField());
    await request;

    const state = useSimStore.getState();
    expect(state.environmentMode).toBe('manual');
    expect(state.weatherStatus).toBe('idle');
    expect(state.env.airTempC).toBe(44);
    expect(getEngine().environmentField.mode).toBe('manual');
  });

  it('keeps grid-center provenance through fetch while burning and ignition before the first step', async () => {
    const field = new TrackingField();
    const engine = getEngine();
    engine.grid.fuel.fill(FBFM.GR2);
    expect(engine.ignite(10, 10)).toBe(true);
    expect(useSimStore.getState().weatherSampleLabel).toBe('GRID CENTER');

    mocks.fetchWeather.mockResolvedValueOnce(field);
    await useSimStore.getState().fetchLiveWeather();
    expect(useSimStore.getState().weatherSampleLabel).toBe('GRID CENTER');
    expect(engine.representativeSample).toBe('grid-center');

    engine.step();
    expect(useSimStore.getState().weatherSampleLabel).toBe('ACTIVE-FRONT MAX');
    expect(engine.representativeSample).toBe('active-front');
  });

  it('rewinds LIVE forecast on reset and invalidates it on a grid reroll', async () => {
    const field = new TrackingField();
    mocks.fetchWeather.mockResolvedValueOnce(field);
    await useSimStore.getState().fetchLiveWeather();
    const engine = getEngine();
    engine.grid.fuel.fill(FBFM.GR2);
    engine.ignite(10, 10);
    engine.step();
    engine.step();
    expect(field.resolved.some((minutes) => minutes > 0)).toBe(true);

    useSimStore.getState().resetFires();
    expect(field.resolved.at(-1)).toBe(0);
    expect(useSimStore.getState().weatherSampleLabel).toBe('GRID CENTER');
    useSimStore.getState().rerollSeed();
    const state = useSimStore.getState();
    expect(state.environmentMode).toBe('manual');
    expect(state.weatherStatus).toBe('idle');
    expect(getEngine().environmentField.mode).toBe('manual');
  });
});
