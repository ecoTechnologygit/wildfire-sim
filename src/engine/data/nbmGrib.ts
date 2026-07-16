import { sha256 } from './moistureStorage';
import type { BBox } from '../types';
import type { WindBoundaryFrame } from './windField';
export const NBM_PROVIDER_ID = 'noaa-nbm-direct-10m-wind';
export const NBM_NATIVE_RESOLUTION_M = 2_500;
export const NBM_REQUIRED_FRAMES = 25;
export const NBM_REQUIRED_COMPONENTS = ['eastward_wind_10m', 'northward_wind_10m'] as const;
export interface NbmMessageIdentity { readonly center: 'US National Weather Service - NCEP'; readonly grid: string; readonly product: 'NBM'; readonly discipline: 0; readonly categories: readonly [2, 2]; readonly parameters: readonly ['eastward_wind_10m', 'northward_wind_10m']; readonly cycleTimeMs: number; readonly leadHours: number; readonly validTimeMs: number; readonly units: 'm s-1'; readonly scanOrder: 'west-to-east,north-to-south'; }
export interface NbmCapture { readonly bbox: BBox; readonly haloCells: number; readonly cycleTimeMs: number; readonly frames: readonly NbmCaptureFrame[]; readonly sourceGrid: { readonly name: string; readonly resolutionM: number; readonly rows: number; readonly cols: number; readonly west: number; readonly south: number; readonly east: number; readonly north: number; readonly scanOrder?: string; readonly nodata?: number | null }; }
export interface NbmCaptureFrame { readonly identity: NbmMessageIdentity; readonly rows: number; readonly cols: number; readonly west: number; readonly south: number; readonly east: number; readonly north: number; readonly eastMps: Float32Array; readonly northMps: Float32Array; readonly bitmap: Uint8Array; readonly rawBytes: ArrayBuffer; readonly contentType: 'application/grib2'; readonly byteLength: number; readonly sha256: string; readonly expectedSha256?: string; }
function fail(detail: string): never { throw new Error(`NBM capture rejected: ${detail}`); }
function number(value: unknown, label: string): number { if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label} is not finite`); return value; }
function bbox(value: unknown, label: string): BBox { if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} is malformed`); const v = value as Record<string, unknown>; const west = number(v.west, `${label}.west`), east = number(v.east, `${label}.east`), south = number(v.south, `${label}.south`), north = number(v.north, `${label}.north`); if (!(west < east && south < north && west >= -180 && east <= 180 && south >= -90 && north <= 90)) fail(`${label} is outside WGS84 bounds`); return { west, east, south, north }; }
function identity(value: unknown, expectedCycle: number, expectedLead: number, expectedValid: number): NbmMessageIdentity { if (!value || typeof value !== 'object' || Array.isArray(value)) fail('message identity is malformed'); const v = value as Record<string, unknown>; if (v.center !== 'US National Weather Service - NCEP' || v.product !== 'NBM' || v.discipline !== 0 || v.units !== 'm s-1' || v.scanOrder !== 'west-to-east,north-to-south') fail('message center/product/discipline/units/scan identity mismatch'); if (v.grid !== 'NBM-CONUS-2.5km') fail('unsupported source grid'); if (JSON.stringify(v.categories) !== '[2,2]' || JSON.stringify(v.parameters) !== '["eastward_wind_10m","northward_wind_10m"]') fail('GRIB component identity mismatch'); const cycleTimeMs = number(v.cycleTimeMs, 'cycleTimeMs'), leadHours = number(v.leadHours, 'leadHours'), validTimeMs = number(v.validTimeMs, 'validTimeMs'); if (cycleTimeMs !== expectedCycle || leadHours !== expectedLead || validTimeMs !== expectedValid) fail('cycle/lead/valid time mismatch'); return { center: 'US National Weather Service - NCEP', grid: 'NBM-CONUS-2.5km', product: 'NBM', discipline: 0, categories: [2, 2], parameters: ['eastward_wind_10m', 'northward_wind_10m'], cycleTimeMs, leadHours, validTimeMs, units: 'm s-1', scanOrder: 'west-to-east,north-to-south' }; }
/** Validate trusted-decoder output. GRIB2 decoding is intentionally an external, credential-free boundary; malformed/incomplete captures fail closed. */
export async function validateNbmCapture(input: { readonly bbox: BBox; readonly haloCells: number; readonly cycleTimeMs: number; readonly frames: readonly Omit<NbmCaptureFrame, 'sha256'>[]; readonly sourceGrid: NbmCapture['sourceGrid'] }): Promise<NbmCapture> {
  const target = bbox(input.bbox, 'bbox');
  if (!Number.isSafeInteger(input.haloCells) || input.haloCells < 1) fail('halo must be a positive integer');
  if (!Number.isSafeInteger(input.cycleTimeMs)) fail('cycle is not an integer');
  if (input.frames.length !== NBM_REQUIRED_FRAMES) fail(`exactly ${NBM_REQUIRED_FRAMES} hourly frames are required`);
  const grid = input.sourceGrid;
  const gridBox = bbox(grid, 'source-grid bbox');
  if (grid.name !== 'NBM-CONUS-2.5km' || Math.abs(grid.resolutionM - NBM_NATIVE_RESOLUTION_M) > 1 || !Number.isInteger(grid.rows) || !Number.isInteger(grid.cols) || grid.rows < 1 || grid.cols < 1) fail('source-grid metadata mismatch');
  if (grid.scanOrder !== 'west-to-east,north-to-south') fail('source-grid scan semantics must be declared');
  if (grid.west !== gridBox.west || grid.south !== gridBox.south || grid.east !== gridBox.east || grid.north !== gridBox.north) fail('source-grid bbox is inconsistent');
  const latCell = (grid.north - grid.south) / grid.rows;
  const lonCell = (grid.east - grid.west) / grid.cols;
  const requiredWest = target.west - input.haloCells * lonCell;
  const requiredEast = target.east + input.haloCells * lonCell;
  const requiredSouth = target.south - input.haloCells * latCell;
  const requiredNorth = target.north + input.haloCells * latCell;
  if (grid.west > requiredWest || grid.east < requiredEast || grid.south > requiredSouth || grid.north < requiredNorth) fail('source-grid does not cover simulation bbox plus required haloCells');
  const frames: NbmCaptureFrame[] = [];
  let previous = -Infinity;
  for (let index = 0; index < input.frames.length; index++) {
    const frame = input.frames[index];
    const expectedValid = input.cycleTimeMs + index * 3_600_000;
    const id = identity(frame.identity, input.cycleTimeMs, index, expectedValid);
    if (id.validTimeMs <= previous) fail('valid times must increase hourly');
    previous = id.validTimeMs;
    const frameBox = bbox({ west: frame.west, east: frame.east, south: frame.south, north: frame.north }, `frames[${index}] coverage`);
    if (frame.rows !== grid.rows || frame.cols !== grid.cols || frame.eastMps.length !== grid.rows * grid.cols || frame.northMps.length !== grid.rows * grid.cols || frame.bitmap.length !== grid.rows * grid.cols) fail(`frame ${index} array dimensions mismatch`);
    if (frameBox.west !== grid.west || frameBox.east !== grid.east || frameBox.south !== grid.south || frameBox.north !== grid.north) fail(`frame ${index} grid coverage does not align with source grid`);
    if (frame.contentType !== 'application/grib2') fail(`frame ${index} content type is not GRIB2`);
    if (!(frame.rawBytes instanceof ArrayBuffer) || frame.rawBytes.byteLength < 16 || frame.byteLength !== frame.rawBytes.byteLength) fail(`frame ${index} declared byte length is missing or incorrect`);
    const digest = await sha256(frame.rawBytes);
    if (frame.expectedSha256 === undefined || !/^[a-f0-9]{64}$/.test(frame.expectedSha256)) fail(`frame ${index} expected hash is required`);
    if (frame.expectedSha256 !== digest) fail(`frame ${index} raw hash mismatch`);
    for (let cell = 0; cell < frame.eastMps.length; cell++) {
      if (frame.bitmap[cell] !== 1 || !Number.isFinite(frame.eastMps[cell]) || !Number.isFinite(frame.northMps[cell])) fail(`frame ${index} has bitmap/nodata/non-finite cell ${cell}`);
    }
    frames.push(Object.freeze({ ...frame, identity: id, sha256: digest, rawBytes: frame.rawBytes.slice(0), eastMps: new Float32Array(frame.eastMps), northMps: new Float32Array(frame.northMps), bitmap: new Uint8Array(frame.bitmap) }));
  }
  return Object.freeze({ bbox: target, haloCells: input.haloCells, cycleTimeMs: input.cycleTimeMs, frames: Object.freeze(frames), sourceGrid: Object.freeze({ ...grid }) });
}
export interface NbmBoundaryMappingTarget { readonly bbox: BBox; readonly haloCells: number; }
/**
 * Geographic component-wise bilinear mapping: each target mesh cell centre inside the
 * simulation bbox is located by latitude/longitude within the halo-padded source
 * lattice (cell-centre registration, west-to-east / north-to-south scan). Full-array
 * index scaling is never used; bitmap/nodata is checked at all four contributors.
 */
export function mapNbmFrameToBoundary(frame: NbmCaptureFrame, rows: number, cols: number, target: NbmBoundaryMappingTarget): WindBoundaryFrame {
  if (!Number.isSafeInteger(rows) || !Number.isSafeInteger(cols) || rows < 1 || cols < 1) fail('mesh dimensions are invalid');
  const box = bbox(target.bbox, 'mapping target bbox');
  if (!Number.isSafeInteger(target.haloCells) || target.haloCells < 1) fail('mapping halo must be a positive integer');
  const frameBox = bbox({ west: frame.west, east: frame.east, south: frame.south, north: frame.north }, 'frame coverage');
  const lonCell = (frameBox.east - frameBox.west) / frame.cols;
  const latCell = (frameBox.north - frameBox.south) / frame.rows;
  if (frameBox.west > box.west - target.haloCells * lonCell || frameBox.east < box.east + target.haloCells * lonCell || frameBox.south > box.south - target.haloCells * latCell || frameBox.north < box.north + target.haloCells * latCell) fail('source lattice does not cover simulation bbox plus required haloCells');
  const east = new Float32Array(rows * cols), north = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const lat = box.north - (r + 0.5) * (box.north - box.south) / rows;
    const lng = box.west + (c + 0.5) * (box.east - box.west) / cols;
    const x = (lng - frameBox.west) / lonCell - 0.5;
    const y = (frameBox.north - lat) / latCell - 0.5;
    const c0 = Math.floor(x), r0 = Math.floor(y), c1 = c0 + 1, r1 = r0 + 1;
    if (c0 < 0 || r0 < 0 || c1 > frame.cols - 1 || r1 > frame.rows - 1) fail(`target cell ${r}/${c} maps outside the halo-padded source lattice`);
    const fx = x - c0, fy = y - r0;
    const a = r0 * frame.cols + c0, b = r0 * frame.cols + c1, d = r1 * frame.cols + c0, e = r1 * frame.cols + c1;
    for (const source of [a, b, d, e]) if (frame.bitmap[source] !== 1 || !Number.isFinite(frame.eastMps[source]) || !Number.isFinite(frame.northMps[source])) fail(`frame source cell ${source} is nodata during mesh mapping`);
    east[r * cols + c] = (1 - fy) * ((1 - fx) * frame.eastMps[a] + fx * frame.eastMps[b]) + fy * ((1 - fx) * frame.eastMps[d] + fx * frame.eastMps[e]);
    north[r * cols + c] = (1 - fy) * ((1 - fx) * frame.northMps[a] + fx * frame.northMps[b]) + fy * ((1 - fx) * frame.northMps[d] + fx * frame.northMps[e]);
  }
  return { validTimeMs: frame.identity.validTimeMs, rows, cols, eastMps: east, northMps: north };
}
