import type { BBox } from '../types';

export const MOISTURE_SCHEMA_VERSION = 3;
export const MOISTURE_DB_NAME = 'emberline-moisture-inputs-v3';
export const DEGRADED_GRIDMET_MAX_AGE_MS = 72 * 60 * 60 * 1000;
export type MoistureLivePolicy = 'verified' | 'degraded';
export interface MoistureGeometry {
  readonly rows: number; readonly cols: number; readonly cellSizeM: number; readonly bbox: BBox;
  readonly crs: 'EPSG:4326'; readonly rowOrientation: 'north-to-south'; readonly cellRegistration: 'simulation-cell-center';
  readonly sampling: 'bilinear-four-source-centers/all-corners/no-extrapolation';
}
export interface SourceLatticeIdentity { readonly rows: number; readonly cols: number; readonly bbox: BBox; readonly rowOrientation: 'south-to-north'; readonly regular: true }
export interface PayloadIdentity { readonly requestUrl: string; readonly sha256: string; readonly byteLength: number }
export interface MoistureManifest {
  readonly schemaVersion: 3; readonly id: string; readonly requestedTimeMs: number; readonly nbmValidHourMs: number; readonly gridMetValidDayMs: number;
  readonly livePolicy: MoistureLivePolicy; readonly gridMetFreshnessLimitMs: number;
  readonly gridMet: PayloadIdentity; readonly openMeteo: PayloadIdentity; readonly nelsonVersion: string; readonly geometry: MoistureGeometry; readonly createdMs: number;
  readonly reconstruction: {
    readonly gridMetVariable: 'dead_fuel_moisture_100hr'; readonly gridMetFormat: 'CDF-1'; readonly gridMetScaleFactor: 0.1; readonly gridMetFillValue: 32767;
    readonly gridMetCellDegrees: number; readonly collarCells: 1; readonly gridMetCadenceMs: number; readonly gridMetMaximumHoldMs: number;
    readonly gridMetTemporal: 'exact-or-linear-utc-bracket-newest-hold'; readonly nbmModel: 'ncep_nbm_conus';
    readonly nbmVariables: readonly ['temperature_2m', 'relative_humidity_2m', 'precipitation', 'shortwave_radiation']; readonly nbmTimelineHours: 73;
    readonly conditioningLookbackHours: 72; readonly conditioningStepMs: 3600000; readonly initialization: 'first-hour-nfdrs4-equilibrium';
    readonly nbmRequestedLattice: SourceLatticeIdentity; readonly nbmReturnedLattice: SourceLatticeIdentity; readonly gridMetDecodedLattice: SourceLatticeIdentity;
  };
}
export interface SnapshotBytes { readonly manifest: MoistureManifest; readonly gridMetBytes: ArrayBuffer; readonly openMeteoBytes: ArrayBuffer }
export class SnapshotUnavailableError extends Error { constructor(detail: string) { super(`SNAPSHOT UNAVAILABLE: ${detail}`); this.name = 'SnapshotUnavailableError'; } }

type JsonObject = Record<string, unknown>;
function record(value: unknown, label: string): JsonObject { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SnapshotUnavailableError(`${label} is malformed`); return value as JsonObject; }
function finite(value: unknown, label: string): number { if (typeof value !== 'number' || !Number.isFinite(value)) throw new SnapshotUnavailableError(`${label} is malformed`); return value; }
function exact(value: unknown, expected: unknown, label: string): void { if (value !== expected) throw new SnapshotUnavailableError(`${label} is incompatible`); }
function bbox(value: unknown, label: string): BBox { const item = record(value, label); const west = finite(item.west, `${label}.west`); const east = finite(item.east, `${label}.east`); const south = finite(item.south, `${label}.south`); const north = finite(item.north, `${label}.north`); if (west >= east || south >= north || west < -180 || east > 180 || south < -90 || north > 90) throw new SnapshotUnavailableError(`${label} bounds are invalid`); return { west, east, south, north }; }
function lattice(value: unknown, label: string): SourceLatticeIdentity { const item = record(value, label); const rows = finite(item.rows, `${label}.rows`); const cols = finite(item.cols, `${label}.cols`); if (!Number.isSafeInteger(rows) || rows < 2 || !Number.isSafeInteger(cols) || cols < 2) throw new SnapshotUnavailableError(`${label} dimensions are invalid`); exact(item.rowOrientation, 'south-to-north', `${label}.rowOrientation`); exact(item.regular, true, `${label}.regular`); return { rows, cols, bbox: bbox(item.bbox, `${label}.bbox`), rowOrientation: 'south-to-north', regular: true }; }
function payload(value: unknown, label: string): PayloadIdentity { const item = record(value, label); if (typeof item.requestUrl !== 'string' || !/^https:\/\//.test(item.requestUrl)) throw new SnapshotUnavailableError(`${label}.requestUrl is malformed`); if (typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)) throw new SnapshotUnavailableError(`${label}.sha256 is malformed`); const byteLength = finite(item.byteLength, `${label}.byteLength`); if (!Number.isSafeInteger(byteLength) || byteLength <= 0) throw new SnapshotUnavailableError(`${label}.byteLength is malformed`); return { requestUrl: item.requestUrl, sha256: item.sha256, byteLength }; }
export function canonicalMoistureSnapshotId(requestedTimeMs: number, gridMetSha256: string, openMeteoSha256: string, livePolicy: MoistureLivePolicy): string {
  if (!Number.isSafeInteger(requestedTimeMs) || requestedTimeMs % 3_600_000 !== 0 || !/^[a-f0-9]{64}$/.test(gridMetSha256) || !/^[a-f0-9]{64}$/.test(openMeteoSha256) || !['verified', 'degraded'].includes(livePolicy)) throw new SnapshotUnavailableError('canonical snapshot identity inputs are malformed');
  return `m3-${livePolicy}-${new Date(requestedTimeMs).toISOString()}-${gridMetSha256.slice(0, 12)}-${openMeteoSha256.slice(0, 12)}`;
}

/** Runtime validation for untrusted IndexedDB values; no TypeScript cast is trusted. */
export function parseMoistureManifest(value: unknown): MoistureManifest {
  const item = record(value, 'manifest');
  exact(item.schemaVersion, MOISTURE_SCHEMA_VERSION, 'schemaVersion');
  if (typeof item.id !== 'string' || !/^m3-(verified|degraded)-[A-Za-z0-9:.+-]+-[a-f0-9]{12}-[a-f0-9]{12}$/.test(item.id)) throw new SnapshotUnavailableError('manifest id is malformed');
  const requestedTimeMs = finite(item.requestedTimeMs, 'requestedTimeMs');
  const nbmValidHourMs = finite(item.nbmValidHourMs, 'nbmValidHourMs');
  const gridMetValidDayMs = finite(item.gridMetValidDayMs, 'gridMetValidDayMs');
  const createdMs = finite(item.createdMs, 'createdMs');
  if (item.livePolicy !== 'verified' && item.livePolicy !== 'degraded') throw new SnapshotUnavailableError('manifest livePolicy is malformed');
  const livePolicy: MoistureLivePolicy = item.livePolicy;
  const gridMetFreshnessLimitMs = finite(item.gridMetFreshnessLimitMs, 'gridMetFreshnessLimitMs');
  const expectedGridMetLimitMs = livePolicy === 'verified' ? 172_800_000 : DEGRADED_GRIDMET_MAX_AGE_MS;
  if (gridMetFreshnessLimitMs !== expectedGridMetLimitMs) throw new SnapshotUnavailableError('manifest gridMET freshness policy is incompatible');
  if (![requestedTimeMs, nbmValidHourMs].every((time) => Number.isSafeInteger(time) && time % 3_600_000 === 0)
    || requestedTimeMs !== nbmValidHourMs
    || !Number.isSafeInteger(gridMetValidDayMs)
    || gridMetValidDayMs % 86_400_000 !== 0
    || !Number.isSafeInteger(createdMs)) throw new SnapshotUnavailableError('manifest source times are incompatible');
  const gridMet = payload(item.gridMet, 'gridMet');
  const openMeteo = payload(item.openMeteo, 'openMeteo');
  if (item.id !== canonicalMoistureSnapshotId(requestedTimeMs, gridMet.sha256, openMeteo.sha256, livePolicy)) throw new SnapshotUnavailableError('manifest id is not the canonical time/payload/policy identity');
  if (typeof item.nelsonVersion !== 'string' || !item.nelsonVersion) throw new SnapshotUnavailableError('nelsonVersion is malformed');

  const geometryValue = record(item.geometry, 'geometry');
  const rows = finite(geometryValue.rows, 'geometry.rows');
  const cols = finite(geometryValue.cols, 'geometry.cols');
  const cellSizeM = finite(geometryValue.cellSizeM, 'geometry.cellSizeM');
  if (!Number.isSafeInteger(rows) || rows < 1 || !Number.isSafeInteger(cols) || cols < 1 || cellSizeM <= 0) throw new SnapshotUnavailableError('geometry dimensions are invalid');
  exact(geometryValue.crs, 'EPSG:4326', 'geometry.crs');
  exact(geometryValue.rowOrientation, 'north-to-south', 'geometry.rowOrientation');
  exact(geometryValue.cellRegistration, 'simulation-cell-center', 'geometry.cellRegistration');
  exact(geometryValue.sampling, 'bilinear-four-source-centers/all-corners/no-extrapolation', 'geometry.sampling');
  const geometry: MoistureGeometry = {
    rows,
    cols,
    cellSizeM,
    bbox: bbox(geometryValue.bbox, 'geometry.bbox'),
    crs: 'EPSG:4326',
    rowOrientation: 'north-to-south',
    cellRegistration: 'simulation-cell-center',
    sampling: 'bilinear-four-source-centers/all-corners/no-extrapolation',
  };

  const source = record(item.reconstruction, 'reconstruction');
  exact(source.gridMetVariable, 'dead_fuel_moisture_100hr', 'reconstruction.gridMetVariable');
  exact(source.gridMetFormat, 'CDF-1', 'reconstruction.gridMetFormat');
  exact(source.gridMetScaleFactor, 0.1, 'reconstruction.gridMetScaleFactor');
  exact(source.gridMetFillValue, 32767, 'reconstruction.gridMetFillValue');
  exact(source.collarCells, 1, 'reconstruction.collarCells');
  exact(source.gridMetCadenceMs, 86_400_000, 'reconstruction.gridMetCadenceMs');
  exact(source.gridMetMaximumHoldMs, 172_800_000, 'reconstruction.gridMetMaximumHoldMs');
  exact(source.gridMetTemporal, 'exact-or-linear-utc-bracket-newest-hold', 'reconstruction.gridMetTemporal');
  exact(source.nbmModel, 'ncep_nbm_conus', 'reconstruction.nbmModel');
  exact(source.nbmTimelineHours, 73, 'reconstruction.nbmTimelineHours');
  exact(source.conditioningLookbackHours, 72, 'reconstruction.conditioningLookbackHours');
  exact(source.conditioningStepMs, 3_600_000, 'reconstruction.conditioningStepMs');
  exact(source.initialization, 'first-hour-nfdrs4-equilibrium', 'reconstruction.initialization');
  const gridMetCellDegrees = finite(source.gridMetCellDegrees, 'reconstruction.gridMetCellDegrees');
  if (gridMetCellDegrees !== 1 / 24) throw new SnapshotUnavailableError('reconstruction.gridMetCellDegrees is incompatible');
  const variables = source.nbmVariables;
  if (!Array.isArray(variables) || variables.length !== 4 || variables.join(',') !== 'temperature_2m,relative_humidity_2m,precipitation,shortwave_radiation') throw new SnapshotUnavailableError('reconstruction.nbmVariables is incompatible');
  return {
    schemaVersion: 3,
    id: item.id,
    requestedTimeMs,
    nbmValidHourMs,
    gridMetValidDayMs,
    livePolicy,
    gridMetFreshnessLimitMs,
    gridMet,
    openMeteo,
    nelsonVersion: item.nelsonVersion,
    geometry,
    createdMs,
    reconstruction: {
      gridMetVariable: 'dead_fuel_moisture_100hr',
      gridMetFormat: 'CDF-1',
      gridMetScaleFactor: 0.1,
      gridMetFillValue: 32767,
      gridMetCellDegrees,
      collarCells: 1,
      gridMetCadenceMs: 86_400_000,
      gridMetMaximumHoldMs: 172_800_000,
      gridMetTemporal: 'exact-or-linear-utc-bracket-newest-hold',
      nbmModel: 'ncep_nbm_conus',
      nbmVariables: ['temperature_2m', 'relative_humidity_2m', 'precipitation', 'shortwave_radiation'],
      nbmTimelineHours: 73,
      conditioningLookbackHours: 72,
      conditioningStepMs: 3_600_000,
      initialization: 'first-hour-nfdrs4-equilibrium',
      nbmRequestedLattice: lattice(source.nbmRequestedLattice, 'reconstruction.nbmRequestedLattice'),
      nbmReturnedLattice: lattice(source.nbmReturnedLattice, 'reconstruction.nbmReturnedLattice'),
      gridMetDecodedLattice: lattice(source.gridMetDecodedLattice, 'reconstruction.gridMetDecodedLattice'),
    },
  };
}

export async function sha256(bytes: ArrayBuffer): Promise<string> { const digest = await crypto.subtle.digest('SHA-256', bytes); return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join(''); }
export function geometryMatches(a: MoistureGeometry, b: MoistureGeometry): boolean { return a.rows === b.rows && a.cols === b.cols && a.cellSizeM === b.cellSizeM && a.sampling === b.sampling && a.crs === b.crs && a.rowOrientation === b.rowOrientation && a.cellRegistration === b.cellRegistration && a.bbox.west === b.bbox.west && a.bbox.east === b.bbox.east && a.bbox.south === b.bbox.south && a.bbox.north === b.bbox.north; }
export interface MoistureSnapshotStore { save(manifest: MoistureManifest, gridMetBytes: ArrayBuffer, openMeteoBytes: ArrayBuffer): Promise<void>; load(id: string): Promise<SnapshotBytes>; list(): Promise<readonly MoistureManifest[]>; delete(id: string): Promise<void> }
interface MemoryState { manifests: Map<string, unknown>; blobs: Map<string, ArrayBuffer> }
export class MemoryMoistureSnapshotStore implements MoistureSnapshotStore {
  readonly state: MemoryState = { manifests: new Map(), blobs: new Map() };
  async save(input: MoistureManifest, gridMetBytes: ArrayBuffer, openMeteoBytes: ArrayBuffer): Promise<void> { const manifest = parseMoistureManifest(input); if (gridMetBytes.byteLength !== manifest.gridMet.byteLength || openMeteoBytes.byteLength !== manifest.openMeteo.byteLength || await sha256(gridMetBytes) !== manifest.gridMet.sha256 || await sha256(openMeteoBytes) !== manifest.openMeteo.sha256) throw new Error('Snapshot payload identity does not match manifest'); const blobs = new Map(this.state.blobs); const manifests = new Map(this.state.manifests); blobs.set(manifest.gridMet.sha256, gridMetBytes.slice(0)); blobs.set(manifest.openMeteo.sha256, openMeteoBytes.slice(0)); manifests.set(manifest.id, structuredClone(manifest)); this.state.blobs = blobs; this.state.manifests = manifests; }
  async load(id: string): Promise<SnapshotBytes> { const raw = this.state.manifests.get(id); if (!raw) throw new SnapshotUnavailableError('manifest missing or evicted'); const manifest = parseMoistureManifest(raw); const gridMetBytes = this.state.blobs.get(manifest.gridMet.sha256); const openMeteoBytes = this.state.blobs.get(manifest.openMeteo.sha256); if (!gridMetBytes || !openMeteoBytes) throw new SnapshotUnavailableError('retained source bytes are missing or evicted'); if (gridMetBytes.byteLength !== manifest.gridMet.byteLength || openMeteoBytes.byteLength !== manifest.openMeteo.byteLength || await sha256(gridMetBytes) !== manifest.gridMet.sha256 || await sha256(openMeteoBytes) !== manifest.openMeteo.sha256) throw new SnapshotUnavailableError('retained source bytes failed identity verification'); return { manifest, gridMetBytes: gridMetBytes.slice(0), openMeteoBytes: openMeteoBytes.slice(0) }; }
  async list(): Promise<readonly MoistureManifest[]> { return [...this.state.manifests.values()].map(parseMoistureManifest).sort((a, b) => b.requestedTimeMs - a.requestedTimeMs); }
  async delete(id: string): Promise<void> { const raw = this.state.manifests.get(id); if (!raw) return; const target = parseMoistureManifest(raw); this.state.manifests.delete(id); for (const hash of new Set([target.gridMet.sha256, target.openMeteo.sha256])) if (![...this.state.manifests.values()].map(parseMoistureManifest).some((manifest) => manifest.gridMet.sha256 === hash || manifest.openMeteo.sha256 === hash)) this.state.blobs.delete(hash); }
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> { const { promise, resolve, reject } = Promise.withResolvers<T>(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed')); return promise; }
function transactionDone(transaction: IDBTransaction): Promise<void> { const { promise, resolve, reject } = Promise.withResolvers<void>(); transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed')); transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted')); return promise; }
export class IndexedDbMoistureSnapshotStore implements MoistureSnapshotStore {
  constructor(private readonly dbName = MOISTURE_DB_NAME) {}
  private async database(): Promise<IDBDatabase> { if (!globalThis.indexedDB) throw new Error('IndexedDB is unavailable; live moisture cannot be persisted'); const request = indexedDB.open(this.dbName, 1); request.onupgradeneeded = () => { const db = request.result; if (!db.objectStoreNames.contains('manifests')) db.createObjectStore('manifests', { keyPath: 'id' }); if (!db.objectStoreNames.contains('payloads')) db.createObjectStore('payloads'); }; return requestResult(request); }
  async save(input: MoistureManifest, gridMetBytes: ArrayBuffer, openMeteoBytes: ArrayBuffer): Promise<void> {
    const manifest = parseMoistureManifest(input);
    if (gridMetBytes.byteLength !== manifest.gridMet.byteLength || openMeteoBytes.byteLength !== manifest.openMeteo.byteLength || await sha256(gridMetBytes) !== manifest.gridMet.sha256 || await sha256(openMeteoBytes) !== manifest.openMeteo.sha256) throw new Error('Snapshot payload identity does not match manifest');
    const db = await this.database();
    try {
      const transaction = db.transaction(['manifests', 'payloads'], 'readwrite');
      const done = transactionDone(transaction);
      try {
        transaction.objectStore('payloads').put(gridMetBytes.slice(0), manifest.gridMet.sha256);
        transaction.objectStore('payloads').put(openMeteoBytes.slice(0), manifest.openMeteo.sha256);
        transaction.objectStore('manifests').put(manifest);
        await done;
      } catch (error) {
        try { transaction.abort(); } catch { /* already completed or aborted */ }
        await done.catch(() => undefined);
        throw error;
      }
    } finally {
      db.close();
    }
  }
  async load(id: string): Promise<SnapshotBytes> { const db = await this.database(); try { const transaction = db.transaction(['manifests', 'payloads'], 'readonly'); const raw = await requestResult(transaction.objectStore('manifests').get(id)); if (!raw) throw new SnapshotUnavailableError('manifest missing or evicted'); const manifest = parseMoistureManifest(raw); const gridMetBytes = await requestResult(transaction.objectStore('payloads').get(manifest.gridMet.sha256)) as ArrayBuffer | undefined; const openMeteoBytes = await requestResult(transaction.objectStore('payloads').get(manifest.openMeteo.sha256)) as ArrayBuffer | undefined; if (!gridMetBytes || !openMeteoBytes) throw new SnapshotUnavailableError('retained source bytes are missing or evicted'); await transactionDone(transaction); if (gridMetBytes.byteLength !== manifest.gridMet.byteLength || openMeteoBytes.byteLength !== manifest.openMeteo.byteLength || await sha256(gridMetBytes) !== manifest.gridMet.sha256 || await sha256(openMeteoBytes) !== manifest.openMeteo.sha256) throw new SnapshotUnavailableError('retained source bytes failed identity verification'); return { manifest, gridMetBytes, openMeteoBytes }; } finally { db.close(); } }
  async list(): Promise<readonly MoistureManifest[]> { const db = await this.database(); try { const transaction = db.transaction('manifests', 'readonly'); const all = await requestResult(transaction.objectStore('manifests').getAll()) as unknown[]; await transactionDone(transaction); return all.map(parseMoistureManifest).sort((a, b) => b.requestedTimeMs - a.requestedTimeMs); } finally { db.close(); } }
  async delete(id: string): Promise<void> { const db = await this.database(); try { const transaction = db.transaction(['manifests', 'payloads'], 'readwrite'); const manifests = transaction.objectStore('manifests'); const raw = await requestResult(manifests.get(id)); if (!raw) { await transactionDone(transaction); return; } const target = parseMoistureManifest(raw); const all = (await requestResult(manifests.getAll()) as unknown[]).map(parseMoistureManifest); manifests.delete(id); const payloads = transaction.objectStore('payloads'); for (const hash of new Set([target.gridMet.sha256, target.openMeteo.sha256])) if (!all.some((manifest) => manifest.id !== id && (manifest.gridMet.sha256 === hash || manifest.openMeteo.sha256 === hash))) payloads.delete(hash); await transactionDone(transaction); } finally { db.close(); } }
}
