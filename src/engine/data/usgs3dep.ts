import { fromArrayBuffer } from 'geotiff';
import type { SimGrid } from '../grid';
import type { BBox } from '../types';
import { copyPreparedProviderResult, type LayerProvider, type PreparedProviderResult } from './providers';

export const USGS_3DEP_NAME = 'USGS 3DEP Bare Earth DEM Dynamic';
const IMAGE_SERVER =
  'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer';
const FETCH_TIMEOUT_MS = 20_000;
const MAX_REQUEST_DIMENSION = 2048;

export interface ElevationRaster {
  data: ArrayLike<number>;
  width: number;
  height: number;
  west: number;
  south: number;
  east: number;
  north: number;
  dLng: number;
  dLat: number;
  nodata: number | null;
  unit: 'meter';
}

export interface ElevationProvenance {
  source: typeof USGS_3DEP_NAME;
  retrievedAt: string;
  requestWidth: number;
  requestHeight: number;
  outputWidth: number;
  outputHeight: number;
  requestedExtent: BBox;
  returnedExtent: BBox;
  spacingLng: number;
  spacingLat: number;
  minM: number;
  maxM: number;
  effectiveSpacingXM: number;
  effectiveSpacingYM: number;
  validCells: number;
  totalCells: number;
}

export interface ElevationDataStatus {
  mode: 'loading' | 'ready' | 'error';
  detail: string;
  provenance?: ElevationProvenance;
}

export interface ElevationRequest {
  url: string;
  width: number;
  height: number;
  extent: BBox;
}

export interface ElevationSamples {
  values: Float32Array;
  minM: number;
  maxM: number;
  validCells: number;
}

/** Build one bounded F32 request with a one-cell collar for strict bilinear neighborhoods. */
export function build3depExportRequest(grid: Pick<SimGrid, 'bbox' | 'rows' | 'cols'>): ElevationRequest {
  const dLng = (grid.bbox.east - grid.bbox.west) / grid.cols;
  const dLat = (grid.bbox.north - grid.bbox.south) / grid.rows;
  const extent = {
    west: grid.bbox.west - dLng,
    south: grid.bbox.south - dLat,
    east: grid.bbox.east + dLng,
    north: grid.bbox.north + dLat,
  };
  const width = Math.min(MAX_REQUEST_DIMENSION, grid.cols + 2);
  const height = Math.min(MAX_REQUEST_DIMENSION, grid.rows + 2);
  const params = new URLSearchParams({
    bbox: `${extent.west},${extent.south},${extent.east},${extent.north}`,
    bboxSR: '4326',
    imageSR: '4326',
    size: `${width},${height}`,
    format: 'tiff',
    pixelType: 'F32',
    interpolation: 'RSP_BilinearInterpolation',
    adjustAspectRatio: 'false',
    mosaicRule: JSON.stringify({ mosaicMethod: 'esriMosaicAttribute', sortField: 'Best' }),
    f: 'image',
  });
  return { url: `${IMAGE_SERVER}/exportImage?${params}`, width, height, extent };
}

interface RawFileDirectory {
  hasTag(name: string): boolean;
  getValue(name: string): unknown;
}

function optionalNumericTag(
  directory: RawFileDirectory,
  name: string,
  length: number,
): number[] | undefined {
  if (!directory.hasTag(name)) return undefined;
  const raw = directory.getValue(name);
  if (typeof raw !== 'object' || raw === null || !('length' in raw) || raw.length !== length) {
    throw new Error(`${name} must contain exactly ${length} values`);
  }
  const values = new Array<number>(length);
  for (let i = 0; i < length; i++) {
    const value = (raw as ArrayLike<unknown>)[i];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`${name} must contain only finite numbers`);
    }
    values[i] = value;
  }
  return values;
}

/** Decode one numeric, georeferenced GeoTIFF band. Elevation service values are documented meters. */
export async function decode3depGeoTiff(buffer: ArrayBuffer): Promise<ElevationRaster> {
  let image;
  try {
    const tiff = await fromArrayBuffer(buffer);
    image = await tiff.getImage();
  } catch (error) {
    throw new Error(`3DEP GeoTIFF decode failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  const width = image.getWidth();
  const height = image.getHeight();
  if (!Number.isSafeInteger(width) || width <= 0) throw new Error('3DEP GeoTIFF has invalid width');
  if (!Number.isSafeInteger(height) || height <= 0) throw new Error('3DEP GeoTIFF has invalid height');
  if (image.getSamplesPerPixel() !== 1) throw new Error('3DEP GeoTIFF must contain exactly one band');

  const directory = image.getFileDirectory() as unknown as RawFileDirectory;
  let originX: number;
  let originY: number;
  let stepX: number;
  let stepY: number;
  try {
    const hasTransformation = directory.hasTag('ModelTransformation');
    const hasTiepoint = directory.hasTag('ModelTiepoint');
    const hasPixelScale = directory.hasTag('ModelPixelScale');
    if (hasTransformation && (hasTiepoint || hasPixelScale)) {
      throw new Error('conflicting transformation and tiepoint/pixel-scale definitions');
    }

    if (hasTransformation) {
      const transformation = optionalNumericTag(directory, 'ModelTransformation', 16)!;
      if (
        transformation[1] !== 0 ||
        transformation[2] !== 0 ||
        transformation[4] !== 0 ||
        transformation[6] !== 0
      ) {
        throw new Error('ModelTransformation must not contain rotation or skew');
      }
      if (
        transformation[8] !== 0 ||
        transformation[9] !== 0 ||
        transformation[10] !== 1 ||
        transformation[11] !== 0 ||
        transformation[12] !== 0 ||
        transformation[13] !== 0 ||
        transformation[14] !== 0 ||
        transformation[15] !== 1
      ) {
        throw new Error('ModelTransformation must have identity Z and homogeneous terms');
      }
      originX = transformation[3];
      originY = transformation[7];
      stepX = transformation[0];
      stepY = transformation[5];
    } else {
      if (!hasTiepoint || !hasPixelScale) {
        throw new Error('ModelTiepoint and ModelPixelScale must both be present');
      }
      const tiepoint = optionalNumericTag(directory, 'ModelTiepoint', 6)!;
      const pixelScale = optionalNumericTag(directory, 'ModelPixelScale', 3)!;
      if (tiepoint[0] !== 0 || tiepoint[1] !== 0 || tiepoint[2] !== 0) {
        throw new Error('ModelTiepoint raster I/J/K offsets must be zero');
      }
      if (tiepoint[5] !== 0) {
        throw new Error('ModelTiepoint model Z must be zero');
      }
      if (pixelScale[0] <= 0 || pixelScale[1] <= 0 || pixelScale[2] < 0) {
        throw new Error('ModelPixelScale X/Y must be positive and Z must be nonnegative');
      }
      originX = tiepoint[3];
      originY = tiepoint[4];
      stepX = pixelScale[0];
      stepY = -pixelScale[1];
    }

    if (stepX <= 0) throw new Error('X step must be eastward');
    if (stepY >= 0) throw new Error('Y step must be north-up');
  } catch (error) {
    throw new Error(
      `3DEP GeoTIFF has incompatible embedded affine geometry: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const west = originX;
  const north = originY;
  const east = originX + stepX * width;
  const south = originY + stepY * height;
  if (![west, south, east, north].every(Number.isFinite) || !(east > west) || !(north > south)) {
    throw new Error('3DEP GeoTIFF has incompatible embedded affine geometry: invalid derived pixel-edge extent');
  }
  const dLng = stepX;
  const dLat = -stepY;

  const rawSampleFormat = directory.hasTag('SampleFormat') ? directory.getValue('SampleFormat') : 1;
  const sampleFormatValue =
    typeof rawSampleFormat === 'object' && rawSampleFormat !== null && 'length' in rawSampleFormat
      ? (rawSampleFormat as ArrayLike<unknown>)[0]
      : rawSampleFormat;
  const sampleFormat = typeof sampleFormatValue === 'number' ? sampleFormatValue : Number.NaN;
  if (![1, 2, 3].includes(sampleFormat)) throw new Error('3DEP GeoTIFF band is not numeric');
  const metadata = await image.getGDALMetadata?.() as Record<string, string> | null | undefined;
  const declaredUnit = metadata?.UNITTYPE ?? metadata?.unit ?? metadata?.units;
  if (declaredUnit && !/^met(er|re)s?$/i.test(declaredUnit.trim())) {
    throw new Error(`3DEP GeoTIFF declares incompatible elevation unit '${declaredUnit}'`);
  }
  const nodataValue = image.getGDALNoData?.();
  const nodata = nodataValue == null ? null : Number(nodataValue);
  if (nodata !== null && !Number.isFinite(nodata)) throw new Error('3DEP GeoTIFF has invalid nodata metadata');

  const bands = await image.readRasters();
  if (bands.length !== 1 || bands[0].length !== width * height) {
    throw new Error('3DEP GeoTIFF band dimensions do not match its metadata');
  }
  return { data: bands[0], width, height, west, south, east, north, dLng, dLat, nodata, unit: 'meter' };
}

/**
 * Resample by geographic pixel centers. All four neighbors must be in range,
 * finite, and non-nodata. The returned temporary array is never partially installed.
 */
export function resample3depElevation(
  grid: Pick<SimGrid, 'bbox' | 'rows' | 'cols' | 'size'>,
  raster: ElevationRaster,
): ElevationSamples {
  const values = new Float32Array(grid.size);
  const dLngGrid = (grid.bbox.east - grid.bbox.west) / grid.cols;
  const dLatGrid = (grid.bbox.north - grid.bbox.south) / grid.rows;
  let invalid = 0;
  let minM = Number.POSITIVE_INFINITY;
  let maxM = Number.NEGATIVE_INFINITY;

  for (let row = 0; row < grid.rows; row++) {
    const lat = grid.bbox.north - (row + 0.5) * dLatGrid;
    const y = (raster.north - lat) / raster.dLat - 0.5;
    const y0 = Math.floor(y);
    const fy = y - y0;
    for (let col = 0; col < grid.cols; col++) {
      const lng = grid.bbox.west + (col + 0.5) * dLngGrid;
      const x = (lng - raster.west) / raster.dLng - 0.5;
      const x0 = Math.floor(x);
      const fx = x - x0;
      const target = row * grid.cols + col;
      if (x0 < 0 || y0 < 0 || x0 + 1 >= raster.width || y0 + 1 >= raster.height) {
        invalid++;
        continue;
      }
      const i00 = y0 * raster.width + x0;
      const a = raster.data[i00];
      const b = raster.data[i00 + 1];
      const c = raster.data[i00 + raster.width];
      const d = raster.data[i00 + raster.width + 1];
      if (
        !Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || !Number.isFinite(d) ||
        (raster.nodata !== null && (a === raster.nodata || b === raster.nodata || c === raster.nodata || d === raster.nodata))
      ) {
        invalid++;
        continue;
      }
      const top = a + (b - a) * fx;
      const bottom = c + (d - c) * fx;
      const value = top + (bottom - top) * fy;
      if (!Number.isFinite(value)) {
        invalid++;
        continue;
      }
      values[target] = value;
      if (value < minM) minM = value;
      if (value > maxM) maxM = value;
    }
  }
  if (invalid > 0) {
    const b = grid.bbox;
    throw new Error(
      `3DEP coverage invalid for ${invalid}/${grid.size} target cells in ` +
      `[${b.west},${b.south},${b.east},${b.north}]; returned ` +
      `[${raster.west},${raster.south},${raster.east},${raster.north}]`,
    );
  }
  return { values, minM, maxM, validCells: grid.size };
}

export async function fetch3depElevation(
  grid: Pick<SimGrid, 'bbox' | 'rows' | 'cols' | 'size'>,
): Promise<{ raster: ElevationRaster; samples: ElevationSamples; request: ElevationRequest; retrievedAt: string; rawBytes: ArrayBuffer }> {
  const request = build3depExportRequest(grid);
  const response = await fetch(request.url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  const contentType = response.headers.get('content-type') ?? '';
  if (!response.ok) throw new Error(`3DEP HTTP ${response.status}`);
  if (!contentType.toLowerCase().includes('tiff')) {
    let detail = '';
    if (contentType.toLowerCase().includes('json')) {
      try {
        const body = await response.json() as { error?: { message?: string; details?: string[] } };
        detail = body.error?.message ?? body.error?.details?.join('; ') ?? '';
      } catch { /* content validation below remains concrete */ }
    }
    throw new Error(`3DEP returned ${contentType || 'unknown content'} instead of GeoTIFF${detail ? `: ${detail}` : ''}`);
  }
  const rawBytes = await response.arrayBuffer();
  const raster = await decode3depGeoTiff(rawBytes);
  const samples = resample3depElevation(grid, raster);
  return { raster, samples, request, retrievedAt: new Date().toISOString(), rawBytes };
}

/** Mandatory provider: one request, temporary validation, then one atomic array install. */
export function usgs3depElevation(onStatus?: (status: ElevationDataStatus) => void): LayerProvider {
  let completed: PreparedProviderResult | null = null;
  return {
    id: 'elevation-usgs-3dep',
    source: { name: USGS_3DEP_NAME, mode: 'live', url: 'https://www.usgs.gov/3d-elevation-program' },
    async fill(grid) {
      completed = null;
      const requestedAtMs = Date.now();
      onStatus?.({ mode: 'loading', detail: 'Fetching mandatory USGS 3DEP Bare Earth elevation…' });
      try {
        const { raster, samples, request, retrievedAt, rawBytes } = await fetch3depElevation(grid);
        grid.elevation.set(samples.values);
        const midLatRad = ((raster.north + raster.south) * Math.PI) / 360;
        const effectiveSpacingXM = raster.dLng * 111_320 * Math.cos(midLatRad);
        const effectiveSpacingYM = raster.dLat * 111_320;
        const provenance: ElevationProvenance = {
          source: USGS_3DEP_NAME,
          retrievedAt,
          requestWidth: request.width,
          requestHeight: request.height,
          outputWidth: raster.width,
          outputHeight: raster.height,
          requestedExtent: request.extent,
          returnedExtent: { west: raster.west, south: raster.south, east: raster.east, north: raster.north },
          spacingLng: raster.dLng,
          spacingLat: raster.dLat,
          effectiveSpacingXM,
          effectiveSpacingYM,
          minM: samples.minM,
          maxM: samples.maxM,
          validCells: samples.validCells,
          totalCells: grid.size,
        };
        completed = copyPreparedProviderResult({
          providerId: 'usgs-3dep-bare-earth',
          providerVersion: '3dep-dynamic-f32-v1',
          source: { name: USGS_3DEP_NAME, mode: 'live', url: request.url },
          requestedAtMs,
          retrievedAtMs: Date.parse(retrievedAt),
          validTimesMs: [],
          coverage: { coveredCells: samples.validCells, totalCells: grid.size, percent: 100 },
          resolution: { x: effectiveSpacingXM, y: effectiveSpacingYM, unit: 'm' },
          nodata: { count: 0, value: raster.nodata },
          configurationIdentity: request.url,
          rawArtifacts: [{ role: 'geotiff', contentType: 'image/tiff', sourceUrl: request.url, bytes: rawBytes }],
        });
        onStatus?.({
          mode: 'ready',
          detail:
            `${USGS_3DEP_NAME} · retrieved ${retrievedAt} · request ${request.width}×${request.height} ` +
            `[${request.extent.west},${request.extent.south},${request.extent.east},${request.extent.north}] · ` +
            `output ${raster.width}×${raster.height} [${raster.west},${raster.south},${raster.east},${raster.north}] · ` +
            `${effectiveSpacingXM.toFixed(1)}×${effectiveSpacingYM.toFixed(1)} m spacing · ` +
            `${samples.minM.toFixed(1)}–${samples.maxM.toFixed(1)} m · ${samples.validCells}/${grid.size} cells (100% coverage)`,
          provenance,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        onStatus?.({ mode: 'error', detail: message });
        throw new Error(`Mandatory USGS 3DEP elevation failed: ${message}`);
      }
    },
    prepared: () => completed ? copyPreparedProviderResult(completed) : null,
    takePrepared: () => {
      const result = completed;
      completed = null;
      return result;
    },
    releasePrepared: () => { completed = null; },
    dispose: () => { completed = null; },
  };
}
