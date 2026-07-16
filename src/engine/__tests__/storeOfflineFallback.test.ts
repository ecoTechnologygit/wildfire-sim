import { beforeAll, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import type { OpenMeteoEnvironmentField, OpenMeteoForecastData } from '../data/openMeteo';

const controls = vi.hoisted(() => {
  const now = Date.now() - 1_000;
  const weatherCurrentMs = Math.floor(now / 3_600_000) * 3_600_000;
  return {
    elevationFailures: [] as Error[],
    moistureRequestedMs: now,
    gridMetValidDayMs: now - 86_400_000,
    weatherCurrentMs,
    weatherValidTimesMs: [weatherCurrentMs, weatherCurrentMs + 3_600_000],
  };
});
interface ActualOpenMeteoModule extends Record<string, unknown> {
  readonly OpenMeteoEnvironmentField: new (forecast: OpenMeteoForecastData) => OpenMeteoEnvironmentField;
}

vi.mock('../data/usgs3dep', () => ({
  usgs3depElevation: (onStatus?: (status: { mode: 'loading' | 'ready' | 'error'; detail: string }) => void) => ({
    id: 'elevation-test',
    source: { name: 'USGS test', mode: 'live' as const },
    fill(grid: { elevation: Float32Array }) {
      onStatus?.({ mode: 'loading', detail: 'loading elevation' });
      const failure = controls.elevationFailures.shift();
      if (failure) {
        onStatus?.({ mode: 'error', detail: failure.message });
        return Promise.reject(failure);
      }
      grid.elevation.fill(612.5);
      onStatus?.({ mode: 'ready', detail: '100% coverage' });
    },
  }),
}));

vi.mock('../data/landfire', () => ({
  landfireFuel: (onStatus?: (status: { mode: 'loading' | 'live' | 'error'; detail: string }) => void) => ({
    id: 'fuel-test',
    source: { name: 'fuel test', mode: 'live' as const },
    fill(grid: { fuel: Uint8Array }) {
      onStatus?.({ mode: 'loading', detail: 'loading fuel' });
      grid.fuel.fill(102);
      onStatus?.({ mode: 'live', detail: 'fuel complete' });
    },
  }),
}));

vi.mock('../data/liveDeadFuelMoisture', () => ({
  liveDeadFuelMoisture: (options?: { onStatus?: (status: unknown) => void }) => ({
    id: 'moisture-test',
    source: { name: 'moisture test', mode: 'live' as const },
    fill(grid: { deadFuelMoisture1hPct: Float32Array; deadFuelMoisture10hPct: Float32Array; deadFuelMoisture100hPct: Float32Array }) {
      grid.deadFuelMoisture1hPct.fill(6.25);
      grid.deadFuelMoisture10hPct.fill(7.5);
      grid.deadFuelMoisture100hPct.fill(8.75);
      options?.onStatus?.({
        mode: 'ready', detail: '100% coverage', replay: false, snapshotId: 'live-test', coveragePct: 100,
        requestedTimeMs: controls.moistureRequestedMs, gridMetValidDayMs: controls.gridMetValidDayMs,
      });
    },
  }),
}));

vi.mock('../data/landfireEvt', () => ({
  landfireEvt: (onStatus?: (status: { mode: 'loading' | 'ready' | 'unavailable'; detail: string; eligibleCells: number; uncalibratedCells: number }) => void) => ({
    id: 'evt-test',
    source: { name: 'EVT test', mode: 'live' as const },
    fill(grid: { evt: Int16Array }) {
      onStatus?.({ mode: 'loading', detail: 'loading EVT', eligibleCells: 0, uncalibratedCells: 0 });
      grid.evt.fill(7035);
      onStatus?.({ mode: 'ready', detail: 'EVT complete', eligibleCells: grid.evt.length, uncalibratedCells: 0 });
    },
  }),
}));

vi.mock('../data/landfireCbh', () => ({
  landfireCbh: (onStatus?: (status: { mode: 'loading' | 'ready' | 'unavailable'; detail: string; coveredBurnableCells: number }) => void) => ({
    id: 'cbh-test',
    source: { name: 'LF2022 CBH test', mode: 'live' as const },
    fill(grid: { canopyBaseHeightM: Float32Array }) {
      grid.canopyBaseHeightM.fill(5);
      onStatus?.({ mode: 'ready', detail: 'LF2022 CBH complete · MIXED-VINTAGE', coveredBurnableCells: grid.canopyBaseHeightM.length });
    },
  }),
}));

vi.mock('../data/openMeteo', async (importOriginal) => {
  const actual = await importOriginal() as ActualOpenMeteoModule;
  return {
    ...actual,
    fetchOpenMeteoField: vi.fn(async (bbox: { west: number; east: number; south: number; north: number }) => new actual.OpenMeteoEnvironmentField({
      lattice: {
        bbox,
        rows: 2,
        cols: 2,
        latitudes: new Float64Array([bbox.south, bbox.south, bbox.north, bbox.north]),
        longitudes: new Float64Array([bbox.west, bbox.east, bbox.west, bbox.east]),
      },
      hours: 2,
      currentTimeMs: controls.weatherCurrentMs,
      validTimesMs: [...controls.weatherValidTimesMs],
      windSpeedMps: new Float32Array(8).fill(5),
      windFromDeg: new Float32Array(8).fill(240),
      relHumidityPct: new Float32Array(8).fill(31),
      airTempC: new Float32Array(8).fill(27),
    })),
  };
});

import { getEngine, useSimStore, waitForGeneration } from '../../state/store';

function bytes(view: ArrayBufferView): Uint8Array {
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice();
}

/** Byte-for-byte equality via a plain indexed scan; chai deep-equal over 160k-cell rasters costs seconds. */
function sameBytes(actual: Uint8Array, expected: Uint8Array): boolean {
  if (actual.byteLength !== expected.byteLength) return false;
  for (let index = 0; index < actual.byteLength; index++) if (actual[index] !== expected[index]) return false;
  return true;
}

beforeAll(async () => {
  Object.defineProperty(globalThis, 'indexedDB', { value: new IDBFactory(), configurable: true });
  await getEngine().ready;
  await waitForGeneration();
});

describe('store complete-profile lifecycle', () => {
  it('captures, recovers through an exact offline fallback, and retains publication on mismatch', async () => {
    await useSimStore.getState().fetchLiveWeather();
    await waitForGeneration();
    expect(useSimStore.getState().weatherStatus).toBe('live');
    const liveEngine = getEngine();
    const liveManifest = useSimStore.getState().runManifest;
    expect(liveManifest).not.toBeNull();
    const capturedBytes = {
      elevation: bytes(liveEngine.grid.elevation),
      fuel: bytes(liveEngine.grid.fuel),
      moisture1h: bytes(liveEngine.grid.deadFuelMoisture1hPct),
      moisture10h: bytes(liveEngine.grid.deadFuelMoisture10hPct),
      moisture100h: bytes(liveEngine.grid.deadFuelMoisture100hPct),
      evt: bytes(liveEngine.grid.evt),
    };

    await useSimStore.getState().saveCompleteOfflineProfile();

    const capturedState = useSimStore.getState();
    expect(capturedState.captureStatus).toBe('saved');
    expect(capturedState.completeProfiles).toHaveLength(1);
    expect(getEngine()).toBe(liveEngine);
    expect(capturedState.runManifest?.generationId).toBe(liveManifest?.generationId);
    const saved = capturedState.completeProfiles[0];
    expect(saved.inputs).toEqual({
      elevation: { id: 'usgs-3dep-bare-earth', mode: 'live', validTimesMs: [] },
      fuel: { id: 'landfire-lf2024-fbfm40', mode: 'live', validTimesMs: [] },
      moisture: { id: 'gridmet-nbm-nelson', mode: 'live', validTimesMs: [controls.gridMetValidDayMs, controls.moistureRequestedMs] },
      evt: { id: 'landfire-lf2024-evt', mode: 'live', validTimesMs: [] },
      weather: { id: 'open-meteo-forecast', mode: 'live', validTimesMs: [...controls.weatherValidTimesMs] },
    });
    expect(saved.artifacts).toEqual(liveManifest?.artifacts);
    for (const artifact of Object.values(saved.artifacts)) expect(artifact.sha256).toMatch(/^[a-f0-9]{64}$/);

    controls.elevationFailures.push(new Error('live replacement unavailable'));
    useSimStore.getState().retryElevation();
    await waitForGeneration();
    expect(useSimStore.getState().engineStatus).toBe('error');
    expect(getEngine()).toBe(liveEngine);

    useSimStore.getState().retryOfflineFallback(saved.id);
    expect(useSimStore.getState().engineStatus).toBe('superseded');
    expect(getEngine()).toBe(liveEngine);
    await waitForGeneration();

    const fallbackEngine = getEngine();
    const fallbackState = useSimStore.getState();
    expect(fallbackState.engineStatus).toBe('ready');
    expect(fallbackState.inputProfile).toBe('offline-fallback');
    expect(fallbackState.runManifest?.inputProfile).toBe('offline-fallback');
    expect(fallbackState.runManifest?.selectedProfileId).toBe(saved.id);
    expect(fallbackState.runManifest?.inputs).toEqual({
      fuel: { id: 'landfire-lf2024-fbfm40', mode: 'captured', validTimesMs: [] },
      elevation: { id: 'usgs-3dep-bare-earth', mode: 'captured', validTimesMs: [] },
      moisture: { id: 'gridmet-nbm-nelson', mode: 'captured', validTimesMs: [controls.gridMetValidDayMs, controls.moistureRequestedMs] },
      evt: { id: 'landfire-lf2024-evt', mode: 'captured', validTimesMs: [] },
      weather: { id: 'open-meteo-forecast', mode: 'captured', validTimesMs: [...controls.weatherValidTimesMs] },
    });
    expect(fallbackState.runManifest?.artifacts).toEqual(saved.artifacts);
    expect(fallbackState.runManifest?.fallbackDecision).toBe('operator-captured-profile');
    expect(fallbackState.runManifest?.sourcePolicy).toBe('explicit-exact-captured-profile');
    expect(Object.values(fallbackState.runManifest!.providers).every((provider) => provider.source.mode === 'captured')).toBe(true);
    expect(fallbackState.runManifest?.bundleArtifacts.filter((artifact) => artifact.role === 'raw')).toHaveLength(5);
    expect(fallbackState.runManifest?.bundleArtifacts.filter((artifact) => artifact.role === 'normalized').every((artifact) => artifact.sourceRelationship.derivedFromPaths.length > 0)).toBe(true);
    expect(sameBytes(bytes(fallbackEngine.grid.elevation), capturedBytes.elevation)).toBe(true);
    expect(sameBytes(bytes(fallbackEngine.grid.fuel), capturedBytes.fuel)).toBe(true);
    expect(sameBytes(bytes(fallbackEngine.grid.deadFuelMoisture1hPct), capturedBytes.moisture1h)).toBe(true);
    expect(sameBytes(bytes(fallbackEngine.grid.deadFuelMoisture10hPct), capturedBytes.moisture10h)).toBe(true);
    expect(sameBytes(bytes(fallbackEngine.grid.deadFuelMoisture100hPct), capturedBytes.moisture100h)).toBe(true);
    expect(sameBytes(bytes(fallbackEngine.grid.evt), capturedBytes.evt)).toBe(true);

    const retainedManifest = fallbackState.runManifest;
    controls.elevationFailures.push(new Error('changed live replacement unavailable'));
    useSimStore.getState().setSpreadScale(fallbackState.spreadScale + 0.25);
    await waitForGeneration();
    expect(getEngine()).toBe(fallbackEngine);

    useSimStore.getState().retryOfflineFallback(saved.id);
    await waitForGeneration();
    expect(useSimStore.getState().engineStatus).toBe('error');
    expect(useSimStore.getState().engineDetail).toContain('profile configuration does not exactly match');
    expect(getEngine()).toBe(fallbackEngine);
    expect(useSimStore.getState().runManifest).toBe(retainedManifest);
  });
});
