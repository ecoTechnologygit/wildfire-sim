import { fromArrayBuffer } from 'geotiff';
import type { SimGrid } from '../grid';
import { FUEL_BURNABLE } from '../types';
import { CROWN_MIXED_VINTAGE_PROVENANCE } from '../crown';
import { copyPreparedProviderResult, type DataSourceRef, type LayerProvider, type PreparedProviderResult } from './providers';

export const LF2022_CBH_IMAGE_SERVER = 'https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2022/LF2022_CBH_CONUS/ImageServer';
export const LF2022_CBH_METADATA_URL = `${LF2022_CBH_IMAGE_SERVER}?f=pjson`;
export const LF2022_CBH_SOURCE_URL = 'https://www.landfire.gov/fuel/cbh';
/** LANDFIRE CBH is encoded in decimetres (metres × 10); simulation storage is metres. */
export const LF2022_CBH_RAW_UNITS = 'metres × 10 (integer decimetres)' as const;
export const LF2022_CBH_UNIT_CITATION = `LANDFIRE Forest Canopy Base Height: “CBH unit measurements are meters * 10.” ${LF2022_CBH_SOURCE_URL}` as const;
export const LF2022_CBH_RAW_PER_METER = 10;
export const LF2022_CBH_NODATA = -9999;
const NATIVE_RESOLUTION_M = 30;
const NATIVE_RESOLUTION_TOLERANCE_M = .5;
const FETCH_TIMEOUT_MS = 20_000;
const MAX_REQUEST_SIZE = 2048;
const MIN_RAW_CBH = 0;
const MAX_RAW_CBH = 100;

export interface CbhDataStatus {
  readonly mode: 'loading' | 'ready' | 'unavailable';
  readonly detail: string;
  readonly coveredBurnableCells: number;
}

export interface CbhRaster {
  readonly data: Int16Array;
  readonly width: number;
  readonly height: number;
  readonly west: number;
  readonly north: number;
  readonly dLng: number;
  readonly dLat: number;
  readonly nodata: -9999;
}

interface FetchedCbhRaster extends CbhRaster {
  readonly metadataBytes: ArrayBuffer;
  readonly imageBytes: ArrayBuffer;
  readonly exportUrl: string;
}

interface CbhMetadataCapture {
  bytes: ArrayBuffer;
}

interface CbhServiceMetadata {
  readonly name: 'Landfire_LF2022/LF2022_CBH_CONUS';
  readonly pixelType: 'S16';
  readonly noDataValue: -9999;
  readonly noDataValues: readonly [-9999];
  readonly pixelSizeX: number;
  readonly pixelSizeY: number;
  readonly serviceDataType: 'esriImageServiceDataTypeThematic';
  readonly minValues: readonly [0];
  readonly maxValues: readonly [100];
}

const CBH_SOURCE: DataSourceRef = Object.freeze({
  name: 'LANDFIRE LF2022 CBH',
  mode: 'live',
  url: LF2022_CBH_IMAGE_SERVER,
  note: `${LF2022_CBH_RAW_UNITS} → m · ${LF2022_CBH_UNIT_CITATION} · ${CROWN_MIXED_VINTAGE_PROVENANCE}`,
});

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`LF2022 CBH ${label} is malformed`);
  return value as Record<string, unknown>;
}

/** Validates the official service contract that defines the raw CBH unit domain. */
export async function fetchLf2022CbhMetadata(abortSignal?: AbortSignal, capture?: CbhMetadataCapture): Promise<CbhServiceMetadata> {
  const response = await fetch(LF2022_CBH_METADATA_URL, { signal: abortSignal });
  if (!response.ok) throw new Error(`LF2022 CBH metadata HTTP ${response.status}`);
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('json')) throw new Error(`LF2022 CBH metadata returned ${contentType || 'unknown content'} instead of JSON`);
  const bytes = await response.arrayBuffer();
  let metadata: Record<string, unknown>;
  try {
    metadata = requireRecord(JSON.parse(new TextDecoder().decode(bytes)), 'service metadata');
  } catch (error) {
    throw new Error(`LF2022 CBH service metadata is invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (capture) capture.bytes = bytes;
  if (metadata.name !== 'Landfire_LF2022/LF2022_CBH_CONUS') throw new Error('LF2022 CBH service metadata has the wrong dataset identity');
  if (metadata.pixelType !== 'S16' || metadata.serviceDataType !== 'esriImageServiceDataTypeThematic') {
    throw new Error('LF2022 CBH service metadata must describe thematic S16 data');
  }
  if (metadata.noDataValue !== LF2022_CBH_NODATA || !Array.isArray(metadata.noDataValues)
    || metadata.noDataValues.length !== 1 || metadata.noDataValues[0] !== LF2022_CBH_NODATA) {
    throw new Error(`LF2022 CBH service metadata nodata must be ${LF2022_CBH_NODATA}`);
  }
  const pixelSizeX = metadata.pixelSizeX;
  const pixelSizeY = metadata.pixelSizeY;
  if (typeof pixelSizeX !== 'number' || typeof pixelSizeY !== 'number'
    || !Number.isFinite(pixelSizeX) || !Number.isFinite(pixelSizeY)
    || Math.abs(pixelSizeX - NATIVE_RESOLUTION_M) > NATIVE_RESOLUTION_TOLERANCE_M
    || Math.abs(pixelSizeY - NATIVE_RESOLUTION_M) > NATIVE_RESOLUTION_TOLERANCE_M) {
    throw new Error(`LF2022 CBH service metadata must declare ${NATIVE_RESOLUTION_M} m pixels`);
  }
  if (!Array.isArray(metadata.minValues) || metadata.minValues.length !== 1 || metadata.minValues[0] !== MIN_RAW_CBH
    || !Array.isArray(metadata.maxValues) || metadata.maxValues.length !== 1 || metadata.maxValues[0] !== MAX_RAW_CBH) {
    throw new Error(`LF2022 CBH service metadata must declare raw ${MIN_RAW_CBH}–${MAX_RAW_CBH} ${LF2022_CBH_RAW_UNITS}`);
  }
  return {
    name: 'Landfire_LF2022/LF2022_CBH_CONUS',
    pixelType: 'S16',
    noDataValue: LF2022_CBH_NODATA,
    noDataValues: [LF2022_CBH_NODATA],
    pixelSizeX,
    pixelSizeY,
    serviceDataType: 'esriImageServiceDataTypeThematic',
    minValues: [MIN_RAW_CBH],
    maxValues: [MAX_RAW_CBH],
  };
}

/**
 * Nearest-neighbour resampling with explicit integer-decimetre to metre
 * conversion. Returns the number of burnable cells without valid CBH.
 */
export function applyCbhRaster(grid: SimGrid, raster: CbhRaster): number {
  const dLngGrid = (grid.bbox.east - grid.bbox.west) / grid.cols;
  const dLatGrid = (grid.bbox.north - grid.bbox.south) / grid.rows;
  let uncoveredBurnable = 0;
  for (let row = 0; row < grid.rows; row++) {
    const lat = grid.bbox.north - (row + .5) * dLatGrid;
    const sourceRow = Math.floor((raster.north - lat) / raster.dLat);
    for (let col = 0; col < grid.cols; col++) {
      const lng = grid.bbox.west + (col + .5) * dLngGrid;
      const sourceCol = Math.floor((lng - raster.west) / raster.dLng);
      const index = row * grid.cols + col;
      const inRange = sourceRow >= 0 && sourceRow < raster.height && sourceCol >= 0 && sourceCol < raster.width;
      const raw = inRange ? raster.data[sourceRow * raster.width + sourceCol] : raster.nodata;
      const valid = raw !== raster.nodata && raw >= MIN_RAW_CBH && raw <= MAX_RAW_CBH;
      grid.canopyBaseHeightM[index] = valid ? raw / LF2022_CBH_RAW_PER_METER : Number.NaN;
      if (FUEL_BURNABLE[grid.fuel[index]] !== 0 && !valid) uncoveredBurnable++;
    }
  }
  return uncoveredBurnable;
}

export async function fetchLf2022Cbh(grid: SimGrid, abortSignal?: AbortSignal): Promise<FetchedCbhRaster> {
  const { west, south, east, north } = grid.bbox;
  const widthM = (east - west) * 111_320 * Math.cos((((north + south) * .5) * Math.PI) / 180);
  const heightM = (north - south) * 111_320;
  const requestWidth = Math.ceil(widthM / NATIVE_RESOLUTION_M);
  const requestHeight = Math.ceil(heightM / NATIVE_RESOLUTION_M);
  if (requestWidth > MAX_REQUEST_SIZE || requestHeight > MAX_REQUEST_SIZE) {
    throw new Error(`LF2022 CBH request exceeds ${MAX_REQUEST_SIZE}px native-30-m limit`);
  }
  const url = `${LF2022_CBH_IMAGE_SERVER}/exportImage?bbox=${west},${south},${east},${north}`
    + `&bboxSR=4326&imageSR=4326&size=${requestWidth},${requestHeight}`
    + '&format=tiff&pixelType=S16&interpolation=RSP_NearestNeighbor&f=image';
  const request = new AbortController();
  const abortRequest = () => request.abort();
  if (abortSignal?.aborted) abortRequest();
  else abortSignal?.addEventListener('abort', abortRequest, { once: true });
  const timeout = globalThis.setTimeout(abortRequest, FETCH_TIMEOUT_MS);
  const metadataCapture: CbhMetadataCapture = { bytes: new ArrayBuffer(0) };
  try {
    const [, response] = await Promise.all([
      fetchLf2022CbhMetadata(request.signal, metadataCapture),
      fetch(url, { signal: request.signal }),
    ]);
    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok) throw new Error(`LF2022 CBH HTTP ${response.status}`);
    if (!contentType.includes('tiff')) throw new Error(`LF2022 CBH returned ${contentType || 'unknown content'} instead of GeoTIFF`);
    const imageBytes = await response.arrayBuffer();
    const tiff = await fromArrayBuffer(imageBytes);
    const image = await tiff.getImage();
    const [westEdge, southEdge, eastEdge, northEdge] = image.getBoundingBox();
    if (!(eastEdge > westEdge) || !(northEdge > southEdge)) throw new Error('LF2022 CBH GeoTIFF is missing valid georeferencing');
    if (image.getSampleFormat(0) !== 2 || image.getBitsPerSample(0) !== 16) throw new Error('LF2022 CBH GeoTIFF must be thematic S16');
    const taggedNodata = image.getGDALNoData();
    if (taggedNodata !== null && taggedNodata !== undefined && Number(taggedNodata) !== LF2022_CBH_NODATA) {
      throw new Error(`LF2022 CBH GeoTIFF nodata conflicts with required ${LF2022_CBH_NODATA}`);
    }
    const values = (await image.readRasters())[0];
    if (!(values instanceof Int16Array)) throw new Error('LF2022 CBH GeoTIFF did not decode S16 values');
    const width = image.getWidth();
    const height = image.getHeight();
    if (values.length !== width * height) throw new Error('LF2022 CBH GeoTIFF sample size does not match georeferencing');
    for (let index = 0; index < values.length; index++) {
      const raw = values[index];
      if (raw !== LF2022_CBH_NODATA && (raw < MIN_RAW_CBH || raw > MAX_RAW_CBH)) {
        throw new Error(`LF2022 CBH GeoTIFF contains out-of-domain raw value ${raw}`);
      }
    }
    const raster: FetchedCbhRaster = {
      data: values,
      width,
      height,
      west: westEdge,
      north: northEdge,
      dLng: (eastEdge - westEdge) / width,
      dLat: (northEdge - southEdge) / height,
      nodata: LF2022_CBH_NODATA,
      metadataBytes: metadataCapture.bytes,
      imageBytes,
      exportUrl: url,
    };
    const centerLatRad = ((northEdge + southEdge) * .5 * Math.PI) / 180;
    const nativeX = raster.dLng * 111_320 * Math.cos(centerLatRad);
    const nativeY = raster.dLat * 111_320;
    if (Math.abs(nativeX - NATIVE_RESOLUTION_M) > NATIVE_RESOLUTION_TOLERANCE_M
      || Math.abs(nativeY - NATIVE_RESOLUTION_M) > NATIVE_RESOLUTION_TOLERANCE_M) {
      throw new Error(`LF2022 CBH requires native 30 m pixels; received ${nativeX.toFixed(2)} × ${nativeY.toFixed(2)} m`);
    }
    return raster;
  } finally {
    globalThis.clearTimeout(timeout);
    abortSignal?.removeEventListener('abort', abortRequest);
  }
}

/** Mandatory for crown diagnostics; failures never disable ordinary surface simulation. */
export function landfireCbh(onStatus?: (status: CbhDataStatus) => void): LayerProvider {
  let activeRequest: AbortController | null = null;
  let preparedResult: PreparedProviderResult | null = null;
  const abortActiveRequest = () => {
    activeRequest?.abort();
    activeRequest = null;
  };
  return {
    id: 'landfire-lf2022-cbh-conus',
    source: CBH_SOURCE,
    async fill(grid) {
      abortActiveRequest();
      preparedResult = null;
      const requestedAtMs = Date.now();
      const request = new AbortController();
      activeRequest = request;
      onStatus?.({ mode: 'loading', detail: `Fetching mandatory LF2022 CBH · ${CROWN_MIXED_VINTAGE_PROVENANCE}…`, coveredBurnableCells: 0 });
      try {
        const raster = await fetchLf2022Cbh(grid, request.signal);
        if (request.signal.aborted) return;
        const staged = new Float32Array(grid.size).fill(Number.NaN);
        const stagingGrid = { ...grid, canopyBaseHeightM: staged } as SimGrid;
        const uncovered = applyCbhRaster(stagingGrid, raster);
        if (uncovered > 0) throw new Error(`LF2022 CBH lacks complete coverage for ${uncovered} burnable cells`);
        if (request.signal.aborted) return;
        grid.canopyBaseHeightM.set(staged);
        let coveredBurnableCells = 0;
        for (let index = 0; index < grid.size; index++) {
          if (FUEL_BURNABLE[grid.fuel[index]] !== 0) coveredBurnableCells++;
        }
        // Complete-coverage guard above makes nodata truthfully zero inside the
        // declared burnable-cell coverage domain; -9999 documents the service sentinel.
        preparedResult = copyPreparedProviderResult({
          providerId: 'landfire-lf2022-cbh-conus',
          providerVersion: 'LF2022_CBH_CONUS',
          source: CBH_SOURCE,
          requestedAtMs,
          retrievedAtMs: Date.now(),
          validTimesMs: [],
          coverage: { coveredCells: coveredBurnableCells, totalCells: coveredBurnableCells, percent: 100 },
          resolution: { x: NATIVE_RESOLUTION_M, y: NATIVE_RESOLUTION_M, unit: 'm' },
          nodata: { count: 0, value: LF2022_CBH_NODATA },
          configurationIdentity: JSON.stringify([
            'EPSG:4326', grid.rows, grid.cols, grid.cellSizeM,
            grid.bbox.west, grid.bbox.south, grid.bbox.east, grid.bbox.north,
          ]),
          rawArtifacts: [
            { role: 'service-metadata', contentType: 'application/json', sourceUrl: LF2022_CBH_METADATA_URL, bytes: raster.metadataBytes },
            { role: 'cbh-geotiff', contentType: 'image/tiff', sourceUrl: raster.exportUrl, bytes: raster.imageBytes },
          ],
        });
        onStatus?.({
          mode: 'ready',
          detail: `LF2022 CBH · 30 m native · ${LF2022_CBH_RAW_UNITS} → m · ${CROWN_MIXED_VINTAGE_PROVENANCE}`,
          coveredBurnableCells,
        });
      } catch (error) {
        preparedResult = null;
        onStatus?.({ mode: 'unavailable', detail: `${error instanceof Error ? error.message : String(error)} · ${CROWN_MIXED_VINTAGE_PROVENANCE}`, coveredBurnableCells: 0 });
        throw error;
      } finally {
        if (activeRequest === request) activeRequest = null;
      }
    },
    prepared() {
      return preparedResult ? copyPreparedProviderResult(preparedResult) : null;
    },
    takePrepared() {
      const result = preparedResult;
      preparedResult = null;
      return result;
    },
    releasePrepared() { preparedResult = null; },
    dispose() {
      abortActiveRequest();
      preparedResult = null;
    },
  };
}
