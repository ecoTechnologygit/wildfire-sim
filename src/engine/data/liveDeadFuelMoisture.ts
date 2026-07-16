import type { SimGrid } from '../grid';
import { FUEL_BURNABLE } from '../types';
import { copyPreparedProviderResult, type LayerProvider, type PreparedProviderResult } from './providers';
import { sampleBilinear, targetCellCenter, type RegularGrid } from './bilinear';
import { assertConus, buildGridMetUrl, decodeGridMet, GridMetFreshnessError, GRIDMET_CELL_DEGREES, GRIDMET_FRESH_MS, GRIDMET_METADATA, selectGridMetAt } from './gridmet';
import { conditionNelson72, NELSON_IMPLEMENTATION } from './nelson';
import { buildNbmRequest, decodeNbmBytes, latestCompleteUtcHour, NBM_FRESH_MS, type NbmDecoded } from './openMeteoMoisture';
import { canonicalMoistureSnapshotId, DEGRADED_GRIDMET_MAX_AGE_MS, geometryMatches, IndexedDbMoistureSnapshotStore, MOISTURE_SCHEMA_VERSION, sha256, SnapshotUnavailableError, type MoistureGeometry, type MoistureLivePolicy, type MoistureManifest, type MoistureSnapshotStore, type SourceLatticeIdentity } from './moistureStorage';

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
  /** The policy that admitted the live source payload; replay preserves its recorded value. */
  readonly livePolicy?: MoistureLivePolicy;
  readonly gridMetFreshnessLimitMs?: number;
}
interface Options {
  readonly now?: () => number;
  /** Deterministic historical request seam; production omits it. */
  readonly validHourMs?: number;
  readonly fetch?: typeof fetch;
  readonly storage?: MoistureSnapshotStore;
  readonly replayId?: string;
  /** Explicit operator choice; degraded permits direct gridMET 100-hour age through 72 h. */
  readonly livePolicy?: MoistureLivePolicy;
  readonly onStatus?: (status: MoistureDataStatus) => void;
}
const SAMPLING = 'bilinear-four-source-centers/all-corners/no-extrapolation' as const;
// gridMET can publish up to 48 hours behind the current NBM hour. Include
// that fresh-edge day plus the preceding daily record so the NCSS request
// intersects the archive, reports the source age, and can fail stale cleanly.
const GRIDMET_REQUEST_LOOKBACK_MS = GRIDMET_FRESH_MS + 86_400_000;

function gridMetRequestUrl(grid: SimGrid, requestedMs: number): string {
  return buildGridMetUrl(
    grid.bbox,
    requestedMs - GRIDMET_REQUEST_LOOKBACK_MS,
    requestedMs + 86_400_000,
  );
}

function geometry(grid: SimGrid): MoistureGeometry {
  return { rows: grid.rows, cols: grid.cols, cellSizeM: grid.cellSizeM, bbox: { ...grid.bbox }, crs: 'EPSG:4326', rowOrientation: 'north-to-south', cellRegistration: 'simulation-cell-center', sampling: SAMPLING };
}

function latticeIdentity(grid: Pick<RegularGrid, 'rows' | 'cols' | 'west' | 'east' | 'south' | 'north'>): SourceLatticeIdentity {
  return { rows: grid.rows, cols: grid.cols, bbox: { west: grid.west, east: grid.east, south: grid.south, north: grid.north }, rowOrientation: 'south-to-north', regular: true };
}

function sameLattice(a: SourceLatticeIdentity, b: SourceLatticeIdentity): boolean {
  return a.rows === b.rows && a.cols === b.cols && a.rowOrientation === b.rowOrientation && a.regular === b.regular && a.bbox.west === b.bbox.west && a.bbox.east === b.bbox.east && a.bbox.south === b.bbox.south && a.bbox.north === b.bbox.north;
}

function sampleRequiredSource(source: string, grid: RegularGrid, longitude: number, latitude: number, cell: number, burnable: boolean): number {
  try {
    return sampleBilinear(grid, longitude, latitude);
  } catch (error) {
    if (burnable) throw new Error(`Dead-fuel moisture ${source} missing at burnable cell ${cell}: ${error instanceof Error ? error.message : String(error)}`);
    return NaN;
  }
}

function provenance(requestedMs: number, nbmAgeMs: number, gridMetValidDayMs: number, gridMetAgeMs: number): NonNullable<MoistureDataStatus['provenance']> {
  return {
    oneHour: { kind: 'derived', source: `1-hour Open-Meteo ncep_nbm_conus + ${NELSON_IMPLEMENTATION}`, validTimeMs: requestedMs, ageMs: nbmAgeMs },
    tenHour: { kind: 'derived', source: `10-hour Open-Meteo ncep_nbm_conus + ${NELSON_IMPLEMENTATION}`, validTimeMs: requestedMs, ageMs: nbmAgeMs },
    hundredHour: { kind: 'direct', source: `100-hour ${GRIDMET_METADATA.provenance} (${GRIDMET_METADATA.coverage}, ${GRIDMET_METADATA.cadence})`, validTimeMs: gridMetValidDayMs, ageMs: gridMetAgeMs },
  };
}

async function prepareArrays(grid: SimGrid, requestedMs: number, nowMs: number, gridMetBytes: ArrayBuffer, openMeteoBytes: ArrayBuffer, gridMetFreshnessLimitMs: number) {
  const nbmRequest = buildNbmRequest(grid.bbox, requestedMs, grid);
  const gridMet = decodeGridMet(gridMetBytes);
  let selectionError: GridMetFreshnessError | null = null;
  let selected: { grid: RegularGrid; validDayMs: number; ageMs: number };
  try {
    selected = selectGridMetAt(gridMet, requestedMs, nowMs, gridMetFreshnessLimitMs);
  } catch (error) {
    if (!(error instanceof GridMetFreshnessError)) throw error;
    selectionError = error;
    selected = { grid: error.grid, validDayMs: error.validDayMs, ageMs: error.ageMs };
  }
  let nbm: NbmDecoded;
  try {
    nbm = decodeNbmBytes(openMeteoBytes, nbmRequest);
  } catch (error) {
    throw new Error(`1-hour Open-Meteo NBM/NFDRS4 Nelson and 10-hour Open-Meteo NBM/NFDRS4 Nelson source validation failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  const pointCount = nbm.lattice.rows * nbm.lattice.cols;
  const onePoints = new Float32Array(pointCount);
  const tenPoints = new Float32Array(pointCount);
  for (let point = 0; point < pointCount; point++) {
    const result = conditionNelson72(nbm.weather.slice(point * 73, point * 73 + 73));
    onePoints[point] = result.oneHourPct;
    tenPoints[point] = result.tenHourPct;
  }
  const derivedBounds = nbm.lattice.bbox;
  const oneGrid: RegularGrid = { west: derivedBounds.west, east: derivedBounds.east, south: derivedBounds.south, north: derivedBounds.north, rows: nbm.lattice.rows, cols: nbm.lattice.cols, values: onePoints };
  const tenGrid: RegularGrid = { ...oneGrid, values: tenPoints };
  const one = new Float32Array(grid.size);
  const ten = new Float32Array(grid.size);
  const hundred = new Float32Array(grid.size);
  let valid = 0;
  let burnable = 0;
  for (let row = 0; row < grid.rows; row++) for (let col = 0; col < grid.cols; col++) {
    const index = row * grid.cols + col;
    const isBurnable = Boolean(FUEL_BURNABLE[grid.fuel[index]]);
    if (isBurnable) burnable++;
    const [longitude, latitude] = targetCellCenter(grid.bbox, grid.rows, grid.cols, row, col);
    one[index] = sampleRequiredSource('1-hour Open-Meteo NBM/NFDRS4 Nelson', oneGrid, longitude, latitude, index, isBurnable);
    ten[index] = sampleRequiredSource('10-hour Open-Meteo NBM/NFDRS4 Nelson', tenGrid, longitude, latitude, index, isBurnable);
    hundred[index] = sampleRequiredSource('100-hour gridMET', selected.grid, longitude, latitude, index, isBurnable);
    if (isBurnable) valid++;
  }
  return {
    one,
    ten,
    hundred,
    burnable,
    valid,
    selected,
    selectionError,
    gridMetLattice: latticeIdentity(gridMet.grids[0]),
    nbmRequestedLattice: latticeIdentity({ rows: nbmRequest.lattice.rows, cols: nbmRequest.lattice.cols, west: nbmRequest.lattice.bbox.west, east: nbmRequest.lattice.bbox.east, south: nbmRequest.lattice.bbox.south, north: nbmRequest.lattice.bbox.north }),
    nbmReturnedLattice: latticeIdentity(oneGrid),
  };
}

export function liveDeadFuelMoisture(options: Options = {}): LayerProvider {
  const now = options.now ?? Date.now;
  const fetcher = options.fetch ?? fetch;
  const storage = options.storage ?? new IndexedDbMoistureSnapshotStore();
  const report = options.onStatus ?? (() => undefined);
  const livePolicy = options.livePolicy ?? 'verified';
  const gridMetFreshnessLimitMs = livePolicy === 'degraded' ? DEGRADED_GRIDMET_MAX_AGE_MS : GRIDMET_FRESH_MS;
  let activeRequest: AbortController | null = null;
  let completed: PreparedProviderResult | null = null;
  return {
    id: options.replayId ? `dead-fuel-moisture-replay-${options.replayId}` : 'dead-fuel-moisture-live',
    source: {
      name: options.replayId ? 'Retained gridMET + Open-Meteo/NFDRS4 moisture inputs' : 'gridMET + Open-Meteo NCEP NBM/NFDRS4 dead-fuel moisture',
      mode: options.replayId ? 'replay' : 'live',
      url: 'https://thredds.northwestknowledge.net/ · https://api.open-meteo.com/',
    },
    async fill(grid) {
      activeRequest?.abort();
      const request = new AbortController();
      completed = null;
      const requestedAtMs = Date.now();
      activeRequest = request;
      report({ mode: 'loading', detail: options.replayId ? 'Loading retained exact source bytes…' : livePolicy === 'degraded' ? 'Fetching explicitly requested degraded-live gridMET and NCEP NBM source bytes…' : 'Fetching gridMET and NCEP NBM source bytes…', replay: Boolean(options.replayId), snapshotId: options.replayId ?? null, livePolicy, gridMetFreshnessLimitMs });
      let known: Partial<MoistureDataStatus> = {};
      try {
        assertConus(grid.bbox);
        const expectedGeometry = geometry(grid);
        const nowMs = now();
        let requestedMs: number;
        let gridBytes: ArrayBuffer;
        let nbmBytes: ArrayBuffer;
        let manifest: MoistureManifest | null = null;
        let gridUrl: string;
        let nbmUrl: string;
        if (options.replayId) {
          const retained = await storage.load(options.replayId);
          manifest = retained.manifest;
          if (!geometryMatches(manifest.geometry, expectedGeometry)) throw new SnapshotUnavailableError('snapshot grid geometry does not match this simulation');
          if (manifest.nelsonVersion !== NELSON_IMPLEMENTATION) throw new SnapshotUnavailableError('snapshot Nelson implementation/version is incompatible');
          requestedMs = manifest.requestedTimeMs;
          gridBytes = retained.gridMetBytes;
          nbmBytes = retained.openMeteoBytes;
          gridUrl = gridMetRequestUrl(grid, requestedMs);
          nbmUrl = buildNbmRequest(grid.bbox, requestedMs).url;
          if (manifest.gridMet.requestUrl !== gridUrl || manifest.openMeteo.requestUrl !== nbmUrl) throw new SnapshotUnavailableError('snapshot request identity does not match its geometry and valid time');
        } else {
          requestedMs = options.validHourMs ?? latestCompleteUtcHour(nowMs);
          gridUrl = gridMetRequestUrl(grid, requestedMs);
          nbmUrl = buildNbmRequest(grid.bbox, requestedMs).url;
          const [gridResponse, nbmResponse] = await Promise.all([fetcher(gridUrl, { signal: request.signal }), fetcher(nbmUrl, { signal: request.signal })]);
          if (!gridResponse.ok) throw new Error(`gridMET request failed: HTTP ${gridResponse.status}`);
          if (!nbmResponse.ok) throw new Error(`Open-Meteo NBM request failed: HTTP ${nbmResponse.status}`);
          [gridBytes, nbmBytes] = await Promise.all([gridResponse.arrayBuffer(), nbmResponse.arrayBuffer()]);
        }
        const activeGridMetLimitMs = options.replayId ? manifest!.gridMetFreshnessLimitMs : gridMetFreshnessLimitMs;
        const prepared = await prepareArrays(grid, requestedMs, nowMs, gridBytes, nbmBytes, activeGridMetLimitMs);
        const nbmAge = nowMs - requestedMs;
        const gridAge = nowMs - prepared.selected.validDayMs;
        known = {
          requestedTimeMs: requestedMs,
          nbmValidHourMs: requestedMs,
          gridMetValidDayMs: prepared.selected.validDayMs,
          nbmAgeMs: nbmAge,
          gridMetAgeMs: gridAge,
          burnableValid: prepared.valid,
          burnableTotal: prepared.burnable,
          coveragePct: prepared.burnable ? prepared.valid / prepared.burnable * 100 : 100,
          provenance: provenance(requestedMs, nbmAge, prepared.selected.validDayMs, gridAge),
          livePolicy: options.replayId ? manifest!.livePolicy : livePolicy,
          gridMetFreshnessLimitMs: activeGridMetLimitMs,
        };
        if (prepared.selectionError) throw prepared.selectionError;
        if (options.replayId) {
          if (!manifest || manifest.gridMetValidDayMs !== prepared.selected.validDayMs || !sameLattice(manifest.reconstruction.gridMetDecodedLattice, prepared.gridMetLattice) || !sameLattice(manifest.reconstruction.nbmRequestedLattice, prepared.nbmRequestedLattice) || !sameLattice(manifest.reconstruction.nbmReturnedLattice, prepared.nbmReturnedLattice)) throw new SnapshotUnavailableError('snapshot source geometry/time identity does not match retained bytes');
        } else {
          if (nbmAge > NBM_FRESH_MS) throw new Error('Open-Meteo/NFDRS4 1-hour and 10-hour moisture is stale beyond 2 hours');
          if (gridAge > gridMetFreshnessLimitMs) throw new Error(`gridMET 100-hour moisture is stale beyond ${gridMetFreshnessLimitMs / 3_600_000} hours`);
        }
        if (prepared.valid !== prepared.burnable) throw new Error(`Dead-fuel moisture coverage ${prepared.valid}/${prepared.burnable} burnable cells is incomplete`);
        if (!options.replayId) {
          const gridHash = await sha256(gridBytes);
          const nbmHash = await sha256(nbmBytes);
          const liveManifest: MoistureManifest = {
            schemaVersion: MOISTURE_SCHEMA_VERSION,
            id: canonicalMoistureSnapshotId(requestedMs, gridHash, nbmHash, livePolicy),
            requestedTimeMs: requestedMs,
            nbmValidHourMs: requestedMs,
            gridMetValidDayMs: prepared.selected.validDayMs,
            livePolicy,
            gridMetFreshnessLimitMs,
            gridMet: { requestUrl: gridUrl, sha256: gridHash, byteLength: gridBytes.byteLength },
            openMeteo: { requestUrl: nbmUrl, sha256: nbmHash, byteLength: nbmBytes.byteLength },
            nelsonVersion: NELSON_IMPLEMENTATION,
            geometry: expectedGeometry,
            createdMs: nowMs,
            reconstruction: {
              gridMetVariable: 'dead_fuel_moisture_100hr',
              gridMetFormat: 'CDF-1',
              gridMetScaleFactor: 0.1,
              gridMetFillValue: 32767,
              gridMetCellDegrees: GRIDMET_CELL_DEGREES,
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
              nbmRequestedLattice: prepared.nbmRequestedLattice,
              nbmReturnedLattice: prepared.nbmReturnedLattice,
              gridMetDecodedLattice: prepared.gridMetLattice,
            },
          };
          manifest = liveManifest;
          await storage.save(liveManifest, gridBytes, nbmBytes);
        }
        grid.deadFuelMoisture1hPct.set(prepared.one);
        grid.deadFuelMoisture10hPct.set(prepared.ten);
        grid.deadFuelMoisture100hPct.set(prepared.hundred);
        const storedPolicy = options.replayId ? manifest!.livePolicy : livePolicy;
        completed = copyPreparedProviderResult({
          providerId: 'gridmet-nbm-nelson',
          providerVersion: `gridmet-nbm-${NELSON_IMPLEMENTATION}`,
          source: {
            name: options.replayId ? 'Retained gridMET + Open-Meteo/NFDRS4 moisture inputs' : 'gridMET + Open-Meteo NCEP NBM/NFDRS4 dead-fuel moisture',
            mode: options.replayId ? 'replay' : 'live',
            url: `${gridUrl} · ${nbmUrl}`,
          },
          requestedAtMs: options.replayId ? manifest!.createdMs : requestedAtMs,
          retrievedAtMs: options.replayId ? manifest!.createdMs : Date.now(),
          validTimesMs: [...new Set([prepared.selected.validDayMs, requestedMs])].sort((a, b) => a - b),
          coverage: { coveredCells: prepared.valid, totalCells: prepared.burnable || grid.size, percent: 100 },
          resolution: { x: grid.cellSizeM, y: grid.cellSizeM, unit: 'simulation-cell' },
          nodata: { count: 0, value: null },
          captureFreshness: { validTimeMs: prepared.selected.validDayMs, maxAgeMs: gridMetFreshnessLimitMs },
          configurationIdentity: `${gridUrl}|${nbmUrl}|${storedPolicy}`,
          rawArtifacts: [
            { role: 'gridmet-netcdf', contentType: 'application/x-netcdf', sourceUrl: gridUrl, bytes: gridBytes },
            { role: 'open-meteo-nbm-json', contentType: 'application/json', sourceUrl: nbmUrl, bytes: nbmBytes },
          ],
        });
        const readiness = options.replayId
          ? `REPLAY · retained inputs; current-age freshness exempt · original ${storedPolicy.toUpperCase()} LIVE policy`
          : storedPolicy === 'degraded'
            ? `DEGRADED LIVE · stale 100-hour gridMET accepted through ${DEGRADED_GRIDMET_MAX_AGE_MS / 3_600_000}H · NOT FOR OPERATIONAL DECISIONS`
            : 'VERIFIED LIVE · fresh composite';
        report({ mode: 'ready', detail: `${readiness} · ${prepared.valid}/${prepared.burnable} burnable cells · 100% coverage`, replay: Boolean(options.replayId), snapshotId: manifest!.id, ...known });
      } catch (error) {
        const replayError = options.replayId && !(error instanceof SnapshotUnavailableError) ? new SnapshotUnavailableError(error instanceof Error ? error.message : String(error)) : error;
        const unavailable = replayError instanceof SnapshotUnavailableError;
        report({ mode: unavailable ? 'replay-unavailable' : 'error', detail: replayError instanceof Error ? replayError.message : String(replayError), replay: Boolean(options.replayId), snapshotId: options.replayId ?? null, ...known });
        throw replayError;
      } finally {
        if (activeRequest === request) activeRequest = null;
      }
    },
    dispose() {
      activeRequest?.abort();
      activeRequest = null;
      completed = null;
    },
    prepared: () => completed ? copyPreparedProviderResult(completed) : null,
    takePrepared: () => {
      const result = completed;
      completed = null;
      return result;
    },
    releasePrepared: () => { completed = null; },
  };
}
