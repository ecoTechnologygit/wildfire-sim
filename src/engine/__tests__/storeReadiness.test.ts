import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

interface Deferred { promise: Promise<void>; resolve(): void; reject(error: Error): void }
function deferred(): Deferred { const { promise, resolve, reject } = Promise.withResolvers<void>(); return { promise, resolve, reject }; }
const controls = vi.hoisted(() => ({ elevation: [] as Deferred[], fuel: [] as Deferred[] }));
const TEST_VIEW_BBOX = { west: -121.61, south: 39.75, east: -121.60, north: 39.7501 };

vi.mock('../data/usgs3dep', () => ({ usgs3depElevation: (onStatus?: (status: { mode: 'loading' | 'ready' | 'error'; detail: string }) => void) => ({ id: 'elevation-test', source: { name: 'USGS test', mode: 'live' as const }, fill(grid: { elevation: Float32Array }) { const control = controls.elevation.shift(); onStatus?.({ mode: 'loading', detail: 'loading elevation' }); if (!control) { grid.elevation.fill(500); onStatus?.({ mode: 'ready', detail: '100% coverage' }); return; } return control.promise.then(() => { grid.elevation.fill(600); onStatus?.({ mode: 'ready', detail: '100% coverage' }); }, (error) => { onStatus?.({ mode: 'error', detail: error.message }); throw error; }); } }) }));
vi.mock('../data/landfire', () => ({ landfireFuel: (onStatus?: (status: { mode: 'loading' | 'live' | 'error'; detail: string }) => void) => ({ id: 'fuel-test', source: { name: 'fuel test', mode: 'live' as const }, fill(grid: { fuel: Uint8Array }) { const control = controls.fuel.shift(); onStatus?.({ mode: 'loading', detail: 'loading fuel' }); if (!control) { grid.fuel.fill(102); onStatus?.({ mode: 'live', detail: 'fuel complete' }); return; } return control.promise.then(() => { grid.fuel.fill(103); onStatus?.({ mode: 'live', detail: 'fuel complete' }); }); } }) }));
vi.mock('../data/liveDeadFuelMoisture', () => ({ liveDeadFuelMoisture: (options?: { onStatus?: (status: unknown) => void }) => ({ id: 'moisture-test', source: { name: 'moisture test', mode: 'live' as const }, fill(grid: { deadFuelMoisture1hPct: Float32Array; deadFuelMoisture10hPct: Float32Array; deadFuelMoisture100hPct: Float32Array }) { grid.deadFuelMoisture1hPct.fill(6); grid.deadFuelMoisture10hPct.fill(7); grid.deadFuelMoisture100hPct.fill(8); options?.onStatus?.({ mode: 'ready', detail: '100% coverage', replay: false, snapshotId: 'test', coveragePct: 100 }); } }) }));
vi.mock('../data/landfireEvt', () => ({ landfireEvt: (onStatus?: (status: { mode: 'loading' | 'ready'; detail: string; eligibleCells: number; uncalibratedCells: number }) => void) => ({ id: 'evt-test', source: { name: 'EVT test', mode: 'live' as const }, fill(grid: { evt: Int16Array }) { grid.evt.fill(7035); onStatus?.({ mode: 'ready', detail: '100% coverage', eligibleCells: grid.evt.length, uncalibratedCells: 0 }); } }) }));

import { getEngine, useSimStore, waitForGeneration } from '../../state/store';

beforeAll(async () => { await getEngine().ready; await waitForGeneration(); });
beforeEach(() => { controls.elevation.length = 0; controls.fuel.length = 0; useSimStore.getState().cancelReplacement(); useSimStore.getState().setViewBbox(TEST_VIEW_BBOX); });
afterEach(() => { useSimStore.getState().pause(); });

describe('atomic private-to-published input generations', () => {
  it('keeps the complete prior engine published and rejects every advancing action while a replacement is private', async () => {
    const prior = getEngine(); const priorState = prior.grid.state.slice(); const elevation = deferred(); const fuel = deferred(); controls.elevation.push(elevation); controls.fuel.push(fuel);
    useSimStore.getState().captureViewArea();
    expect(useSimStore.getState().engineStatus).toBe('superseded'); expect(getEngine()).toBe(prior);
    useSimStore.getState().play(); useSimStore.getState().stepOnce(); useSimStore.getState().resetFires(); useSimStore.getState().igniteAtLngLat(-121.605, 39.755);
    expect(useSimStore.getState().running).toBe(false); expect(prior.grid.state).toEqual(priorState);
    elevation.resolve(); await Promise.resolve(); expect(useSimStore.getState().engineStatus).toBe('superseded'); fuel.resolve(); await waitForGeneration();
    expect(useSimStore.getState().engineStatus).toBe('ready'); expect(getEngine()).not.toBe(prior); expect(getEngine().grid.elevation[0]).toBe(600);
  });

  it('retains a failed replacement as recovery provenance, then cancel restores the untouched prior engine', async () => {
    const prior = getEngine(); const elevation = deferred(); controls.elevation.push(elevation); useSimStore.getState().captureViewArea(); elevation.reject(new Error('3DEP unavailable'));
    await waitForGeneration(); expect(useSimStore.getState()).toMatchObject({ engineStatus: 'error', running: false }); expect(useSimStore.getState().engineDetail).toContain('3DEP unavailable'); expect(getEngine()).toBe(prior);
    useSimStore.getState().stepOnce(); expect(getEngine()).toBe(prior); useSimStore.getState().cancelReplacement(); expect(useSimStore.getState()).toMatchObject({ engineStatus: 'ready', running: false }); expect(getEngine()).toBe(prior);
  });

  it('disposes stale private generations and ignores delayed failure callbacks after a newer replacement publishes', async () => {
    const prior = getEngine(); const stale = deferred(); controls.elevation.push(stale); useSimStore.getState().captureViewArea(); useSimStore.getState().captureViewArea(); await waitForGeneration();
    expect(useSimStore.getState().engineStatus).toBe('ready'); expect(getEngine()).not.toBe(prior); stale.reject(new Error('late stale failure')); await stale.promise.catch(() => undefined); await Promise.resolve();
    expect(useSimStore.getState()).toMatchObject({ engineStatus: 'ready' }); expect(useSimStore.getState().engineDetail).not.toContain('late stale failure');
  });
});
