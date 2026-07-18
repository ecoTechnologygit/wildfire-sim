import { beforeAll, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

vi.mock('../data/usgs3dep', () => ({
  usgs3depElevation: (onStatus?: (status: { mode: 'ready'; detail: string }) => void) => ({
    id: 'elevation-test',
    source: { name: 'test elevation', mode: 'live' as const },
    fill(grid: { elevation: Float32Array }) {
      grid.elevation.fill(500);
      onStatus?.({ mode: 'ready', detail: '100% test coverage' });
    },
  }),
}));
vi.mock('../data/landfire', () => ({
  landfireFuel: () => ({
    id: 'fuel-test',
    source: { name: 'test fuel', mode: 'synthetic' as const },
    fill(grid: { fuel: Uint8Array }) { grid.fuel.fill(102); },
  }),
}));
vi.mock('../data/liveDeadFuelMoisture', () => ({
  liveDeadFuelMoisture: () => ({
    id: 'moisture-test',
    source: { name: 'test moisture', mode: 'synthetic' as const },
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
    source: { name: 'test EVT', mode: 'live' as const },
    fill(grid: { evt: Int16Array }) {
      grid.evt.fill(7035);
      onStatus?.({ mode: 'ready', detail: '100% test coverage', eligibleCells: grid.evt.length, uncalibratedCells: 0 });
    },
  }),
}));
vi.mock('../data/landfireCbh', () => ({
  landfireCbh: (onStatus?: (status: { mode: 'ready'; detail: string; coveredBurnableCells: number }) => void) => ({
    id: 'cbh-test',
    source: { name: 'test CBH', mode: 'live' as const },
    fill(grid: { canopyBaseHeightM: Float32Array }) {
      grid.canopyBaseHeightM.fill(5);
      onStatus?.({ mode: 'ready', detail: '100% test coverage · MIXED-VINTAGE', coveredBurnableCells: grid.canopyBaseHeightM.length });
    },
  }),
}));

import { getEngine, useSimStore, waitForGeneration } from '../../state/store';

beforeAll(async () => {
  Object.defineProperty(globalThis, 'indexedDB', { value: new IDBFactory(), configurable: true });
  await getEngine().ready;
  await waitForGeneration();
});

describe('T15 store: spreadScale provenance origin', () => {
  it('starts as literature — no adopted calibration manifest is shipped in v1', () => {
    expect(useSimStore.getState().spreadScaleOrigin).toEqual({ kind: 'literature' });
    expect(useSimStore.getState().factorOrigins).toEqual({});
  });

  it('flips to manual the moment the operator moves the ROS scale slider, and the value actually changes', async () => {
    const before = useSimStore.getState().spreadScale;
    useSimStore.getState().setSpreadScale(before + 0.3);
    await waitForGeneration();
    const state = useSimStore.getState();
    expect(state.spreadScaleOrigin).toEqual({ kind: 'manual' });
    expect(state.spreadScale).toBeCloseTo(before + 0.3, 6);
  });

  it('stays manual across an unrelated regeneration (origin persists independent of generation lifecycle)', async () => {
    useSimStore.getState().rerollSeed();
    await waitForGeneration();
    expect(useSimStore.getState().spreadScaleOrigin).toEqual({ kind: 'manual' });
  });

  it('setFactorWeight on a non-registered factor id is a no-op and does not flip any origin (production registry is empty — factors: [])', async () => {
    const before = useSimStore.getState().factorOrigins;
    useSimStore.getState().setFactorWeight('wind', 0.2);
    await Promise.resolve();
    expect(useSimStore.getState().factorOrigins).toEqual(before);
    expect(useSimStore.getState().factors).toEqual([]);
  });
});
