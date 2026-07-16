import { describe, expect, it, vi } from 'vitest';

const controls = vi.hoisted(() => ({ failInitialElevation: true }));

vi.mock('../data/usgs3dep', () => ({
  usgs3depElevation: (onStatus?: (status: { mode: 'loading' | 'ready' | 'error'; detail: string }) => void) => ({
    id: 'elevation-test',
    source: { name: 'USGS test', mode: 'live' as const },
    fill(grid: { elevation: Float32Array }) {
      onStatus?.({ mode: 'loading', detail: 'loading elevation' });
      if (controls.failInitialElevation) {
        controls.failInitialElevation = false;
        const error = new Error('initial 3DEP unavailable');
        onStatus?.({ mode: 'error', detail: error.message });
        return Promise.reject(error);
      }
      grid.elevation.fill(525);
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
      grid.deadFuelMoisture1hPct.fill(6);
      grid.deadFuelMoisture10hPct.fill(7);
      grid.deadFuelMoisture100hPct.fill(8);
      options?.onStatus?.({ mode: 'ready', detail: '100% coverage', replay: false, snapshotId: 'test', coveragePct: 100 });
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

import { getEngine, useSimStore, waitForGeneration } from '../../state/store';

describe('first-generation store recovery', () => {
  it('rejects advancing actions without a runnable publication and retryLive publishes a fresh generation', async () => {
    await waitForGeneration();

    const failedEngine = getEngine();
    const failedGridState = failedEngine.grid.state.slice();
    const failedStats = failedEngine.stats();
    expect(useSimStore.getState()).toMatchObject({
      engineStatus: 'error',
      running: false,
      runManifest: null,
      inputProfile: 'live',
    });
    expect(useSimStore.getState().engineDetail).toContain('initial 3DEP unavailable');
    expect(failedEngine.readiness).toBe('error');

    useSimStore.getState().play();
    useSimStore.getState().toggleRun();
    useSimStore.getState().stepOnce();
    useSimStore.getState().resetFires();
    useSimStore.getState().igniteAtLngLat(-121.605, 39.762);
    useSimStore.getState().setEnvField({ windSpeedMps: 99 });

    expect(useSimStore.getState().running).toBe(false);
    expect(getEngine()).toBe(failedEngine);
    expect(failedEngine.stats()).toEqual(failedStats);
    expect(failedEngine.grid.state).toEqual(failedGridState);

    useSimStore.getState().retryLive();
    await waitForGeneration();

    expect(useSimStore.getState().engineStatus).toBe('ready');
    expect(useSimStore.getState().runManifest).toMatchObject({ inputProfile: 'live', selectedProfileId: null });
    expect(getEngine()).not.toBe(failedEngine);
    expect(getEngine().readiness).toBe('ready');
    expect(getEngine().grid.elevation[0]).toBe(525);
  });
});
