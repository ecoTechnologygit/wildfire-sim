import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FBFM, type EnvironmentField } from '../types';
import { OpenMeteoEnvironmentField } from '../data/openMeteo';

const mocks = vi.hoisted(() => ({ fetchWeather: vi.fn() }));
const WEATHER_TIME = Math.floor(Date.now() / 3_600_000) * 3_600_000;

vi.mock('../data/openMeteo', async (importOriginal) => ({ ...(await importOriginal()), fetchOpenMeteoField: mocks.fetchWeather }));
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
vi.mock('../data/landfireEvt', () => ({
  landfireEvt: (onStatus?: (status: { mode: 'ready'; detail: string; eligibleCells: number; uncalibratedCells: number }) => void) => ({
    id: 'evt-test',
    source: { name: 'test EVT', mode: 'live' },
    fill(grid: { evt: Int16Array }) {
      grid.evt.fill(7035);
      onStatus?.({ mode: 'ready', detail: '100% test coverage', eligibleCells: grid.evt.length, uncalibratedCells: 0 });
    },
  }),
}));
vi.mock('../data/landfireCbh', () => ({
  landfireCbh: (onStatus?: (status: { mode: 'ready'; detail: string; coveredBurnableCells: number }) => void) => ({
    id: 'cbh-test',
    source: { name: 'test CBH', mode: 'live' },
    fill(grid: { canopyBaseHeightM: Float32Array }) {
      grid.canopyBaseHeightM.fill(5);
      onStatus?.({ mode: 'ready', detail: '100% test coverage · MIXED-VINTAGE', coveredBurnableCells: grid.canopyBaseHeightM.length });
    },
  }),
}));

import { getEngine, useSimStore, waitForGeneration } from '../../state/store';

class TrackingField extends OpenMeteoEnvironmentField {
  readonly resolved: number[] = [];

  constructor() {
    const bbox = { west: -121.61, east: -121.60, south: 39.75, north: 39.76 };
    super({
      lattice: {
        bbox,
        rows: 2,
        cols: 2,
        latitudes: new Float64Array([bbox.south, bbox.south, bbox.north, bbox.north]),
        longitudes: new Float64Array([bbox.west, bbox.east, bbox.west, bbox.east]),
      },
      hours: 2,
      currentTimeMs: WEATHER_TIME,
      validTimesMs: [WEATHER_TIME, WEATHER_TIME + 3_600_000],
      windSpeedMps: new Float32Array(8).fill(12),
      windFromDeg: new Float32Array(8).fill(350),
      relHumidityPct: new Float32Array(8).fill(18),
      airTempC: new Float32Array(8).fill(36),
    });
  }

  override resolveTick(minutes: number): void {
    super.resolveTick(minutes);
    this.resolved?.push(minutes);
  }
}

describe('weather store transitions', () => {
  beforeEach(async () => {
    mocks.fetchWeather.mockReset();
    const state = useSimStore.getState();
    state.resetFires();
    state.setEnvField({ windSpeedMps: 6, windFromDeg: 240, relHumidityPct: 28, airTempC: 31 });
    await waitForGeneration();
  });

  afterEach(() => {
    getEngine().dispose();
  });

  it('publishes LIVE and manual weather only through private manifest-backed replacements', async () => {
    const first = new TrackingField();
    mocks.fetchWeather.mockResolvedValueOnce(first);
    await useSimStore.getState().fetchLiveWeather();
    await waitForGeneration();
    let state = useSimStore.getState();
    expect(state.environmentMode, state.engineDetail).toBe('live');
    expect(state.weatherStatus).toBe('live');
    expect(state.env).toEqual({ windSpeedMps: 12, windFromDeg: 350, relHumidityPct: 18, airTempC: 36 });
    expect(state.runManifest?.inputs.weather).toEqual({ id: 'open-meteo-forecast', mode: 'live', validTimesMs: [WEATHER_TIME, WEATHER_TIME + 3_600_000] });

    const publishedLive = getEngine();
    state.setEnvField({ airTempC: 41 });
    expect(useSimStore.getState().engineStatus).toBe('superseded');
    expect(getEngine()).toBe(publishedLive);
    expect(publishedLive.environmentField).toBe(first);
    await waitForGeneration();
    state = useSimStore.getState();
    expect(state.environmentMode).toBe('manual');
    expect(state.env).toEqual({ windSpeedMps: 12, windFromDeg: 350, relHumidityPct: 18, airTempC: 41 });
    expect(getEngine()).not.toBe(publishedLive);

    const beforeFailure = getEngine();
    mocks.fetchWeather.mockRejectedValueOnce(new Error('offline'));
    await state.fetchLiveWeather();
    state = useSimStore.getState();
    expect(state.environmentMode).toBe('manual');
    expect(state.weatherStatus).toBe('error');
    expect(state.weatherError).toBe('offline');
    expect(getEngine()).toBe(beforeFailure);
  });

  it('lets a manual private replacement deterministically defeat an older deferred LIVE fetch', async () => {
    let completeFetch: (field: EnvironmentField) => void = () => {
      throw new Error('fetch resolver was not installed');
    };
    const deferred = new Promise<EnvironmentField>((resolve) => {
      completeFetch = resolve;
    });
    mocks.fetchWeather.mockReturnValueOnce(deferred);
    const request = useSimStore.getState().fetchLiveWeather();
    const prior = getEngine();
    useSimStore.getState().setEnvField({ airTempC: 44 });
    expect(getEngine()).toBe(prior);
    completeFetch(new TrackingField());
    await request;
    await waitForGeneration();

    const state = useSimStore.getState();
    expect(state.environmentMode).toBe('manual');
    expect(state.weatherStatus).toBe('idle');
    expect(state.env.airTempC).toBe(44);
    expect(getEngine().environmentField.mode).toBe('manual');
  });

  it('keeps the grid-center weather provenance on the newly published generation', async () => {
    const field = new TrackingField();
    mocks.fetchWeather.mockResolvedValueOnce(field);
    await useSimStore.getState().fetchLiveWeather();
    await waitForGeneration();
    const engine = getEngine();
    engine.grid.fuel.fill(FBFM.GR2);
    expect(engine.ignite(10, 10)).toBe(true);
    expect(useSimStore.getState().weatherSampleLabel).toBe('GRID CENTER');
    engine.step();
    expect(useSimStore.getState().weatherSampleLabel).toBe('ACTIVE-FRONT MAX');
    expect(engine.representativeSample).toBe('active-front');
  });

  it('rewinds the selected LIVE forecast on reset and retains it through a new seed generation', async () => {
    const field = new TrackingField();
    mocks.fetchWeather.mockResolvedValueOnce(field);
    await useSimStore.getState().fetchLiveWeather();
    await waitForGeneration();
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
    expect(useSimStore.getState().engineStatus).toBe('superseded');
    await waitForGeneration();
    const state = useSimStore.getState();
    expect(state.environmentMode).toBe('live');
    expect(state.weatherStatus).toBe('live');
    expect(getEngine().environmentField).toBe(field);
  });

  it('retains the exact Open-Meteo response bytes across control rebuilds that reuse the LIVE field', async () => {
    const exactBytes = new TextEncoder().encode('{"exact":"open-meteo-response-bytes"}').buffer as ArrayBuffer;
    const expectedSha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', exactBytes)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    /** fetchOpenMeteoField attaches the exact response acquisition in production; TrackingField never carries one. */
    const acquired = new OpenMeteoEnvironmentField(new TrackingField().forecast, {
      requestUrl: 'https://api.open-meteo.com/v1/forecast?exact',
      requestedAtMs: WEATHER_TIME,
      retrievedAtMs: WEATHER_TIME,
      contentType: 'application/json',
      rawBytes: exactBytes,
    });
    mocks.fetchWeather.mockResolvedValueOnce(acquired);
    await useSimStore.getState().fetchLiveWeather();
    await waitForGeneration();
    const weatherRaw = (manifest: { bundleArtifacts: readonly { path: string; sha256: string }[] } | null) => manifest?.bundleArtifacts.find((artifact) => artifact.path === 'raw/weather/01-forecast-json.bin');
    const first = weatherRaw(useSimStore.getState().runManifest);
    expect(first?.sha256).toBe(expectedSha);

    useSimStore.getState().rerollSeed();
    await waitForGeneration();
    const state = useSimStore.getState();
    expect(state.engineStatus, state.engineDetail).toBe('ready');
    expect(state.environmentMode).toBe('live');
    const second = weatherRaw(state.runManifest);
    expect(second?.sha256).toBe(expectedSha);

    useSimStore.getState().setSpottingEnabled(false);
    await waitForGeneration();
    const third = weatherRaw(useSimStore.getState().runManifest);
    expect(third?.sha256).toBe(expectedSha);
  });
});
