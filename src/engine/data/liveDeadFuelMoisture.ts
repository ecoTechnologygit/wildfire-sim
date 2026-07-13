import type { SimGrid } from '../grid';
import { FUEL_BURNABLE } from '../types';
import type { LayerProvider } from './providers';
import { sampleBilinear, targetCellCenter, type RegularGrid } from './bilinear';
import { assertConus, buildGridMetUrl, decodeGridMet, GRIDMET_FRESH_MS, GRIDMET_METADATA, selectGridMetAt } from './gridmet';
import { conditionNelson72, NELSON_IMPLEMENTATION } from './nelson';
import { buildNbmRequest, decodeNbmBytes, latestCompleteUtcHour, NBM_FRESH_MS } from './openMeteoMoisture';
import { geometryMatches, IndexedDbMoistureSnapshotStore, MOISTURE_SCHEMA_VERSION, sha256, SnapshotUnavailableError, type MoistureGeometry, type MoistureManifest, type MoistureSnapshotStore } from './moistureStorage';

export type MoistureProviderMode = 'loading' | 'ready' | 'error' | 'replay-unavailable';
export interface MoistureClassProvenance { readonly kind: 'direct' | 'derived'; readonly source: string; readonly validTimeMs: number; readonly ageMs: number }
export interface MoistureDataStatus {
  readonly mode: MoistureProviderMode;
  readonly detail: string;
  readonly replay: boolean;
  readonly snapshotId: string | null;
  readonly requestedTimeMs?: number;
  readonly nbmValidHourMs?: number;
  readonly gridMetValidDayMs?: number;
  readonly nbmAgeMs?: number;
  readonly gridMetAgeMs?: number;
  readonly burnableValid?: number;
  readonly burnableTotal?: number;
  readonly coveragePct?: number;
  readonly provenance?: { readonly oneHour: MoistureClassProvenance; readonly tenHour: MoistureClassProvenance; readonly hundredHour: MoistureClassProvenance };
}
interface Options { readonly now?: () => number; readonly fetch?: typeof fetch; readonly storage?: MoistureSnapshotStore; readonly replayId?: string; readonly onStatus?: (status: MoistureDataStatus) => void }
const SAMPLING = 'cell-center/bilinear-four-corners/no-extrapolation' as const;
function geometry(grid: SimGrid): MoistureGeometry { return { rows: grid.rows, cols: grid.cols, cellSizeM: grid.cellSizeM, bbox: { ...grid.bbox }, sampling: SAMPLING }; }
function manifestId(gridHash: string, nbmHash: string, requestedMs: number): string { return `m1-${new Date(requestedMs).toISOString()}-${gridHash.slice(0, 12)}-${nbmHash.slice(0, 12)}`; }
function makeDerivedGrid(grid: SimGrid, values: Float32Array): RegularGrid { const lattice = buildNbmRequest(grid.bbox, 0).lattice; return { west: grid.bbox.west, east: grid.bbox.east, south: grid.bbox.south, north: grid.bbox.north, rows: lattice.rows, cols: lattice.cols, values }; }

async function prepareArrays(grid: SimGrid, requestedMs: number, nowMs: number, gridMetBytes: ArrayBuffer, openMeteoBytes: ArrayBuffer, nbmRequest = buildNbmRequest(grid.bbox, requestedMs)) {
  const selected = selectGridMetAt(decodeGridMet(gridMetBytes), requestedMs, nowMs); const nbm = decodeNbmBytes(openMeteoBytes, nbmRequest);
  const pointCount = nbm.lattice.rows * nbm.lattice.cols; const onePoints = new Float32Array(pointCount); const tenPoints = new Float32Array(pointCount);
  for (let point = 0; point < pointCount; point++) { const result = conditionNelson72(nbm.weather.slice(point * 73, point * 73 + 73)); onePoints[point] = result.oneHourPct; tenPoints[point] = result.tenHourPct; }
  const oneGrid = makeDerivedGrid(grid, onePoints); const tenGrid = makeDerivedGrid(grid, tenPoints); const one = new Float32Array(grid.size); const ten = new Float32Array(grid.size); const hundred = new Float32Array(grid.size); let valid = 0; let burnable = 0;
  for (let row = 0; row < grid.rows; row++) for (let col = 0; col < grid.cols; col++) { const i = row * grid.cols + col; if (FUEL_BURNABLE[grid.fuel[i]]) burnable++; const [lon, lat] = targetCellCenter(grid.bbox, grid.rows, grid.cols, row, col); try { one[i] = sampleBilinear(oneGrid, lon, lat); ten[i] = sampleBilinear(tenGrid, lon, lat); hundred[i] = sampleBilinear(selected.grid, lon, lat); if (FUEL_BURNABLE[grid.fuel[i]]) valid++; } catch (error) { one[i] = ten[i] = hundred[i] = NaN; if (FUEL_BURNABLE[grid.fuel[i]]) throw new Error(`Dead-fuel moisture missing at burnable cell ${i}: ${error instanceof Error ? error.message : String(error)}`); } }
  return { one, ten, hundred, burnable, valid, selected };
}

export function liveDeadFuelMoisture(options: Options = {}): LayerProvider {
  const now = options.now ?? Date.now; const fetcher = options.fetch ?? fetch; const storage = options.storage ?? new IndexedDbMoistureSnapshotStore(); const report = options.onStatus ?? (() => undefined);
  return { id: options.replayId ? `dead-fuel-moisture-replay-${options.replayId}` : 'dead-fuel-moisture-live', source: { name: options.replayId ? 'Retained gridMET + Open-Meteo/Nelson moisture inputs' : 'gridMET + Open-Meteo NCEP NBM/Nelson dead-fuel moisture', mode: options.replayId ? 'replay' : 'live', url: 'https://thredds.northwestknowledge.net/ · https://api.open-meteo.com/' }, async fill(grid) {
    report({ mode: 'loading', detail: options.replayId ? 'Loading retained exact source bytes…' : 'Fetching gridMET and NCEP NBM source bytes…', replay: Boolean(options.replayId), snapshotId: options.replayId ?? null });
    try {
      assertConus(grid.bbox); const expectedGeometry = geometry(grid); let requestedMs: number; let gridBytes: ArrayBuffer; let nbmBytes: ArrayBuffer; let manifest: MoistureManifest; let gridUrl: string; let nbmUrl: string;
      if (options.replayId) {
        const retained = await storage.load(options.replayId); manifest = retained.manifest;
        if (!geometryMatches(manifest.geometry, expectedGeometry)) throw new SnapshotUnavailableError('snapshot grid geometry does not match this simulation');
        if (manifest.nelsonVersion !== NELSON_IMPLEMENTATION || manifest.nbmValidHourMs !== manifest.requestedTimeMs) throw new SnapshotUnavailableError('snapshot conditioning schema/version is incompatible');
        requestedMs = manifest.requestedTimeMs; gridBytes = retained.gridMetBytes; nbmBytes = retained.openMeteoBytes;
        gridUrl = buildGridMetUrl(grid.bbox, requestedMs - 86400000, requestedMs + 86400000); nbmUrl = buildNbmRequest(grid.bbox, requestedMs).url;
        if (manifest.gridMet.requestUrl !== gridUrl || manifest.openMeteo.requestUrl !== nbmUrl) throw new SnapshotUnavailableError('snapshot request identity does not match its geometry and valid time');
      }
      else { requestedMs = latestCompleteUtcHour(now()); const nbmRequest = buildNbmRequest(grid.bbox, requestedMs); gridUrl = buildGridMetUrl(grid.bbox, requestedMs - 86400000, requestedMs + 86400000); nbmUrl = nbmRequest.url; const [gridResponse, nbmResponse] = await Promise.all([fetcher(gridUrl), fetcher(nbmUrl)]); if (!gridResponse.ok) throw new Error(`gridMET request failed: HTTP ${gridResponse.status}`); if (!nbmResponse.ok) throw new Error(`Open-Meteo NBM request failed: HTTP ${nbmResponse.status}`); [gridBytes, nbmBytes] = await Promise.all([gridResponse.arrayBuffer(), nbmResponse.arrayBuffer()]); const gridHash = await sha256(gridBytes); const nbmHash = await sha256(nbmBytes); manifest = { schemaVersion: MOISTURE_SCHEMA_VERSION, id: manifestId(gridHash, nbmHash, requestedMs), requestedTimeMs: requestedMs, nbmValidHourMs: requestedMs, gridMetValidDayMs: 0, gridMet: { requestUrl: gridUrl, sha256: gridHash }, openMeteo: { requestUrl: nbmUrl, sha256: nbmHash }, nelsonVersion: NELSON_IMPLEMENTATION, geometry: expectedGeometry, createdMs: now() }; }
      const prepared = await prepareArrays(grid, requestedMs, now(), gridBytes, nbmBytes, buildNbmRequest(grid.bbox, requestedMs)); const nbmAge = now() - requestedMs; const gridAge = now() - prepared.selected.validDayMs;
      if (options.replayId && manifest.gridMetValidDayMs !== prepared.selected.validDayMs) throw new SnapshotUnavailableError('snapshot gridMET valid day does not match retained bytes');
      if (!options.replayId && nbmAge > NBM_FRESH_MS) throw new Error('Open-Meteo/Nelson 1-hour and 10-hour moisture is stale beyond 2 hours'); if (!options.replayId && gridAge > GRIDMET_FRESH_MS) throw new Error('gridMET 100-hour moisture is stale beyond 48 hours'); if (prepared.valid !== prepared.burnable) throw new Error(`Dead-fuel moisture coverage ${prepared.valid}/${prepared.burnable} burnable cells is incomplete`);
      if (!options.replayId) { manifest = { ...manifest, gridMetValidDayMs: prepared.selected.validDayMs }; await storage.save(manifest, gridBytes, nbmBytes); }
      grid.deadFuelMoisture1hPct.set(prepared.one); grid.deadFuelMoisture10hPct.set(prepared.ten); grid.deadFuelMoisture100hPct.set(prepared.hundred);
      const provenance = { oneHour: { kind: 'derived' as const, source: `Open-Meteo ${'ncep_nbm_conus'} + ${NELSON_IMPLEMENTATION}`, validTimeMs: requestedMs, ageMs: nbmAge }, tenHour: { kind: 'derived' as const, source: `Open-Meteo ${'ncep_nbm_conus'} + ${NELSON_IMPLEMENTATION}`, validTimeMs: requestedMs, ageMs: nbmAge }, hundredHour: { kind: 'direct' as const, source: `${GRIDMET_METADATA.provenance} (${GRIDMET_METADATA.coverage}, ${GRIDMET_METADATA.cadence})`, validTimeMs: prepared.selected.validDayMs, ageMs: gridAge } };
      report({ mode: 'ready', detail: `${options.replayId ? 'REPLAY · ' : ''}${prepared.valid}/${prepared.burnable} burnable cells · 100% coverage · fresh composite`, replay: Boolean(options.replayId), snapshotId: manifest.id, requestedTimeMs: requestedMs, nbmValidHourMs: requestedMs, gridMetValidDayMs: prepared.selected.validDayMs, nbmAgeMs: nbmAge, gridMetAgeMs: gridAge, burnableValid: prepared.valid, burnableTotal: prepared.burnable, coveragePct: prepared.burnable ? prepared.valid / prepared.burnable * 100 : 100, provenance });
    } catch (error) {
      const replayError = options.replayId && !(error instanceof SnapshotUnavailableError)
        ? new SnapshotUnavailableError(error instanceof Error ? error.message : String(error))
        : error;
      const unavailable = replayError instanceof SnapshotUnavailableError;
      report({ mode: unavailable ? 'replay-unavailable' : 'error', detail: replayError instanceof Error ? replayError.message : String(replayError), replay: Boolean(options.replayId), snapshotId: options.replayId ?? null });
      throw replayError;
    }
  } };
}
