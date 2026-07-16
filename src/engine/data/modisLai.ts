import { sha256 } from './moistureStorage';
import type { BBox } from '../types';
export const MODIS_LAI_COLLECTION = 'MCD15A2H';
export const MODIS_LAI_VERSION = '061';
export const MODIS_LAI_NATIVE_RESOLUTION_M = 500;
export const MODIS_LAI_SCALE = 0.1;
export const MODIS_LAI_QA_GOOD = 0;
/** Exact official Earthdata delivery types; generic binary/application/octet-stream is rejected. */
export const MODIS_LAI_OFFICIAL_CONTENT_TYPES: readonly string[] = Object.freeze(['application/x-hdf', 'application/x-hdf5', 'image/tiff', 'application/geotiff']);
export interface ModisLaiMetadata { readonly collection: 'MCD15A2H'; readonly version: '061'; readonly granuleIds: readonly string[]; readonly compositeStartMs: number; readonly compositeEndMs: number; readonly units: 'scaled integer'; readonly scale: 0.1; readonly crs: string; readonly width: number; readonly height: number; readonly west: number; readonly south: number; readonly east: number; readonly north: number; readonly nativeResolutionM: 500; readonly earthdataProvider: 'NASA LP DAAC'; readonly appEearsTaskId: string; readonly geotransform: readonly [number, number, number, number, number, number]; readonly sourceCoverage: string; }
export interface ModisLaiImport { readonly metadata: ModisLaiMetadata; readonly rawBytes: ArrayBuffer; readonly rawSha256: string; readonly values: Float32Array; readonly qa: Uint8Array; readonly sourceCellIds: readonly string[]; }
function reject(detail: string): never { throw new Error(`MODIS LAI import rejected: ${detail}`); }
function finite(value: unknown, label: string): number { if (typeof value !== 'number' || !Number.isFinite(value)) reject(`${label} is non-finite`); return value; }
function checkBbox(m: ModisLaiMetadata, target?: BBox): void { if (!(m.west < m.east && m.south < m.north) || m.west < -180 || m.east > 180 || m.south < -90 || m.north > 90) reject('georeferencing bounds are invalid'); if (target && (m.west > target.west || m.east < target.east || m.south > target.south || m.north < target.north)) reject('subset does not cover simulation bbox'); }
/** Validate a credential-free official Earthdata/AppEEARS decoded capture; raw bytes remain the comparison layer. */
export async function validateModisLaiImport(input: { readonly metadata: ModisLaiMetadata; readonly rawBytes: ArrayBuffer; readonly scaledValues: readonly number[]; readonly qa: readonly number[]; readonly sourceCellIds: readonly string[]; readonly targetBbox?: BBox; readonly contentType?: string; readonly expectedSha256?: string; readonly declaredByteLength?: number; readonly credential?: unknown; readonly token?: unknown }): Promise<ModisLaiImport> {
  if (input.credential !== undefined || input.token !== undefined) reject('credentials/tokens are not accepted in offline captures');
  const m = input.metadata;
  if (m.collection !== MODIS_LAI_COLLECTION || m.version !== MODIS_LAI_VERSION) reject('collection/version must be MCD15A2H v6.1');
  if (!Array.isArray(m.granuleIds) || m.granuleIds.length < 1 || m.granuleIds.some((id) => !/^MCD15A2H\.[A-Z0-9._-]+$/.test(id))) reject('granule IDs are malformed');
  if (m.earthdataProvider !== 'NASA LP DAAC' || !/^APP-[A-Za-z0-9_-]+$/.test(m.appEearsTaskId)) reject('official Earthdata/AppEEARS metadata is required');
  if (!m.sourceCoverage || m.sourceCoverage !== `${m.west},${m.south},${m.east},${m.north}`) reject('source coverage metadata does not bind to raster bounds');
  if (!Number.isSafeInteger(m.compositeStartMs) || !Number.isSafeInteger(m.compositeEndMs) || m.compositeEndMs <= m.compositeStartMs) reject('composite interval is invalid');
  if (!Array.isArray(m.geotransform) || m.geotransform.length !== 6 || !m.geotransform.every(Number.isFinite) || m.geotransform[1] === 0 || m.geotransform[5] === 0) reject('CRS geotransform is malformed');
  if (!Number.isInteger(m.width) || !Number.isInteger(m.height) || m.width < 1 || m.height < 1) reject('raster dimensions invalid');
  checkBbox(m, input.targetBbox);
  const expected = m.width * m.height;
  if (input.scaledValues.length !== expected || input.qa.length !== expected || input.sourceCellIds.length !== expected) reject('values/QA/source-cell arrays do not match raster dimensions');
  if (!(input.rawBytes instanceof ArrayBuffer) || input.rawBytes.byteLength < 16) reject('raw bytes missing');
  if (input.declaredByteLength === undefined || input.declaredByteLength !== input.rawBytes.byteLength) reject('declared raw byte length is required and incorrect');
  if (input.contentType === undefined || !MODIS_LAI_OFFICIAL_CONTENT_TYPES.includes(input.contentType.toLowerCase())) reject(`raw content type ${String(input.contentType)} is not an official Earthdata HDF/GeoTIFF type`);
  if (input.expectedSha256 === undefined || !/^[a-f0-9]{64}$/.test(input.expectedSha256)) reject('expected raw hash is required');
  const digest = await sha256(input.rawBytes);
  if (input.expectedSha256 !== digest) reject('raw hash mismatch');
  const values = new Float32Array(expected), qa = new Uint8Array(expected);
  for (let i = 0; i < expected; i++) {
    const raw = finite(input.scaledValues[i], `scaled LAI ${i}`);
    const quality = finite(input.qa[i], `QA ${i}`);
    if (!Number.isInteger(quality) || quality < 0 || quality > 255 || quality !== MODIS_LAI_QA_GOOD) reject(`QA ${i} is not QA-valid; rejected cells cannot be generalized`);
    if (raw < 0 || raw > 100) reject(`scaled LAI ${i} outside 0–100`);
    values[i] = raw * MODIS_LAI_SCALE;
    qa[i] = quality;
    if (!input.sourceCellIds[i] || !input.sourceCellIds[i].startsWith(m.granuleIds[0])) reject(`source cell identity ${i} is not bound to granule`);
  }
  return Object.freeze({ metadata: Object.freeze({ ...m }), rawBytes: input.rawBytes.slice(0), rawSha256: digest, values, qa, sourceCellIds: Object.freeze([...input.sourceCellIds]) });
}
export function containingLaiSourceCell(imported: ModisLaiImport, lat: number, lng: number): { readonly index: number; readonly id: string; readonly lai: number } { const m = imported.metadata; if (lng < m.west || lng > m.east || lat < m.south || lat > m.north) reject('LAI coordinate outside imported subset'); const col = Math.min(m.width - 1, Math.floor((lng - m.west) / (m.east - m.west) * m.width)); const row = Math.min(m.height - 1, Math.floor((m.north - lat) / (m.north - m.south) * m.height)); const index = row * m.width + col; return { index, id: imported.sourceCellIds[index], lai: imported.values[index] }; }
