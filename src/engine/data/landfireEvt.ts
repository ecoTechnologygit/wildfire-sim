import { fromArrayBuffer } from 'geotiff';
import { FUEL_BURNABLE } from '../types';
import type { SimGrid } from '../grid';
import { isDouglasFirEligibleEvt } from '../spotting';
import { copyPreparedProviderResult, type LayerProvider, type PreparedProviderResult } from './providers';

export const LF2024_EVT_IMAGE_SERVER = 'https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_EVT_CONUS/ImageServer';
export const LF2024_EVT_METADATA_URL = `${LF2024_EVT_IMAGE_SERVER}?f=pjson`;
const FETCH_TIMEOUT_MS = 20_000;
const MAX_REQUEST_SIZE = 2048;
const EVT_NODATA = -9999;
const NATIVE_RESOLUTION_M = 30;
const NATIVE_RESOLUTION_TOLERANCE_M = .5;

export interface EvtDataStatus {
  mode: 'loading' | 'ready' | 'unavailable';
  detail: string;
  eligibleCells: number;
  uncalibratedCells: number;
}

export interface EvtRaster {
  data: Int16Array;
  width: number;
  height: number;
  west: number;
  north: number;
  dLng: number;
  dLat: number;
  nodata: number;
}

interface FetchedEvtRaster extends EvtRaster {
  readonly rawImageBytes: ArrayBuffer;
  readonly rawMetadataBytes: ArrayBuffer;
  readonly sourceUrl: string;
  readonly retrievedAtMs: number;
}

interface EvtServiceMetadata {
  readonly pixelType: 'S16';
  readonly noDataValue: -9999;
  readonly noDataValues: readonly [-9999];
  readonly pixelSizeX: number;
  readonly pixelSizeY: number;
  readonly serviceDataType: 'esriImageServiceDataTypeThematic';
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`LF2024 EVT ${label} is malformed`);
  return value as Record<string, unknown>;
}

async function fetchLf2024EvtMetadata(abortSignal?: AbortSignal): Promise<{ metadata: EvtServiceMetadata; rawBytes: ArrayBuffer }> {
  const response = await fetch(LF2024_EVT_METADATA_URL, { signal: abortSignal });
  if (!response.ok) throw new Error(`LF2024 EVT metadata HTTP ${response.status}`);
  const rawBytes = await response.arrayBuffer();
  let metadata: Record<string, unknown>;
  try {
    metadata = record(JSON.parse(new TextDecoder().decode(rawBytes)), 'service metadata');
  } catch (error) {
    throw new Error(`LF2024 EVT service metadata is invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (metadata.pixelType !== 'S16' || metadata.serviceDataType !== 'esriImageServiceDataTypeThematic') {
    throw new Error('LF2024 EVT service metadata must describe thematic S16 data');
  }
  if (metadata.noDataValue !== EVT_NODATA || !Array.isArray(metadata.noDataValues) || metadata.noDataValues.length !== 1 || metadata.noDataValues[0] !== EVT_NODATA) {
    throw new Error(`LF2024 EVT service metadata nodata must be ${EVT_NODATA}`);
  }
  const pixelSizeX = metadata.pixelSizeX;
  const pixelSizeY = metadata.pixelSizeY;
  if (typeof pixelSizeX !== 'number' || typeof pixelSizeY !== 'number' || !Number.isFinite(pixelSizeX) || !Number.isFinite(pixelSizeY)
    || Math.abs(pixelSizeX - NATIVE_RESOLUTION_M) > NATIVE_RESOLUTION_TOLERANCE_M || Math.abs(pixelSizeY - NATIVE_RESOLUTION_M) > NATIVE_RESOLUTION_TOLERANCE_M) {
    throw new Error(`LF2024 EVT service metadata must declare ${NATIVE_RESOLUTION_M} m pixels`);
  }
  return { metadata: { pixelType: 'S16', noDataValue: EVT_NODATA, noDataValues: [EVT_NODATA], pixelSizeX, pixelSizeY, serviceDataType: 'esriImageServiceDataTypeThematic' }, rawBytes };
}

/** Georeferenced nearest-neighbour EVT resampling; returns burnable cells without valid coverage. */
export function applyEvtRaster(grid: SimGrid, raster: EvtRaster): number {
  const dLngGrid = (grid.bbox.east - grid.bbox.west) / grid.cols;
  const dLatGrid = (grid.bbox.north - grid.bbox.south) / grid.rows;
  let uncoveredBurnable = 0;
  for (let r = 0; r < grid.rows; r++) {
    const lat = grid.bbox.north - (r + .5) * dLatGrid;
    const sourceRow = Math.floor((raster.north - lat) / raster.dLat);
    for (let c = 0; c < grid.cols; c++) {
      const lng = grid.bbox.west + (c + .5) * dLngGrid;
      const sourceCol = Math.floor((lng - raster.west) / raster.dLng);
      const i = r * grid.cols + c;
      const valid = sourceRow >= 0 && sourceRow < raster.height && sourceCol >= 0 && sourceCol < raster.width;
      const value = valid ? raster.data[sourceRow * raster.width + sourceCol] : raster.nodata;
      grid.evt[i] = value;
      if (FUEL_BURNABLE[grid.fuel[i]] !== 0 && value === raster.nodata) uncoveredBurnable++;
    }
  }
  return uncoveredBurnable;
}

export async function fetchLf2024Evt(grid: SimGrid, abortSignal?: AbortSignal): Promise<FetchedEvtRaster> {
  const { west, south, east, north } = grid.bbox;
  const widthM = (east - west) * 111_320 * Math.cos((((north + south) / 2) * Math.PI) / 180);
  const heightM = (north - south) * 111_320;
  const requestWidth = Math.ceil(widthM / NATIVE_RESOLUTION_M);
  const requestHeight = Math.ceil(heightM / NATIVE_RESOLUTION_M);
  if (requestWidth > MAX_REQUEST_SIZE || requestHeight > MAX_REQUEST_SIZE) {
    throw new Error(`LF2024 EVT request exceeds ${MAX_REQUEST_SIZE}px native-30-m limit`);
  }
  const url = `${LF2024_EVT_IMAGE_SERVER}/exportImage?bbox=${west},${south},${east},${north}` +
    `&bboxSR=4326&imageSR=4326&size=${requestWidth},${requestHeight}&format=tiff&pixelType=S16&interpolation=RSP_NearestNeighbor&adjustAspectRatio=false&f=image`;
  const request = new AbortController();
  const abortRequest = () => request.abort();
  if (abortSignal?.aborted) abortRequest();
  else abortSignal?.addEventListener('abort', abortRequest, { once: true });
  const timeout = globalThis.setTimeout(abortRequest, FETCH_TIMEOUT_MS);
  try {
    const [metadataResult, response] = await Promise.all([fetchLf2024EvtMetadata(request.signal), fetch(url, { signal: request.signal })]);
    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok) throw new Error(`LF2024 EVT HTTP ${response.status}`);
    if (!contentType.includes('tiff')) throw new Error(`LF2024 EVT returned ${contentType || 'unknown content'} instead of GeoTIFF`);
    const rawImageBytes = await response.arrayBuffer();
    const tiff = await fromArrayBuffer(rawImageBytes);
    const image = await tiff.getImage();
    const [westEdge, southEdge, eastEdge, northEdge] = image.getBoundingBox();
    if (!(eastEdge > westEdge) || !(northEdge > southEdge)) throw new Error('LF2024 EVT GeoTIFF is missing valid georeferencing');
    if (image.getSampleFormat(0) !== 2 || image.getBitsPerSample(0) !== 16) throw new Error('LF2024 EVT GeoTIFF must be thematic S16');
    const taggedNodata = image.getGDALNoData();
    if (taggedNodata !== null && taggedNodata !== undefined && Number(taggedNodata) !== EVT_NODATA) {
      throw new Error(`LF2024 EVT GeoTIFF nodata conflicts with required ${EVT_NODATA}`);
    }
    const nodata = EVT_NODATA;
    const values = (await image.readRasters())[0];
    if (!(values instanceof Int16Array)) throw new Error('LF2024 EVT GeoTIFF did not decode S16 values');
    const width = image.getWidth(); const height = image.getHeight();
    if (values.length !== width * height) throw new Error('LF2024 EVT GeoTIFF sample size does not match georeferencing');
    const raster = { data: values, width, height, west: westEdge, north: northEdge, dLng: (eastEdge - westEdge) / width, dLat: (northEdge - southEdge) / height, nodata, rawImageBytes, rawMetadataBytes: metadataResult.rawBytes, sourceUrl: url, retrievedAtMs: Date.now() };
    const centerLatRad = ((northEdge + southEdge) * .5 * Math.PI) / 180;
    const nativeX = raster.dLng * 111_320 * Math.cos(centerLatRad);
    const nativeY = raster.dLat * 111_320;
    if (Math.abs(nativeX - NATIVE_RESOLUTION_M) > NATIVE_RESOLUTION_TOLERANCE_M || Math.abs(nativeY - NATIVE_RESOLUTION_M) > NATIVE_RESOLUTION_TOLERANCE_M) {
      throw new Error(`LF2024 EVT requires native 30 m pixels; received ${nativeX.toFixed(2)} × ${nativeY.toFixed(2)} m`);
    }
    return raster;
  } finally {
    globalThis.clearTimeout(timeout);
    abortSignal?.removeEventListener('abort', abortRequest);
  }
}

/** Mandatory companion to LF2024 FBFM40. Failure disables spotting only; it never invents eligibility. */
export function landfireEvt(onStatus?: (status: EvtDataStatus) => void): LayerProvider {
  let activeRequest: AbortController | null = null;
  let completed: PreparedProviderResult | null = null;
  const abortActiveRequest = () => {
    activeRequest?.abort();
    activeRequest = null;
  };
  return {
    id: 'spotting-evt-landfire',
    source: { name: 'LANDFIRE LF2024 EVT', mode: 'live', url: LF2024_EVT_IMAGE_SERVER, note: 'Mandatory 30 m S16 thematic eligibility raster for research-only spotting.' },
    async fill(grid) {
      abortActiveRequest();
      completed = null;
      const request = new AbortController();
      const requestedAtMs = Date.now();
      activeRequest = request;
      onStatus?.({ mode: 'loading', detail: 'Fetching mandatory LF2024 EVT eligibility…', eligibleCells: 0, uncalibratedCells: 0 });
      try {
        const raster = await fetchLf2024Evt(grid, request.signal);
        const uncovered = applyEvtRaster(grid, raster);
        if (uncovered > 0) throw new Error(`LF2024 EVT lacks complete coverage for ${uncovered} burnable cells`);
        let eligibleCells = 0;
        let uncalibratedCells = 0;
        for (let i = 0; i < grid.size; i++) {
          if (FUEL_BURNABLE[grid.fuel[i]] === 0) continue;
          if (isDouglasFirEligibleEvt(grid.evt[i])) eligibleCells++;
          else uncalibratedCells++;
        }
        completed = copyPreparedProviderResult({
          providerId: 'landfire-lf2024-evt',
          providerVersion: 'LF2024-EVT-v1',
          source: { name: 'LANDFIRE LF2024 EVT', mode: 'live', url: raster.sourceUrl },
          requestedAtMs,
          retrievedAtMs: raster.retrievedAtMs,
          validTimesMs: [],
          coverage: { coveredCells: grid.size, totalCells: grid.size, percent: 100 },
          resolution: { x: 30, y: 30, unit: 'm' },
          nodata: { count: 0, value: raster.nodata },
          configurationIdentity: `${LF2024_EVT_METADATA_URL}|${raster.sourceUrl}`,
          rawArtifacts: [
            { role: 'service-metadata', contentType: 'application/json', sourceUrl: LF2024_EVT_METADATA_URL, bytes: raster.rawMetadataBytes },
            { role: 'geotiff', contentType: 'image/tiff', sourceUrl: raster.sourceUrl, bytes: raster.rawImageBytes },
          ],
        });
        onStatus?.({ mode: 'ready', detail: 'LF2024 EVT · 30 m native · GROUP-LEVEL ELIGIBILITY', eligibleCells, uncalibratedCells });
      } catch (error) {
        onStatus?.({ mode: 'unavailable', detail: error instanceof Error ? error.message : String(error), eligibleCells: 0, uncalibratedCells: 0 });
        throw error;
      } finally {
        if (activeRequest === request) activeRequest = null;
      }
    },
    dispose() {
      abortActiveRequest();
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
