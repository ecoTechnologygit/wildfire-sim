import { describe, expect, it } from 'vitest';
import {
  assertDetectionReplayGeneration,
  assertDetectionSnapshotCsvIntegrity,
  buildDetectionSnapshot,
  confirmDetections,
  DetectionSnapshotError,
  FirmsCsvError,
  filterFirmsRows,
  footprintEllipseRing,
  parseDetectionSnapshot,
  parseFirmsCsv,
} from '../data/firmsDetections';
import { canonicalJson, finalizeRunManifest, type RunArtifactIdentity, type RunManifestDraft, type RunProviderProvenance } from '../data/runManifest';
import { sha256 } from '../data/moistureStorage';
import { bboxFromCenter, gridConfigFromBBox, SimGrid } from '../grid';
import { CellState, FBFM } from '../types';

const HEADER = 'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,confidence,version,bright_ti5,frp,daynight';

function csvRow(fields: {
  lat?: string; lng?: string; ti4?: string; scan?: string; track?: string; date?: string; time?: string;
  sat?: string; confidence?: string; version?: string; ti5?: string; frp?: string; daynight?: string;
} = {}): string {
  return [
    fields.lat ?? '39.76', fields.lng ?? '-121.60', fields.ti4 ?? '330.5', fields.scan ?? '0.38', fields.track ?? '0.36',
    fields.date ?? '2026-07-16', fields.time ?? '905', fields.sat ?? 'N', fields.confidence ?? 'n', fields.version ?? '2.0NRT',
    fields.ti5 ?? '295.1', fields.frp ?? '12.4', fields.daynight ?? 'D',
  ].join(',');
}

const ROLES = ['elevation', 'fuel', 'moisture', 'evt', 'weather'] as const;
const NORMALIZED = ['elevation', 'fuel', 'moisture1h', 'moisture10h', 'moisture100h', 'evt', 'weather'] as const;
const CAPTURED_AT = 1_700_000_001_000;
const FIXTURE_GRID = gridConfigFromBBox(bboxFromCenter(39.76, -121.6, 8 * 60), 1, 8);
const CELLS = FIXTURE_GRID.rows * FIXTURE_GRID.cols;
const encoder = new TextEncoder();

/** A minimal, fully-valid live RunManifest fixture (mirrors ensembleManifest.test.ts's pattern). */
async function fixtureRunManifest(seed: number) {
  const bbox = FIXTURE_GRID.bbox;
  const rawBytes: Record<string, ArrayBuffer> = {};
  const providers: Record<string, RunProviderProvenance> = {};
  const bundleArtifacts: RunArtifactIdentity[] = [];
  for (const [index, role] of ROLES.entries()) {
    const providerId = role === 'elevation' ? 'usgs-3dep-bare-earth' : role === 'fuel' ? 'landfire-lf2024-fbfm40' : role === 'moisture' ? 'gridmet-nbm-nelson' : role === 'evt' ? 'landfire-lf2024-evt' : 'manual-environment';
    const path = `raw/${role}/01-source.bin`;
    const bytes = encoder.encode(`${role}-raw-provider-response-${seed}`).buffer as ArrayBuffer;
    const sourceUrl = `https://example.test/${role}`;
    rawBytes[path] = bytes;
    providers[role] = {
      role,
      providerId,
      providerVersion: `${role}-v1`,
      source: { name: `${role} source`, mode: role === 'weather' ? 'manual' : 'live', urls: [sourceUrl] },
      requestedAtMs: CAPTURED_AT - 1_000 + index,
      retrievedAtMs: CAPTURED_AT - 500 + index,
      validTimesMs: role === 'moisture' ? [CAPTURED_AT - 172_800_000, CAPTURED_AT - 1_000] : [],
      coverage: { coveredCells: CELLS, totalCells: CELLS, percent: 100 },
      resolution: { x: 30, y: 30, unit: 'm' },
      nodata: { count: 0, value: null },
      normalization: { decision: 'none', affectedCells: 0, replacementValue: null },
      configurationIdentity: `${role}-request-v1`,
    };
    bundleArtifacts.push({
      role: 'raw', name: 'source', path, sha256: await sha256(bytes), byteLength: bytes.byteLength, contentType: 'application/octet-stream', sourceUrl,
      sourceRelationship: { providerId, sourceRole: role, derivedFromPaths: [] },
    });
  }
  const payloads: Record<typeof NORMALIZED[number], ArrayBuffer> = {
    elevation: new Float32Array(CELLS).fill(500).buffer,
    fuel: new Uint8Array(CELLS).fill(102).buffer,
    moisture1h: new Float32Array(CELLS).fill(6).buffer,
    moisture10h: new Float32Array(CELLS).fill(7).buffer,
    moisture100h: new Float32Array(CELLS).fill(8).buffer,
    evt: new Int16Array(CELLS).fill(-9999).buffer,
    weather: encoder.encode(canonicalJson({ seed, kind: 'manual' })).buffer as ArrayBuffer,
  };
  const sourceRole = { elevation: 'elevation', fuel: 'fuel', moisture1h: 'moisture', moisture10h: 'moisture', moisture100h: 'moisture', evt: 'evt', weather: 'weather' } as const;
  const paths = { elevation: 'normalized/elevation.bin', fuel: 'normalized/fuel.bin', moisture1h: 'normalized/moisture1h.bin', moisture10h: 'normalized/moisture10h.bin', moisture100h: 'normalized/moisture100h.bin', evt: 'normalized/evt.bin', weather: 'normalized/weather.json' } as const;
  const contentTypes = { elevation: 'application/vnd.emberline.float32-array', fuel: 'application/vnd.emberline.uint8-array', moisture1h: 'application/vnd.emberline.float32-array', moisture10h: 'application/vnd.emberline.float32-array', moisture100h: 'application/vnd.emberline.float32-array', evt: 'application/vnd.emberline.int16-array', weather: 'application/vnd.emberline.weather+json' } as const;
  const artifacts = {} as Record<typeof NORMALIZED[number], { sha256: string; byteLength: number }>;
  for (const name of NORMALIZED) {
    const hash = await sha256(payloads[name]);
    const role = sourceRole[name];
    artifacts[name] = { sha256: hash, byteLength: payloads[name].byteLength };
    bundleArtifacts.push({
      role: 'normalized', name, path: paths[name], sha256: hash, byteLength: payloads[name].byteLength, contentType: contentTypes[name], sourceUrl: null,
      sourceRelationship: { providerId: providers[role].providerId, sourceRole: role, derivedFromPaths: [`raw/${role}/01-source.bin`] },
    });
  }
  const draft: RunManifestDraft = {
    schemaVersion: 1,
    generationId: 1,
    createdMs: CAPTURED_AT,
    capturedAtMs: CAPTURED_AT,
    inputProfile: 'live',
    selectedProfileId: null,
    sourcePolicy: 'live-only:verified',
    fallbackDecision: 'none',
    engine: { name: 'emberline', version: '0.1.0', modelVersion: 'rothermel-1972+albini-spotting-research-v1' },
    configuration: {
      seed, rows: FIXTURE_GRID.rows, cols: FIXTURE_GRID.cols, cellSizeM: FIXTURE_GRID.cellSizeM, bbox, crs: 'EPSG:4326',
      environment: { windSpeedMps: 6, windFromDeg: 240, relHumidityPct: 28, airTempC: 31 },
      tuning: { spreadScale: 1, maxSpreadProb: 0.9, minutesPerTick: 1 }, factorOverrides: {}, spottingEnabled: false,
    },
    providers,
    inputs: {
      elevation: { id: providers.elevation.providerId, mode: 'live', validTimesMs: [] },
      fuel: { id: providers.fuel.providerId, mode: 'live', validTimesMs: [] },
      moisture: { id: providers.moisture.providerId, mode: 'live', validTimesMs: [...providers.moisture.validTimesMs] },
      evt: { id: providers.evt.providerId, mode: 'live', validTimesMs: [] },
      weather: { id: providers.weather.providerId, mode: 'manual', validTimesMs: [] },
    },
    weatherTimeline: { currentTimeMs: null, validTimesMs: [] },
    freshnessPolicy: {
      currentAgeExemptOnReplay: true,
      sources: {
        elevation: { providerId: providers.elevation.providerId, basis: 'none', validTimeMs: null, maxAgeMs: null },
        fuel: { providerId: providers.fuel.providerId, basis: 'none', validTimeMs: null, maxAgeMs: null },
        moisture: { providerId: providers.moisture.providerId, basis: 'valid-time', validTimeMs: CAPTURED_AT - 172_800_000, maxAgeMs: 172_800_000 },
        evt: { providerId: providers.evt.providerId, basis: 'none', validTimeMs: null, maxAgeMs: null },
        weather: { providerId: providers.weather.providerId, basis: 'none', validTimeMs: null, maxAgeMs: null },
      },
    },
    artifacts,
    bundleArtifacts,
  };
  return finalizeRunManifest(draft);
}

function fixtureGrid(): SimGrid {
  return new SimGrid(FIXTURE_GRID);
}

describe('T13 parseFirmsCsv', () => {
  it('parses valid rows against the official column schema', () => {
    const text = `${HEADER}\n${csvRow()}\n`;
    const { rows, malformed } = parseFirmsCsv(text);
    expect(malformed).toHaveLength(0);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ lat: 39.76, lng: -121.6, confidence: 'nominal', daynight: 'D', satellite: 'N' });
    expect(rows[0]!.acqMs).toBe(Date.UTC(2026, 6, 16, 9, 5));
  });

  it('rejects a file whose header does not match the official FIRMS schema', () => {
    expect(() => parseFirmsCsv('lat,lon,confidence\n39.76,-121.6,n\n')).toThrow(FirmsCsvError);
  });

  it('tolerates column reordering as long as every official column is present exactly once', () => {
    const reordered = 'longitude,latitude,bright_ti4,scan,track,acq_date,acq_time,satellite,confidence,version,bright_ti5,frp,daynight';
    const row = '-121.60,39.76,330.5,0.38,0.36,2026-07-16,0905,N,n,2.0NRT,295.1,12.4,D';
    const { rows, malformed } = parseFirmsCsv(`${reordered}\n${row}\n`);
    expect(malformed).toHaveLength(0);
    expect(rows[0]).toMatchObject({ lat: 39.76, lng: -121.6 });
  });

  it('a header-only file (zero detections) yields an empty candidate state, not an error', () => {
    const { rows, malformed } = parseFirmsCsv(`${HEADER}\n`);
    expect(rows).toHaveLength(0);
    expect(malformed).toHaveLength(0);
  });

  it('records malformed rows with a per-row reason instead of throwing mid-import', () => {
    const text = [
      HEADER,
      csvRow({ confidence: 'medium' }),
      csvRow({ lat: 'not-a-number' }),
      csvRow({ scan: '-1' }),
      csvRow({ daynight: 'X' }),
      csvRow(), // one valid row keeps the import from being all-malformed
    ].join('\n');
    const { rows, malformed } = parseFirmsCsv(text);
    expect(rows).toHaveLength(1);
    expect(malformed).toHaveLength(4);
    expect(malformed.map((m) => m.reason).join(' ')).toMatch(/confidence/);
    expect(malformed.map((m) => m.reason).join(' ')).toMatch(/latitude/);
    expect(malformed.map((m) => m.reason).join(' ')).toMatch(/scan/);
    expect(malformed.map((m) => m.reason).join(' ')).toMatch(/daynight/);
    // rowIndex is stable and 0-based against data rows (excludes the header).
    expect(malformed[0]!.rowIndex).toBe(0);
    expect(rows[0]!.rowIndex).toBe(4);
  });
});

describe('T13 temporal cutoff filtering', () => {
  it('includes acq == cutoff (inclusive boundary) and excludes acq > cutoff', () => {
    const grid = fixtureGrid();
    const cutoffMs = Date.UTC(2026, 6, 16, 9, 5);
    const { rows } = parseFirmsCsv([
      HEADER,
      csvRow({ time: '905' }), // exactly at cutoff
      csvRow({ time: '906' }), // one minute after cutoff
    ].join('\n'));
    const { candidates, excludedCutoff } = filterFirmsRows(rows, grid, { cutoffMs, includeLowConfidence: true });
    expect(candidates.map((c) => c.rowIndex)).toEqual([0]);
    expect(excludedCutoff).toEqual([1]);
  });
});

describe('T13 confidence filtering', () => {
  it('excludes low confidence by default and includes it when toggled', () => {
    const grid = fixtureGrid();
    const { rows } = parseFirmsCsv([HEADER, csvRow({ confidence: 'l' }), csvRow({ confidence: 'h' })].join('\n'));
    const filters = { cutoffMs: Date.UTC(2100, 0, 1), includeLowConfidence: false };
    const excluded = filterFirmsRows(rows, grid, filters);
    expect(excluded.candidates.map((c) => c.rowIndex)).toEqual([1]);
    expect(excluded.excludedLowConfidence).toEqual([0]);

    const included = filterFirmsRows(rows, grid, { ...filters, includeLowConfidence: true });
    expect(included.candidates.map((c) => c.rowIndex)).toEqual([0, 1]);
    expect(included.excludedLowConfidence).toEqual([]);
  });
});

describe('T13 out-of-bounds detections', () => {
  it('excludes out-of-bounds rows without throwing and surfaces a count', () => {
    const grid = fixtureGrid();
    const { rows } = parseFirmsCsv([HEADER, csvRow({ lat: '89.9', lng: '10' }), csvRow()].join('\n'));
    const result = filterFirmsRows(rows, grid, { cutoffMs: Date.UTC(2100, 0, 1), includeLowConfidence: true });
    expect(result.excludedOob).toEqual([0]);
    expect(result.candidates.map((c) => c.rowIndex)).toEqual([1]);
  });
});

describe('T13 confirmDetections: dedupe, unburnable exclusion, rejection', () => {
  it('produces exactly one ignition when multiple accepted detections map to the same cell', () => {
    const grid = fixtureGrid();
    const center = grid.cellCenterLngLat(grid.idx(grid.rows >> 1, grid.cols >> 1));
    grid.fuel.fill(FBFM.GR2);
    const { rows } = parseFirmsCsv([
      HEADER,
      csvRow({ lat: String(center.lat), lng: String(center.lng) }),
      csvRow({ lat: String(center.lat + 0.000005), lng: String(center.lng + 0.000005) }),
    ].join('\n'));
    const filtered = filterFirmsRows(rows, grid, { cutoffMs: Date.UTC(2100, 0, 1), includeLowConfidence: true });
    expect(filtered.candidates).toHaveLength(2);
    const result = confirmDetections({
      totalRows: rows.length, malformed: [], excludedCutoff: filtered.excludedCutoff, excludedLowConfidence: filtered.excludedLowConfidence,
      excludedOob: filtered.excludedOob, candidates: filtered.candidates, rejectedRowIndexes: new Set(), grid,
    });
    expect(result.acceptedCells).toHaveLength(1);
    expect(result.rowOutcomes.filter((r) => r.outcome === 'accepted')).toHaveLength(2);
  });

  it('excludes unburnable cells at confirm with a surfaced count and markers, never reaching the engine', () => {
    const grid = fixtureGrid(); // default fuel code 0 is unburnable everywhere
    const { rows } = parseFirmsCsv(`${HEADER}\n${csvRow()}\n`);
    const filtered = filterFirmsRows(rows, grid, { cutoffMs: Date.UTC(2100, 0, 1), includeLowConfidence: true });
    const result = confirmDetections({
      totalRows: rows.length, malformed: [], excludedCutoff: [], excludedLowConfidence: [], excludedOob: filtered.excludedOob,
      candidates: filtered.candidates, rejectedRowIndexes: new Set(), grid,
    });
    expect(result.acceptedCells).toEqual([]);
    expect(result.excludedUnburnableCount).toBe(1);
    expect(result.excludedUnburnableMarkers).toHaveLength(1);
    expect(result.rowOutcomes[0]).toMatchObject({ outcome: 'excluded-unburnable' });
  });

  it('every candidate is individually rejectable and rejection is recorded', () => {
    const grid = fixtureGrid();
    grid.fuel.fill(FBFM.GR2);
    const { rows } = parseFirmsCsv(`${HEADER}\n${csvRow()}\n`);
    const filtered = filterFirmsRows(rows, grid, { cutoffMs: Date.UTC(2100, 0, 1), includeLowConfidence: true });
    const result = confirmDetections({
      totalRows: rows.length, malformed: [], excludedCutoff: [], excludedLowConfidence: [], excludedOob: [],
      candidates: filtered.candidates, rejectedRowIndexes: new Set([0]), grid,
    });
    expect(result.acceptedCells).toEqual([]);
    expect(result.rowOutcomes).toEqual([{ rowIndex: 0, outcome: 'rejected' }]);
  });

  it('records every original row exactly once across the full exclusion taxonomy (exact-records audit)', () => {
    const grid = fixtureGrid();
    grid.fuel.fill(FBFM.GR2);
    const result = confirmDetections({
      totalRows: 5,
      malformed: [{ rowIndex: 0, reason: 'bad row' }],
      excludedCutoff: [1],
      excludedLowConfidence: [2],
      excludedOob: [3],
      candidates: [{ rowIndex: 4, lat: 39.76, lng: -121.6, acqMs: 0, confidence: 'high', scanKm: 0.4, trackKm: 0.4, satellite: 'N', frp: 1, daynight: 'D', cell: grid.idx(grid.rows >> 1, grid.cols >> 1) }],
      rejectedRowIndexes: new Set(),
      grid,
    });
    expect(result.rowOutcomes.map((r) => r.outcome)).toEqual(['malformed', 'excluded-cutoff', 'excluded-low-confidence', 'excluded-oob', 'accepted']);
  });
});

describe('T13 footprintEllipseRing', () => {
  it('is a closed ring symmetric around the detection center (display-only, never used for ignition)', () => {
    const ring = footprintEllipseRing(39.76, -121.6, 0.4, 0.36, 8);
    expect(ring).toHaveLength(9);
    expect(ring[0]).toEqual(ring[8]);
    const lngs = ring.map(([lng]) => lng);
    const lats = ring.map(([, lat]) => lat);
    expect(Math.max(...lngs) - (-121.6)).toBeCloseTo(-121.6 - Math.min(...lngs), 5);
    expect(Math.max(...lats) - 39.76).toBeCloseTo(39.76 - Math.min(...lats), 5);
  });
});

describe('T13 DetectionSnapshot: round trip and deterministic replay', () => {
  it('round-trips through canonicalize/parse with identical accepted cells', async () => {
    const runManifest = await fixtureRunManifest(1);
    const snapshot = await buildDetectionSnapshot({
      runManifest,
      csvText: `${HEADER}\n${csvRow()}\n`,
      filters: { cutoffMs: Date.UTC(2100, 0, 1), includeLowConfidence: false },
      rowOutcomes: [{ rowIndex: 0, outcome: 'accepted', cell: 5 }],
      acceptedCells: [5],
      createdMs: 9_000,
    });
    expect(snapshot.id).toMatch(/^ds1-[a-f0-9]{24}$/);
    const reparsed = parseDetectionSnapshot(JSON.parse(canonicalJson(snapshot)));
    expect(reparsed).toEqual(snapshot);
    await expect(assertDetectionSnapshotCsvIntegrity(snapshot)).resolves.toBeUndefined();
  });

  it('rejects a snapshot whose acceptedCells disagree with its own accepted-row cells', () => {
    expect(() => parseDetectionSnapshot({
      schemaVersion: 1, id: 'ds1-000000000000000000000000', createdMs: 0, runManifestId: 'x', runManifestSha256: 'a'.repeat(64),
      csv: { sha256: 'b'.repeat(64), byteLength: 0, text: '' }, filters: { cutoffMs: 0, includeLowConfidence: false },
      rows: [{ rowIndex: 0, outcome: 'accepted', cell: 5 }], acceptedCells: [6],
    })).toThrow(DetectionSnapshotError);
  });

  it('replays the identical ignition cell set against the matching generation, offline, without re-applying operator decisions', async () => {
    const runManifest = await fixtureRunManifest(2);
    const snapshot = await buildDetectionSnapshot({
      runManifest,
      csvText: `${HEADER}\n${csvRow()}\n${csvRow({ confidence: 'l' })}\n`,
      filters: { cutoffMs: Date.UTC(2100, 0, 1), includeLowConfidence: false },
      rowOutcomes: [{ rowIndex: 0, outcome: 'accepted', cell: 12 }, { rowIndex: 1, outcome: 'excluded-low-confidence' }],
      acceptedCells: [12],
    });
    await expect(assertDetectionReplayGeneration(snapshot, runManifest)).resolves.toBeUndefined();
    expect(snapshot.acceptedCells).toEqual([12]);
  });

  it('rejects replay against a mismatched generation with a clear error', async () => {
    const runManifestA = await fixtureRunManifest(3);
    const runManifestB = await fixtureRunManifest(4);
    const snapshot = await buildDetectionSnapshot({
      runManifest: runManifestA,
      csvText: `${HEADER}\n${csvRow()}\n`,
      filters: { cutoffMs: Date.UTC(2100, 0, 1), includeLowConfidence: false },
      rowOutcomes: [{ rowIndex: 0, outcome: 'accepted', cell: 1 }],
      acceptedCells: [1],
    });
    await expect(assertDetectionReplayGeneration(snapshot, runManifestB)).rejects.toThrow(/current generation/);
  });
});

describe('T13 unused import guard', () => {
  it('keeps CellState reachable for the fixture (grid default state is Fuel)', () => {
    expect(fixtureGrid().state[0]).toBe(CellState.Fuel);
  });
});
