import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { SimGrid } from '../grid';
import { liveDeadFuelMoisture } from '../data/liveDeadFuelMoisture';
import { canonicalMoistureSnapshotId, IndexedDbMoistureSnapshotStore, MOISTURE_SCHEMA_VERSION, sha256, type MoistureManifest, type SourceLatticeIdentity } from '../data/moistureStorage';
import { NELSON_IMPLEMENTATION } from '../data/nelson';
import { buildNbmRequest } from '../data/openMeteoMoisture';
import { gridMetFixture, nbmFixture } from './moistureFixtures';

const HOUR = 3_600_000;
const DAY = 86_400_000;
const VALID = Date.UTC(2026, 5, 2, 1);
const BBOX = { west: -121.01, east: -121, south: 39, north: 39.01 };
const lattice: SourceLatticeIdentity = { rows: 3, cols: 3, bbox: BBOX, rowOrientation: 'south-to-north', regular: true };

function grid(): SimGrid {
  const value = new SimGrid({ rows: 2, cols: 2, cellSizeM: 500, bbox: BBOX, seed: 3 });
  value.fuel.fill(102);
  value.deadFuelMoisture1hPct.fill(81);
  value.deadFuelMoisture10hPct.fill(82);
  value.deadFuelMoisture100hPct.fill(83);
  return value;
}

async function fixtureManifest(gridBytes: ArrayBuffer, nbmBytes: ArrayBuffer, requestedTimeMs = VALID): Promise<MoistureManifest> {
  const gridHash = await sha256(gridBytes);
  const nbmHash = await sha256(nbmBytes);
  return {
    schemaVersion: MOISTURE_SCHEMA_VERSION,
    id: canonicalMoistureSnapshotId(requestedTimeMs, gridHash, nbmHash, 'verified'),
    requestedTimeMs,
    nbmValidHourMs: requestedTimeMs,
    gridMetValidDayMs: Date.UTC(2026, 5, 2),
    livePolicy: 'verified',
    gridMetFreshnessLimitMs: 2 * DAY,
    gridMet: { requestUrl: 'https://grid.test/request', sha256: gridHash, byteLength: gridBytes.byteLength },
    openMeteo: { requestUrl: 'https://nbm.test/request', sha256: nbmHash, byteLength: nbmBytes.byteLength },
    nelsonVersion: NELSON_IMPLEMENTATION,
    geometry: { rows: 2, cols: 2, cellSizeM: 500, bbox: BBOX, crs: 'EPSG:4326', rowOrientation: 'north-to-south', cellRegistration: 'simulation-cell-center', sampling: 'bilinear-four-source-centers/all-corners/no-extrapolation' },
    createdMs: VALID + HOUR,
    reconstruction: {
      gridMetVariable: 'dead_fuel_moisture_100hr',
      gridMetFormat: 'CDF-1',
      gridMetScaleFactor: 0.1,
      gridMetFillValue: 32767,
      gridMetCellDegrees: 1 / 24,
      collarCells: 1,
      gridMetCadenceMs: DAY,
      gridMetMaximumHoldMs: 2 * DAY,
      gridMetTemporal: 'exact-or-linear-utc-bracket-newest-hold',
      nbmModel: 'ncep_nbm_conus',
      nbmVariables: ['temperature_2m', 'relative_humidity_2m', 'precipitation', 'shortwave_radiation'],
      nbmTimelineHours: 73,
      conditioningLookbackHours: 72,
      conditioningStepMs: HOUR,
      initialization: 'first-hour-nfdrs4-equilibrium',
      nbmRequestedLattice: lattice,
      nbmReturnedLattice: lattice,
      gridMetDecodedLattice: lattice,
    },
  };
}

function openDatabase(name: string): Promise<IDBDatabase> {
  const request = indexedDB.open(name, 1);
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  return promise;
}

function transactionComplete(transaction: IDBTransaction): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  transaction.oncomplete = () => resolve();
  transaction.onerror = () => reject(transaction.error);
  transaction.onabort = () => reject(transaction.error);
  return promise;
}

async function rawPut(name: string, storeName: 'manifests' | 'payloads', value: unknown, key?: IDBValidKey): Promise<void> {
  const database = await openDatabase(name);
  try {
    const transaction = database.transaction(storeName, 'readwrite');
    if (key === undefined) transaction.objectStore(storeName).put(value);
    else transaction.objectStore(storeName).put(value, key);
    await transactionComplete(transaction);
  } finally {
    database.close();
  }
}

async function rawKeys(name: string, storeName: 'manifests' | 'payloads'): Promise<IDBValidKey[]> {
  const database = await openDatabase(name);
  try {
    const transaction = database.transaction(storeName, 'readonly');
    const request = transaction.objectStore(storeName).getAllKeys();
    const { promise, resolve, reject } = Promise.withResolvers<IDBValidKey[]>();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    const keys = await promise;
    await transactionComplete(transaction);
    return keys;
  } finally {
    database.close();
  }
}

function bytes(values: Float32Array): Uint8Array {
  return new Uint8Array(values.buffer.slice(values.byteOffset, values.byteOffset + values.byteLength));
}

beforeEach(() => {
  Object.defineProperty(globalThis, 'indexedDB', { value: new IDBFactory(), configurable: true });
});

describe('actual IndexedDB moisture transactions and reload replay', () => {
  it('observes shared payload keys and removes the final references transactionally', async () => {
    const name = 'moisture-reload';
    const firstStore = new IndexedDbMoistureSnapshotStore(name);
    const gridBytes = new Uint8Array([0, 1, 2, 255]).buffer;
    const nbmBytes = new TextEncoder().encode('{"exact":true}').buffer;
    const first = await fixtureManifest(gridBytes, nbmBytes);
    const second = await fixtureManifest(gridBytes, nbmBytes, VALID + HOUR);
    await firstStore.save(first, gridBytes, nbmBytes);
    await firstStore.save(second, gridBytes, nbmBytes);
    expect((await rawKeys(name, 'manifests')).sort()).toEqual([first.id, second.id].sort());
    expect((await rawKeys(name, 'payloads')).sort()).toEqual([first.gridMet.sha256, first.openMeteo.sha256].sort());

    const afterReload = new IndexedDbMoistureSnapshotStore(name);
    const loaded = await afterReload.load(first.id);
    expect(new Uint8Array(loaded.gridMetBytes)).toEqual(new Uint8Array(gridBytes));
    expect(new Uint8Array(loaded.openMeteoBytes)).toEqual(new Uint8Array(nbmBytes));
    await afterReload.delete(first.id);
    expect(await rawKeys(name, 'manifests')).toEqual([second.id]);
    expect((await rawKeys(name, 'payloads')).sort()).toEqual([first.gridMet.sha256, first.openMeteo.sha256].sort());
    await expect(afterReload.load(second.id)).resolves.toBeDefined();

    await afterReload.delete(second.id);
    expect(await rawKeys(name, 'manifests')).toEqual([]);
    expect(await rawKeys(name, 'payloads')).toEqual([]);
    await expect(afterReload.load(second.id)).rejects.toThrow(/SNAPSHOT UNAVAILABLE/);
  });

  it('aborts the complete transaction when the second blob write throws quota/storage failure', async () => {
    const name = 'moisture-abort';
    const store = new IndexedDbMoistureSnapshotStore(name);
    const gridBytes = new Uint8Array([1]).buffer;
    const nbmBytes = new Uint8Array([2]).buffer;
    const value = await fixtureManifest(gridBytes, nbmBytes);
    const original = IDBObjectStore.prototype.put;
    let putCount = 0;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, input: unknown, key?: IDBValidKey) {
      putCount++;
      if (putCount === 2) throw new DOMException('quota', 'QuotaExceededError');
      return key === undefined ? original.call(this, input) : original.call(this, input, key);
    });
    try {
      await expect(store.save(value, gridBytes, nbmBytes)).rejects.toThrow(/quota/);
    } finally {
      spy.mockRestore();
    }
    expect(await store.list()).toEqual([]);
    expect(await rawKeys(name, 'payloads')).toEqual([]);
    await expect(store.load(value.id)).rejects.toThrow(/SNAPSHOT UNAVAILABLE/);
  });

  it('rejects malformed schema, geometry, request, Nelson version, source time, missing blob, corrupt hash, and byte length after reload', async () => {
    const gridBytes = new Uint8Array([4, 5]).buffer;
    const nbmBytes = new Uint8Array([6, 7]).buffer;
    const mutations: ((value: MoistureManifest) => unknown)[] = [
      (value) => ({ ...value, schemaVersion: 1 }),
      (value) => ({ ...value, geometry: { ...value.geometry, rows: 0 } }),
      (value) => ({ ...value, gridMet: { ...value.gridMet, requestUrl: 'bad' } }),
      (value) => ({ ...value, nelsonVersion: '' }),
      (value) => ({ ...value, gridMetValidDayMs: value.gridMetValidDayMs + 1 }),
      (value) => ({ ...value, reconstruction: { ...value.reconstruction, gridMetTemporal: 'other' } }),
    ];
    for (let index = 0; index < mutations.length; index++) {
      const name = `malformed-${index}`;
      const store = new IndexedDbMoistureSnapshotStore(name);
      const value = await fixtureManifest(gridBytes, nbmBytes);
      await store.save(value, gridBytes, nbmBytes);
      await rawPut(name, 'manifests', mutations[index](value));
      await expect(new IndexedDbMoistureSnapshotStore(name).load(value.id)).rejects.toThrow(/SNAPSHOT UNAVAILABLE/);
    }

    const missingName = 'missing-blob';
    const missingStore = new IndexedDbMoistureSnapshotStore(missingName);
    const missing = await fixtureManifest(gridBytes, nbmBytes);
    await missingStore.save(missing, gridBytes, nbmBytes);
    const database = await openDatabase(missingName);
    const transaction = database.transaction('payloads', 'readwrite');
    transaction.objectStore('payloads').delete(missing.gridMet.sha256);
    await transactionComplete(transaction);
    database.close();
    await expect(missingStore.load(missing.id)).rejects.toThrow(/missing or evicted/);

    const corruptName = 'corrupt-blob';
    const corruptStore = new IndexedDbMoistureSnapshotStore(corruptName);
    const corrupt = await fixtureManifest(gridBytes, nbmBytes);
    await corruptStore.save(corrupt, gridBytes, nbmBytes);
    await rawPut(corruptName, 'payloads', new Uint8Array([9]).buffer, corrupt.gridMet.sha256);
    await expect(corruptStore.load(corrupt.id)).rejects.toThrow(/identity verification/);
  });

  it('reconstructs all arrays byte-for-byte through a fresh IndexedDB adapter with no replay fetches', async () => {
    const name = 'provider-replay';
    const liveStore = new IndexedDbMoistureSnapshotStore(name);
    const gridBytes = gridMetFixture();
    const request = buildNbmRequest(BBOX, VALID);
    const nbmBytes = nbmFixture(request);
    const fetcher: typeof fetch = async (input) => new Response((String(input).includes('thredds') ? gridBytes : nbmBytes).slice(0));
    const liveGrid = grid();
    await liveDeadFuelMoisture({ validHourMs: VALID, now: () => VALID + HOUR, fetch: fetcher, storage: liveStore }).fill(liveGrid);
    const [saved] = await liveStore.list();
    const expected = [bytes(liveGrid.deadFuelMoisture1hPct), bytes(liveGrid.deadFuelMoisture10hPct), bytes(liveGrid.deadFuelMoisture100hPct)];
    const replayGrid = grid();
    const replayFetch = vi.fn<typeof fetch>();
    await liveDeadFuelMoisture({ replayId: saved.id, now: () => VALID + 100 * DAY, fetch: replayFetch, storage: new IndexedDbMoistureSnapshotStore(name) }).fill(replayGrid);
    expect(replayFetch).not.toHaveBeenCalled();
    expect(bytes(replayGrid.deadFuelMoisture1hPct)).toEqual(expected[0]);
    expect(bytes(replayGrid.deadFuelMoisture10hPct)).toEqual(expected[1]);
    expect(bytes(replayGrid.deadFuelMoisture100hPct)).toEqual(expected[2]);
  });
});
