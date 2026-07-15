import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';

const geotiff = vi.hoisted(() => ({ image: null as unknown as Record<string, unknown> }));
vi.mock('geotiff', () => ({
  fromArrayBuffer: vi.fn(async () => ({ getImage: async () => geotiff.image })),
}));

import { applyEvtRaster, fetchLf2024Evt, landfireEvt } from '../data/landfireEvt';
import { SimGrid } from '../grid';
import { FBFM } from '../types';

const NATIVE_DEGREES = 30 / 111_320;

const SERVICE_METADATA = {
  pixelType: 'S16',
  noDataValue: -9999,
  noDataValues: [-9999],
  pixelSizeX: 30,
  pixelSizeY: 30,
  serviceDataType: 'esriImageServiceDataTypeThematic',
};

function installEvtFetch(imageResponse = new Response(new ArrayBuffer(8), {
  status: 200, headers: { 'content-type': 'image/tiff' },
}), metadataOverrides: Record<string, unknown> = {}): Mock {
  const fetchMock = vi.fn(async (url: string) => String(url).includes('?f=pjson')
    ? new Response(JSON.stringify({ ...SERVICE_METADATA, ...metadataOverrides }), { status: 200, headers: { 'content-type': 'application/json' } })
    : imageResponse,
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function decodedGrid(): SimGrid {
  return new SimGrid({
    rows: 2, cols: 2, cellSizeM: 30, seed: 1,
    bbox: { west: 0, south: 0, east: 4 * NATIVE_DEGREES, north: 4 * NATIVE_DEGREES },
  });
}

function installDecodedImage(overrides: Record<string, unknown> = {}): void {
  geotiff.image = {
    getBoundingBox: () => [0, 0, 4 * NATIVE_DEGREES, 4 * NATIVE_DEGREES],
    getSampleFormat: () => 2,
    getBitsPerSample: () => 16,
    getGDALNoData: () => null,
    getWidth: () => 4,
    getHeight: () => 4,
    readRasters: async () => [new Int16Array([
      7035, 7018, 7027, 7037,
      7166, 7035, 7018, 7027,
      7037, 7166, 7035, 7018,
      7027, 7037, 7166, 7035,
    ])],
    ...overrides,
  };
}

afterEach(() => {
  geotiff.image = null as unknown as Record<string, unknown>;
  vi.unstubAllGlobals();
});

describe('LF2024 EVT eligibility coverage', () => {
  it('maps signed thematic cells geographically and fails coverage when a burnable target receives nodata', () => {
    const grid = new SimGrid({ rows: 2, cols: 2, cellSizeM: 30, seed: 1, bbox: { west: 0, south: 0, east: 2, north: 2 } });
    grid.fuel.fill(FBFM.GR2);
    const uncovered = applyEvtRaster(grid, {
      data: new Int16Array([2011, -9999, 2033, 2034]), width: 2, height: 2, west: 0, north: 2, dLng: 1, dLat: 1, nodata: -9999,
    });
    expect(uncovered).toBe(1);
    expect([...grid.evt]).toEqual([2011, -9999, 2033, 2034]);
  });

  it('accepts an untagged GeoTIFF when authoritative service metadata declares the mandatory nodata sentinel', async () => {
    installDecodedImage();
    installEvtFetch();
    const raster = await fetchLf2024Evt(decodedGrid());
    expect(raster).toMatchObject({
      data: expect.any(Int16Array), width: 4, height: 4, west: 0, north: 4 * NATIVE_DEGREES, nodata: -9999,
    });
    expect([...raster.data.slice(0, 4)]).toEqual([7035, 7018, 7027, 7037]);
  });

  it.each([
    ['invalid georeferencing', { getBoundingBox: () => [0, 0, 0, 4 * NATIVE_DEGREES] }, /missing valid georeferencing/],
    ['unsigned rather than thematic S16 samples', { getSampleFormat: () => 1 }, /must be thematic S16/],
    ['incorrect S16 precision', { getBitsPerSample: () => 32 }, /must be thematic S16/],
    ['a TIFF nodata tag conflicting with service metadata', { getGDALNoData: () => -32768 }, /nodata conflicts with required -9999/],
  ])('rejects decoded EVT with %s before it can install eligibility', async (_kind, overrides, message) => {
    const readRasters = vi.fn(async () => [new Int16Array(16)]);
    installDecodedImage({ ...overrides, readRasters });
    installEvtFetch();
    await expect(fetchLf2024Evt(decodedGrid())).rejects.toThrow(message);
    expect(readRasters).not.toHaveBeenCalled();
  });

  it('validates service metadata and requests native 30 m S16 GeoTIFFs before installation', async () => {
    const grid = new SimGrid({ rows: 2, cols: 2, cellSizeM: 30, seed: 1, bbox: { west: -121.00054, south: 39, east: -120.99946, north: 39.00054 } });
    const fetchMock = installEvtFetch(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
    try {
      await expect(fetchLf2024Evt(grid)).rejects.toThrow('instead of GeoTIFF');
      const requestUrl = String(fetchMock.mock.calls.find(([url]) => String(url).includes('/exportImage'))![0]);
      expect(requestUrl).toContain('pixelType=S16');
      expect(requestUrl).toContain('interpolation=RSP_NearestNeighbor');
      expect(requestUrl).toContain('size=4,3');
      installEvtFetch(undefined, { noDataValue: -32768 });
      await expect(fetchLf2024Evt(grid)).rejects.toThrow('service metadata nodata must be -9999');
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
      await expect(fetchLf2024Evt(grid)).rejects.toThrow('offline');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('aborts and settles an active request when its engine generation is discarded', async () => {
    let observeAbort!: () => void;
    const aborted = new Promise<void>((resolve) => { observeAbort = resolve; });
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: { signal?: AbortSignal }) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) throw new Error('EVT request did not receive an abort signal');
      signal.addEventListener('abort', () => {
        observeAbort();
        reject(signal.reason ?? new DOMException('EVT request aborted', 'AbortError'));
      }, { once: true });
    })));
    const provider = landfireEvt();
    const grid = new SimGrid({ rows: 2, cols: 2, cellSizeM: 30, seed: 1, bbox: { west: -121.00054, south: 39, east: -120.99946, north: 39.00054 } });
    const work = provider.fill(grid);
    provider.dispose?.();
    try {
      await aborted;
      await expect(work).rejects.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
