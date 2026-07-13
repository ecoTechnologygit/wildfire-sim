import type { NbmRequest } from '../data/openMeteoMoisture';

type AttributeType = 2 | 3 | 4 | 5 | 6;
interface Attribute { name: string; type: AttributeType; value: string | number | readonly number[] }
interface Variable { name: string; dims: number[]; type: 3 | 4 | 5 | 6; attrs: Attribute[]; values: number[] }
const WIDTH: Record<AttributeType, number> = { 2: 1, 3: 2, 4: 4, 5: 4, 6: 8 };

class CdfWriter {
  readonly bytes: number[] = [];

  u32(value: number): void {
    this.bytes.push(value >>> 24, value >>> 16 & 255, value >>> 8 & 255, value & 255);
  }

  text(value: string): void {
    this.u32(value.length);
    for (const char of value) this.bytes.push(char.charCodeAt(0));
    while (this.bytes.length % 4) this.bytes.push(0);
  }

  attrs(attributes: Attribute[]): void {
    if (!attributes.length) {
      this.u32(0);
      this.u32(0);
      return;
    }
    this.u32(12);
    this.u32(attributes.length);
    for (const attribute of attributes) {
      this.text(attribute.name);
      this.u32(attribute.type);
      const values = typeof attribute.value === 'string' ? [...attribute.value].map((char) => char.charCodeAt(0)) : typeof attribute.value === 'number' ? [attribute.value] : [...attribute.value];
      this.u32(values.length);
      for (const value of values) {
        const raw = new ArrayBuffer(WIDTH[attribute.type]);
        const view = new DataView(raw);
        if (attribute.type === 2) view.setUint8(0, value);
        else if (attribute.type === 3) view.setInt16(0, value);
        else if (attribute.type === 4) view.setInt32(0, value);
        else if (attribute.type === 5) view.setFloat32(0, value);
        else view.setFloat64(0, value);
        this.bytes.push(...new Uint8Array(raw));
      }
      while (this.bytes.length % 4) this.bytes.push(0);
    }
  }
}

export interface GridMetFixtureOptions {
  readonly dimensions?: readonly [number, number, number];
  readonly targetDimensions?: readonly number[];
  readonly lat?: readonly number[];
  readonly lon?: readonly number[];
  readonly days?: readonly number[];
  readonly packed?: readonly number[];
  readonly omitAttribute?: string;
  readonly overrideText?: Readonly<Record<string, string>>;
  readonly scaleFactor?: number;
  readonly fillValue?: number;
  readonly missingValue?: number;
  readonly scaleFactorType?: AttributeType;
  readonly fillValueType?: AttributeType;
  readonly missingValueType?: AttributeType;
  readonly scaleFactorCardinality?: number;
  readonly fillValueCardinality?: number;
  readonly missingValueCardinality?: number;
  readonly targetType?: 3 | 5;
  readonly targetSizeDelta?: number;
  readonly targetOffsetDelta?: number;
  readonly overlapTargetWith?: 'day' | 'lat' | 'lon';
  readonly numRecords?: number;
  readonly truncate?: number;
}

export function gridMetFixture(options: GridMetFixtureOptions = {}): ArrayBuffer {
  const [times, rows, cols] = options.dimensions ?? [2, 2, 2];
  const lat = options.lat ?? [39.02, 38.99];
  const lon = options.lon ?? [-121.02, -120.99];
  const days = options.days ?? [0, 1];
  const packed = options.packed ?? [100, 200, 300, 400, 200, 250, 300, 350];
  const overrides = options.overrideText ?? {};
  const text = (key: string, fallback: string) => overrides[key] ?? fallback;
  const attrs = (list: Attribute[]) => list.filter((attribute) => attribute.name !== options.omitAttribute);
  const repeat = (value: number, cardinality = 1) => Array.from({ length: cardinality }, () => value);
  const variables: Variable[] = [
    {
      name: 'dead_fuel_moisture_100hr',
      dims: [...(options.targetDimensions ?? [0, 1, 2])],
      type: options.targetType ?? 5,
      attrs: attrs([
        { name: '_FillValue', type: options.fillValueType ?? 3, value: repeat(options.fillValue ?? 32767, options.fillValueCardinality) },
        { name: 'units', type: 2, value: text('fuel.units', 'Percent') },
        { name: 'standard_name', type: 2, value: text('fuel.standard_name', 'fm100') },
        { name: 'missing_value', type: options.missingValueType ?? 3, value: repeat(options.missingValue ?? 32767, options.missingValueCardinality) },
        { name: 'grid_mapping', type: 2, value: text('fuel.grid_mapping', 'crs') },
        { name: 'coordinate_system', type: 2, value: text('fuel.coordinate_system', 'WGS84,EPSG:4326') },
        { name: 'scale_factor', type: options.scaleFactorType ?? 6, value: repeat(options.scaleFactor ?? 0.1, options.scaleFactorCardinality) },
        { name: 'add_offset', type: 6, value: 0 },
        { name: 'coordinates', type: 2, value: text('fuel.coordinates', 'day lat lon ') },
        { name: '_Unsigned', type: 2, value: text('fuel._Unsigned', 'true') },
      ]),
      values: [...packed],
    },
    {
      name: 'day',
      dims: [0],
      type: 6,
      attrs: attrs([
        { name: 'units', type: 2, value: text('day.units', 'days since 2026-06-01 00:00:00') },
        { name: 'standard_name', type: 2, value: text('day.standard_name', 'time') },
      ]),
      values: [...days],
    },
    {
      name: 'lat',
      dims: [1],
      type: 6,
      attrs: attrs([
        { name: 'units', type: 2, value: text('lat.units', 'degrees_north') },
        { name: 'standard_name', type: 2, value: text('lat.standard_name', 'latitude') },
        { name: 'axis', type: 2, value: text('lat.axis', 'Y') },
      ]),
      values: [...lat],
    },
    {
      name: 'lon',
      dims: [2],
      type: 6,
      attrs: attrs([
        { name: 'units', type: 2, value: text('lon.units', 'degrees_east') },
        { name: 'standard_name', type: 2, value: text('lon.standard_name', 'longitude') },
        { name: 'axis', type: 2, value: text('lon.axis', 'X') },
      ]),
      values: [...lon],
    },
  ];
  const writer = new CdfWriter();
  writer.bytes.push(67, 68, 70, 1);
  writer.u32(options.numRecords ?? 0);
  writer.u32(10);
  writer.u32(3);
  for (const [name, length] of [['day', times], ['lat', rows], ['lon', cols]] as const) {
    writer.text(name);
    writer.u32(length);
  }
  writer.attrs([
    { name: 'geospatial_bounds_crs', type: 2, value: text('global.geospatial_bounds_crs', 'EPSG:4326') },
    { name: 'coordinate_system', type: 2, value: text('global.coordinate_system', 'EPSG:4326') },
  ]);
  writer.u32(11);
  writer.u32(variables.length);
  const offsetPatches = new Map<string, number>();
  for (const variable of variables) {
    writer.text(variable.name);
    writer.u32(variable.dims.length);
    variable.dims.forEach((dimension) => writer.u32(dimension));
    writer.attrs(variable.attrs);
    writer.u32(variable.type);
    const sizeDelta = variable.name === 'dead_fuel_moisture_100hr' ? options.targetSizeDelta ?? 0 : 0;
    writer.u32(Math.ceil(variable.values.length * WIDTH[variable.type] / 4) * 4 + sizeDelta);
    offsetPatches.set(variable.name, writer.bytes.length);
    writer.u32(0);
  }
  const offsets = new Map<string, number>();
  for (const variable of variables) {
    const offset = writer.bytes.length + (variable.name === 'dead_fuel_moisture_100hr' ? options.targetOffsetDelta ?? 0 : 0);
    offsets.set(variable.name, offset);
    const patch = offsetPatches.get(variable.name)!;
    writer.bytes[patch] = offset >>> 24;
    writer.bytes[patch + 1] = offset >>> 16 & 255;
    writer.bytes[patch + 2] = offset >>> 8 & 255;
    writer.bytes[patch + 3] = offset & 255;
    for (const value of variable.values) {
      const raw = new ArrayBuffer(WIDTH[variable.type]);
      const view = new DataView(raw);
      if (variable.type === 3) view.setInt16(0, value);
      else if (variable.type === 4) view.setInt32(0, value);
      else if (variable.type === 5) view.setFloat32(0, value);
      else view.setFloat64(0, value);
      writer.bytes.push(...new Uint8Array(raw));
    }
    while (writer.bytes.length % 4) writer.bytes.push(0);
  }
  if (options.overlapTargetWith) {
    const patch = offsetPatches.get('dead_fuel_moisture_100hr')!;
    const offset = offsets.get(options.overlapTargetWith)!;
    writer.bytes[patch] = offset >>> 24;
    writer.bytes[patch + 1] = offset >>> 16 & 255;
    writer.bytes[patch + 2] = offset >>> 8 & 255;
    writer.bytes[patch + 3] = offset & 255;
  }
  const result = new Uint8Array(writer.bytes);
  return result.slice(0, options.truncate ?? result.length).buffer;
}

export interface NbmMemberFixture {
  latitude: number;
  longitude: number;
  hourly_units: { temperature_2m: string; relative_humidity_2m: string; precipitation: string; shortwave_radiation: string };
  hourly: { time: string[]; temperature_2m: (number | null)[]; relative_humidity_2m: (number | null)[]; precipitation: (number | null)[]; shortwave_radiation: (number | null)[] };
}
export interface NbmFixtureOptions {
  readonly mutate?: (members: NbmMemberFixture[]) => void;
  readonly weather?: { temperature: number; humidity: number; precipitation: number; radiation: number };
}

export function nbmFixture(request: NbmRequest, options: NbmFixtureOptions = {}): ArrayBuffer {
  const times = Array.from({ length: 73 }, (_, index) => new Date(request.startHourMs + index * 3_600_000).toISOString().slice(0, 16));
  const source = options.weather ?? { temperature: 25, humidity: 30, precipitation: 0, radiation: 400 };
  const members = Array.from({ length: request.lattice.rows * request.lattice.cols }, (_, point) => ({
    latitude: request.lattice.latitudes[point],
    longitude: request.lattice.longitudes[point],
    hourly_units: { temperature_2m: '°C', relative_humidity_2m: '%', precipitation: 'mm', shortwave_radiation: 'W/m²' },
    hourly: {
      time: [...times],
      temperature_2m: Array(73).fill(source.temperature),
      relative_humidity_2m: Array(73).fill(source.humidity),
      precipitation: Array(73).fill(source.precipitation),
      shortwave_radiation: Array(73).fill(source.radiation),
    },
  }));
  options.mutate?.(members);
  return new TextEncoder().encode(JSON.stringify(members)).buffer;
}

const CAPTURED_GRIDMET_NCSS_BASE64 = 'Q0RGAQAAAAAAAAAKAAAAAwAAAANkYXkAAAAAAwAAAANsYXQAAAAABAAAAANsb24AAAAABAAAAAwAAAAXAAAAFWdlb3NwYXRpYWxfYm91bmRzX2NycwAAAAAAAAIAAAAJRVBTRzo0MzI2AAAAAAAAC0NvbnZlbnRpb25zAAAAAAIAAAAGQ0YtMS4wAAAAAAARZ2Vvc3BhdGlhbF9ib3VuZHMAAAAAAAACAAAAzlBPTFlHT04oKC0xMjQuNzY2NjY2NjMzMzMzMyA0OS40MDAwMDAwMDAwMDAwMDAsIC0xMjQuNzY2NjY2NjMzMzMzMyAyNS4wNjY2NjY2NjY2NjY2NjYsIC02Ny4wNTgzMzMzMDAwMDAwMTUgMjUuMDY2NjY2NjY2NjY2NjY2LCAtNjcuMDU4MzMzMzAwMDAwMDE1IDQ5LjQwMDAwMDAwMDAwMDAwMCwgLTEyNC43NjY2NjY2MzMzMzMzIDQ5LjQwMDAwMDAwMDAwMDAwMCkpAAAAAAASZ2Vvc3BhdGlhbF9sYXRfbWluAAAAAAAGAAAAAUBD2IiIiIiJAAAAEmdlb3NwYXRpYWxfbGF0X21heAAAAAAABgAAAAFAQ+iIiIiIiQAAABJnZW9zcGF0aWFsX2xvbl9taW4AAAAAAAYAAAABwFpGZmZCm84AAAASZ2Vvc3BhdGlhbF9sb25fbWF4AAAAAAAGAAAAAcBaPmZmQpvOAAAAGWdlb3NwYXRpYWxfbG9uX3Jlc29sdXRpb24AAAAAAAACAAAAETAuMDQxNjY2NjY2NjY2NjY2AAAAAAAAGWdlb3NwYXRpYWxfbGF0X3Jlc29sdXRpb24AAAAAAAACAAAAETAuMDQxNjY2NjY2NjY2NjY2AAAAAAAAFGdlb3NwYXRpYWxfbGF0X3VuaXRzAAAAAgAAABVkZWNpbWFsX2RlZ3JlZXMgbm9ydGgAAAAAAAAUZ2Vvc3BhdGlhbF9sb25fdW5pdHMAAAACAAAAFGRlY2ltYWxfZGVncmVlcyBlYXN0AAAAEWNvb3JkaW5hdGVfc3lzdGVtAAAAAAAAAgAAAAlFUFNHOjQzMjYAAAAAAAAGYXV0aG9yAAAAAAACAAAAS0pvaG4gQWJhdHpvZ2xvdSAtIFVuaXZlcnNpdHkgb2YgQ2FsaWZvcm5pYSBNZXJjZWQsIGphYmF0em9nbG91QHVjbWVyY2VkLmVkdQAAAAAEZGF0ZQAAAAIAAAANMDMgTWFyY2ggMjAyNgAAAAAAAAVub3RlMQAAAAAAAAIAAAA6VGhlIHByb2plY3Rpb24gaW5mb3JtYXRpb24gZm9yIHRoaXMgZmlsZSBpczogR0NTIFdHUyAxOTg0LgAAAAAABW5vdGUyAAAAAAAAAgAAALpDaXRhdGlvbjogQWJhdHpvZ2xvdSwgSi5ULiwgMjAxMywgRGV2ZWxvcG1lbnQgb2YgZ3JpZGRlZCBzdXJmYWNlIG1ldGVvcm9sb2dpY2FsIGRhdGEgZm9yIGVjb2xvZ2ljYWwgYXBwbGljYXRpb25zIGFuZCBtb2RlbGluZywgSW50ZXJuYXRpb25hbCBKb3VybmFsIG9mIENsaW1hdG9sb2d5LCBET0k6IDEwLjEwMDIvam9jLjM0MTMAAAAAABRsYXN0X3Blcm1hbmVudF9zbGljZQAAAAIAAAADMzA1AAAAABBsYXN0X2Vhcmx5X3NsaWNlAAAAAgAAAAMzNjUAAAAAFmxhc3RfcHJvdmlzaW9uYWxfc2xpY2UAAAAAAAIAAAADMzU5AAAAAAVub3RlMwAAAAAAAAIAAAB8RGF0YSBpbiBzbGljZXMgYWZ0ZXIgbGFzdF9wZXJtYW5lbnRfc2xpY2UgKDEtYmFzZWQpIGFyZSBjb25zaWRlcmVkIHByb3Zpc2lvbmFsIGFuZCBzdWJqZWN0IHRvIGNoYW5nZSB3aXRoIHN1YnNlcXVlbnQgdXBkYXRlcwAAAAVub3RlNAAAAAAAAAIAAAB4RGF0YSBpbiBzbGljZXMgYWZ0ZXIgbGFzdF9wcm92aXNpb25hbF9zbGljZSAoMS1iYXNlZCkgYXJlIGNvbnNpZGVyZWQgZWFybHkgYW5kIHN1YmplY3QgdG8gY2hhbmdlIHdpdGggc3Vic2VxdWVudCB1cGRhdGVzAAAABW5vdGU1AAAAAAAAAgAAAHdEYXlzIGNvcnJlc3BvbmQgYXBwcm94aW1hdGVseSB0byBjYWxlbmRhciBkYXlzIGVuZGluZyBhdCBtaWRuaWdodCwgTW91bnRhaW4gU3RhbmRhcmQgVGltZSAoNyBVVEMgdGhlIG5leHQgY2FsZW5kYXIgZGF5KQAAAAAHSGlzdG9yeQAAAAACAAAAq1RyYW5zbGF0ZWQgdG8gQ0YtMS4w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';

/** Exact bytes captured from the provenance-recorded gridMET NCSS request. */
export function capturedGridMetNcssFixture(): ArrayBuffer {
  const binary = atob(CAPTURED_GRIDMET_NCSS_BASE64);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0)).buffer;
}
