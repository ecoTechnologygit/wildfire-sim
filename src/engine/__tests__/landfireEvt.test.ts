import { describe, expect, it, vi } from 'vitest';
import { applyEvtRaster, fetchLf2024Evt, landfireEvt } from '../data/landfireEvt';
import { SimGrid } from '../grid';
import { FBFM } from '../types';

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

  it('requests native 30 m S16 GeoTIFFs and fails closed before installation on content or network failure', async () => {
    const grid = new SimGrid({ rows: 2, cols: 2, cellSizeM: 30, seed: 1, bbox: { west: -121.00054, south: 39, east: -120.99946, north: 39.00054 } });
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      await expect(fetchLf2024Evt(grid)).rejects.toThrow('instead of GeoTIFF');
      const requestUrl = String(fetchMock.mock.calls[0]![0]);
      expect(requestUrl).toContain('pixelType=S16');
      expect(requestUrl).toContain('interpolation=RSP_NearestNeighbor');
      expect(requestUrl).toContain('size=4,3');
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
