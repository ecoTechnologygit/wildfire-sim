import { afterEach, describe, expect, it, vi } from 'vitest';
import { SimGrid } from '../grid';

const geotiff = vi.hoisted(() => ({
  image: null as unknown as Record<string, unknown>,
  decodeError: null as Error | null,
}));
vi.mock('geotiff', () => ({
  fromArrayBuffer: vi.fn(async () => {
    if (geotiff.decodeError) throw geotiff.decodeError;
    return { getImage: async () => geotiff.image };
  }),
}));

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

function tiepointDirectory(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    SampleFormat: [3],
    ModelTiepoint: new Float64Array([0, 0, 0, 0, 4, 0]),
    ModelPixelScale: new Float64Array([1, 1, 0]),
    ...overrides,
  };
}

function transformationDirectory(
  values: ArrayLike<number> = [1, 0, 0, 0, 0, -1, 0, 4, 0, 0, 1, 0, 0, 0, 0, 1],
): Record<string, unknown> {
  return {
    SampleFormat: [3],
    ModelTransformation: new Float64Array(values),
  };
}

function fileDirectory(tags: Record<string, unknown>): Record<string, unknown> {
  return {
    hasTag: (name: string) => Object.prototype.hasOwnProperty.call(tags, name),
    getValue: (name: string) => tags[name],
  };
}

function installImage(overrides: Record<string, unknown> = {}): void {
  geotiff.image = {
    getWidth: () => 4,
    getHeight: () => 4,
    getSamplesPerPixel: () => 1,
    getFileDirectory: () => fileDirectory(tiepointDirectory()),
    getGDALMetadata: async () => ({ UNITTYPE: 'meters' }),
    getGDALNoData: () => -9999,
    readRasters: async () => [raster().data],
    ...overrides,
  };
}

async function expectGeometryRejected(directory: Record<string, unknown>, message: RegExp): Promise<void> {
  const readRasters = vi.fn(async () => [raster().data]);
  installImage({ getFileDirectory: () => fileDirectory(directory), readRasters });
  vi.stubGlobal('fetch', vi.fn(async () =>
    new Response(new ArrayBuffer(8), { status: 200, headers: { 'content-type': 'image/tiff' } }),
  ));
  const grid = new SimGrid(CONFIG);
  grid.elevation.fill(777);

  await expect(usgs3depElevation(() => {}).fill(grid)).rejects.toThrow(message);
  expect(readRasters).not.toHaveBeenCalled();
  expect([...grid.elevation]).toEqual([777, 777, 777, 777]);
}

afterEach(() => {
  geotiff.decodeError = null;
  vi.unstubAllGlobals();
});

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

  it('accepts an explicit axis-aligned north-up homogeneous transformation', async () => {
    installImage({ getFileDirectory: () => fileDirectory(transformationDirectory()) });
    await expect(decode3depGeoTiff(new ArrayBuffer(8))).resolves.toMatchObject({
      west: 0,
      south: 0,
      east: 4,
      north: 4,
      dLng: 1,
      dLat: 1,
    });
  });

  it.each([
    [
      'nonzero tiepoint raster offset',
      tiepointDirectory({ ModelTiepoint: new Float64Array([1, 2, 3, 0, 4, 0]) }),
      /raster I\/J\/K offsets must be zero/,
    ],
    [
      'conflicting affine tag sets',
      { ...tiepointDirectory(), ModelTransformation: transformationDirectory().ModelTransformation },
      /conflicting transformation and tiepoint\/pixel-scale definitions/,
    ],
    [
      'missing pixel scale',
      { SampleFormat: [3], ModelTiepoint: new Float64Array([0, 0, 0, 0, 4, 0]) },
      /must both be present/,
    ],
    [
      'missing tiepoint',
      { SampleFormat: [3], ModelPixelScale: new Float64Array([1, 1, 0]) },
      /must both be present/,
    ],
    [
      'malformed tiepoint length',
      tiepointDirectory({ ModelTiepoint: new Float64Array([0, 0, 0, 0, 4]) }),
      /ModelTiepoint must contain exactly 6 values/,
    ],
    [
      'nonfinite tiepoint',
      tiepointDirectory({ ModelTiepoint: new Float64Array([0, 0, 0, Number.NaN, 4, 0]) }),
      /ModelTiepoint must contain only finite numbers/,
    ],
    [
      'nonzero tiepoint model Z',
      tiepointDirectory({ ModelTiepoint: new Float64Array([0, 0, 0, 0, 4, 1]) }),
      /model Z must be zero/,
    ],
    [
      'malformed pixel scale length',
      tiepointDirectory({ ModelPixelScale: new Float64Array([1, 1]) }),
      /ModelPixelScale must contain exactly 3 values/,
    ],
    [
      'nonfinite pixel scale',
      tiepointDirectory({ ModelPixelScale: new Float64Array([1, Number.NaN, 0]) }),
      /ModelPixelScale must contain only finite numbers/,
    ],
    [
      'negative X pixel scale',
      tiepointDirectory({ ModelPixelScale: new Float64Array([-1, 1, 0]) }),
      /X\/Y must be positive and Z must be nonnegative/,
    ],
    [
      'negative Y pixel scale',
      tiepointDirectory({ ModelPixelScale: new Float64Array([1, -1, 0]) }),
      /X\/Y must be positive and Z must be nonnegative/,
    ],
    [
      'negative Z pixel scale',
      tiepointDirectory({ ModelPixelScale: new Float64Array([1, 1, -1]) }),
      /X\/Y must be positive and Z must be nonnegative/,
    ],
    [
      'malformed transformation length',
      transformationDirectory([1, 0, 0, 0, 0, -1, 0, 4, 0, 0, 1, 0, 0, 0, 0]),
      /ModelTransformation must contain exactly 16 values/,
    ],
    [
      'nonfinite transformation',
      transformationDirectory([1, 0, 0, 0, 0, -1, 0, 4, 0, 0, 1, 0, 0, 0, 0, Number.NaN]),
      /ModelTransformation must contain only finite numbers/,
    ],
    [
      'rotated transformation',
      transformationDirectory([1, 0.25, 0, 0, 0, -1, 0, 4, 0, 0, 1, 0, 0, 0, 0, 1]),
      /must not contain rotation or skew/,
    ],
    [
      'skewed transformation',
      transformationDirectory([1, 0, 0, 0, 0.25, -1, 0, 4, 0, 0, 1, 0, 0, 0, 0, 1]),
      /must not contain rotation or skew/,
    ],
    [
      'south-up transformation',
      transformationDirectory([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
      /Y step must be north-up/,
    ],
    [
      'westward transformation',
      transformationDirectory([-1, 0, 0, 4, 0, -1, 0, 4, 0, 0, 1, 0, 0, 0, 0, 1]),
      /X step must be eastward/,
    ],
    [
      'nonidentity transformation Z row',
      transformationDirectory([1, 0, 0, 0, 0, -1, 0, 4, 1, 0, 1, 0, 0, 0, 0, 1]),
      /identity Z and homogeneous terms/,
    ],
    [
      'perspective transformation',
      transformationDirectory([1, 0, 0, 0, 0, -1, 0, 4, 0, 0, 1, 0, 1, 0, 0, 1]),
      /identity Z and homogeneous terms/,
    ],
    [
      'nonhomogeneous transformation',
      transformationDirectory([1, 0, 0, 0, 0, -1, 0, 4, 0, 0, 1, 0, 0, 0, 0, 2]),
      /identity Z and homogeneous terms/,
    ],
    [
      'nonfinite derived extent',
      tiepointDirectory({
        ModelTiepoint: new Float64Array([0, 0, 0, Number.MAX_VALUE, 4, 0]),
        ModelPixelScale: new Float64Array([Number.MAX_VALUE, 1, 0]),
      }),
      /invalid derived pixel-edge extent/,
    ],
  ])('rejects %s from raw tags before raster reads and preserves destination', async (_kind, directory, message) => {
    await expectGeometryRejected(directory, message);
  });

  it('reports an actual GeoTIFF parser rejection', async () => {
    geotiff.decodeError = new Error('invalid byte order marker');
    await expect(decode3depGeoTiff(new ArrayBuffer(8))).rejects.toThrow(
      '3DEP GeoTIFF decode failed: invalid byte order marker',
    );
  });

  it.each([
    [{ getSamplesPerPixel: () => 2 }, 'exactly one band'],
    [{ getWidth: () => 4.5 }, 'invalid width'],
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

  it.each([
    ['network rejection', new TypeError('network disconnected'), 'network disconnected'],
    ['timeout abort', new DOMException('request timed out', 'AbortError'), 'request timed out'],
  ])('reports %s and does not install data', async (_kind, failure, message) => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      throw failure;
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetch3depElevation(new SimGrid(CONFIG))).rejects.toThrow(message);
    expect(fetchMock).toHaveBeenCalledOnce();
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
    const provider = usgs3depElevation((status) => statuses.push(status));
    await provider.fill(grid);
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
    const prepared = provider.prepared?.();
    expect(prepared).toMatchObject({
      providerId: 'usgs-3dep-bare-earth',
      providerVersion: '3dep-dynamic-f32-v1',
      coverage: { coveredCells: 4, totalCells: 4, percent: 100 },
      nodata: { count: 0 },
      rawArtifacts: [{ role: 'geotiff', contentType: 'image/tiff', bytes: expect.any(ArrayBuffer) }],
    });
    expect(prepared?.rawArtifacts[0].bytes.byteLength).toBe(8);
    expect(prepared?.retrievedAtMs).toBeGreaterThanOrEqual(prepared?.requestedAtMs ?? Infinity);
    const firstRawCopy = new Uint8Array(prepared!.rawArtifacts[0].bytes);
    firstRawCopy[0] = 255;
    const secondPrepared = provider.prepared?.();
    expect(new Uint8Array(secondPrepared!.rawArtifacts[0].bytes)[0]).toBe(0);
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
