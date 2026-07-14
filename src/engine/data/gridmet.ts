import type { BBox } from '../types';
import type { RegularGrid } from './bilinear';
import { CONUS_SOURCE_DOMAIN, CONUS_SOURCE_DOMAIN_VERSION } from './conusSourceDomain';

export const GRIDMET_URL = 'https://thredds.northwestknowledge.net/thredds/ncss/agg_met_fm100_1979_CurrentYear_CONUS.nc';
export const GRIDMET_VARIABLE = 'dead_fuel_moisture_100hr';
export const GRIDMET_CELL_DEGREES = 1 / 24;
export const GRIDMET_FRESH_MS = 48 * 60 * 60 * 1000;
export const GRIDMET_METADATA = {
  coverage: `contiguous United States gridMET ~4 km within ${CONUS_SOURCE_DOMAIN_VERSION}`,
  cadence: 'daily UTC',
  units: '% dry mass',
  provenance: 'direct gridMET 100-hour',
  ncssLayout: 'CDF-1 fixed-size variables; numrecs=0',
} as const;
const FILL = 32767;
const DAY_MS = 86_400_000;

type AttrValue = string | number | number[];
interface NcAttribute { readonly type: number; readonly count: number; readonly value: AttrValue }
interface NcDimension { name: string; length: number }
interface NcVariable { name: string; dimensions: number[]; attrs: Map<string, NcAttribute>; type: number; size: number; offset: number }
interface NcFile { dimensions: NcDimension[]; variables: Map<string, NcVariable>; globals: Map<string, NcAttribute>; view: DataView }
const WIDTH: Readonly<Record<number, number>> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 4, 6: 8 };

function align4(value: number): number {
  return (value + 3) & ~3;
}

function decodeClassic(bytes: ArrayBuffer): NcFile {
  const view = new DataView(bytes);
  if (view.byteLength < 32 || view.getUint32(0) !== 0x43444601) throw new Error('gridMET response is not NetCDF Classic (CDF-1)');
  const records = view.getUint32(4);
  if (records !== 0) throw new Error('gridMET NCSS CDF-1 must use its observed fixed-size layout with numrecs=0');
  let p = 8;
  const requireBytes = (count: number, label: string) => {
    if (!Number.isSafeInteger(count) || count < 0 || p + count > view.byteLength) throw new Error(`Truncated NetCDF ${label}`);
  };
  const u32 = () => {
    requireBytes(4, 'header');
    const value = view.getUint32(p);
    p += 4;
    return value;
  };
  const text = () => {
    const length = u32();
    requireBytes(length, 'name');
    let value = '';
    for (let i = 0; i < length; i++) {
      const byte = view.getUint8(p + i);
      if (byte < 32 || byte > 126) throw new Error('Invalid NetCDF name/attribute text');
      value += String.fromCharCode(byte);
    }
    p = align4(p + length);
    requireBytes(0, 'name padding');
    return value;
  };
  const values = (type: number, count: number): AttrValue => {
    const width = WIDTH[type];
    if (!width) throw new Error(`Unsupported NetCDF type ${type}`);
    requireBytes(count * width, 'attribute');
    const start = p;
    if (type === 2) {
      let value = '';
      for (let i = 0; i < count; i++) value += String.fromCharCode(view.getUint8(p++));
      p = align4(p);
      return value;
    }
    const out: number[] = [];
    for (let i = 0; i < count; i++, p += width) out.push(type === 1 ? view.getInt8(p) : type === 3 ? view.getInt16(p) : type === 4 ? view.getInt32(p) : type === 5 ? view.getFloat32(p) : view.getFloat64(p));
    p = align4(start + count * width);
    requireBytes(0, 'attribute padding');
    return count === 1 ? out[0] : out;
  };
  const attrs = () => {
    const out = new Map<string, NcAttribute>();
    const tag = u32();
    const count = u32();
    if ((tag === 0) !== (count === 0) || (tag !== 0 && tag !== 12)) throw new Error('Invalid NetCDF attribute list');
    for (let i = 0; i < count; i++) {
      const name = text();
      if (out.has(name)) throw new Error(`Duplicate NetCDF attribute ${name}`);
      const type = u32();
      const cardinality = u32();
      out.set(name, { type, count: cardinality, value: values(type, cardinality) });
    }
    return out;
  };

  const dimensions: NcDimension[] = [];
  const dimTag = u32();
  const dimCount = u32();
  if ((dimTag === 0) !== (dimCount === 0) || (dimTag !== 0 && dimTag !== 10)) throw new Error('Invalid NetCDF dimension list');
  for (let i = 0; i < dimCount; i++) {
    const name = text();
    const length = u32();
    if (!length || dimensions.some((dimension) => dimension.name === name)) throw new Error('Invalid or duplicate NetCDF dimension');
    dimensions.push({ name, length });
  }

  const globals = attrs();
  const variables = new Map<string, NcVariable>();
  const varTag = u32();
  const varCount = u32();
  if ((varTag === 0) !== (varCount === 0) || (varTag !== 0 && varTag !== 11)) throw new Error('Invalid NetCDF variable list');
  for (let i = 0; i < varCount; i++) {
    const name = text();
    if (variables.has(name)) throw new Error(`Duplicate NetCDF variable ${name}`);
    const count = u32();
    const dims = Array.from({ length: count }, () => u32());
    if (dims.some((id) => id >= dimensions.length)) throw new Error(`gridMET variable ${name} has invalid dimension IDs`);
    const variableAttrs = attrs();
    const type = u32();
    const size = u32();
    const offset = u32();
    const width = WIDTH[type];
    const elementCount = dims.reduce((total, id) => total * dimensions[id].length, 1);
    if (!width || !Number.isSafeInteger(elementCount) || size !== align4(elementCount * width) || offset % 4 !== 0 || offset + size > view.byteLength) throw new Error(`gridMET variable ${name} has invalid type/size/offset/alignment`);
    variables.set(name, { name, dimensions: dims, attrs: variableAttrs, type, size, offset });
  }
  const extents = [...variables.values()].sort((a, b) => a.offset - b.offset);
  if (extents.some((variable) => variable.offset < p)) throw new Error('gridMET variable data overlaps the CDF-1 header');
  for (let i = 1; i < extents.length; i++) {
    if (extents[i].offset < extents[i - 1].offset + extents[i - 1].size) throw new Error(`gridMET variable data extents overlap: ${extents[i - 1].name} and ${extents[i].name}`);
  }
  return { dimensions, variables, globals, view };
}

function attrText(attrs: Map<string, NcAttribute>, key: string): string {
  const attribute = attrs.get(key);
  if (!attribute || attribute.type !== 2 || typeof attribute.value !== 'string') throw new Error(`gridMET ${key} metadata is missing or invalid`);
  return attribute.value.replace(/\0+$/g, '');
}

function scalar(attrs: Map<string, NcAttribute>, key: string, type: number): number {
  const attribute = attrs.get(key);
  if (!attribute || attribute.type !== type || attribute.count !== 1 || typeof attribute.value !== 'number' || !Number.isFinite(attribute.value)) throw new Error(`gridMET ${key} metadata type/cardinality is invalid`);
  return attribute.value;
}

function readVariable(nc: NcFile, variable: NcVariable): number[] {
  const count = variable.dimensions.reduce((total, id) => total * nc.dimensions[id].length, 1);
  const width = WIDTH[variable.type];
  const values = new Array<number>(count);
  for (let i = 0, p = variable.offset; i < count; i++, p += width) values[i] = variable.type === 1 ? nc.view.getInt8(p) : variable.type === 3 ? nc.view.getInt16(p) : variable.type === 4 ? nc.view.getInt32(p) : variable.type === 5 ? nc.view.getFloat32(p) : nc.view.getFloat64(p);
  if (values.some((value) => !Number.isFinite(value))) throw new Error(`gridMET variable ${variable.name} contains non-finite values`);
  return values;
}

function axis(nc: NcFile, name: 'lat' | 'lon', dimension: number): number[] {
  const variable = nc.variables.get(name);
  const expectedUnits = name === 'lat' ? 'degrees_north' : 'degrees_east';
  const expectedStandard = name === 'lat' ? 'latitude' : 'longitude';
  const expectedAxis = name === 'lat' ? 'Y' : 'X';
  if (!variable || variable.dimensions.length !== 1 || variable.dimensions[0] !== dimension || variable.type !== 6 || attrText(variable.attrs, 'units') !== expectedUnits || attrText(variable.attrs, 'standard_name') !== expectedStandard || attrText(variable.attrs, 'axis') !== expectedAxis) throw new Error(`gridMET requires WGS84 ${name} axis metadata`);
  const out = readVariable(nc, variable);
  const limit = name === 'lat' ? 90 : 180;
  if (out.length < 2 || out.some((value) => value < -limit || value > limit)) throw new Error(`gridMET ${name} axis is outside WGS84 geographic bounds`);
  const step = out[1] - out[0];
  if (!Number.isFinite(step) || step === 0 || out.slice(1).some((value, index) => Math.abs((value - out[index]) - step) > 1e-8)) throw new Error(`gridMET ${name} axis is not finite and regular`);
  return out;
}

function parseTimes(nc: NcFile, dimension: number): number[] {
  const variable = nc.variables.get('day');
  if (!variable || variable.dimensions.length !== 1 || variable.dimensions[0] !== dimension || variable.type !== 6 || attrText(variable.attrs, 'standard_name') !== 'time') throw new Error('gridMET day axis metadata is invalid');
  const match = /^(hours|days) since (\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2})?)(?: UTC|Z)?$/.exec(attrText(variable.attrs, 'units'));
  if (!match) throw new Error('gridMET time units are unsupported');
  const source = match[2].replace(' ', 'T');
  const epoch = Date.parse(`${source}${source.includes('T') ? 'Z' : 'T00:00:00Z'}`);
  if (!Number.isFinite(epoch) || epoch % DAY_MS !== 0) throw new Error('gridMET time epoch is invalid');
  const multiplier = match[1] === 'days' ? DAY_MS : 3_600_000;
  const raw = readVariable(nc, variable);
  const days = raw.map((value) => epoch + value * multiplier);
  if (days.some((day) => !Number.isSafeInteger(day) || day % DAY_MS !== 0) || days.slice(1).some((day, index) => day - days[index] !== DAY_MS)) throw new Error('gridMET time axis must be unique, ascending, and daily UTC');
  return days;
}

export interface GridMetDecoded { readonly days: readonly number[]; readonly grids: readonly RegularGrid[] }

export function decodeGridMet(bytes: ArrayBuffer): GridMetDecoded {
  const nc = decodeClassic(bytes);
  const ids = ['day', 'lat', 'lon'].map((name) => nc.dimensions.findIndex((dimension) => dimension.name === name));
  if (ids.some((id) => id < 0) || nc.dimensions.length !== 3) throw new Error('gridMET NCSS requires exactly day, lat, lon fixed dimensions');
  const [timeId, latId, lonId] = ids;
  const lat = axis(nc, 'lat', latId);
  const lon = axis(nc, 'lon', lonId);
  const days = parseTimes(nc, timeId);
  const variable = nc.variables.get(GRIDMET_VARIABLE);
  if (!variable || variable.type !== 5 || variable.dimensions.length !== 3 || variable.dimensions[0] !== timeId || variable.dimensions[1] !== latId || variable.dimensions[2] !== lonId) throw new Error('gridMET NCSS 100-hour variable must use its observed float day,lat,lon layout');
  if (attrText(variable.attrs, 'units') !== 'Percent'
    || Math.abs(scalar(variable.attrs, 'scale_factor', 6) - 0.1) > 1e-12
    || scalar(variable.attrs, 'add_offset', 6) !== 0
    || scalar(variable.attrs, '_FillValue', 3) !== FILL
    || scalar(variable.attrs, 'missing_value', 3) !== FILL
    || attrText(variable.attrs, '_Unsigned') !== 'true'
    || attrText(variable.attrs, 'coordinates').trim() !== 'day lat lon'
    || attrText(variable.attrs, 'grid_mapping') !== 'crs'
    || attrText(variable.attrs, 'coordinate_system') !== 'WGS84,EPSG:4326') throw new Error('gridMET 100-hour packing/coordinate metadata does not match the observed NCSS contract');
  if (attrText(nc.globals, 'geospatial_bounds_crs') !== 'EPSG:4326' || attrText(nc.globals, 'coordinate_system') !== 'EPSG:4326') throw new Error('gridMET WGS84 coordinate-system metadata is missing');
  const packed = readVariable(nc, variable);
  const rows = lat.length;
  const cols = lon.length;
  if (packed.length !== days.length * rows * cols || packed.some((value) => value !== FILL && !Number.isInteger(value))) throw new Error('gridMET packed array geometry/values are invalid');
  const latAscending = lat[1] > lat[0];
  const lonAscending = lon[1] > lon[0];
  const grids = days.map((_, day) => {
    const values = new Float32Array(rows * cols);
    for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
      const sourceRow = latAscending ? row : rows - 1 - row;
      const sourceCol = lonAscending ? col : cols - 1 - col;
      const raw = packed[day * rows * cols + sourceRow * cols + sourceCol];
      const value = raw === FILL ? NaN : raw * 0.1;
      values[row * cols + col] = value >= 0 && value <= 40 ? value : NaN;
    }
    return { west: Math.min(lon[0], lon[cols - 1]), east: Math.max(lon[0], lon[cols - 1]), south: Math.min(lat[0], lat[rows - 1]), north: Math.max(lat[0], lat[rows - 1]), rows, cols, values };
  });
  return { days, grids };
}

function validateDecoded(decoded: GridMetDecoded): void {
  if (!decoded.days.length || decoded.days.length !== decoded.grids.length || decoded.days.some((day) => !Number.isSafeInteger(day) || day % DAY_MS !== 0) || decoded.days.slice(1).some((day, index) => day - decoded.days[index] !== DAY_MS)) throw new Error('gridMET decoded archive has invalid or gapped daily timestamps');
}

export class GridMetFreshnessError extends Error {
  constructor(
    readonly grid: RegularGrid,
    readonly validDayMs: number,
    readonly ageMs: number,
    readonly maximumAgeMs = GRIDMET_FRESH_MS,
  ) {
    super(`gridMET 100-hour newest day is stale beyond ${maximumAgeMs / 3_600_000} hours`);
    this.name = 'GridMetFreshnessError';
  }
}

export function selectGridMetAt(decoded: GridMetDecoded, requestedMs: number, nowMs = Date.now(), maximumAgeMs = GRIDMET_FRESH_MS): { grid: RegularGrid; validDayMs: number; ageMs: number } {
  validateDecoded(decoded);
  if (!Number.isFinite(requestedMs) || !Number.isFinite(nowMs) || !Number.isSafeInteger(maximumAgeMs) || maximumAgeMs < DAY_MS) throw new Error('gridMET requested/current time or freshness policy is invalid');
  const exact = decoded.days.indexOf(requestedMs);
  if (exact >= 0) return { grid: decoded.grids[exact], validDayMs: requestedMs, ageMs: nowMs - requestedMs };
  const upper = decoded.days.findIndex((day) => day > requestedMs);
  if (upper < 0) {
    const last = decoded.days.length - 1;
    if (requestedMs - decoded.days[last] > maximumAgeMs) throw new GridMetFreshnessError(decoded.grids[last], decoded.days[last], nowMs - decoded.days[last], maximumAgeMs);
    return { grid: decoded.grids[last], validDayMs: decoded.days[last], ageMs: nowMs - decoded.days[last] };
  }
  if (upper === 0) throw new Error('gridMET request precedes archive coverage');
  const lower = upper - 1;
  const fraction = (requestedMs - decoded.days[lower]) / DAY_MS;
  const a = decoded.grids[lower];
  const b = decoded.grids[upper];
  if (a.rows !== b.rows || a.cols !== b.cols || a.west !== b.west || a.east !== b.east || a.south !== b.south || a.north !== b.north) throw new Error('gridMET bracket geometry changed');
  const values = new Float32Array(a.values.length);
  for (let i = 0; i < values.length; i++) values[i] = Number.isFinite(a.values[i]) && Number.isFinite(b.values[i]) ? a.values[i] + (b.values[i] - a.values[i]) * fraction : NaN;
  return { grid: { ...a, values }, validDayMs: decoded.days[lower], ageMs: nowMs - decoded.days[lower] };
}

export function insideConusSourceDomain(longitude: number, latitude: number): boolean {
  let inside = false;
  const points = CONUS_SOURCE_DOMAIN.length / 2;
  for (let i = 0, j = points - 1; i < points; j = i++) {
    const xi = CONUS_SOURCE_DOMAIN[i * 2];
    const yi = CONUS_SOURCE_DOMAIN[i * 2 + 1];
    const xj = CONUS_SOURCE_DOMAIN[j * 2];
    const yj = CONUS_SOURCE_DOMAIN[j * 2 + 1];
    if ((yi > latitude) !== (yj > latitude) && longitude < (xj - xi) * (latitude - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function orientation(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function onSegment(ax: number, ay: number, bx: number, by: number, px: number, py: number): boolean {
  return px >= Math.min(ax, bx) && px <= Math.max(ax, bx) && py >= Math.min(ay, by) && py <= Math.max(ay, by);
}

function segmentsIntersect(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const abc = orientation(ax, ay, bx, by, cx, cy);
  const abd = orientation(ax, ay, bx, by, dx, dy);
  const cda = orientation(cx, cy, dx, dy, ax, ay);
  const cdb = orientation(cx, cy, dx, dy, bx, by);
  if (((abc > 0 && abd < 0) || (abc < 0 && abd > 0)) && ((cda > 0 && cdb < 0) || (cda < 0 && cdb > 0))) return true;
  return (abc === 0 && onSegment(ax, ay, bx, by, cx, cy))
    || (abd === 0 && onSegment(ax, ay, bx, by, dx, dy))
    || (cda === 0 && onSegment(cx, cy, dx, dy, ax, ay))
    || (cdb === 0 && onSegment(cx, cy, dx, dy, bx, by));
}

function rectangleInsideConusSourceDomain(west: number, east: number, south: number, north: number): boolean {
  if (!insideConusSourceDomain(west, south) || !insideConusSourceDomain(west, north) || !insideConusSourceDomain(east, south) || !insideConusSourceDomain(east, north)) return false;
  const points = CONUS_SOURCE_DOMAIN.length / 2;
  for (let i = 0, j = points - 1; i < points; j = i++) {
    const ax = CONUS_SOURCE_DOMAIN[j * 2]; const ay = CONUS_SOURCE_DOMAIN[j * 2 + 1]; const bx = CONUS_SOURCE_DOMAIN[i * 2]; const by = CONUS_SOURCE_DOMAIN[i * 2 + 1];
    if (segmentsIntersect(ax, ay, bx, by, west, south, east, south)
      || segmentsIntersect(ax, ay, bx, by, east, south, east, north)
      || segmentsIntersect(ax, ay, bx, by, east, north, west, north)
      || segmentsIntersect(ax, ay, bx, by, west, north, west, south)) return false;
  }
  return true;
}


export function assertConus(bbox: BBox): void {
  if (![bbox.west, bbox.east, bbox.south, bbox.north].every(Number.isFinite) || bbox.west >= bbox.east || bbox.south >= bbox.north) throw new Error('UNSUPPORTED GEOGRAPHY: invalid simulation bounds');
  const west = bbox.west - GRIDMET_CELL_DEGREES;
  const east = bbox.east + GRIDMET_CELL_DEGREES;
  const south = bbox.south - GRIDMET_CELL_DEGREES;
  const north = bbox.north + GRIDMET_CELL_DEGREES;
  if (!rectangleInsideConusSourceDomain(west, east, south, north)) throw new Error(`UNSUPPORTED GEOGRAPHY: simulation and required source-cell collar must lie within ${CONUS_SOURCE_DOMAIN_VERSION}`);
}

export function buildGridMetUrl(bbox: BBox, start: number, end: number): string {
  assertConus(bbox);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) throw new Error('gridMET request time range is invalid');
  const params = new URLSearchParams({
    var: GRIDMET_VARIABLE,
    north: String(bbox.north + GRIDMET_CELL_DEGREES),
    south: String(bbox.south - GRIDMET_CELL_DEGREES),
    east: String(bbox.east + GRIDMET_CELL_DEGREES),
    west: String(bbox.west - GRIDMET_CELL_DEGREES),
    time_start: new Date(start).toISOString(),
    time_end: new Date(end).toISOString(),
    accept: 'netcdf',
  });
  return `${GRIDMET_URL}?${params}`;
}
