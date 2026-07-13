import type { BBox } from '../types';

export const MOISTURE_SCHEMA_VERSION = 1;
export interface MoistureGeometry { readonly rows: number; readonly cols: number; readonly cellSizeM: number; readonly bbox: BBox; readonly sampling: 'cell-center/bilinear-four-corners/no-extrapolation' }
export interface PayloadIdentity { readonly requestUrl: string; readonly sha256: string }
export interface MoistureManifest {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly requestedTimeMs: number;
  readonly nbmValidHourMs: number;
  readonly gridMetValidDayMs: number;
  readonly gridMet: PayloadIdentity;
  readonly openMeteo: PayloadIdentity;
  readonly nelsonVersion: string;
  readonly geometry: MoistureGeometry;
  readonly createdMs: number;
}
export interface SnapshotBytes { readonly manifest: MoistureManifest; readonly gridMetBytes: ArrayBuffer; readonly openMeteoBytes: ArrayBuffer }
export class SnapshotUnavailableError extends Error { constructor(detail: string) { super(`SNAPSHOT UNAVAILABLE: ${detail}`); this.name = 'SnapshotUnavailableError'; } }

export async function sha256(bytes: ArrayBuffer): Promise<string> { const digest = await crypto.subtle.digest('SHA-256', bytes); return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join(''); }
export function geometryMatches(a: MoistureGeometry, b: MoistureGeometry): boolean { return a.rows === b.rows && a.cols === b.cols && a.cellSizeM === b.cellSizeM && a.sampling === b.sampling && a.bbox.west === b.bbox.west && a.bbox.east === b.bbox.east && a.bbox.south === b.bbox.south && a.bbox.north === b.bbox.north; }

export interface MoistureSnapshotStore { save(manifest: MoistureManifest, gridMetBytes: ArrayBuffer, openMeteoBytes: ArrayBuffer): Promise<void>; load(id: string): Promise<SnapshotBytes>; list(): Promise<readonly MoistureManifest[]>; delete(id: string): Promise<void> }

interface MemoryState { manifests: Map<string, MoistureManifest>; blobs: Map<string, ArrayBuffer> }
/** Deterministic test adapter with the same content-address/reference-count semantics. */
export class MemoryMoistureSnapshotStore implements MoistureSnapshotStore {
  readonly state: MemoryState = { manifests: new Map(), blobs: new Map() };
  async save(manifest: MoistureManifest, gridMetBytes: ArrayBuffer, openMeteoBytes: ArrayBuffer): Promise<void> { if (await sha256(gridMetBytes) !== manifest.gridMet.sha256 || await sha256(openMeteoBytes) !== manifest.openMeteo.sha256) throw new Error('Snapshot payload hash does not match manifest'); this.state.blobs.set(manifest.gridMet.sha256, gridMetBytes.slice(0)); this.state.blobs.set(manifest.openMeteo.sha256, openMeteoBytes.slice(0)); this.state.manifests.set(manifest.id, structuredClone(manifest)); }
  async load(id: string): Promise<SnapshotBytes> { const manifest = this.state.manifests.get(id); if (!manifest) throw new SnapshotUnavailableError('manifest missing or evicted'); if (manifest.schemaVersion !== MOISTURE_SCHEMA_VERSION) throw new SnapshotUnavailableError('schema is incompatible'); const gridMetBytes = this.state.blobs.get(manifest.gridMet.sha256); const openMeteoBytes = this.state.blobs.get(manifest.openMeteo.sha256); if (!gridMetBytes || !openMeteoBytes) throw new SnapshotUnavailableError('retained source bytes are missing or evicted'); if (await sha256(gridMetBytes) !== manifest.gridMet.sha256 || await sha256(openMeteoBytes) !== manifest.openMeteo.sha256) throw new SnapshotUnavailableError('retained source bytes failed hash verification'); return { manifest: structuredClone(manifest), gridMetBytes: gridMetBytes.slice(0), openMeteoBytes: openMeteoBytes.slice(0) }; }
  async list(): Promise<readonly MoistureManifest[]> { return [...this.state.manifests.values()].sort((a, b) => b.requestedTimeMs - a.requestedTimeMs).map((v) => structuredClone(v)); }
  async delete(id: string): Promise<void> { const manifest = this.state.manifests.get(id); if (!manifest) return; this.state.manifests.delete(id); for (const hash of new Set([manifest.gridMet.sha256, manifest.openMeteo.sha256])) if (![...this.state.manifests.values()].some((item) => item.gridMet.sha256 === hash || item.openMeteo.sha256 === hash)) this.state.blobs.delete(hash); }
}

const DB_NAME = 'emberline-moisture-inputs'; const DB_VERSION = 1;
function requestResult<T>(request: IDBRequest<T>): Promise<T> { const { promise, resolve, reject } = Promise.withResolvers<T>(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed')); return promise; }
function transactionDone(transaction: IDBTransaction): Promise<void> { const { promise, resolve, reject } = Promise.withResolvers<void>(); transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed')); transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted')); return promise; }
export class IndexedDbMoistureSnapshotStore implements MoistureSnapshotStore {
  private async database(): Promise<IDBDatabase> { if (!globalThis.indexedDB) throw new Error('IndexedDB is unavailable; live moisture cannot be persisted'); const request = indexedDB.open(DB_NAME, DB_VERSION); request.onupgradeneeded = () => { const db = request.result; if (!db.objectStoreNames.contains('manifests')) db.createObjectStore('manifests', { keyPath: 'id' }); if (!db.objectStoreNames.contains('payloads')) db.createObjectStore('payloads'); }; return requestResult(request); }
  async save(manifest: MoistureManifest, gridMetBytes: ArrayBuffer, openMeteoBytes: ArrayBuffer): Promise<void> { if (await sha256(gridMetBytes) !== manifest.gridMet.sha256 || await sha256(openMeteoBytes) !== manifest.openMeteo.sha256) throw new Error('Snapshot payload hash does not match manifest'); const db = await this.database(); try { const tx = db.transaction(['manifests', 'payloads'], 'readwrite'); const payloads = tx.objectStore('payloads'); payloads.put(gridMetBytes.slice(0), manifest.gridMet.sha256); payloads.put(openMeteoBytes.slice(0), manifest.openMeteo.sha256); tx.objectStore('manifests').put(manifest); await transactionDone(tx); } finally { db.close(); } }
  async load(id: string): Promise<SnapshotBytes> { const db = await this.database(); try { const tx = db.transaction(['manifests', 'payloads'], 'readonly'); const manifest = await requestResult(tx.objectStore('manifests').get(id)) as MoistureManifest | undefined; if (!manifest) throw new SnapshotUnavailableError('manifest missing or evicted'); if (manifest.schemaVersion !== MOISTURE_SCHEMA_VERSION) throw new SnapshotUnavailableError('schema is incompatible'); const gridMetBytes = await requestResult(tx.objectStore('payloads').get(manifest.gridMet.sha256)) as ArrayBuffer | undefined; const openMeteoBytes = await requestResult(tx.objectStore('payloads').get(manifest.openMeteo.sha256)) as ArrayBuffer | undefined; if (!gridMetBytes || !openMeteoBytes) throw new SnapshotUnavailableError('retained source bytes are missing or evicted'); await transactionDone(tx); if (await sha256(gridMetBytes) !== manifest.gridMet.sha256 || await sha256(openMeteoBytes) !== manifest.openMeteo.sha256) throw new SnapshotUnavailableError('retained source bytes failed hash verification'); return { manifest, gridMetBytes, openMeteoBytes }; } finally { db.close(); } }
  async list(): Promise<readonly MoistureManifest[]> { const db = await this.database(); try { const tx = db.transaction('manifests', 'readonly'); const all = await requestResult(tx.objectStore('manifests').getAll()) as MoistureManifest[]; await transactionDone(tx); return all.sort((a, b) => b.requestedTimeMs - a.requestedTimeMs); } finally { db.close(); } }
  async delete(id: string): Promise<void> { const db = await this.database(); try { const tx = db.transaction(['manifests', 'payloads'], 'readwrite'); const manifests = tx.objectStore('manifests'); const target = await requestResult(manifests.get(id)) as MoistureManifest | undefined; if (!target) { await transactionDone(tx); return; } const all = await requestResult(manifests.getAll()) as MoistureManifest[]; manifests.delete(id); const payloads = tx.objectStore('payloads'); for (const hash of new Set([target.gridMet.sha256, target.openMeteo.sha256])) if (!all.some((item) => item.id !== id && (item.gridMet.sha256 === hash || item.openMeteo.sha256 === hash))) payloads.delete(hash); await transactionDone(tx); } finally { db.close(); } }
}
