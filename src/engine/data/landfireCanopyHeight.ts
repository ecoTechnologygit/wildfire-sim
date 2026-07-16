import { sha256 } from './moistureStorage';
import type { BBox } from '../types';
export const LF2022_CH_DATASET = 'LF2022_CH_CONUS';
export const LF2022_CH_NATIVE_RESOLUTION_M = 30;
export const LF2022_CH_PIXEL_TYPE = 'S16' as const;
export const LF2022_CH_NODATA = -9999;
export const LF2022_CH_RAW_UNITS = 'metres × 10' as const;
/** Exact official GeoTIFF delivery types; generic binary/application/octet-stream is rejected. */
export const LF2022_CH_OFFICIAL_CONTENT_TYPES: readonly string[] = Object.freeze(['image/tiff', 'application/geotiff']);
export interface CanopyHeightMetadata { readonly dataset: 'LF2022_CH_CONUS'; readonly pixelType: 'S16'; readonly nodata: -9999; readonly resolutionM: 30; readonly units: 'metres × 10'; readonly crs: string; readonly width: number; readonly height: number; readonly west: number; readonly south: number; readonly east: number; readonly north: number; readonly sourceUrl: string; readonly earthdataProduct: string; readonly geotransform: readonly [number, number, number, number, number, number]; readonly sourceCellIds: readonly string[]; readonly sourceCoverage: string; }
export interface CanopyHeightImport { readonly metadata: CanopyHeightMetadata; readonly rawBytes: ArrayBuffer; readonly rawSha256: string; readonly rawValues: Int16Array; readonly heightM: Float32Array; }
function reject(detail: string): never { throw new Error(`LF2022 canopy height rejected: ${detail}`); }
function finite(value: unknown, label: string): number { if (typeof value !== 'number' || !Number.isFinite(value)) reject(`${label} is not finite`); return value; }
export async function validateLf2022CanopyHeight(input: { readonly metadata: CanopyHeightMetadata; readonly rawBytes: ArrayBuffer; readonly rawValues: readonly number[]; readonly targetBbox?: BBox; readonly contentType?: string; readonly expectedSha256?: string; readonly declaredByteLength?: number; readonly qa?: readonly number[]; readonly sourceCellIds?: readonly string[]; readonly credential?: unknown; readonly token?: unknown }): Promise<CanopyHeightImport> {
  if (input.credential !== undefined || input.token !== undefined) reject('credentials/tokens are not accepted in offline imports');
  const m = input.metadata;
  if (m.dataset !== LF2022_CH_DATASET || m.pixelType !== LF2022_CH_PIXEL_TYPE || m.nodata !== LF2022_CH_NODATA || m.resolutionM !== LF2022_CH_NATIVE_RESOLUTION_M || m.units !== LF2022_CH_RAW_UNITS || !m.crs || !m.sourceUrl || !m.earthdataProduct) reject('dataset/pixel/nodata/unit/source metadata mismatch');
  if (!(m.west < m.east && m.south < m.north) || m.west < -180 || m.east > 180 || m.south < -90 || m.north > 90) reject('georeferencing bounds invalid');
  if (!m.sourceCoverage || m.sourceCoverage !== `${m.west},${m.south},${m.east},${m.north}`) reject('source coverage metadata does not bind to raster bounds');
  if (!Array.isArray(m.geotransform) || m.geotransform.length !== 6 || !m.geotransform.every(Number.isFinite) || m.geotransform[1] === 0 || m.geotransform[5] === 0) reject('CRS geotransform is malformed');
  if (!Number.isInteger(m.width) || !Number.isInteger(m.height) || m.width < 1 || m.height < 1) reject('raster dimensions mismatch');
  const expected = m.width * m.height;
  if (input.rawValues.length !== expected || input.sourceCellIds === undefined || input.sourceCellIds.length !== expected || input.sourceCellIds.some((id) => !id || !id.startsWith(m.earthdataProduct))) reject('raster/source-cell identity coverage is incomplete');
  if (input.targetBbox && (m.west > input.targetBbox.west || m.east < input.targetBbox.east || m.south > input.targetBbox.south || m.north < input.targetBbox.north)) reject('canopy raster does not cover bbox');
  if (!(input.rawBytes instanceof ArrayBuffer) || input.rawBytes.byteLength < 16) reject('raw canopy bytes missing');
  if (input.declaredByteLength === undefined || input.declaredByteLength !== input.rawBytes.byteLength) reject('declared raw byte length is required and incorrect');
  if (input.contentType === undefined || !LF2022_CH_OFFICIAL_CONTENT_TYPES.includes(input.contentType.toLowerCase())) reject(`raw content type ${String(input.contentType)} is not an official GeoTIFF type`);
  if (input.expectedSha256 === undefined || !/^[a-f0-9]{64}$/.test(input.expectedSha256)) reject('expected raw canopy hash is required');
  const digest = await sha256(input.rawBytes);
  if (input.expectedSha256 !== digest) reject('raw canopy hash mismatch');
  if (input.qa === undefined || input.qa.length !== expected || input.qa.some((value) => value !== 0)) reject('canopy QA/nodata coverage is invalid');
  const raw = new Int16Array(expected), height = new Float32Array(expected);
  for (let i = 0; i < raw.length; i++) {
    const value = finite(input.rawValues[i], `raw canopy ${i}`);
    if (!Number.isInteger(value) || (value !== LF2022_CH_NODATA && (value < 0 || value > 1000))) reject(`raw canopy value ${i} outside S16/domain`);
    raw[i] = value;
    height[i] = value === LF2022_CH_NODATA ? Number.NaN : value / 10;
  }
  return Object.freeze({ metadata: Object.freeze({ ...m }), rawBytes: input.rawBytes.slice(0), rawSha256: digest, rawValues: raw, heightM: height });
}
export function containingCanopyCell(imported: CanopyHeightImport, lat: number, lng: number): { readonly index: number; readonly id: string; readonly heightM: number } { const m = imported.metadata; if (lng < m.west || lng > m.east || lat < m.south || lat > m.north) reject('canopy coordinate outside subset'); const col = Math.min(m.width - 1, Math.floor((lng - m.west) / (m.east - m.west) * m.width)); const row = Math.min(m.height - 1, Math.floor((m.north - lat) / (m.north - m.south) * m.height)); const index = row * m.width + col; const value = imported.heightM[index]; if (!Number.isFinite(value)) reject('canopy nodata at requested cell'); return { index, id: m.sourceCellIds[index], heightM: value }; }
