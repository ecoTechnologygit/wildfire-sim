import { afterEach, describe, expect, it, vi } from 'vitest';
import { SimGrid } from '../grid';

const geotiff = vi.hoisted(() => ({ image: null as unknown as Record<string, unknown> }));
vi.mock('geotiff', () => ({ fromArrayBuffer: vi.fn(async () => ({ getImage: async () => geotiff.image })) }));

import {
  build3depExportRequest,
  decode3depGeoTiff,
  fetch3depElevation,
  resample3depElevation,
  usgs3depElevation,
  type ElevationDataStatus,
  type ElevationRaster,
} from '../data/usgs3dep';

const CONFIG = {
  rows: 2,
  cols: 2,
  cellSizeM: 30,
  seed: 1,
  bbox: { west: 1, south: 1, east: 3, north: 3 },
};

function raster(overrides: Partial<ElevationRaster> = {}): ElevationRaster {
  return {
    data: new Float32Array([
      0, 1, 2, 3,
      10, 11, 12, 13,
      20, 21, 22, 23,
      30, 31, 32, 33,
    ]),
    width: 4,
    height: 4,
    west: 0,
    south: 0,
    east: 4,
    north: 4,
    dLng: 1,
    dLat: 1,
    nodata: -9999,
    unit: 'meter',
    ...overrides,
  };
}

function installImage(overrides: Record<string, unknown> = {}): void {
  geotiff.image = {
    getWidth: () => 4,
    getHeight: () => 4,
    getSamplesPerPixel: () => 1,
    getBoundingBox: () => [0, 0, 4, 4],
    getFileDirectory: () => ({ SampleFormat: [3] }),
    getGDALMetadata: async () => ({ UNITTYPE: 'meters' }),
    getGDALNoData: () => -9999,
    readRasters: async () => [raster().data],
    ...overrides,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('USGS 3DEP export and decode', () => {
  it('builds one bounded official raw F32 request with a bilinear collar', () => {
    const request = build3depExportRequest(new SimGrid(CONFIG));
    const url = new URL(request.url);
    expect(url.origin + url.pathname).toBe('https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage');
    expect(url.searchParams.get('pixelType')).toBe('F32');
    expect(url.searchParams.get('interpolation')).toBe('RSP_BilinearInterpolation');
    expect(url.searchParams.get('size')).toBe('4,4');
    expect(request.extent).toEqual({ west: 0, south: 0, east: 4, north: 4 });
    const huge = build3depExportRequest({ ...new SimGrid(CONFIG), rows: 9000, cols: 9000 });
    expect(huge.width).toBe(2048);
    expect(huge.height).toBe(2048);
  });

  it('decodes a single numeric north-up band with embedded extent and meter metadata', async () => {
    installImage();
    const decoded = await decode3depGeoTiff(new ArrayBuffer(8));
    expect(decoded).toMatchObject({ width: 4, height: 4, west: 0, south: 0, east: 4, north: 4, dLng: 1, dLat: 1, unit: 'meter' });
    expect(decoded.data[4]).toBe(10);
  });

  it.each([
    [{ getSamplesPerPixel: () => 2 }, 'exactly one band'],
    [{ getBoundingBox: () => [0, 0, 0, 4] }, 'georeferencing'],
    [{ getGDALMetadata: async () => ({ UNITTYPE: 'feet' }) }, 'incompatible elevation unit'],
    [{ readRasters: async () => [new Float32Array(3)] }, 'dimensions'],
  ])('rejects incompatible TIFF metadata %#', async (override, message) => {
    installImage(override);
    await expect(decode3depGeoTiff(new ArrayBuffer(8))).rejects.toThrow(message);
  });

  it.each([
    [503, 'image/tiff', null, 'HTTP 503'],
    [200, 'application/json', { error: { message: 'service refused bbox' } }, 'service refused bbox'],
    [200, 'text/html', null, 'instead of GeoTIFF'],
  ])('reports HTTP/content failures without decoding', async (status, contentType, json, message) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(json ? JSON.stringify(json) : 'bad', {
      status,
      headers: { 'content-type': contentType },
    })));
    await expect(fetch3depElevation(new SimGrid(CONFIG))).rejects.toThrow(message);
  });
});

describe('strict pixel-center bilinear coverage', () => {
  it('uses north-up pixel-center geometry and bilinear interpolation', () => {
    const exact = resample3depElevation(new SimGrid(CONFIG), raster());
    expect([...exact.values]).toEqual([11, 12, 21, 22]);

    const shiftedGrid = new SimGrid({ ...CONFIG, rows: 1, cols: 1, bbox: { west: 1.5, south: 1.5, east: 2.5, north: 2.5 } });
    expect(resample3depElevation(shiftedGrid, raster()).values[0]).toBeCloseTo(16.5);
  });

  it.each([
    ['nodata', raster({ data: new Float32Array([0, 1, 2, 3, 10, -9999, 12, 13, 20, 21, 22, 23, 30, 31, 32, 33]) })],
    ['nonfinite', raster({ data: new Float32Array([0, 1, 2, 3, 10, Number.NaN, 12, 13, 20, 21, 22, 23, 30, 31, 32, 33]) })],
    ['outside', raster({ west: 2, east: 6 })],
  ])('fails all coverage for one %s neighborhood', (_kind, source) => {
    expect(() => resample3depElevation(new SimGrid(CONFIG), source)).toThrow(/coverage invalid for [1-4]\/4 target cells/);
  });

  it('installs only the complete temporary result and publishes full provenance', async () => {
    installImage();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ArrayBuffer(8), { status: 200, headers: { 'content-type': 'image/tiff' } })));
    const grid = new SimGrid(CONFIG);
    const statuses: ElevationDataStatus[] = [];
    await usgs3depElevation((status) => statuses.push(status)).fill(grid);
    expect([...grid.elevation]).toEqual([11, 12, 21, 22]);
    expect(statuses.map((status) => status.mode)).toEqual(['loading', 'ready']);
    const ready = statuses[1];
    expect(ready.detail).toContain('USGS 3DEP Bare Earth DEM Dynamic');
    expect(ready.detail).toContain('4/4 cells (100% coverage)');
    expect(ready.provenance).toMatchObject({
      requestWidth: 4,
      requestHeight: 4,
      outputWidth: 4,
      outputHeight: 4,
      minM: 11,
      maxM: 22,
      validCells: 4,
      totalCells: 4,
    });
  });

  it('does not alter destination elevation when any target cell fails', async () => {
    installImage({ readRasters: async () => [raster({ data: new Float32Array([0, 1, 2, 3, 10, -9999, 12, 13, 20, 21, 22, 23, 30, 31, 32, 33]) }).data] });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ArrayBuffer(8), { status: 200, headers: { 'content-type': 'image/tiff' } })));
    const grid = new SimGrid(CONFIG);
    grid.elevation.fill(777);
    const statuses: string[] = [];
    await expect(usgs3depElevation((status) => statuses.push(status.mode)).fill(grid)).rejects.toThrow('Mandatory USGS 3DEP');
    expect([...grid.elevation]).toEqual([777, 777, 777, 777]);
    expect(statuses).toEqual(['loading', 'error']);
  });
});
