import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';

const geotiff = vi.hoisted(() => ({ image: null as unknown as Record<string, unknown> }));
vi.mock('geotiff', () => ({
  fromArrayBuffer: vi.fn(async () => ({ getImage: async () => geotiff.image })),
}));

import {
  CROWN_MIXED_VINTAGE_PROVENANCE,
} from '../crown';
import {
  LF2022_CBH_IMAGE_SERVER,
  LF2022_CBH_RAW_UNITS,
  applyCbhRaster,
  fetchLf2022Cbh,
  landfireCbh,
} from '../data/landfireCbh';
import { SimGrid } from '../grid';
import { FBFM } from '../types';

const NATIVE_DEGREES = 30 / 111_320;
const SERVICE_METADATA = {
  name: 'Landfire_LF2022/LF2022_CBH_CONUS',
  pixelType: 'S16',
  noDataValue: -9999,
  noDataValues: [-9999],
  pixelSizeX: 30,
  pixelSizeY: 30,
  serviceDataType: 'esriImageServiceDataTypeThematic',
  minValues: [0],
  maxValues: [100],
};

function installCbhFetch(imageResponse = new Response(new ArrayBuffer(8), {
  status: 200,
  headers: { 'content-type': 'image/tiff' },
}), metadataOverrides: Record<string, unknown> = {}): Mock {
  const fetchMock = vi.fn(async (url: string) => String(url).includes('?f=pjson')
    ? new Response(JSON.stringify({ ...SERVICE_METADATA, ...metadataOverrides }), { status: 200, headers: { 'content-type': 'application/json' } })
    : imageResponse);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function decodedGrid(): SimGrid {
  const grid = new SimGrid({
    rows: 2,
    cols: 2,
    cellSizeM: 30,
    seed: 1,
    bbox: { west: 0, south: 0, east: 4 * NATIVE_DEGREES, north: 4 * NATIVE_DEGREES },
  });
  grid.fuel.fill(FBFM.TL3);
  return grid;
}

function installDecodedImage(values = new Int16Array([
  10, 20, 30, 40,
  50, 60, 70, 80,
  90, 100, 10, 20,
  30, 40, 50, 60,
]), overrides: Record<string, unknown> = {}): void {
  geotiff.image = {
    getBoundingBox: () => [0, 0, 4 * NATIVE_DEGREES, 4 * NATIVE_DEGREES],
    getSampleFormat: () => 2,
    getBitsPerSample: () => 16,
    getGDALNoData: () => null,
    getWidth: () => 4,
    getHeight: () => 4,
    readRasters: async () => [values],
    ...overrides,
  };
}

afterEach(() => {
  geotiff.image = null as unknown as Record<string, unknown>;
  vi.unstubAllGlobals();
});

describe('official LF2022 CBH provider', () => {
  it('converts documented integer decimetres to metres by georeferenced nearest-neighbour sampling', () => {
    const grid = new SimGrid({ rows: 2, cols: 2, cellSizeM: 30, seed: 1, bbox: { west: 0, south: 0, east: 2, north: 2 } });
    grid.fuel.fill(FBFM.TL3);
    const uncovered = applyCbhRaster(grid, {
      data: new Int16Array([15, 25, 35, 45]),
      width: 2,
      height: 2,
      west: 0,
      north: 2,
      dLng: 1,
      dLat: 1,
      nodata: -9999,
    });
    expect(uncovered).toBe(0);
    expect([...grid.canopyBaseHeightM]).toEqual([1.5, 2.5, 3.5, 4.5]);
    expect(LF2022_CBH_RAW_UNITS).toBe('metres × 10 (integer decimetres)');
  });

  it('counts nodata, out-of-domain values, and missing geography only for burnable-cell coverage', () => {
    const grid = new SimGrid({ rows: 2, cols: 2, cellSizeM: 30, seed: 1, bbox: { west: 0, south: 0, east: 2, north: 2 } });
    grid.fuel.set([FBFM.TL3, FBFM.NB9, FBFM.TL3, FBFM.TL3]);
    const uncovered = applyCbhRaster(grid, {
      data: new Int16Array([-9999, -9999, 101, 10]),
      width: 2,
      height: 2,
      west: 0,
      north: 2,
      dLng: 1,
      dLat: 1,
      nodata: -9999,
    });
    expect(uncovered).toBe(2);
    expect(Number.isNaN(grid.canopyBaseHeightM[0])).toBe(true);
    expect(Number.isNaN(grid.canopyBaseHeightM[1])).toBe(true);
    expect(Number.isNaN(grid.canopyBaseHeightM[2])).toBe(true);
    expect(grid.canopyBaseHeightM[3]).toBe(1);
  });

  it('requests the official native 30 m S16 nearest-neighbour export and validates metadata/content type', async () => {
    const grid = new SimGrid({ rows: 2, cols: 2, cellSizeM: 30, seed: 1, bbox: { west: -121.00054, south: 39, east: -120.99946, north: 39.00054 } });
    const fetchMock = installCbhFetch(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
    await expect(fetchLf2022Cbh(grid)).rejects.toThrow('instead of GeoTIFF');
    const exportUrl = String(fetchMock.mock.calls.find(([url]) => String(url).includes('/exportImage'))![0]);
    expect(exportUrl.startsWith(`${LF2022_CBH_IMAGE_SERVER}/exportImage`)).toBe(true);
    expect(exportUrl).toContain('pixelType=S16');
    expect(exportUrl).toContain('interpolation=RSP_NearestNeighbor');
    expect(exportUrl).toContain('size=4,3');

    installCbhFetch(undefined, { pixelSizeX: 60 });
    await expect(fetchLf2022Cbh(grid)).rejects.toThrow('must declare 30 m pixels');
    installCbhFetch(undefined, { noDataValue: -32768 });
    await expect(fetchLf2022Cbh(grid)).rejects.toThrow('nodata must be -9999');
    installCbhFetch(undefined, { pixelType: 'U16' });
    await expect(fetchLf2022Cbh(grid)).rejects.toThrow('thematic S16');
    installCbhFetch(undefined, { maxValues: [1_000] });
    await expect(fetchLf2022Cbh(grid)).rejects.toThrow('raw 0–100');
  });

  it.each([
    ['invalid georeferencing', { getBoundingBox: () => [0, 0, 0, 4 * NATIVE_DEGREES] }, /missing valid georeferencing/],
    ['unsigned samples', { getSampleFormat: () => 1 }, /must be thematic S16/],
    ['incorrect precision', { getBitsPerSample: () => 32 }, /must be thematic S16/],
    ['conflicting nodata', { getGDALNoData: () => -32768 }, /nodata conflicts with required -9999/],
  ])('rejects GeoTIFF %s before reading or installing samples', async (_kind, overrides, message) => {
    const readRasters = vi.fn(async () => [new Int16Array(16)]);
    installDecodedImage(undefined, { ...overrides, readRasters });
    installCbhFetch();
    await expect(fetchLf2022Cbh(decodedGrid())).rejects.toThrow(message);
    expect(readRasters).not.toHaveBeenCalled();
  });

  it('rejects a decoded non-Int16 raster, sample-size mismatch, native-resolution mismatch, and raw-domain corruption', async () => {
    installDecodedImage(undefined, { readRasters: async () => [new Uint16Array(16)] });
    installCbhFetch();
    await expect(fetchLf2022Cbh(decodedGrid())).rejects.toThrow('did not decode S16');

    installDecodedImage(new Int16Array(15));
    installCbhFetch();
    await expect(fetchLf2022Cbh(decodedGrid())).rejects.toThrow('sample size');

    installDecodedImage(undefined, { getBoundingBox: () => [0, 0, 8 * NATIVE_DEGREES, 4 * NATIVE_DEGREES] });
    installCbhFetch();
    await expect(fetchLf2022Cbh(decodedGrid())).rejects.toThrow('requires native 30 m pixels');

    const corrupt = new Int16Array(16).fill(10);
    corrupt[7] = 101;
    installDecodedImage(corrupt);
    installCbhFetch();
    await expect(fetchLf2022Cbh(decodedGrid())).rejects.toThrow('out-of-domain raw value 101');
  });

  it('aborts active metadata and raster requests when a private generation is discarded', async () => {
    let observeAbort!: () => void;
    const aborted = new Promise<void>((resolve) => { observeAbort = resolve; });
    let observed = false;
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: { signal?: AbortSignal }) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) throw new Error('CBH request did not receive an abort signal');
      signal.addEventListener('abort', () => {
        if (!observed) {
          observed = true;
          observeAbort();
        }
        reject(signal.reason ?? new DOMException('CBH request aborted', 'AbortError'));
      }, { once: true });
    })));
    const provider = landfireCbh();
    const work = provider.fill(decodedGrid());
    provider.dispose?.();
    await aborted;
    await expect(work).rejects.toThrow();
    expect(provider.prepared?.()).toBeNull();
  });

  it('stages complete coverage atomically and reports mixed-vintage provenance on failure', async () => {
    const grid = decodedGrid();
    grid.canopyBaseHeightM.fill(7.5);
    const values = new Int16Array(16).fill(20);
    values[1] = -9999;
    installDecodedImage(values);
    installCbhFetch();
    const statuses: string[] = [];
    const provider = landfireCbh((status) => statuses.push(`${status.mode}:${status.detail}`));
    await expect(provider.fill(grid)).rejects.toThrow('lacks complete coverage');
    expect([...grid.canopyBaseHeightM]).toEqual([7.5, 7.5, 7.5, 7.5]);
    expect(statuses.at(-1)).toContain(CROWN_MIXED_VINTAGE_PROVENANCE);
    expect(provider.prepared?.()).toBeNull();
  });

  it('commits a complete converted raster and reports the mixed-vintage contract', async () => {
    const grid = decodedGrid();
    installDecodedImage();
    installCbhFetch();
    const statuses: string[] = [];
    const provider = landfireCbh((status) => statuses.push(`${status.mode}:${status.detail}`));
    await provider.fill(grid);
    expect([...grid.canopyBaseHeightM]).toEqual([2, 4, 4, 6]);
    expect(statuses.at(-1)).toContain('ready:LF2022 CBH · 30 m native');
    expect(statuses.at(-1)).toContain(CROWN_MIXED_VINTAGE_PROVENANCE);
    const prepared = provider.prepared?.();
    expect(prepared).toMatchObject({
      providerId: 'landfire-lf2022-cbh-conus',
      providerVersion: 'LF2022_CBH_CONUS',
      coverage: { coveredCells: 4, totalCells: 4, percent: 100 },
      resolution: { x: 30, y: 30, unit: 'm' },
      nodata: { count: 0, value: -9999 },
    });
    expect(prepared?.rawArtifacts.map((artifact) => artifact.role)).toEqual(['service-metadata', 'cbh-geotiff']);
    expect(prepared?.rawArtifacts.every((artifact) => artifact.bytes.byteLength > 0)).toBe(true);
    const firstBytes = prepared!.rawArtifacts[0]!.bytes;
    new Uint8Array(firstBytes)[0] = 0;
    expect(new Uint8Array(provider.prepared!()!.rawArtifacts[0]!.bytes)[0]).not.toBe(0);
  });

  it('transfers capture bytes exactly once and releases them on discard or dispose', async () => {
    const grid = decodedGrid();
    installDecodedImage();
    installCbhFetch();
    const provider = landfireCbh();
    await provider.fill(grid);
    expect(provider.takePrepared?.()).toMatchObject({ providerId: 'landfire-lf2022-cbh-conus' });
    expect(provider.takePrepared?.()).toBeNull();
    expect(provider.prepared?.()).toBeNull();

    installCbhFetch();
    await provider.fill(grid);
    provider.releasePrepared?.();
    expect(provider.prepared?.()).toBeNull();

    installCbhFetch();
    await provider.fill(grid);
    provider.dispose?.();
    expect(provider.prepared?.()).toBeNull();
  });
});
