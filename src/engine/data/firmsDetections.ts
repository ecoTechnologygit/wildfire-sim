/**
 * NASA FIRMS active-fire CSV import (Detections mode, T13).
 *
 * Keyless, file-import only: the static per-region 24h/48h/7d FIRMS CSV
 * download is keyless but NOT CORS-enabled (verified 2026-07-16), so a
 * browser-only app cannot live-fetch it — file-import is the honest keyless
 * path. No credentials appear anywhere in this module.
 *
 * Pipeline: parseFirmsCsv (schema + per-row validation, never throws mid-file)
 * → filterFirmsRows (temporal cutoff → confidence → in-bounds) → operator
 * accept/reject over the candidate list → confirmDetections (unburnable
 * exclusion, center-cell dedupe) → buildDetectionSnapshot (self-contained,
 * generation-bound replay document).
 *
 * Mapping policy: CENTER CELL only via grid.lngLatToCell; the VIIRS
 * scan×track footprint ellipse (footprintEllipseRing) is DISPLAY-ONLY and
 * never influences which cells ignite.
 */
import { runManifestSha256 } from '../ensemble/manifest';
import { canonicalJson, type RunManifest } from './runManifest';
import { sha256 } from './moistureStorage';
import { CellState, FUEL_BURNABLE } from '../types';

// ── CSV parsing ──────────────────────────────────────────────────────────

/** Official FIRMS VIIRS active-fire column schema (order-independent; extra/missing columns reject the whole file). */
export const FIRMS_CSV_HEADER = [
  'latitude', 'longitude', 'bright_ti4', 'scan', 'track', 'acq_date', 'acq_time',
  'satellite', 'confidence', 'version', 'bright_ti5', 'frp', 'daynight',
] as const;

export type FirmsConfidence = 'low' | 'nominal' | 'high';

export interface FirmsDetectionRow {
  readonly rowIndex: number;
  readonly lat: number;
  readonly lng: number;
  readonly brightTi4: number;
  readonly scanKm: number;
  readonly trackKm: number;
  /** UTC ms derived from acq_date (UTC date) + acq_time (HHMM UTC). */
  readonly acqMs: number;
  readonly satellite: string;
  readonly confidence: FirmsConfidence;
  readonly version: string;
  readonly brightTi5: number;
  readonly frp: number;
  readonly daynight: 'D' | 'N';
}

export interface FirmsMalformedRow {
  readonly rowIndex: number;
  readonly reason: string;
}

export interface FirmsParseResult {
  readonly rows: readonly FirmsDetectionRow[];
  readonly malformed: readonly FirmsMalformedRow[];
}

export class FirmsCsvError extends Error {
  constructor(detail: string) {
    super(`FIRMS CSV INVALID: ${detail}`);
    this.name = 'FirmsCsvError';
  }
}

/** FIRMS static downloads are plain comma-separated with no quoted fields; a minimal quote-aware split still tolerates a stray quoted field safely. */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { inQuotes = !inQuotes; continue; }
    if (ch === ',' && !inQuotes) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function parseConfidence(raw: string): FirmsConfidence | null {
  const v = raw.trim().toLowerCase();
  if (v === 'l' || v === 'low') return 'low';
  if (v === 'n' || v === 'nominal') return 'nominal';
  if (v === 'h' || v === 'high') return 'high';
  return null;
}

/** acq_date is a UTC calendar date (YYYY-MM-DD); acq_time is HHMM UTC (1-4 digits, zero-padded). */
function parseAcqMs(dateStr: string, timeStr: string): number | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!dateMatch) return null;
  const timeDigits = timeStr.trim();
  if (!/^\d{1,4}$/.test(timeDigits)) return null;
  const padded = timeDigits.padStart(4, '0');
  const hour = Number(padded.slice(0, 2));
  const minute = Number(padded.slice(2, 4));
  if (hour > 23 || minute > 59) return null;
  const [, y, mo, d] = dateMatch;
  const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), hour, minute);
  return Number.isFinite(ms) ? ms : null;
}

function parseFiniteNumber(raw: string): number | null {
  if (raw.trim().length === 0) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/**
 * Parse an official FIRMS active-fire CSV. Throws only when the header does
 * not match the documented schema (the file is not FIRMS data at all); every
 * per-row problem is recorded with a reason instead of throwing, and a file
 * with a valid header and zero data rows returns an empty `rows` array.
 */
export function parseFirmsCsv(text: string): FirmsParseResult {
  const lines = text.split(/\r\n|\r|\n/);
  while (lines.length > 0 && lines[lines.length - 1]!.trim().length === 0) lines.pop();
  if (lines.length === 0) throw new FirmsCsvError('file is empty; expected a FIRMS active-fire CSV header row');
  const header = splitCsvLine(lines[0]!).map((h) => h.trim().toLowerCase());
  const expected = new Set<string>(FIRMS_CSV_HEADER);
  const actual = new Set(header);
  const missing = FIRMS_CSV_HEADER.filter((col) => !actual.has(col));
  const unexpected = header.filter((col) => !expected.has(col));
  if (missing.length > 0 || unexpected.length > 0 || header.length !== FIRMS_CSV_HEADER.length) {
    throw new FirmsCsvError(`header must contain exactly the official FIRMS columns (${FIRMS_CSV_HEADER.join(', ')}); missing [${missing.join(', ')}] unexpected [${unexpected.join(', ')}]`);
  }
  const colIndex = new Map(header.map((name, index) => [name, index]));
  const rows: FirmsDetectionRow[] = [];
  const malformed: FirmsMalformedRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const rowIndex = i - 1;
    const raw = lines[i]!;
    if (raw.trim().length === 0) { malformed.push({ rowIndex, reason: 'blank row' }); continue; }
    const fields = splitCsvLine(raw);
    if (fields.length !== FIRMS_CSV_HEADER.length) { malformed.push({ rowIndex, reason: `expected ${FIRMS_CSV_HEADER.length} columns, found ${fields.length}` }); continue; }
    const get = (name: typeof FIRMS_CSV_HEADER[number]) => fields[colIndex.get(name)!]!;
    const lat = parseFiniteNumber(get('latitude'));
    const lng = parseFiniteNumber(get('longitude'));
    const brightTi4 = parseFiniteNumber(get('bright_ti4'));
    const scanKm = parseFiniteNumber(get('scan'));
    const trackKm = parseFiniteNumber(get('track'));
    const acqMs = parseAcqMs(get('acq_date'), get('acq_time'));
    const satellite = get('satellite').trim();
    const confidenceRaw = get('confidence');
    const confidence = parseConfidence(confidenceRaw);
    const version = get('version').trim();
    const brightTi5 = parseFiniteNumber(get('bright_ti5'));
    const frp = parseFiniteNumber(get('frp'));
    const daynightRaw = get('daynight').trim().toUpperCase();
    const daynight = daynightRaw === 'D' || daynightRaw === 'N' ? (daynightRaw as 'D' | 'N') : null;

    if (lat === null || lat < -90 || lat > 90) { malformed.push({ rowIndex, reason: 'latitude is not a valid number in [-90, 90]' }); continue; }
    if (lng === null || lng < -180 || lng > 180) { malformed.push({ rowIndex, reason: 'longitude is not a valid number in [-180, 180]' }); continue; }
    if (brightTi4 === null) { malformed.push({ rowIndex, reason: 'bright_ti4 is not a valid number' }); continue; }
    if (scanKm === null || scanKm <= 0) { malformed.push({ rowIndex, reason: 'scan is not a valid positive number' }); continue; }
    if (trackKm === null || trackKm <= 0) { malformed.push({ rowIndex, reason: 'track is not a valid positive number' }); continue; }
    if (acqMs === null) { malformed.push({ rowIndex, reason: 'acq_date/acq_time is not a valid UTC timestamp' }); continue; }
    if (satellite.length === 0) { malformed.push({ rowIndex, reason: 'satellite is empty' }); continue; }
    if (confidence === null) { malformed.push({ rowIndex, reason: `confidence "${confidenceRaw}" is not one of low/nominal/high` }); continue; }
    if (version.length === 0) { malformed.push({ rowIndex, reason: 'version is empty' }); continue; }
    if (brightTi5 === null) { malformed.push({ rowIndex, reason: 'bright_ti5 is not a valid number' }); continue; }
    if (frp === null) { malformed.push({ rowIndex, reason: 'frp is not a valid number' }); continue; }
    if (daynight === null) { malformed.push({ rowIndex, reason: `daynight "${daynightRaw}" is not D or N` }); continue; }

    rows.push({ rowIndex, lat, lng, brightTi4, scanKm, trackKm, acqMs, satellite, confidence, version, brightTi5, frp, daynight });
  }
  return { rows, malformed };
}

// ── Candidate filtering ──────────────────────────────────────────────────

export interface DetectionCandidate {
  readonly rowIndex: number;
  readonly lat: number;
  readonly lng: number;
  readonly acqMs: number;
  readonly confidence: FirmsConfidence;
  readonly scanKm: number;
  readonly trackKm: number;
  readonly satellite: string;
  readonly frp: number;
  readonly daynight: 'D' | 'N';
  /** Resolved center cell (grid.lngLatToCell), flat row*cols+col index. */
  readonly cell: number;
}

export interface DetectionGrid {
  lngLatToCell(lng: number, lat: number): { row: number; col: number } | null;
  idx(row: number, col: number): number;
}

export interface DetectionFilterResult {
  readonly candidates: readonly DetectionCandidate[];
  readonly excludedCutoff: readonly number[];
  readonly excludedLowConfidence: readonly number[];
  readonly excludedOob: readonly number[];
}

/**
 * Cutoff is INCLUSIVE (acq ≤ cutoff kept, acq > cutoff excluded), UTC ms.
 * A row that would match more than one exclusion resolves by this fixed
 * precedence: cutoff → confidence → bounds.
 */
export function filterFirmsRows(
  rows: readonly FirmsDetectionRow[],
  grid: DetectionGrid,
  filters: { readonly cutoffMs: number; readonly includeLowConfidence: boolean },
): DetectionFilterResult {
  const candidates: DetectionCandidate[] = [];
  const excludedCutoff: number[] = [];
  const excludedLowConfidence: number[] = [];
  const excludedOob: number[] = [];
  for (const row of rows) {
    if (row.acqMs > filters.cutoffMs) { excludedCutoff.push(row.rowIndex); continue; }
    if (row.confidence === 'low' && !filters.includeLowConfidence) { excludedLowConfidence.push(row.rowIndex); continue; }
    const cellRC = grid.lngLatToCell(row.lng, row.lat);
    if (!cellRC) { excludedOob.push(row.rowIndex); continue; }
    candidates.push({
      rowIndex: row.rowIndex, lat: row.lat, lng: row.lng, acqMs: row.acqMs, confidence: row.confidence,
      scanKm: row.scanKm, trackKm: row.trackKm, satellite: row.satellite, frp: row.frp, daynight: row.daynight,
      cell: grid.idx(cellRC.row, cellRC.col),
    });
  }
  return { candidates, excludedCutoff, excludedLowConfidence, excludedOob };
}

// ── Confirm: unburnable exclusion + center-cell dedupe ──────────────────

export type DetectionOutcomeKind =
  | 'accepted'
  | 'rejected'
  | 'excluded-oob'
  | 'excluded-unburnable'
  | 'excluded-low-confidence'
  | 'excluded-cutoff'
  | 'malformed';

export interface DetectionRowOutcome {
  readonly rowIndex: number;
  readonly outcome: DetectionOutcomeKind;
  /** Required for 'malformed'; a short parse-failure reason. */
  readonly reason?: string;
  /** Present for 'accepted' and 'excluded-unburnable' (the resolved center cell). */
  readonly cell?: number;
}

export interface DetectionBurnableGrid {
  readonly state: Uint8Array;
  readonly fuel: Uint8Array;
}

export interface DetectionUnburnableMarker {
  readonly lat: number;
  readonly lng: number;
}

export interface DetectionConfirmResult {
  /** Deduplicated, ascending — exactly the tick-0 ignition cell set. */
  readonly acceptedCells: readonly number[];
  readonly excludedUnburnableCount: number;
  readonly excludedUnburnableMarkers: readonly DetectionUnburnableMarker[];
  /** Every original CSV row exactly once — the exact-records audit trail. */
  readonly rowOutcomes: readonly DetectionRowOutcome[];
}

/**
 * Finalizes operator decisions into the tick-0 ignition cell set. Unburnable
 * cells are excluded here (never relying on engine.ignite's silent false)
 * with a surfaced count and marker positions; the engine never receives
 * ignite calls for them.
 */
export function confirmDetections(options: {
  readonly totalRows: number;
  readonly malformed: readonly FirmsMalformedRow[];
  readonly excludedCutoff: readonly number[];
  readonly excludedLowConfidence: readonly number[];
  readonly excludedOob: readonly number[];
  readonly candidates: readonly DetectionCandidate[];
  readonly rejectedRowIndexes: ReadonlySet<number>;
  readonly grid: DetectionBurnableGrid;
}): DetectionConfirmResult {
  const acceptedCellSet = new Set<number>();
  const unburnableMarkers: DetectionUnburnableMarker[] = [];
  let excludedUnburnableCount = 0;
  const rowOutcomes: DetectionRowOutcome[] = [];
  for (const m of options.malformed) rowOutcomes.push({ rowIndex: m.rowIndex, outcome: 'malformed', reason: m.reason });
  for (const r of options.excludedCutoff) rowOutcomes.push({ rowIndex: r, outcome: 'excluded-cutoff' });
  for (const r of options.excludedLowConfidence) rowOutcomes.push({ rowIndex: r, outcome: 'excluded-low-confidence' });
  for (const r of options.excludedOob) rowOutcomes.push({ rowIndex: r, outcome: 'excluded-oob' });
  for (const c of options.candidates) {
    if (options.rejectedRowIndexes.has(c.rowIndex)) { rowOutcomes.push({ rowIndex: c.rowIndex, outcome: 'rejected' }); continue; }
    const burnable = options.grid.state[c.cell] === CellState.Fuel && FUEL_BURNABLE[options.grid.fuel[c.cell]!] !== 0;
    if (!burnable) {
      excludedUnburnableCount++;
      unburnableMarkers.push({ lat: c.lat, lng: c.lng });
      rowOutcomes.push({ rowIndex: c.rowIndex, outcome: 'excluded-unburnable', cell: c.cell });
      continue;
    }
    acceptedCellSet.add(c.cell);
    rowOutcomes.push({ rowIndex: c.rowIndex, outcome: 'accepted', cell: c.cell });
  }
  rowOutcomes.sort((a, b) => a.rowIndex - b.rowIndex);
  if (rowOutcomes.length !== options.totalRows) {
    throw new Error(`detection outcome accounting mismatch: ${rowOutcomes.length} outcomes for ${options.totalRows} CSV rows`);
  }
  return {
    acceptedCells: [...acceptedCellSet].sort((a, b) => a - b),
    excludedUnburnableCount,
    excludedUnburnableMarkers: unburnableMarkers,
    rowOutcomes,
  };
}

// ── Footprint ellipse (display-only) ─────────────────────────────────────

const M_PER_DEG_LAT = 111_320;

/**
 * VIIRS scan(E-W)×track(N-S) pixel footprint as a closed lng/lat ring,
 * equirectangular approximation. DISPLAY-ONLY: at 30 m cells a 375 m
 * footprint spans >100 cells, so ignition always maps through the center
 * cell alone (filterFirmsRows), never this ellipse.
 */
export function footprintEllipseRing(lat: number, lng: number, scanKm: number, trackKm: number, steps = 48): [number, number][] {
  const semiLngDeg = (scanKm * 500) / (M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180));
  const semiLatDeg = (trackKm * 500) / M_PER_DEG_LAT;
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    ring.push([lng + semiLngDeg * Math.cos(theta), lat + semiLatDeg * Math.sin(theta)]);
  }
  return ring;
}

// ── DetectionSnapshot: self-contained, generation-bound replay document ──

export const DETECTION_SNAPSHOT_SCHEMA_VERSION = 1 as const;

export interface DetectionFilters {
  readonly cutoffMs: number;
  readonly includeLowConfidence: boolean;
}

export interface DetectionSnapshot {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly createdMs: number;
  /** Binds this snapshot to the exact generation it was accepted against. */
  readonly runManifestId: string;
  readonly runManifestSha256: string;
  readonly csv: { readonly sha256: string; readonly byteLength: number; readonly text: string };
  readonly filters: DetectionFilters;
  readonly rows: readonly DetectionRowOutcome[];
  readonly acceptedCells: readonly number[];
}

export type DetectionSnapshotDraft = Omit<DetectionSnapshot, 'id'>;

export class DetectionSnapshotError extends Error {
  constructor(detail: string) {
    super(`DETECTION SNAPSHOT INVALID: ${detail}`);
    this.name = 'DetectionSnapshotError';
  }
}

const OUTCOME_KINDS: readonly DetectionOutcomeKind[] = [
  'accepted', 'rejected', 'excluded-oob', 'excluded-unburnable', 'excluded-low-confidence', 'excluded-cutoff', 'malformed',
];

function plainRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DetectionSnapshotError(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new DetectionSnapshotError(`${label} must be finite`);
  return value;
}

function safeInteger(value: unknown, label: string): number {
  const parsed = finite(value, label);
  if (!Number.isSafeInteger(parsed)) throw new DetectionSnapshotError(`${label} must be a safe integer`);
  return parsed;
}

function nonNegativeInteger(value: unknown, label: string): number {
  const parsed = safeInteger(value, label);
  if (parsed < 0) throw new DetectionSnapshotError(`${label} must not be negative`);
  return parsed;
}

function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new DetectionSnapshotError(`${label} must be a non-empty string`);
  return value;
}

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new DetectionSnapshotError(`${label} must be a boolean`);
  return value;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], label: string): void {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new DetectionSnapshotError(`${label} has unsupported or missing fields`);
  }
}

function parseRowOutcome(value: unknown, index: number): DetectionRowOutcome {
  const source = plainRecord(value, `rows[${index}]`);
  const keys = Object.keys(source);
  if (keys.some((k) => k !== 'rowIndex' && k !== 'outcome' && k !== 'reason' && k !== 'cell')) throw new DetectionSnapshotError(`rows[${index}] has unsupported fields`);
  const rowIndex = nonNegativeInteger(source.rowIndex, `rows[${index}].rowIndex`);
  const outcome = source.outcome;
  if (typeof outcome !== 'string' || !OUTCOME_KINDS.includes(outcome as DetectionOutcomeKind)) throw new DetectionSnapshotError(`rows[${index}].outcome must be one of ${OUTCOME_KINDS.join(', ')}`);
  const reason = source.reason === undefined ? undefined : text(source.reason, `rows[${index}].reason`);
  const cell = source.cell === undefined ? undefined : nonNegativeInteger(source.cell, `rows[${index}].cell`);
  if (outcome === 'malformed' && reason === undefined) throw new DetectionSnapshotError(`rows[${index}] with outcome 'malformed' requires a reason`);
  if ((outcome === 'accepted' || outcome === 'excluded-unburnable') && cell === undefined) throw new DetectionSnapshotError(`rows[${index}] with outcome '${outcome}' requires a cell`);
  return { rowIndex, outcome: outcome as DetectionOutcomeKind, ...(reason !== undefined ? { reason } : {}), ...(cell !== undefined ? { cell } : {}) };
}

function parseDraft(source: Record<string, unknown>): DetectionSnapshotDraft {
  exactKeys(source, ['schemaVersion', 'createdMs', 'runManifestId', 'runManifestSha256', 'csv', 'filters', 'rows', 'acceptedCells'], 'detection snapshot');
  if (source.schemaVersion !== DETECTION_SNAPSHOT_SCHEMA_VERSION) throw new DetectionSnapshotError('schemaVersion must be 1');
  const createdMs = nonNegativeInteger(source.createdMs, 'createdMs');
  const runManifestId = text(source.runManifestId, 'runManifestId');
  const runManifestSha256 = text(source.runManifestSha256, 'runManifestSha256');
  if (!/^[a-f0-9]{64}$/.test(runManifestSha256)) throw new DetectionSnapshotError('runManifestSha256 must be a 64-hex-char SHA-256 digest');
  const csvSource = plainRecord(source.csv, 'csv');
  exactKeys(csvSource, ['sha256', 'byteLength', 'text'], 'csv');
  const csvSha = text(csvSource.sha256, 'csv.sha256');
  if (!/^[a-f0-9]{64}$/.test(csvSha)) throw new DetectionSnapshotError('csv.sha256 must be a 64-hex-char SHA-256 digest');
  const csv = { sha256: csvSha, byteLength: nonNegativeInteger(csvSource.byteLength, 'csv.byteLength'), text: typeof csvSource.text === 'string' ? csvSource.text : (() => { throw new DetectionSnapshotError('csv.text must be a string'); })() };
  const filtersSource = plainRecord(source.filters, 'filters');
  exactKeys(filtersSource, ['cutoffMs', 'includeLowConfidence'], 'filters');
  const filters = { cutoffMs: safeInteger(filtersSource.cutoffMs, 'filters.cutoffMs'), includeLowConfidence: boolean(filtersSource.includeLowConfidence, 'filters.includeLowConfidence') };
  if (!Array.isArray(source.rows)) throw new DetectionSnapshotError('rows must be an array');
  const rows = source.rows.map((row, index) => parseRowOutcome(row, index));
  const rowIndexes = new Set(rows.map((r) => r.rowIndex));
  if (rowIndexes.size !== rows.length) throw new DetectionSnapshotError('rows must have unique rowIndex values');
  if (!Array.isArray(source.acceptedCells)) throw new DetectionSnapshotError('acceptedCells must be an array');
  const acceptedCells = source.acceptedCells.map((v, i) => nonNegativeInteger(v, `acceptedCells[${i}]`));
  for (let i = 1; i < acceptedCells.length; i++) {
    if (acceptedCells[i]! <= acceptedCells[i - 1]!) throw new DetectionSnapshotError('acceptedCells must be sorted ascending and deduped');
  }
  const acceptedFromRows = new Set(rows.filter((r) => r.outcome === 'accepted').map((r) => r.cell!));
  const acceptedSet = new Set(acceptedCells);
  if (acceptedFromRows.size !== acceptedSet.size || [...acceptedFromRows].some((c) => !acceptedSet.has(c))) {
    throw new DetectionSnapshotError('acceptedCells must equal the deduplicated set of accepted rows\' cells');
  }
  return { schemaVersion: 1, createdMs, runManifestId, runManifestSha256, csv, filters, rows, acceptedCells };
}

export function parseDetectionSnapshot(value: unknown): DetectionSnapshot {
  const source = plainRecord(value, 'detection snapshot');
  const id = text(source.id, 'id');
  if (!/^ds1-[a-f0-9]{24}$/.test(id)) throw new DetectionSnapshotError('id is malformed');
  const { id: _omit, ...rest } = source;
  return Object.freeze({ ...parseDraft(rest), id }) as DetectionSnapshot;
}

export function canonicalDetectionSnapshot(snapshot: DetectionSnapshot): string {
  return canonicalJson(parseDetectionSnapshot(snapshot));
}

export async function finalizeDetectionSnapshot(draft: DetectionSnapshotDraft): Promise<DetectionSnapshot> {
  const parsed = parseDraft(plainRecord(draft, 'detection snapshot draft'));
  const digest = await sha256(new TextEncoder().encode(canonicalJson(parsed)).buffer as ArrayBuffer);
  return Object.freeze({ ...parsed, id: `ds1-${digest.slice(0, 24)}` }) as DetectionSnapshot;
}

export async function buildDetectionSnapshot(options: {
  readonly runManifest: RunManifest;
  readonly csvText: string;
  readonly filters: DetectionFilters;
  readonly rowOutcomes: readonly DetectionRowOutcome[];
  readonly acceptedCells: readonly number[];
  readonly createdMs?: number;
}): Promise<DetectionSnapshot> {
  const csvBytes = new TextEncoder().encode(options.csvText);
  const [csvSha, runSha] = await Promise.all([
    sha256(csvBytes.buffer as ArrayBuffer),
    runManifestSha256(options.runManifest),
  ]);
  return finalizeDetectionSnapshot({
    schemaVersion: 1,
    createdMs: options.createdMs ?? Date.now(),
    runManifestId: options.runManifest.id,
    runManifestSha256: runSha,
    csv: { sha256: csvSha, byteLength: csvBytes.byteLength, text: options.csvText },
    filters: options.filters,
    rows: options.rowOutcomes,
    acceptedCells: options.acceptedCells,
  });
}

/** Self-consistency check: the embedded CSV text must match its recorded hash — catches a hand-edited or truncated snapshot before replay. */
export async function assertDetectionSnapshotCsvIntegrity(snapshot: DetectionSnapshot): Promise<void> {
  const bytes = new TextEncoder().encode(snapshot.csv.text);
  const digest = await sha256(bytes.buffer as ArrayBuffer);
  if (digest !== snapshot.csv.sha256 || bytes.byteLength !== snapshot.csv.byteLength) {
    throw new DetectionSnapshotError('embedded CSV text does not match its recorded sha256/byteLength — snapshot is corrupted');
  }
}

/** Rejects replay against a mismatched generation with a clear error, before touching the engine. */
export async function assertDetectionReplayGeneration(snapshot: DetectionSnapshot, currentRunManifest: RunManifest): Promise<void> {
  const currentSha = await runManifestSha256(currentRunManifest);
  if (currentSha !== snapshot.runManifestSha256 || currentRunManifest.id !== snapshot.runManifestId) {
    throw new DetectionSnapshotError(
      `snapshot ${snapshot.id} was captured against run manifest ${snapshot.runManifestId} (${snapshot.runManifestSha256}); ` +
      `the current generation is ${currentRunManifest.id} (${currentSha}) — load the matching generation before replaying`,
    );
  }
}
