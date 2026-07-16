import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

const controls = vi.hoisted(() => ({ providerBuilds: 0, oldValidTimeMs: Date.now() - 1_000 }));

vi.mock('../data/usgs3dep', () => ({
  usgs3depElevation: (onStatus?: (status: { mode: 'ready'; detail: string }) => void) => {
    controls.providerBuilds++;
    return {
      id: 'elevation-test', source: { name: 'USGS test', mode: 'live' as const, url: 'https://example.test/elevation' },
      fill(grid: { elevation: Float32Array }) { grid.elevation.fill(500); onStatus?.({ mode: 'ready', detail: '100% coverage' }); },
      prepared() { const bytes = new TextEncoder().encode('elevation raw').buffer; return { providerId: 'usgs-3dep-bare-earth', providerVersion: 'test-v1', source: { name: 'USGS test', mode: 'live' as const, url: 'https://example.test/elevation' }, requestedAtMs: controls.oldValidTimeMs, retrievedAtMs: controls.oldValidTimeMs + 1, validTimesMs: [], coverage: { coveredCells: 160000, totalCells: 160000, percent: 100 }, resolution: { x: 30, y: 30, unit: 'm' as const }, nodata: { count: 0, value: null }, configurationIdentity: 'elevation-test', rawArtifacts: [{ role: 'response', contentType: 'application/octet-stream', sourceUrl: 'https://example.test/elevation', bytes }] }; },
    };
  },
}));
vi.mock('../data/landfire', () => ({
  landfireFuel: (onStatus?: (status: { mode: 'live'; detail: string }) => void) => {
    controls.providerBuilds++;
    return {
      id: 'fuel-test', source: { name: 'fuel test', mode: 'live' as const, url: 'https://example.test/fuel' },
      fill(grid: { fuel: Uint8Array }) { grid.fuel.fill(102); onStatus?.({ mode: 'live', detail: '100% coverage' }); },
      prepared() { const bytes = new TextEncoder().encode('fuel raw').buffer; return { providerId: 'landfire-lf2024-fbfm40', providerVersion: 'test-v1', source: { name: 'fuel test', mode: 'live' as const, url: 'https://example.test/fuel' }, requestedAtMs: controls.oldValidTimeMs, retrievedAtMs: controls.oldValidTimeMs + 1, validTimesMs: [], coverage: { coveredCells: 160000, totalCells: 160000, percent: 100 }, resolution: { x: 30, y: 30, unit: 'm' as const }, nodata: { count: 0, value: null }, configurationIdentity: 'fuel-test', rawArtifacts: [{ role: 'response', contentType: 'application/octet-stream', sourceUrl: 'https://example.test/fuel', bytes }] }; },
    };
  },
}));
vi.mock('../data/liveDeadFuelMoisture', () => ({
  liveDeadFuelMoisture: (options?: { onStatus?: (status: unknown) => void }) => {
    controls.providerBuilds++;
    return {
      id: 'moisture-test', source: { name: 'moisture test', mode: 'live' as const, url: 'https://example.test/moisture' },
      fill(grid: { deadFuelMoisture1hPct: Float32Array; deadFuelMoisture10hPct: Float32Array; deadFuelMoisture100hPct: Float32Array }) { grid.deadFuelMoisture1hPct.fill(6); grid.deadFuelMoisture10hPct.fill(7); grid.deadFuelMoisture100hPct.fill(8); options?.onStatus?.({ mode: 'ready', detail: '100% coverage', replay: false, snapshotId: 'test', requestedTimeMs: controls.oldValidTimeMs, gridMetValidDayMs: controls.oldValidTimeMs - 86_400_000, gridMetFreshnessLimitMs: 172_800_000 }); },
      prepared() { const bytes = new TextEncoder().encode('moisture raw').buffer; return { providerId: 'gridmet-nbm-nelson', providerVersion: 'test-v1', source: { name: 'moisture test', mode: 'live' as const, url: 'https://example.test/moisture' }, requestedAtMs: controls.oldValidTimeMs, retrievedAtMs: controls.oldValidTimeMs + 1, validTimesMs: [controls.oldValidTimeMs - 86_400_000, controls.oldValidTimeMs], coverage: { coveredCells: 160000, totalCells: 160000, percent: 100 }, resolution: { x: 30, y: 30, unit: 'simulation-cell' as const }, nodata: { count: 0, value: null }, configurationIdentity: 'moisture-test', rawArtifacts: [{ role: 'response', contentType: 'application/octet-stream', sourceUrl: 'https://example.test/moisture', bytes }] }; },
    };
  },
}));
vi.mock('../data/landfireEvt', () => ({
  landfireEvt: (onStatus?: (status: { mode: 'ready'; detail: string; eligibleCells: number; uncalibratedCells: number }) => void) => {
    controls.providerBuilds++;
    return {
      id: 'evt-test', source: { name: 'EVT test', mode: 'live' as const, url: 'https://example.test/evt' },
      fill(grid: { evt: Int16Array }) { grid.evt.fill(7035); onStatus?.({ mode: 'ready', detail: '100% coverage', eligibleCells: grid.evt.length, uncalibratedCells: 0 }); },
      prepared() { const bytes = new TextEncoder().encode('evt raw').buffer; return { providerId: 'landfire-lf2024-evt', providerVersion: 'test-v1', source: { name: 'EVT test', mode: 'live' as const, url: 'https://example.test/evt' }, requestedAtMs: controls.oldValidTimeMs, retrievedAtMs: controls.oldValidTimeMs + 1, validTimesMs: [], coverage: { coveredCells: 160000, totalCells: 160000, percent: 100 }, resolution: { x: 30, y: 30, unit: 'm' as const }, nodata: { count: 0, value: -9999 }, configurationIdentity: 'evt-test', rawArtifacts: [{ role: 'response', contentType: 'application/octet-stream', sourceUrl: 'https://example.test/evt', bytes }] }; },
    };
  },
}));
vi.mock('../data/landfireCbh', () => ({
  landfireCbh: (onStatus?: (status: { mode: 'ready'; detail: string; coveredBurnableCells: number }) => void) => {
    controls.providerBuilds++;
    return {
      id: 'cbh-test', source: { name: 'LF2022 CBH test', mode: 'live' as const, url: 'https://example.test/cbh' },
      fill(grid: { canopyBaseHeightM: Float32Array }) { grid.canopyBaseHeightM.fill(5); onStatus?.({ mode: 'ready', detail: 'LF2022 CBH complete · MIXED-VINTAGE', coveredBurnableCells: grid.canopyBaseHeightM.length }); },
      prepared() { const metadata = new TextEncoder().encode('{"name":"Landfire_LF2022/LF2022_CBH_CONUS"}').buffer; const geotiff = new TextEncoder().encode('cbh geotiff raw').buffer; return { providerId: 'landfire-lf2022-cbh-conus', providerVersion: 'LF2022_CBH_CONUS', source: { name: 'LF2022 CBH test', mode: 'live' as const, url: 'https://example.test/cbh' }, requestedAtMs: controls.oldValidTimeMs, retrievedAtMs: controls.oldValidTimeMs + 1, validTimesMs: [], coverage: { coveredCells: 120000, totalCells: 120000, percent: 100 }, resolution: { x: 30, y: 30, unit: 'm' as const }, nodata: { count: 0, value: -9999 }, configurationIdentity: 'cbh-test', rawArtifacts: [{ role: 'service-metadata', contentType: 'application/json', sourceUrl: 'https://example.test/cbh?f=pjson', bytes: metadata }, { role: 'cbh-geotiff', contentType: 'image/tiff', sourceUrl: 'https://example.test/cbh/exportImage', bytes: geotiff }] }; },
    };
  },
}));

import { importRunBundle as verifyBundle } from '../data/runBundle';
import { getEngine, useSimStore, waitForGeneration } from '../../state/store';

describe('portable store import lifecycle', () => {
  beforeAll(() => { vi.stubGlobal('indexedDB', new IDBFactory()); });
  afterAll(() => { getEngine().dispose(); vi.unstubAllGlobals(); });

  it('fails closed exactly, imports without network, replays old sources indefinitely, and preserves immutable transitions', async () => {
    await waitForGeneration();
    let state = useSimStore.getState();
    expect(state.engineStatus).toBe('ready');
    const originalEngine = getEngine();
    const originalManifest = state.runManifest;
    expect(originalManifest).not.toBeNull();
    expect(originalManifest!.providers.crown?.providerId).toBe('landfire-lf2022-cbh-conus');
    expect(originalManifest!.inputs).not.toHaveProperty('crown');
    expect(originalManifest!.bundleArtifacts.filter((artifact) => artifact.sourceRelationship.sourceRole === 'crown').map((artifact) => [artifact.role, artifact.path])).toEqual([
      ['raw', 'raw/crown/01-service-metadata.bin'],
      ['raw', 'raw/crown/02-cbh-geotiff.bin'],
    ]);
    expect(originalManifest!.bundleArtifacts.filter((artifact) => artifact.role === 'normalized')).toHaveLength(7);

    state.setDisplayMode('base');
    expect(getEngine()).toBe(originalEngine);
    expect(useSimStore.getState().runManifest).toBe(originalManifest);

    const archive = await state.exportRunBundle();
    expect(archive).not.toBeNull();
    const corrupt = archive!.slice(0, archive!.byteLength - 1);
    let exactError = '';
    try { await verifyBundle(corrupt); } catch (error) { exactError = error instanceof Error ? error.message : String(error); }
    await useSimStore.getState().importRunBundle(corrupt);
    state = useSimStore.getState();
    expect(state.archiveDetail).toBe(exactError);
    expect(getEngine()).toBe(originalEngine);
    expect(state.runManifest).toBe(originalManifest);

    const network = vi.fn(async () => { throw new Error('NETWORK MUST NOT RUN DURING IMPORT'); });
    vi.stubGlobal('fetch', network);
    const buildsBeforeImport = controls.providerBuilds;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2040-01-01T00:00:00Z'));
    await state.importRunBundle(archive!);
    vi.useRealTimers();
    state = useSimStore.getState();
    expect(network).not.toHaveBeenCalled();
    expect(controls.providerBuilds).toBe(buildsBeforeImport);
    expect(getEngine()).not.toBe(originalEngine);
    expect(getEngine().runnable).toBe(true);
    expect(state.inputProfile).toBe('imported-replay');
    expect(state.engineDetail).toContain('REPLAY — NOT CURRENT CONDITIONS');
    expect(state.runManifest?.id).toBe(originalManifest?.id);
    expect(state.runManifest?.providers.moisture.validTimesMs).toContain(controls.oldValidTimeMs);
    expect(state.runManifest?.providers.crown?.providerId).toBe('landfire-lf2022-cbh-conus');
    expect(state.crownData?.mode).toBe('unavailable');

    const importedEngine = getEngine();
    const immutableManifest = state.runManifest;
    state.setSpreadScale(1.25);
    await waitForGeneration();
    expect(getEngine()).not.toBe(importedEngine);
    expect(useSimStore.getState().runManifest?.id).not.toBe(immutableManifest?.id);
  });
});
