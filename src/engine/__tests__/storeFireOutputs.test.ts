import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../data/usgs3dep', () => ({ usgs3depElevation: (onStatus?: (status: { mode: 'loading' | 'ready' | 'error'; detail: string }) => void) => ({ id: 'elevation-test', source: { name: 'USGS test', mode: 'live' as const }, fill(grid: { elevation: Float32Array }) { onStatus?.({ mode: 'loading', detail: 'loading elevation' }); grid.elevation.fill(500); onStatus?.({ mode: 'ready', detail: '100% coverage' }); } }) }));
vi.mock('../data/landfire', () => ({ landfireFuel: (onStatus?: (status: { mode: 'loading' | 'live' | 'error'; detail: string }) => void) => ({ id: 'fuel-test', source: { name: 'fuel test', mode: 'live' as const }, fill(grid: { fuel: Uint8Array }) { onStatus?.({ mode: 'loading', detail: 'loading fuel' }); grid.fuel.fill(102); onStatus?.({ mode: 'live', detail: 'fuel complete' }); } }) }));
vi.mock('../data/liveDeadFuelMoisture', () => ({ liveDeadFuelMoisture: (options?: { onStatus?: (status: unknown) => void }) => ({ id: 'moisture-test', source: { name: 'moisture test', mode: 'live' as const }, fill(grid: { deadFuelMoisture1hPct: Float32Array; deadFuelMoisture10hPct: Float32Array; deadFuelMoisture100hPct: Float32Array }) { grid.deadFuelMoisture1hPct.fill(6); grid.deadFuelMoisture10hPct.fill(7); grid.deadFuelMoisture100hPct.fill(8); options?.onStatus?.({ mode: 'ready', detail: '100% coverage', replay: false, snapshotId: 'test', coveragePct: 100 }); } }) }));
vi.mock('../data/landfireEvt', () => ({ landfireEvt: (onStatus?: (status: { mode: 'loading' | 'ready' | 'unavailable'; detail: string; eligibleCells: number; uncalibratedCells: number }) => void) => ({ id: 'evt-test', source: { name: 'EVT test', mode: 'live' as const }, fill(grid: { evt: Int16Array }) { onStatus?.({ mode: 'loading', detail: 'loading EVT', eligibleCells: 0, uncalibratedCells: 0 }); grid.evt.fill(7035); onStatus?.({ mode: 'ready', detail: 'EVT complete', eligibleCells: grid.evt.length, uncalibratedCells: 0 }); } }) }));
vi.mock('../data/landfireCbh', () => ({ landfireCbh: (onStatus?: (status: { mode: 'loading' | 'ready' | 'unavailable'; detail: string; coveredBurnableCells: number }) => void) => ({ id: 'cbh-test', source: { name: 'LF2022 CBH test', mode: 'live' as const }, fill(grid: { canopyBaseHeightM: Float32Array }) { onStatus?.({ mode: 'loading', detail: 'loading CBH', coveredBurnableCells: 0 }); grid.canopyBaseHeightM.fill(5); onStatus?.({ mode: 'ready', detail: 'LF2022 CBH complete', coveredBurnableCells: grid.canopyBaseHeightM.length }); } }) }));

import { getEngine, useSimStore, waitForGeneration } from '../../state/store';

beforeAll(async () => { await getEngine().ready; await waitForGeneration(); }, 20_000);
afterEach(() => { useSimStore.getState().pause(); useSimStore.getState().resetFires(); useSimStore.getState().setDisplayMode('base'); });

describe('T14 FIRE OUTPUTS store wiring', () => {
  it('switches into and out of outputs mode and cycles the quantity sub-selector', () => {
    const state = useSimStore.getState();
    expect(state.displayMode).not.toBe('outputs');
    state.setDisplayMode('outputs');
    expect(useSimStore.getState().displayMode).toBe('outputs');
    expect(useSimStore.getState().fireOutputQuantity).toBe('arrival');
    state.setFireOutputQuantity('intensity');
    expect(useSimStore.getState().fireOutputQuantity).toBe('intensity');
    state.setDisplayMode('base');
    expect(useSimStore.getState().displayMode).toBe('base');
  });

  it('hovers a burned cell to exact values and clears on request', () => {
    const engine = getEngine();
    const center = engine.grid.cellCenterLngLat(engine.grid.idx(10, 10));
    expect(engine.ignite(10, 10)).toBe(true);
    engine.step();

    useSimStore.getState().setDisplayMode('outputs');
    useSimStore.getState().setHoveredFireOutputsAtLngLat(center.lng, center.lat);
    const hovered = useSimStore.getState().hoveredFireOutputCell;
    expect(hovered).not.toBeNull();
    expect(hovered!.row).toBe(10);
    expect(hovered!.col).toBe(10);
    expect(hovered!.values.arrival).toBe(0);
    expect(hovered!.values.ros).toBeGreaterThan(0);

    useSimStore.getState().clearHoveredFireOutputs();
    expect(useSimStore.getState().hoveredFireOutputCell).toBeNull();
  });

  it('reports no hovered cell for an off-grid coordinate', () => {
    useSimStore.getState().setHoveredFireOutputsAtLngLat(0, 0);
    expect(useSimStore.getState().hoveredFireOutputCell).toBeNull();
  });

  it('exports a deterministic GeoJSON FeatureCollection reflecting the current published run', () => {
    const engine = getEngine();
    expect(engine.ignite(5, 5)).toBe(true);
    engine.step();

    const a = useSimStore.getState().exportFireOutputsGeoJSON();
    const b = useSimStore.getState().exportFireOutputsGeoJSON();
    expect(a).not.toBeNull();
    expect(a).toBe(b);
    const parsed = JSON.parse(a!);
    expect(parsed.type).toBe('FeatureCollection');
    expect(parsed.features).toHaveLength(1);
    expect(parsed.features[0].properties).toHaveProperty('arrivalMin');
  });

  it('export reflects resetFires() clearing every ignited cell back to no-data', () => {
    const engine = getEngine();
    engine.ignite(6, 6);
    engine.step();
    expect(JSON.parse(useSimStore.getState().exportFireOutputsGeoJSON()!).features).toHaveLength(1);
    useSimStore.getState().resetFires();
    expect(JSON.parse(useSimStore.getState().exportFireOutputsGeoJSON()!).features).toHaveLength(0);
  });
});
