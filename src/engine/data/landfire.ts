import { fromArrayBuffer } from 'geotiff';
import { FBFM, FUEL_BY_CODE } from '../types';
import { copyPreparedProviderResult, type LayerProvider, type PreparedProviderResult } from './providers';
import type { SimGrid } from '../grid';

/**
 * Live fuel provider: LANDFIRE LF2024 FBFM40 via the public ArcGIS
 * ImageServer (CORS `*`, no API key).
 *
 * ArcGIS `exportImage` FITS the requested bbox inside the requested size while
 * preserving degree aspect — it EXPANDS the short axis instead of stretching
 * pixels (measured: ±1.8 km of extra latitude on the default 12 km grid), so
 * the returned extent NEVER matches the request exactly. We therefore trust
 * only the GeoTIFF's embedded georeferencing: `applyFbfmRaster` maps every
 * grid-cell center to its source pixel (nearest neighbor) using the raster's
 * own origin and pixel scale.
 *
 * Coverage is CONUS. A live request must completely prepare before its
 * private generation can publish; offline recovery is supplied by an explicit
 * captured complete profile, never by an invented fuel mosaic.
 */
const IMAGE_SERVER =
  'https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_FBFM40_CONUS/ImageServer';
const FETCH_TIMEOUT_MS = 20_000;
const MAX_REQUEST_SIZE = 2048;

export interface FuelDataStatus {
  mode: 'loading' | 'live' | 'replay' | 'error';
  detail: string;
}

/** Decoded FBFM40 raster with its TRUE georeferencing (from the GeoTIFF). */
export interface FbfmRaster {
  data: ArrayLike<number>;
  width: number;
  height: number;
  /** Geographic edges of the raster (WGS84 degrees). */
  west: number;
  north: number;
  /** Per-pixel step in degrees (both positive). */
  dLng: number;
  dLat: number;
}

interface FetchedFbfmRaster extends FbfmRaster {
  readonly rawBytes: ArrayBuffer;
  readonly sourceUrl: string;
  readonly retrievedAtMs: number;
}

/**
 * Nearest-neighbor resample of the raster onto the grid, by geography.
 * Cell centers outside the raster, and codes the catalog does not know
 * (nodata, ocean, off-CONUS), become barren — unburnable, never bogus.
 * Pure and exported for tests.
 */
export function applyFbfmRaster(grid: SimGrid, raster: FbfmRaster): number {
  const { west, north } = grid.bbox;
  const dLngGrid = (grid.bbox.east - grid.bbox.west) / grid.cols;
  const dLatGrid = (grid.bbox.north - grid.bbox.south) / grid.rows;
  const barren = FBFM.NB9;
  let unknown = 0;

  for (let r = 0; r < grid.rows; r++) {
    const lat = north - (r + 0.5) * dLatGrid;
    const sr = Math.floor((raster.north - lat) / raster.dLat);
    const rowOffset = sr * raster.width;
    const rowInRange = sr >= 0 && sr < raster.height;
    for (let c = 0; c < grid.cols; c++) {
      const lng = west + (c + 0.5) * dLngGrid;
      const sc = Math.floor((lng - raster.west) / raster.dLng);
      const i = r * grid.cols + c;
      if (rowInRange && sc >= 0 && sc < raster.width) {
        const code = raster.data[rowOffset + sc];
        if (FUEL_BY_CODE[code]) {
          grid.fuel[i] = code;
          continue;
        }
      }
      grid.fuel[i] = barren;
      unknown++;
    }
  }
  return unknown;
}

export async function fetchFbfm40(grid: SimGrid, signal?: AbortSignal): Promise<FetchedFbfmRaster> {
  const { west, south, east, north } = grid.bbox;
  // Because the server fits the bbox inside `size` preserving degree aspect,
  // a square request sized by the LONGER degree axis comes back at ~native
  // (30 m) resolution on BOTH axes; applyFbfmRaster crops the excess.
  const dLngDeg = (east - west) / grid.cols;
  const dLatDeg = (north - south) / grid.rows;
  const size = Math.min(
    MAX_REQUEST_SIZE,
    Math.ceil(Math.max(grid.cols, (grid.rows * dLngDeg) / dLatDeg)),
  );
  const url =
    `${IMAGE_SERVER}/exportImage?bbox=${west},${south},${east},${north}` +
    `&bboxSR=4326&imageSR=4326&size=${size},${size}` +
    '&format=tiff&pixelType=S16&interpolation=RSP_NearestNeighbor&f=image';

  const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]) : AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  const contentType = res.headers.get('content-type') ?? '';
  if (!res.ok) throw new Error(`LANDFIRE HTTP ${res.status}`);
  // ArcGIS quirk: errors come back as HTTP 200 with a JSON body.
  if (!contentType.includes('tiff')) {
    throw new Error(`LANDFIRE returned ${contentType || 'unknown content'} instead of a GeoTIFF`);
  }

  const rawBytes = await res.arrayBuffer();
  const tiff = await fromArrayBuffer(rawBytes);
  const image = await tiff.getImage();
  const [minX, minY, maxX, maxY] = image.getBoundingBox();
  const width = image.getWidth();
  const height = image.getHeight();
  if (!(maxX > minX) || !(maxY > minY)) {
    throw new Error('LANDFIRE GeoTIFF is missing georeferencing');
  }
  const rasters = await image.readRasters();
  return {
    data: rasters[0] as Int16Array,
    width,
    height,
    west: minX,
    north: maxY,
    dLng: (maxX - minX) / width,
    dLat: (maxY - minY) / height,
    rawBytes,
    sourceUrl: url,
    retrievedAtMs: Date.now(),
  };
}

/**
 * Live-only LANDFIRE provider. It stages decoded raster data and commits it
 * only after the complete request succeeds; failures reject the private
 * generation so recovery remains an explicit operator choice.
 */
export function landfireFuel(onStatus?: (status: FuelDataStatus) => void): LayerProvider {
  let activeRequest: AbortController | null = null;
  let completed: PreparedProviderResult | null = null;
  return {
    id: 'fuel-landfire',
    source: { name: 'LANDFIRE LF2024 FBFM40', mode: 'live', url: 'https://landfire.gov/fuel/fbfm40' },
    async fill(grid) {
      activeRequest?.abort();
      completed = null;
      const request = new AbortController();
      const requestedAtMs = Date.now();
      activeRequest = request;
      onStatus?.({ mode: 'loading', detail: 'Fetching complete LANDFIRE FBFM40…' });
      try {
        const raster = await fetchFbfm40(grid, request.signal);
        if (request.signal.aborted) return;
        const staged = new Uint8Array(grid.size);
        const stagingGrid = { ...grid, fuel: staged } as SimGrid;
        const unknown = applyFbfmRaster(stagingGrid, raster);
        if (request.signal.aborted) return;
        grid.fuel.set(staged);
        completed = copyPreparedProviderResult({
          providerId: 'landfire-lf2024-fbfm40',
          providerVersion: 'LF2024-FBFM40-v1',
          source: { name: 'LANDFIRE LF2024 FBFM40', mode: 'live', url: raster.sourceUrl },
          requestedAtMs,
          retrievedAtMs: raster.retrievedAtMs,
          validTimesMs: [],
          coverage: { coveredCells: grid.size, totalCells: grid.size, percent: 100 },
          resolution: { x: raster.dLng, y: raster.dLat, unit: 'degree' },
          nodata: { count: unknown, value: null },
          normalization: { decision: unknown > 0 ? 'unknown-to-barren' : 'none', affectedCells: unknown, replacementValue: unknown > 0 ? FBFM.NB9 : null },
          configurationIdentity: raster.sourceUrl,
          rawArtifacts: [{ role: 'geotiff', contentType: 'image/tiff', sourceUrl: raster.sourceUrl, bytes: raster.rawBytes }],
        });
        const pct = ((100 * unknown) / grid.size).toFixed(0);
        onStatus?.({ mode: 'live', detail: unknown > 0 ? `LF2024 · ${pct}% unknown/off-coverage → barren` : 'LF2024 · 30 m native' });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        onStatus?.({ mode: 'error', detail });
        throw error;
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
