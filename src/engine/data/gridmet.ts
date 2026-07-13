import type { BBox } from '../types';
import type { RegularGrid } from './bilinear';

export const GRIDMET_URL = 'https://thredds.northwestknowledge.net/thredds/ncss/agg_met_fm100_1979_CurrentYear_CONUS.nc';
export const GRIDMET_VARIABLE = 'dead_fuel_moisture_100hr';
export const GRIDMET_CELL_DEGREES = 1 / 24;
export const GRIDMET_FRESH_MS = 48 * 60 * 60 * 1000;
export const GRIDMET_METADATA = { coverage: 'CONUS ~4 km', cadence: 'daily', units: '% dry mass', provenance: 'direct gridMET 100-hour' } as const;
const CONUS = { west: -125, east: -66, south: 24, north: 50 };
const FILL = 32767;

type Attr = string | number | number[];
interface NcVariable { name: string; dimensions: number[]; attrs: Map<string, Attr>; type: number; size: number; offset: number }
interface NcFile { dimensions: { name: string; length: number }[]; variables: Map<string, NcVariable>; view: DataView }

function align4(value: number): number { return (value + 3) & ~3; }
function decodeClassic(bytes: ArrayBuffer): NcFile {
  const view = new DataView(bytes);
  if (view.byteLength < 8 || view.getUint8(0) !== 67 || view.getUint8(1) !== 68 || view.getUint8(2) !== 70 || view.getUint8(3) !== 1) throw new Error('gridMET response is not NetCDF Classic (CDF-1)');
  let p = 8;
  const u32 = () => { if (p + 4 > view.byteLength) throw new Error('Truncated NetCDF header'); const n = view.getUint32(p); p += 4; return n; };
  const text = () => { const n = u32(); if (p + n > view.byteLength) throw new Error('Truncated NetCDF name'); let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(view.getUint8(p + i)); p = align4(p + n); return s; };
  const dimensions: { name: string; length: number }[] = [];
  const dimTag = u32();
  if (dimTag !== 0 && dimTag !== 10) throw new Error('Invalid NetCDF dimension list');
  const dimCount = u32();
  for (let i = 0; i < dimCount; i++) dimensions.push({ name: text(), length: u32() });
  const readValues = (type: number, count: number): Attr => {
    const start = p; const vals: number[] = [];
    if (type === 2) { let s = ''; for (let i = 0; i < count; i++) s += String.fromCharCode(view.getUint8(p++)); p = align4(p); return s; }
    const widths: Record<number, number> = { 1: 1, 3: 2, 4: 4, 5: 4, 6: 8 }; const width = widths[type];
    if (!width) throw new Error(`Unsupported NetCDF type ${type}`);
    for (let i = 0; i < count; i++, p += width) vals.push(type === 1 ? view.getInt8(p) : type === 3 ? view.getInt16(p) : type === 4 ? view.getInt32(p) : type === 5 ? view.getFloat32(p) : view.getFloat64(p));
    p = align4(start + count * width); return count === 1 ? vals[0] : vals;
  };
  const attrs = () => { const out = new Map<string, Attr>(); const tag = u32(); if (tag !== 0 && tag !== 12) throw new Error('Invalid NetCDF attribute list'); const count = u32(); for (let i = 0; i < count; i++) { const name = text(); const type = u32(); out.set(name, readValues(type, u32())); } return out; };
  attrs();
  const variables = new Map<string, NcVariable>(); const varTag = u32(); if (varTag !== 0 && varTag !== 11) throw new Error('Invalid NetCDF variable list'); const varCount = u32();
  for (let i = 0; i < varCount; i++) { const name = text(); const dimensions = Array.from({ length: u32() }, u32); const variableAttrs = attrs(); const type = u32(); const size = u32(); const offset = u32(); variables.set(name, { name, dimensions, attrs: variableAttrs, type, size, offset }); }
  return { dimensions, variables, view };
}
function scalar(attrs: Map<string, Attr>, key: string): number { const v = attrs.get(key); if (typeof v !== 'number') throw new Error(`gridMET ${key} metadata is missing or invalid`); return v; }
function units(attrs: Map<string, Attr>): string { const v = attrs.get('units'); if (typeof v !== 'string') throw new Error('gridMET units metadata is missing'); return v.replace(/\0+$/g, ''); }
function readVariable(nc: NcFile, variable: NcVariable): number[] {
  const count = variable.dimensions.reduce((n, d) => n * nc.dimensions[d].length, 1); const widths: Record<number, number> = { 1: 1, 3: 2, 4: 4, 5: 4, 6: 8 }; const width = widths[variable.type];
  if (!width || variable.offset + count * width > nc.view.byteLength) throw new Error(`gridMET variable ${variable.name} is truncated`);
  const values = new Array<number>(count); for (let i = 0, p = variable.offset; i < count; i++, p += width) values[i] = variable.type === 1 ? nc.view.getInt8(p) : variable.type === 3 ? nc.view.getInt16(p) : variable.type === 4 ? nc.view.getInt32(p) : variable.type === 5 ? nc.view.getFloat32(p) : nc.view.getFloat64(p); return values;
}
function axis(nc: NcFile, name: string, expectedUnits: string): number[] { const v = nc.variables.get(name); if (!v || v.dimensions.length !== 1 || units(v.attrs) !== expectedUnits) throw new Error(`gridMET requires WGS84 ${name} axis in ${expectedUnits}`); return readVariable(nc, v); }
function parseTimes(nc: NcFile): number[] { const v = nc.variables.get('time'); if (!v) throw new Error('gridMET time axis missing'); const match = /^(hours|days) since (\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2})?)(?: UTC|Z)?$/.exec(units(v.attrs)); if (!match) throw new Error('gridMET time units are unsupported'); const epoch = Date.parse(`${match[2].replace(' ', 'T')}${match[2].includes('T') || match[2].includes(' ') ? 'Z' : 'T00:00:00Z'}`); const factor = match[1] === 'days' ? 86400000 : 3600000; return readVariable(nc, v).map((v) => epoch + v * factor); }

export interface GridMetDecoded { readonly days: readonly number[]; readonly grids: readonly RegularGrid[] }
export function decodeGridMet(bytes: ArrayBuffer): GridMetDecoded {
  const nc = decodeClassic(bytes); const lat = axis(nc, 'lat', 'degrees_north'); const lon = axis(nc, 'lon', 'degrees_east'); const days = parseTimes(nc); const variable = nc.variables.get(GRIDMET_VARIABLE);
  if (!variable || variable.dimensions.length !== 3 || variable.dimensions.map((index) => nc.dimensions[index]?.name).join(',') !== 'time,lat,lon') throw new Error('gridMET 100-hour variable must use time,lat,lon dimensions');
  const scale = scalar(variable.attrs, 'scale_factor');
  if (units(variable.attrs) !== '%' || Math.abs(scale - 0.1) > 1e-6 || scalar(variable.attrs, '_FillValue') !== FILL || scalar(variable.attrs, 'missing_value') !== FILL) throw new Error('gridMET 100-hour packing metadata does not match the published contract');
  const packed = readVariable(nc, variable); const rows = lat.length; const cols = lon.length; if (packed.length !== days.length * rows * cols || rows < 2 || cols < 2) throw new Error('gridMET array geometry is invalid');
  const latAscending = lat[lat.length - 1] > lat[0]; const lonAscending = lon[lon.length - 1] > lon[0];
  if (lat.slice(1).some((value, i) => latAscending ? value <= lat[i] : value >= lat[i]) || lon.slice(1).some((value, i) => lonAscending ? value <= lon[i] : value >= lon[i])) throw new Error('gridMET axes are not monotonic');
  const grids = days.map((_, day) => { const values = new Float32Array(rows * cols); for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const sourceR = latAscending ? r : rows - 1 - r; const sourceC = lonAscending ? c : cols - 1 - c; const raw = packed[day * rows * cols + sourceR * cols + sourceC]; const value = raw === FILL ? NaN : raw * scale; values[r * cols + c] = value >= -1e-6 && value <= 40 + 1e-6 ? Math.min(40, Math.max(0, value)) : NaN; } return { west: Math.min(...lon), east: Math.max(...lon), south: Math.min(...lat), north: Math.max(...lat), rows, cols, values }; });
  return { days, grids };
}

export function selectGridMetAt(decoded: GridMetDecoded, requestedMs: number, nowMs = Date.now()): { grid: RegularGrid; validDayMs: number; ageMs: number } {
  if (!Number.isFinite(requestedMs) || !decoded.days.length) throw new Error('gridMET requested time/archive is invalid'); let exact = decoded.days.indexOf(requestedMs);
  if (exact >= 0) return { grid: decoded.grids[exact], validDayMs: requestedMs, ageMs: nowMs - requestedMs };
  let upper = decoded.days.findIndex((day) => day > requestedMs); if (upper < 0) { const last = decoded.days.length - 1; const age = requestedMs - decoded.days[last]; if (age > GRIDMET_FRESH_MS) throw new Error('gridMET 100-hour newest day is stale beyond 48 hours'); return { grid: decoded.grids[last], validDayMs: decoded.days[last], ageMs: nowMs - decoded.days[last] }; }
  if (upper === 0) throw new Error('gridMET request precedes archive coverage'); const lower = upper - 1; const fraction = (requestedMs - decoded.days[lower]) / (decoded.days[upper] - decoded.days[lower]); const a = decoded.grids[lower]; const b = decoded.grids[upper]; if (a.rows !== b.rows || a.cols !== b.cols) throw new Error('gridMET bracket geometry changed'); const values = new Float32Array(a.values.length); for (let i = 0; i < values.length; i++) values[i] = Number.isFinite(a.values[i]) && Number.isFinite(b.values[i]) ? a.values[i] + (b.values[i] - a.values[i]) * fraction : NaN; return { grid: { ...a, values }, validDayMs: decoded.days[lower], ageMs: nowMs - decoded.days[lower] };
}

export function assertConus(bbox: BBox): void { if (bbox.west < CONUS.west || bbox.east > CONUS.east || bbox.south < CONUS.south || bbox.north > CONUS.north) throw new Error('UNSUPPORTED GEOGRAPHY: live dead-fuel moisture is available only within CONUS'); }
export function buildGridMetUrl(bbox: BBox, start: number, end: number): string { assertConus(bbox); const p = new URLSearchParams({ var: GRIDMET_VARIABLE, north: String(bbox.north + GRIDMET_CELL_DEGREES), south: String(bbox.south - GRIDMET_CELL_DEGREES), east: String(bbox.east + GRIDMET_CELL_DEGREES), west: String(bbox.west - GRIDMET_CELL_DEGREES), time_start: new Date(start).toISOString(), time_end: new Date(end).toISOString(), accept: 'netcdf' }); return `${GRIDMET_URL}?${p}`; }
