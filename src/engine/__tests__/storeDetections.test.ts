import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const TEST_VIEW_BBOX = { west: -121.61, south: 39.75, east: -121.60, north: 39.7501 };

vi.mock('../data/usgs3dep', () => ({ usgs3depElevation: (onStatus?: (status: { mode: 'loading' | 'ready' | 'error'; detail: string }) => void) => ({ id: 'elevation-test', source: { name: 'USGS test', mode: 'live' as const }, fill(grid: { elevation: Float32Array }) { onStatus?.({ mode: 'loading', detail: 'loading elevation' }); grid.elevation.fill(500); onStatus?.({ mode: 'ready', detail: '100% coverage' }); } }) }));
vi.mock('../data/landfire', () => ({ landfireFuel: (onStatus?: (status: { mode: 'loading' | 'live' | 'error'; detail: string }) => void) => ({ id: 'fuel-test', source: { name: 'fuel test', mode: 'live' as const }, fill(grid: { fuel: Uint8Array }) { onStatus?.({ mode: 'loading', detail: 'loading fuel' }); grid.fuel.fill(102); onStatus?.({ mode: 'live', detail: 'fuel complete' }); } }) }));
vi.mock('../data/liveDeadFuelMoisture', () => ({ liveDeadFuelMoisture: (options?: { onStatus?: (status: unknown) => void }) => ({ id: 'moisture-test', source: { name: 'moisture test', mode: 'live' as const }, fill(grid: { deadFuelMoisture1hPct: Float32Array; deadFuelMoisture10hPct: Float32Array; deadFuelMoisture100hPct: Float32Array }) { grid.deadFuelMoisture1hPct.fill(6); grid.deadFuelMoisture10hPct.fill(7); grid.deadFuelMoisture100hPct.fill(8); options?.onStatus?.({ mode: 'ready', detail: '100% coverage', replay: false, snapshotId: 'test', coveragePct: 100 }); } }) }));
vi.mock('../data/landfireEvt', () => ({ landfireEvt: (onStatus?: (status: { mode: 'loading' | 'ready' | 'unavailable'; detail: string; eligibleCells: number; uncalibratedCells: number }) => void) => ({ id: 'evt-test', source: { name: 'EVT test', mode: 'live' as const }, fill(grid: { evt: Int16Array }) { onStatus?.({ mode: 'loading', detail: 'loading EVT', eligibleCells: 0, uncalibratedCells: 0 }); grid.evt.fill(7035); onStatus?.({ mode: 'ready', detail: 'EVT complete', eligibleCells: grid.evt.length, uncalibratedCells: 0 }); } }) }));
vi.mock('../data/landfireCbh', () => ({ landfireCbh: (onStatus?: (status: { mode: 'loading' | 'ready' | 'unavailable'; detail: string; coveredBurnableCells: number }) => void) => ({ id: 'cbh-test', source: { name: 'LF2022 CBH test', mode: 'live' as const }, fill(grid: { canopyBaseHeightM: Float32Array }) { onStatus?.({ mode: 'loading', detail: 'loading CBH', coveredBurnableCells: 0 }); grid.canopyBaseHeightM.fill(5); onStatus?.({ mode: 'ready', detail: 'LF2022 CBH complete', coveredBurnableCells: grid.canopyBaseHeightM.length }); } }) }));

import { getEngine, useSimStore, waitForGeneration } from '../../state/store';
import { FBFM } from '../types';

const HEADER = 'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,confidence,version,bright_ti5,frp,daynight';

function csvRow(lat: number, lng: number, opts: { confidence?: string; time?: string } = {}): string {
  return [lat, lng, 330.5, 0.38, 0.36, '2026-07-16', opts.time ?? '905', 'N', opts.confidence ?? 'n', '2.0NRT', 295.1, 12.4, 'D'].join(',');
}

function encode(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer as ArrayBuffer;
}

beforeAll(async () => {
  await getEngine().ready;
  await waitForGeneration();
  useSimStore.getState().setViewBbox(TEST_VIEW_BBOX);
  useSimStore.getState().captureViewArea();
  await waitForGeneration();
}, 20_000);

beforeEach(() => { useSimStore.getState().cancelReplacement(); });
afterEach(() => { useSimStore.getState().pause(); useSimStore.getState().exitDetectionsMode(); useSimStore.getState().exitEnsembleMode(); });

describe('T13 Detections mode store wiring', () => {
  it('toggles mode from a dedicated action and returns to live untouched on cancel', () => {
    const liveStats = useSimStore.getState().stats;
    const liveManifest = useSimStore.getState().runManifest;
    expect(useSimStore.getState().mode).toBe('live');
    useSimStore.getState().enterDetectionsMode();
    expect(useSimStore.getState().mode).toBe('detections');
    useSimStore.getState().exitDetectionsMode();
    expect(useSimStore.getState().mode).toBe('live');
    expect(useSimStore.getState().stats).toBe(liveStats);
    expect(useSimStore.getState().runManifest).toBe(liveManifest);
  });

  it('entering Detections mode mid-Ensemble-run cleanly aborts and exits Ensemble', async () => {
    useSimStore.getState().enterEnsembleMode();
    useSimStore.getState().setEnsembleMemberCount(16);
    const engine = getEngine();
    const bbox = engine.grid.bbox;
    useSimStore.getState().toggleEnsembleIgnitionAtLngLat((bbox.west + bbox.east) / 2, (bbox.north + bbox.south) / 2);
    useSimStore.getState().setEnsembleHorizonMinutes(60);
    const run = useSimStore.getState().runEnsemble();
    expect(useSimStore.getState().ensembleStatus).toBe('running');

    useSimStore.getState().enterDetectionsMode();
    expect(useSimStore.getState().mode).toBe('detections');
    await run;
    // The aborted run must never overwrite state after Detections mode took over.
    expect(useSimStore.getState().mode).toBe('detections');
    expect(useSimStore.getState().ensembleStatus).toBe('idle');
    expect(useSimStore.getState().ensembleAggregate).toBeNull();
    expect(useSimStore.getState().ensembleIgnitionCells).toHaveLength(0);
  }, 20_000);

  it('entering Ensemble mode mid-Detections cleanly exits Detections and clears its candidate set', async () => {
    useSimStore.getState().enterDetectionsMode();
    const engine = getEngine();
    const center = engine.grid.cellCenterLngLat(engine.grid.idx(engine.grid.rows >> 1, engine.grid.cols >> 1));
    await useSimStore.getState().importDetectionsCsv(encode([HEADER, csvRow(center.lat, center.lng)].join('\n')));
    expect(useSimStore.getState().detectionCandidates).toHaveLength(1);

    useSimStore.getState().enterEnsembleMode();
    expect(useSimStore.getState().mode).toBe('ensemble');
    expect(useSimStore.getState().detectionCandidates).toHaveLength(0);
    expect(useSimStore.getState().detectionStatus).toBe('idle');

    // Detections mode is fully exited (not just superficially navigated away from): re-importing requires re-entering it.
    await useSimStore.getState().importDetectionsCsv(encode([HEADER, csvRow(center.lat, center.lng)].join('\n')));
    expect(useSimStore.getState().detectionError).toContain('Enter Detections mode');
  });

  it('imports a CSV, filters by cutoff/confidence, and exposes candidates with exclusion counts', async () => {
    useSimStore.getState().enterDetectionsMode();
    const engine = getEngine();
    const center = engine.grid.cellCenterLngLat(engine.grid.idx(engine.grid.rows >> 1, engine.grid.cols >> 1));
    const csv = [HEADER, csvRow(center.lat, center.lng), csvRow(center.lat, center.lng, { confidence: 'l' }), 'not,a,valid,row'].join('\n');
    await useSimStore.getState().importDetectionsCsv(encode(csv));
    expect(useSimStore.getState().detectionStatus).toBe('ready');
    expect(useSimStore.getState().detectionMalformedCount).toBe(1);
    // low confidence excluded by default
    expect(useSimStore.getState().detectionCandidates).toHaveLength(1);
    expect(useSimStore.getState().detectionExcludedLowConfidenceCount).toBe(1);

    useSimStore.getState().setDetectionIncludeLowConfidence(true);
    expect(useSimStore.getState().detectionCandidates).toHaveLength(2);
    expect(useSimStore.getState().detectionExcludedLowConfidenceCount).toBe(0);
  });

  it('cutoff is inclusive at the boundary and excludes strictly-later detections', async () => {
    useSimStore.getState().enterDetectionsMode();
    const engine = getEngine();
    const center = engine.grid.cellCenterLngLat(engine.grid.idx(engine.grid.rows >> 1, engine.grid.cols >> 1));
    const csv = [HEADER, csvRow(center.lat, center.lng, { time: '905' }), csvRow(center.lat, center.lng, { time: '906' })].join('\n');
    await useSimStore.getState().importDetectionsCsv(encode(csv));
    useSimStore.getState().setDetectionCutoffMs(Date.UTC(2026, 6, 16, 9, 5));
    expect(useSimStore.getState().detectionCandidates).toHaveLength(1);
    expect(useSimStore.getState().detectionExcludedCutoffCount).toBe(1);
  });

  it('every candidate is individually rejectable, and confirming dedupes accepted detections into one ignition per cell', async () => {
    useSimStore.getState().enterDetectionsMode();
    const engine = getEngine();
    const center = engine.grid.cellCenterLngLat(engine.grid.idx(engine.grid.rows >> 1, engine.grid.cols >> 1));
    const csv = [HEADER, csvRow(center.lat, center.lng), csvRow(center.lat, center.lng)].join('\n');
    await useSimStore.getState().importDetectionsCsv(encode(csv));
    expect(useSimStore.getState().detectionCandidates).toHaveLength(2);
    const rowIndex = useSimStore.getState().detectionCandidates[1]!.rowIndex;
    useSimStore.getState().toggleDetectionCandidate(rowIndex);
    expect(useSimStore.getState().detectionRejectedRows).toEqual([rowIndex]);

    await useSimStore.getState().confirmDetections();
    expect(useSimStore.getState().mode).toBe('live');
    expect(engine.grid.state[engine.grid.idx(engine.grid.rows >> 1, engine.grid.cols >> 1)]).toBe(1); // CellState.Burning
    expect(engine.burningCells).toHaveLength(1);
    expect(useSimStore.getState().detectionConfirmSummary).toContain('Applied 1 ignition');
    expect(useSimStore.getState().detectionSnapshot).not.toBeNull();
    expect(useSimStore.getState().detectionSnapshot!.acceptedCells).toEqual([engine.grid.idx(engine.grid.rows >> 1, engine.grid.cols >> 1)]);
    const acceptedOutcomes = useSimStore.getState().detectionSnapshot!.rows.filter((r) => r.outcome === 'accepted');
    const rejectedOutcomes = useSimStore.getState().detectionSnapshot!.rows.filter((r) => r.outcome === 'rejected');
    expect(acceptedOutcomes).toHaveLength(1);
    expect(rejectedOutcomes).toHaveLength(1);
  });

  it('excludes unburnable cells at confirm, surfaces the count, and never ignites them', async () => {
    useSimStore.getState().enterDetectionsMode();
    const engine = getEngine();
    const cell = engine.grid.idx(engine.grid.rows >> 1, engine.grid.cols >> 1);
    engine.grid.fuel[cell] = 0; // NB/unburnable at this one cell only
    const center = engine.grid.cellCenterLngLat(cell);
    await useSimStore.getState().importDetectionsCsv(encode([HEADER, csvRow(center.lat, center.lng)].join('\n')));
    expect(useSimStore.getState().detectionCandidates).toHaveLength(1);

    await useSimStore.getState().confirmDetections();
    expect(useSimStore.getState().mode).toBe('live');
    expect(useSimStore.getState().detectionConfirmSummary).toContain('excluded 1 unburnable');
    expect(useSimStore.getState().detectionSnapshot!.acceptedCells).toEqual([]);
    expect(engine.burningCells).toHaveLength(0);
    // #3: the count is surfaced in text AND the exact marker position is surfaced to the map layer, not discarded.
    expect(useSimStore.getState().detectionUnburnableMarkers).toEqual([{ lat: center.lat, lng: center.lng }]);
    useSimStore.getState().enterDetectionsMode();
    expect(useSimStore.getState().detectionUnburnableMarkers).toEqual([]);
    engine.grid.fuel[cell] = FBFM.GR2; // restore for later tests in this file
  });

  it('a generation swap while in-mode exits Detections mode and clears the candidate set', async () => {
    useSimStore.getState().enterDetectionsMode();
    const engine = getEngine();
    const center = engine.grid.cellCenterLngLat(engine.grid.idx(engine.grid.rows >> 1, engine.grid.cols >> 1));
    await useSimStore.getState().importDetectionsCsv(encode([HEADER, csvRow(center.lat, center.lng)].join('\n')));
    expect(useSimStore.getState().detectionCandidates).toHaveLength(1);
    useSimStore.getState().rerollSeed();
    await waitForGeneration();
    expect(useSimStore.getState().mode).toBe('live');
    expect(useSimStore.getState().detectionCandidates).toHaveLength(0);
  }, 20_000);

  it('exports a snapshot after confirm and replays it deterministically against the matching generation, offline', async () => {
    useSimStore.getState().enterDetectionsMode();
    const engine = getEngine();
    const cell = engine.grid.idx(2, 2);
    const center = engine.grid.cellCenterLngLat(cell);
    await useSimStore.getState().importDetectionsCsv(encode([HEADER, csvRow(center.lat, center.lng)].join('\n')));
    await useSimStore.getState().confirmDetections();
    const exported = useSimStore.getState().exportDetectionSnapshot();
    expect(exported).not.toBeNull();

    // Simulate offline replay: reset fires, then re-apply the exported snapshot directly.
    useSimStore.getState().resetFires();
    expect(engine.burningCells).toHaveLength(0);
    await useSimStore.getState().importDetectionSnapshot(encode(exported!));
    expect(useSimStore.getState().mode).toBe('live');
    expect(engine.burningCells).toEqual([cell]);
    expect(useSimStore.getState().detectionError).toBeNull();
  });

  it('rejects replay against a mismatched generation with a clear error', async () => {
    useSimStore.getState().enterDetectionsMode();
    const engine = getEngine();
    const center = engine.grid.cellCenterLngLat(engine.grid.idx(3, 3));
    await useSimStore.getState().importDetectionsCsv(encode([HEADER, csvRow(center.lat, center.lng)].join('\n')));
    await useSimStore.getState().confirmDetections();
    const exported = useSimStore.getState().exportDetectionSnapshot()!;

    useSimStore.getState().rerollSeed();
    await waitForGeneration();
    await useSimStore.getState().importDetectionSnapshot(encode(exported));
    expect(useSimStore.getState().detectionError).toMatch(/current generation/);
  }, 20_000);
});
