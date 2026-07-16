import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildWindFieldSeries, type WindFieldMesh, type WindFieldSeries } from '../data/windField';
import { type TerrainWindCaptureInputs } from '../data/windFieldProvider';
import { sha256 } from '../data/moistureStorage';
import type { BBox } from '../types';

const mocks = vi.hoisted(() => ({ failElevation: { value: false } }));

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
      if (mocks.failElevation.value) throw new Error('elevation offline');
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

const CYCLE = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 24 * 3_600_000;

async function captureFor(bbox: BBox, rows: number, cols: number): Promise<TerrainWindCaptureInputs> {
  const lngPad = (bbox.east - bbox.west) * 0.25;
  const latPad = (bbox.north - bbox.south) * 0.25;
  const west = bbox.west - lngPad, east = bbox.east + lngPad, south = bbox.south - latPad, north = bbox.north + latPad;
  const frames = await Promise.all(Array.from({ length: 25 }, async (_, lead) => {
    const rawBytes = new TextEncoder().encode(`store-nbm-frame-${String(lead).padStart(2, '0')}`).buffer as ArrayBuffer;
    return {
      identity: { center: 'US National Weather Service - NCEP' as const, grid: 'NBM-CONUS-2.5km', product: 'NBM' as const, discipline: 0 as const, categories: [2, 2] as const, parameters: ['eastward_wind_10m', 'northward_wind_10m'] as const, cycleTimeMs: CYCLE, leadHours: lead, validTimeMs: CYCLE + lead * 3_600_000, units: 'm s-1' as const, scanOrder: 'west-to-east,north-to-south' as const },
      rows: 8, cols: 8, west, south, east, north,
      eastMps: new Float32Array(64).fill(3), northMps: new Float32Array(64),
      bitmap: new Uint8Array(64).fill(1),
      rawBytes, contentType: 'application/grib2' as const, byteLength: rawBytes.byteLength,
      expectedSha256: await sha256(rawBytes),
    };
  }));
  const laiBytes = new TextEncoder().encode('store-modis-lai-raster').buffer as ArrayBuffer;
  const canopyBytes = new TextEncoder().encode('store-lf2022-canopy-raster').buffer as ArrayBuffer;
  const cells = rows * cols;
  return {
    nbm: { bbox: { ...bbox }, haloCells: 1, cycleTimeMs: CYCLE, frames, sourceGrid: { name: 'NBM-CONUS-2.5km', resolutionM: 2500, rows: 8, cols: 8, west, south, east, north, scanOrder: 'west-to-east,north-to-south' } },
    lai: { metadata: { collection: 'MCD15A2H', version: '061', granuleIds: ['MCD15A2H.A2026185.H09V05'], compositeStartMs: CYCLE - 8 * 86_400_000, compositeEndMs: CYCLE, units: 'scaled integer', scale: 0.1, crs: 'EPSG:4326', width: 1, height: 1, west, south, east, north, nativeResolutionM: 500, earthdataProvider: 'NASA LP DAAC', appEearsTaskId: 'APP-t11-store', geotransform: [west, east - west, 0, north, 0, south - north], sourceCoverage: `${west},${south},${east},${north}` }, rawBytes: laiBytes, scaledValues: [30], qa: [0], sourceCellIds: ['MCD15A2H.A2026185.H09V05:0'], contentType: 'application/x-hdf', expectedSha256: await sha256(laiBytes), declaredByteLength: laiBytes.byteLength },
    canopyHeight: { metadata: { dataset: 'LF2022_CH_CONUS', pixelType: 'S16', nodata: -9999, resolutionM: 30, units: 'metres × 10', crs: 'EPSG:4326', width: 1, height: 1, west, south, east, north, sourceUrl: 'https://landfire.gov/ch', earthdataProduct: 'LF2022_CH_CONUS', geotransform: [west, east - west, 0, north, 0, south - north], sourceCellIds: ['LF2022_CH_CONUS:0'], sourceCoverage: `${west},${south},${east},${north}` }, rawBytes: canopyBytes, rawValues: [200], qa: [0], sourceCellIds: ['LF2022_CH_CONUS:0'], contentType: 'image/tiff', expectedSha256: await sha256(canopyBytes), declaredByteLength: canopyBytes.byteLength },
    lifeformClass: Array.from({ length: cells }, (_, i) => i === 0 ? 'forest' as const : 'grass' as const),
    waterState: new Array<boolean>(cells).fill(false),
  };
}
function meshFor(rows: number, cols: number, cellSizeM: number): WindFieldMesh {
  return { rows, cols, levels: 2, cellSizeM, terrainM: new Float32Array(rows * cols), levelFractions: [0, 1] };
}
function previewFor(rows: number, cols: number, mesh: WindFieldMesh): WindFieldSeries {
  return buildWindFieldSeries(Array.from({ length: 25 }, (_, i) => ({ validTimeMs: CYCLE + i * 3_600_000, rows, cols, eastMps: new Float32Array(rows * cols).fill(3), northMps: new Float32Array(rows * cols) })), mesh);
}

describe('T11 failed replacement retention', () => {
  beforeEach(async () => {
    mocks.failElevation.value = false;
    await waitForGeneration();
    if (useSimStore.getState().engineStatus !== 'ready') {
      useSimStore.getState().retryLive();
      await waitForGeneration();
    }
  });

  it('publishes a validated terrain generation, then restores it when a failed clear (terrainWind:null) replacement dies', { timeout: 60_000 }, async () => {
    const state = useSimStore.getState();
    const { bbox } = state.gridInfo;
    /** Shrink to the minimum 400x48 grid so the production capture path solves quickly. */
    state.setViewBbox({ west: bbox.west, east: bbox.west + (bbox.east - bbox.west) / 10, south: bbox.south, north: bbox.south + (bbox.north - bbox.south) / 120 });
    state.captureViewArea();
    await waitForGeneration();
    const grid = getEngine().grid;
    const mesh = meshFor(grid.rows, grid.cols, grid.cellSizeM);
    const selection = {
      series: previewFor(grid.rows, grid.cols, mesh),
      capture: await captureFor(grid.bbox, grid.rows, grid.cols),
      mesh,
      solveOptions: { budget: { maxCells: grid.rows * grid.cols } },
    };
    useSimStore.getState().setTerrainWindField(selection);
    await waitForGeneration();
    const published = useSimStore.getState();
    expect(published.engineStatus, published.engineDetail).toBe('ready');
    expect(published.windFieldStatus, published.windFieldDetail).toBe('terrain-solved');
    /** End-to-end fix 6: the published manifest binds real capture metadata and consumed source-cell identities. */
    expect(published.runManifest?.windField).toBeDefined();
    expect(published.runManifest?.windField?.sourceMetadata).toMatchObject({ nbm: expect.objectContaining({ cycleTimeMs: CYCLE, haloCells: 1 }) });
    expect(published.runManifest?.windField?.sourceCellIdentities).toEqual(['LF2022_CH_CONUS:0', 'MCD15A2H.A2026185.H09V05:0']);
    expect(published.runManifest?.inputs.windField?.id).toBe('noaa-nbm-direct-10m-wind+wfield-1');
    const terrainEngine = getEngine();

    mocks.failElevation.value = true;
    useSimStore.getState().setTerrainWindField(null);
    await waitForGeneration();
    const after = useSimStore.getState();
    expect(getEngine()).toBe(terrainEngine);
    expect(after.engineStatus).toBe('error');
    expect(after.engineDetail).toContain('prior runnable generation retained');
    expect(after.windFieldDetail).toContain('prior generation retained');
  });

  it('retains the prior generation when a terrain replacement itself fails validation', async () => {
    const priorEngine = getEngine();
    const gridInfo = useSimStore.getState().gridInfo;
    const tinyMesh = meshFor(1, 1, gridInfo.cellSizeM);
    const selection = {
      series: previewFor(1, 1, tinyMesh),
      capture: await captureFor(gridInfo.bbox, 1, 1),
      /** Mesh does not match the simulation grid: the provider must fail closed and the prior generation must survive. */
      mesh: tinyMesh,
    };
    useSimStore.getState().setTerrainWindField(selection);
    await waitForGeneration();
    const after = useSimStore.getState();
    expect(getEngine()).toBe(priorEngine);
    expect(after.engineStatus).toBe('error');
    expect(after.engineDetail).toContain('prior runnable generation retained');
    expect(after.windFieldDetail).toContain('prior terrain/weather generation retained');
  });
});
