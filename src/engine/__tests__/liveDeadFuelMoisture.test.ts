import { describe, expect, it, vi } from 'vitest';
import { SimGrid } from '../grid';
import { liveDeadFuelMoisture, type MoistureDataStatus } from '../data/liveDeadFuelMoisture';
import { MemoryMoistureSnapshotStore, type MoistureSnapshotStore } from '../data/moistureStorage';
import { buildNbmRequest } from '../data/openMeteoMoisture';
import type { LayerProvider } from '../data/providers';
import { rothermelSpreadRateMPerMin } from '../rothermel';
import { capturedGridMetNcssFixture, gridMetFixture, nbmFixture } from './moistureFixtures';
const HOUR = 3_600_000; const DAY = 86_400_000; const BBOX = { west: -121.01, east: -121, south: 39, north: 39.01 }; const VALID = Date.UTC(2026, 5, 2, 1);
function simulationGrid(): SimGrid { const grid = new SimGrid({ rows: 2, cols: 2, cellSizeM: 500, bbox: BBOX, seed: 7 }); grid.fuel.fill(102); grid.deadFuelMoisture1hPct.fill(71); grid.deadFuelMoisture10hPct.fill(72); grid.deadFuelMoisture100hPct.fill(73); return grid; }
function sourceBytes(valid = VALID, gridOptions: Parameters<typeof gridMetFixture>[0] = {}) { const request = buildNbmRequest(BBOX, valid); return { grid: gridMetFixture(gridOptions), nbm: nbmFixture(request), request }; }
function sourceFetch(gridBytes: ArrayBuffer, nbmBytes: ArrayBuffer, calls?: string[]): typeof fetch { return async (input) => { const url = String(input); calls?.push(url); return new Response((url.includes('thredds') ? gridBytes : nbmBytes).slice(0), { status: 200 }); }; }
function byteView(values: Float32Array): Uint8Array { return new Uint8Array(values.buffer.slice(values.byteOffset, values.byteOffset + values.byteLength)); }

describe('live dead-fuel moisture complete provider behavior', () => {
  it('fetches, decodes, conditions, samples, persists, atomically installs, reports provenance, and replays byte-identically with zero fetches', async () => {
    const grid = simulationGrid(); const storage = new MemoryMoistureSnapshotStore(); const statuses: MoistureDataStatus[] = []; const calls: string[] = []; const bytes = sourceBytes();
    await liveDeadFuelMoisture({ validHourMs: VALID, now: () => VALID + HOUR, fetch: sourceFetch(bytes.grid, bytes.nbm, calls), storage, onStatus: (status) => statuses.push(status) }).fill(grid);
    expect(calls).toHaveLength(2); expect(statuses.map((status) => status.mode)).toEqual(['loading', 'ready']); const ready = statuses.at(-1)!; expect(ready.nbmValidHourMs).toBe(VALID); expect(ready.gridMetValidDayMs).toBe(Date.UTC(2026, 5, 2)); expect(ready.nbmAgeMs).toBe(HOUR); expect(ready.gridMetAgeMs).toBe(2 * HOUR); expect(ready.coveragePct).toBe(100); expect(ready.livePolicy).toBe('verified'); expect(ready.provenance?.oneHour.kind).toBe('derived'); expect(ready.provenance?.hundredHour.kind).toBe('direct'); expect(ready.snapshotId).toMatch(/^m3-verified-/);
    expect([...grid.deadFuelMoisture1hPct]).not.toEqual([71, 71, 71, 71]); expect([...grid.deadFuelMoisture1hPct]).not.toEqual([...grid.deadFuelMoisture10hPct]); expect([...grid.deadFuelMoisture10hPct]).not.toEqual([...grid.deadFuelMoisture100hPct]);
    const expected = [byteView(grid.deadFuelMoisture1hPct), byteView(grid.deadFuelMoisture10hPct), byteView(grid.deadFuelMoisture100hPct)]; const ros = rothermelSpreadRateMPerMin(102, grid.deadFuelMoisture1hPct[0], grid.deadFuelMoisture10hPct[0], grid.deadFuelMoisture100hPct[0], 0, 0, 1, 0, 0, 1, 0, 1); expect(Number.isFinite(ros)).toBe(true);
    const replayGrid = simulationGrid(); const replayFetch = vi.fn<typeof fetch>(); const replayStatuses: MoistureDataStatus[] = []; await liveDeadFuelMoisture({ replayId: ready.snapshotId!, now: () => VALID + 100 * DAY, fetch: replayFetch, storage, onStatus: (status) => replayStatuses.push(status) }).fill(replayGrid); expect(replayFetch).not.toHaveBeenCalled(); expect(replayStatuses.at(-1)?.detail).toMatch(/REPLAY.*freshness exempt/); expect(byteView(replayGrid.deadFuelMoisture1hPct)).toEqual(expected[0]); expect(byteView(replayGrid.deadFuelMoisture10hPct)).toEqual(expected[1]); expect(byteView(replayGrid.deadFuelMoisture100hPct)).toEqual(expected[2]);
  });
  it('requests enough history to discover and disclose a gridMET newest-day hold or stale edge', async () => {
    const calls: string[] = [];
    const bytes = sourceBytes();
    await liveDeadFuelMoisture({
      validHourMs: VALID,
      now: () => VALID + HOUR,
      fetch: sourceFetch(bytes.grid, bytes.nbm, calls),
      storage: new MemoryMoistureSnapshotStore(),
    }).fill(simulationGrid());
    const url = new URL(calls.find((call) => call.includes('thredds'))!);
    expect(Date.parse(url.searchParams.get('time_start')!)).toBe(VALID - 3 * DAY);
    expect(Date.parse(url.searchParams.get('time_end')!)).toBe(VALID + DAY);
  });
  it('aborts both live source requests when a replaced engine disposes its provider', async () => {
    let aborts = 0;
    let observeBothAborts!: () => void;
    const bothAborted = new Promise<void>((resolve) => { observeBothAborts = resolve; });
    const fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) throw new Error('moisture request did not receive an abort signal');
      signal.addEventListener('abort', () => {
        aborts++;
        if (aborts === 2) observeBothAborts();
        reject(signal.reason ?? new DOMException('moisture request aborted', 'AbortError'));
      }, { once: true });
    }));
    const provider = liveDeadFuelMoisture({ validHourMs: VALID, now: () => VALID + HOUR, fetch, storage: new MemoryMoistureSnapshotStore() });
    const work = provider.fill(simulationGrid());
    provider.dispose?.();
    await bothAborted;
    await expect(work).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('prepares the live provider from the exact captured gridMET NCSS fixed-variable layout', async () => {
    const bbox = { west: -105.07, east: -105.04, south: 39.73, north: 39.76 };
    const valid = Date.UTC(2026, 6, 10);
    const grid = new SimGrid({ rows: 2, cols: 2, cellSizeM: 1_000, bbox, seed: 8 });
    grid.fuel.fill(102);
    const request = buildNbmRequest(bbox, valid);
    const statuses: MoistureDataStatus[] = [];
    await liveDeadFuelMoisture({
      validHourMs: valid,
      now: () => valid + HOUR,
      fetch: sourceFetch(capturedGridMetNcssFixture(), nbmFixture(request)),
      storage: new MemoryMoistureSnapshotStore(),
      onStatus: (status) => statuses.push(status),
    }).fill(grid);
    expect(statuses.at(-1)).toMatchObject({ mode: 'ready', gridMetValidDayMs: valid, burnableValid: 4, coveragePct: 100 });
    expect([...grid.deadFuelMoisture100hPct].every((value) => value > 3 && value < 6)).toBe(true);
  });
  it('rejects structurally valid geometry, request, version, source-time, and source-lattice identity mutations before offline reconstruction', async () => {
    const storage = new MemoryMoistureSnapshotStore(); const source = sourceBytes(); const liveStatuses: MoistureDataStatus[] = []; await liveDeadFuelMoisture({ validHourMs: VALID, now: () => VALID + HOUR, fetch: sourceFetch(source.grid, source.nbm), storage, onStatus: (status) => liveStatuses.push(status) }).fill(simulationGrid()); const id = liveStatuses.at(-1)!.snapshotId!; const base = (await storage.load(id)).manifest;
    const mutations = [
      { ...base, geometry: { ...base.geometry, rows: base.geometry.rows + 1 } },
      { ...base, gridMet: { ...base.gridMet, requestUrl: `${base.gridMet.requestUrl}&mutated=true` } },
      { ...base, nelsonVersion: 'other-reference' },
      { ...base, gridMetValidDayMs: base.gridMetValidDayMs + DAY },
      { ...base, reconstruction: { ...base.reconstruction, nbmReturnedLattice: { ...base.reconstruction.nbmReturnedLattice, bbox: { ...base.reconstruction.nbmReturnedLattice.bbox, east: base.reconstruction.nbmReturnedLattice.bbox.east + 0.001 } } } },
    ];
    for (const mutation of mutations) { storage.state.manifests.set(id, mutation); const replayGrid = simulationGrid(); const replayFetch = vi.fn<typeof fetch>(); await expect(liveDeadFuelMoisture({ replayId: id, fetch: replayFetch, storage }).fill(replayGrid)).rejects.toThrow(/SNAPSHOT UNAVAILABLE/); expect(replayFetch).not.toHaveBeenCalled(); expect([...replayGrid.deadFuelMoisture1hPct]).toEqual([71, 71, 71, 71]); }
  });
  it('selects latest complete UTC hour and accepts NBM/gridMET freshness equality but rejects one millisecond beyond with known metadata', async () => {
    const latestNow = VALID + HOUR + 30 * 60_000; const latestValid = VALID; const latestBytes = sourceBytes(latestValid); const statuses: MoistureDataStatus[] = []; await liveDeadFuelMoisture({ now: () => latestNow, fetch: sourceFetch(latestBytes.grid, latestBytes.nbm), storage: new MemoryMoistureSnapshotStore(), onStatus: (status) => statuses.push(status) }).fill(simulationGrid()); expect(statuses.at(-1)?.requestedTimeMs).toBe(latestValid);
    const nbmEqual = sourceBytes(); await expect(liveDeadFuelMoisture({ validHourMs: VALID, now: () => VALID + 2 * HOUR, fetch: sourceFetch(nbmEqual.grid, nbmEqual.nbm), storage: new MemoryMoistureSnapshotStore() }).fill(simulationGrid())).resolves.toBeUndefined(); const nbmStaleStatuses: MoistureDataStatus[] = []; await expect(liveDeadFuelMoisture({ validHourMs: VALID, now: () => VALID + 2 * HOUR + 1, fetch: sourceFetch(nbmEqual.grid, nbmEqual.nbm), storage: new MemoryMoistureSnapshotStore(), onStatus: (status) => nbmStaleStatuses.push(status) }).fill(simulationGrid())).rejects.toThrow(/stale beyond 2 hours/); expect(nbmStaleStatuses.at(-1)?.nbmValidHourMs).toBe(VALID);
    const edgeValid = Date.UTC(2026, 5, 6); const gridOptions = { overrideText: { 'day.units': 'days since 2026-06-03 00:00:00' } }; const edge = sourceBytes(edgeValid, gridOptions); await expect(liveDeadFuelMoisture({ validHourMs: edgeValid, now: () => edgeValid, fetch: sourceFetch(edge.grid, edge.nbm), storage: new MemoryMoistureSnapshotStore() }).fill(simulationGrid())).resolves.toBeUndefined(); const staleValid = edgeValid + HOUR; const staleEdge = sourceBytes(staleValid, gridOptions); const staleStatuses: MoistureDataStatus[] = []; await expect(liveDeadFuelMoisture({ validHourMs: staleValid, now: () => staleValid, fetch: sourceFetch(staleEdge.grid, staleEdge.nbm), storage: new MemoryMoistureSnapshotStore(), onStatus: (status) => staleStatuses.push(status) }).fill(simulationGrid())).rejects.toThrow(/stale beyond 48 hours/); expect(staleStatuses.at(-1)).toMatchObject({ gridMetValidDayMs: Date.UTC(2026, 5, 4), gridMetAgeMs: 49 * HOUR, coveragePct: 100, burnableValid: 4, burnableTotal: 4 }); expect(staleStatuses.at(-1)?.provenance?.hundredHour.source).toContain('100-hour direct gridMET');
  });
  it('admits gridMET 100-hour moisture through 72 hours only after explicit degraded-live selection and records that decision', async () => {
    const edgeValid = Date.UTC(2026, 5, 6);
    const gridOptions = { overrideText: { 'day.units': 'days since 2026-06-03 00:00:00' } };
    const degradedValid = edgeValid + 4 * HOUR;
    const source = sourceBytes(degradedValid, gridOptions);
    const storage = new MemoryMoistureSnapshotStore();
    const statuses: MoistureDataStatus[] = [];
    await liveDeadFuelMoisture({
      validHourMs: degradedValid,
      now: () => degradedValid,
      livePolicy: 'degraded',
      fetch: sourceFetch(source.grid, source.nbm),
      storage,
      onStatus: (status) => statuses.push(status),
    }).fill(simulationGrid());
    const ready = statuses.at(-1)!;
    expect(ready).toMatchObject({ mode: 'ready', livePolicy: 'degraded', gridMetFreshnessLimitMs: 72 * HOUR, gridMetAgeMs: 52 * HOUR });
    expect(ready.detail).toContain('DEGRADED LIVE');
    expect(ready.detail).toContain('NOT FOR OPERATIONAL DECISIONS');
    const manifest = (await storage.load(ready.snapshotId!)).manifest;
    expect(manifest).toMatchObject({ livePolicy: 'degraded', gridMetFreshnessLimitMs: 72 * HOUR });
    expect(manifest.id).toMatch(/^m3-degraded-/);

    await expect(liveDeadFuelMoisture({
      validHourMs: degradedValid,
      now: () => degradedValid + 2 * HOUR + 1,
      livePolicy: 'degraded',
      fetch: sourceFetch(source.grid, source.nbm),
      storage: new MemoryMoistureSnapshotStore(),
    }).fill(simulationGrid())).rejects.toThrow(/1-hour and 10-hour moisture is stale beyond 2 hours/);

    const tooStaleValid = edgeValid + 25 * HOUR;
    const tooStale = sourceBytes(tooStaleValid, gridOptions);
    const staleStatuses: MoistureDataStatus[] = [];
    await expect(liveDeadFuelMoisture({
      validHourMs: tooStaleValid,
      now: () => tooStaleValid,
      livePolicy: 'degraded',
      fetch: sourceFetch(tooStale.grid, tooStale.nbm),
      storage: new MemoryMoistureSnapshotStore(),
      onStatus: (status) => staleStatuses.push(status),
    }).fill(simulationGrid())).rejects.toThrow(/stale beyond 72 hours/);
    expect(staleStatuses.at(-1)).toMatchObject({ mode: 'error', livePolicy: 'degraded', gridMetAgeMs: 73 * HOUR, gridMetFreshnessLimitMs: 72 * HOUR });
  });
  it('identifies derived NBM/Nelson source validation and direct gridMET burnable holes separately', async () => {
    const source = sourceBytes();
    const invalidNbm = nbmFixture(source.request, { mutate: (members) => { members[0].latitude = 91; } });
    await expect(liveDeadFuelMoisture({
      validHourMs: VALID,
      now: () => VALID + HOUR,
      fetch: sourceFetch(source.grid, invalidNbm),
      storage: new MemoryMoistureSnapshotStore(),
    }).fill(simulationGrid())).rejects.toThrow(/1-hour Open-Meteo NBM\/NFDRS4 Nelson and 10-hour Open-Meteo NBM\/NFDRS4 Nelson source validation failed/);

    const missingGridMet = sourceBytes(VALID, { packed: Array(8).fill(32767) });
    await expect(liveDeadFuelMoisture({
      validHourMs: VALID,
      now: () => VALID + HOUR,
      fetch: sourceFetch(missingGridMet.grid, missingGridMet.nbm),
      storage: new MemoryMoistureSnapshotStore(),
    }).fill(simulationGrid())).rejects.toThrow(/100-hour gridMET missing at burnable cell/);
  });
  it('excludes nonburnable nodata but blocks any burnable hole and reports complete composite coverage only', async () => { const missing = sourceBytes(VALID, { packed: Array(8).fill(32767) }); const nonburnable = simulationGrid(); nonburnable.fuel.fill(91); const statuses: MoistureDataStatus[] = []; await liveDeadFuelMoisture({ validHourMs: VALID, now: () => VALID + HOUR, fetch: sourceFetch(missing.grid, missing.nbm), storage: new MemoryMoistureSnapshotStore(), onStatus: (status) => statuses.push(status) }).fill(nonburnable); expect(statuses.at(-1)?.coveragePct).toBe(100); expect(nonburnable.deadFuelMoisture100hPct.every(Number.isNaN)).toBe(true); const burnable = simulationGrid(); await expect(liveDeadFuelMoisture({ validHourMs: VALID, now: () => VALID + HOUR, fetch: sourceFetch(missing.grid, missing.nbm), storage: new MemoryMoistureSnapshotStore() }).fill(burnable)).rejects.toThrow(/burnable cell/); expect([...burnable.deadFuelMoisture100hPct]).toEqual([73, 73, 73, 73]); });
  it('fails closed for unsupported geography, network, HTTP, grid decode, NBM decode/model, and storage/quota/transaction families', async () => {
    const valid = sourceBytes(); const failures: { name: string; provider: LayerProvider; pattern: RegExp }[] = [
      { name: 'network', provider: liveDeadFuelMoisture({ validHourMs: VALID, now: () => VALID + HOUR, fetch: async () => { throw new Error('offline'); }, storage: new MemoryMoistureSnapshotStore() }), pattern: /offline/ },
      { name: 'http', provider: liveDeadFuelMoisture({ validHourMs: VALID, now: () => VALID + HOUR, fetch: async () => new Response('', { status: 503 }), storage: new MemoryMoistureSnapshotStore() }), pattern: /HTTP 503/ },
      { name: 'grid decode', provider: liveDeadFuelMoisture({ validHourMs: VALID, now: () => VALID + HOUR, fetch: sourceFetch(new Uint8Array([1, 2]).buffer, valid.nbm), storage: new MemoryMoistureSnapshotStore() }), pattern: /CDF-1/ },
      { name: 'NBM decode', provider: liveDeadFuelMoisture({ validHourMs: VALID, now: () => VALID + HOUR, fetch: sourceFetch(valid.grid, new TextEncoder().encode('{}').buffer), storage: new MemoryMoistureSnapshotStore() }), pattern: /returned/ },
      { name: 'storage', provider: liveDeadFuelMoisture({ validHourMs: VALID, now: () => VALID + HOUR, fetch: sourceFetch(valid.grid, valid.nbm), storage: { save: async () => { throw new DOMException('quota', 'QuotaExceededError'); }, load: async () => { throw new Error('unused'); }, list: async () => [], delete: async () => undefined } }), pattern: /quota/ },
    ];
    for (const failure of failures) { const grid = simulationGrid(); await expect(failure.provider.fill(grid), failure.name).rejects.toThrow(failure.pattern); expect([...grid.deadFuelMoisture1hPct]).toEqual([71, 71, 71, 71]); expect([...grid.deadFuelMoisture10hPct]).toEqual([72, 72, 72, 72]); expect([...grid.deadFuelMoisture100hPct]).toEqual([73, 73, 73, 73]); }
    const outside = new SimGrid({ rows: 2, cols: 2, cellSizeM: 30, bbox: { west: -150, east: -149, south: 40, north: 41 }, seed: 1 }); outside.fuel.fill(102); const fetcher = vi.fn<typeof fetch>(); await expect(liveDeadFuelMoisture({ fetch: fetcher }).fill(outside)).rejects.toThrow(/UNSUPPORTED GEOGRAPHY/); expect(fetcher).not.toHaveBeenCalled();
  });
  it('never installs before persistence succeeds and never falls back to a previous snapshot', async () => { const bytes = sourceBytes(); let observed: number[] | undefined; const grid = simulationGrid(); const storage: MoistureSnapshotStore = { save: async () => { observed = [...grid.deadFuelMoisture1hPct]; throw new Error('transaction aborted'); }, load: async () => { throw new Error('must not load'); }, list: async () => [], delete: async () => undefined }; await expect(liveDeadFuelMoisture({ validHourMs: VALID, now: () => VALID + HOUR, fetch: sourceFetch(bytes.grid, bytes.nbm), storage }).fill(grid)).rejects.toThrow(/transaction aborted/); expect(observed).toEqual([71, 71, 71, 71]); expect([...grid.deadFuelMoisture1hPct]).toEqual([71, 71, 71, 71]); });
});
