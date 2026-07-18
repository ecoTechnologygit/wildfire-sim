import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const TEST_VIEW_BBOX = { west: -121.61, south: 39.75, east: -121.60, north: 39.7501 };

vi.mock('../data/usgs3dep', () => ({ usgs3depElevation: (onStatus?: (status: { mode: 'loading' | 'ready' | 'error'; detail: string }) => void) => ({ id: 'elevation-test', source: { name: 'USGS test', mode: 'live' as const }, fill(grid: { elevation: Float32Array }) { onStatus?.({ mode: 'loading', detail: 'loading elevation' }); grid.elevation.fill(500); onStatus?.({ mode: 'ready', detail: '100% coverage' }); } }) }));
vi.mock('../data/landfire', () => ({ landfireFuel: (onStatus?: (status: { mode: 'loading' | 'live' | 'error'; detail: string }) => void) => ({ id: 'fuel-test', source: { name: 'fuel test', mode: 'live' as const }, fill(grid: { fuel: Uint8Array }) { onStatus?.({ mode: 'loading', detail: 'loading fuel' }); grid.fuel.fill(102); onStatus?.({ mode: 'live', detail: 'fuel complete' }); } }) }));
vi.mock('../data/liveDeadFuelMoisture', () => ({ liveDeadFuelMoisture: (options?: { onStatus?: (status: unknown) => void }) => ({ id: 'moisture-test', source: { name: 'moisture test', mode: 'live' as const }, fill(grid: { deadFuelMoisture1hPct: Float32Array; deadFuelMoisture10hPct: Float32Array; deadFuelMoisture100hPct: Float32Array }) { grid.deadFuelMoisture1hPct.fill(6); grid.deadFuelMoisture10hPct.fill(7); grid.deadFuelMoisture100hPct.fill(8); options?.onStatus?.({ mode: 'ready', detail: '100% coverage', replay: false, snapshotId: 'test', coveragePct: 100 }); } }) }));
vi.mock('../data/landfireEvt', () => ({ landfireEvt: (onStatus?: (status: { mode: 'loading' | 'ready' | 'unavailable'; detail: string; eligibleCells: number; uncalibratedCells: number }) => void) => ({ id: 'evt-test', source: { name: 'EVT test', mode: 'live' as const }, fill(grid: { evt: Int16Array }) { onStatus?.({ mode: 'loading', detail: 'loading EVT', eligibleCells: 0, uncalibratedCells: 0 }); grid.evt.fill(7035); onStatus?.({ mode: 'ready', detail: 'EVT complete', eligibleCells: grid.evt.length, uncalibratedCells: 0 }); } }) }));
vi.mock('../data/landfireCbh', () => ({ landfireCbh: (onStatus?: (status: { mode: 'loading' | 'ready' | 'unavailable'; detail: string; coveredBurnableCells: number }) => void) => ({ id: 'cbh-test', source: { name: 'LF2022 CBH test', mode: 'live' as const }, fill(grid: { canopyBaseHeightM: Float32Array }) { onStatus?.({ mode: 'loading', detail: 'loading CBH', coveredBurnableCells: 0 }); grid.canopyBaseHeightM.fill(5); onStatus?.({ mode: 'ready', detail: 'LF2022 CBH complete', coveredBurnableCells: grid.canopyBaseHeightM.length }); } }) }));

import { getEngine, useSimStore, waitForGeneration } from '../../state/store';
import { DEFAULT_MEMBER_COUNT } from '../ensemble/horizon';

beforeAll(async () => {
  await getEngine().ready;
  await waitForGeneration();
  useSimStore.getState().setViewBbox(TEST_VIEW_BBOX);
  useSimStore.getState().captureViewArea();
  await waitForGeneration();
  useSimStore.getState().setEnsembleMemberCount(16);
}, 20_000);

beforeEach(() => { useSimStore.getState().cancelReplacement(); });
afterEach(() => { useSimStore.getState().pause(); useSimStore.getState().exitEnsembleMode(); });

describe('T12 Ensemble mode store wiring', () => {
  it('toggles mode from the StatusBar action and suspends on exit without touching live stats', () => {
    const liveStats = useSimStore.getState().stats;
    const liveManifest = useSimStore.getState().runManifest;
    expect(useSimStore.getState().mode).toBe('live');
    useSimStore.getState().enterEnsembleMode();
    expect(useSimStore.getState().mode).toBe('ensemble');
    expect(useSimStore.getState().ensembleMemberCount).toBe(DEFAULT_MEMBER_COUNT);
    useSimStore.getState().exitEnsembleMode();
    expect(useSimStore.getState().mode).toBe('live');
    expect(useSimStore.getState().stats).toBe(liveStats);
    expect(useSimStore.getState().runManifest).toBe(liveManifest);
  });

  it('map clicks place/remove tick-0 ignition markers, gated on burnable fuel', () => {
    useSimStore.getState().enterEnsembleMode();
    const engine = getEngine();
    const bbox = engine.grid.bbox;
    const lng = (bbox.west + bbox.east) / 2;
    const lat = (bbox.north + bbox.south) / 2;
    useSimStore.getState().toggleEnsembleIgnitionAtLngLat(lng, lat);
    expect(useSimStore.getState().ensembleIgnitionCells).toHaveLength(1);
    useSimStore.getState().toggleEnsembleIgnitionAtLngLat(lng, lat);
    expect(useSimStore.getState().ensembleIgnitionCells).toHaveLength(0);
    // Live engine state must never be mutated by scenario placement.
    expect(Array.from(engine.grid.ignitionTick).every((tick) => tick === -1)).toBe(true);
  });

  it('runs N deterministic members and publishes an aggregate + manifest only when complete', async () => {
    useSimStore.getState().enterEnsembleMode();
    useSimStore.getState().setEnsembleMemberCount(16);
    const engine = getEngine();
    const bbox = engine.grid.bbox;
    useSimStore.getState().toggleEnsembleIgnitionAtLngLat((bbox.west + bbox.east) / 2, (bbox.north + bbox.south) / 2);
    useSimStore.getState().setEnsembleHorizonMinutes(60);
    expect(useSimStore.getState().ensembleAggregate).toBeNull();
    await useSimStore.getState().runEnsemble();
    expect(useSimStore.getState().ensembleStatus).toBe('complete');
    expect(useSimStore.getState().ensembleAggregate).not.toBeNull();
    expect(useSimStore.getState().ensembleManifest).not.toBeNull();
    expect(useSimStore.getState().ensembleManifest!.memberCount).toBe(16);
    expect(useSimStore.getState().ensembleAggregate!.cellCount).toBe(engine.grid.size);
  }, 20_000);

  it('cancel mid-run discards partial results — no aggregate renders', async () => {
    useSimStore.getState().enterEnsembleMode();
    useSimStore.getState().setEnsembleMemberCount(16);
    const engine = getEngine();
    const bbox = engine.grid.bbox;
    useSimStore.getState().toggleEnsembleIgnitionAtLngLat((bbox.west + bbox.east) / 2, (bbox.north + bbox.south) / 2);
    useSimStore.getState().setEnsembleHorizonMinutes(60);
    const run = useSimStore.getState().runEnsemble();
    useSimStore.getState().cancelEnsemble();
    await run;
    expect(useSimStore.getState().ensembleAggregate).toBeNull();
    expect(useSimStore.getState().ensembleStatus).not.toBe('complete');
  }, 20_000);

  it('a generation swap while in-mode exits Ensemble mode and clears the scenario', async () => {
    useSimStore.getState().enterEnsembleMode();
    const engine = getEngine();
    const bbox = engine.grid.bbox;
    useSimStore.getState().toggleEnsembleIgnitionAtLngLat((bbox.west + bbox.east) / 2, (bbox.north + bbox.south) / 2);
    expect(useSimStore.getState().ensembleIgnitionCells).toHaveLength(1);
    useSimStore.getState().rerollSeed();
    await waitForGeneration();
    expect(useSimStore.getState().mode).toBe('live');
    expect(useSimStore.getState().ensembleIgnitionCells).toHaveLength(0);
  }, 20_000);
});
