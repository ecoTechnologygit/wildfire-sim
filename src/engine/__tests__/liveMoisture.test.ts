import { describe, expect, it } from 'vitest';
import { sampleBilinear } from '../data/bilinear';
import { buildGridMetUrl, decodeGridMet, selectGridMetAt, type GridMetDecoded } from '../data/gridmet';
import { conditionNelson72, equilibriumMoisturePct, type NelsonWeatherHour } from '../data/nelson';
import { buildNbmRequest, decodeNbmBytes, latestCompleteUtcHour } from '../data/openMeteoMoisture';
import { geometryMatches, MemoryMoistureSnapshotStore, MOISTURE_SCHEMA_VERSION, sha256, type MoistureManifest } from '../data/moistureStorage';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('strict moisture interpolation and temporal selection', () => {
  const grid = { west: -2, east: 0, south: 10, north: 12, rows: 2, cols: 2, values: new Float32Array([10, 20, 30, 40]) };
  it('samples exact centers, midpoint, and all inclusive edges with south-first orientation', () => {
    expect(sampleBilinear(grid, -2, 10)).toBe(10);
    expect(sampleBilinear(grid, 0, 12)).toBe(40);
    expect(sampleBilinear(grid, -1, 11)).toBe(25);
    expect(sampleBilinear(grid, -2, 12)).toBe(30);
    expect(sampleBilinear(grid, 0, 10)).toBe(20);
  });
  it('rejects immediately outside an edge and never renormalizes a missing corner', () => {
    expect(() => sampleBilinear(grid, -2.000001, 11)).toThrow(/extrapolation/);
    expect(() => sampleBilinear({ ...grid, values: new Float32Array([10, 20, NaN, 40]) }, -1, 10)).toThrow(/four valid/);
  });
  it('interpolates daily cells, uses exact days, holds newest through exactly 48h, then rejects', () => {
    const base = Date.UTC(2026, 5, 1); const decoded: GridMetDecoded = { days: [base, base + DAY], grids: [{ ...grid, values: new Float32Array([0, 10, 20, 30]) }, { ...grid, values: new Float32Array([10, 20, 30, 40]) }] };
    expect(selectGridMetAt(decoded, base, base).grid.values[0]).toBe(0);
    expect(selectGridMetAt(decoded, base + DAY / 2, base + DAY / 2).grid.values[0]).toBe(5);
    expect(selectGridMetAt(decoded, base + 3 * DAY, base + 3 * DAY).grid.values[0]).toBe(10);
    expect(() => selectGridMetAt(decoded, base + 3 * DAY + 1, base + 3 * DAY + 1)).toThrow(/48 hours/);
    expect(() => selectGridMetAt(decoded, base - 1, base)).toThrow(/precedes archive/);
  });
  it('builds the exact NCSS variable/accept identity with a one-cell collar and rejects non-CONUS', () => {
    const url = new URL(buildGridMetUrl({ west: -122, east: -121, south: 39, north: 40 }, 0, DAY));
    expect(url.origin + url.pathname).toBe('https://thredds.northwestknowledge.net/thredds/ncss/agg_met_fm100_1979_CurrentYear_CONUS.nc');
    expect(url.searchParams.get('var')).toBe('dead_fuel_moisture_100hr');
    expect(url.searchParams.get('accept')).toBe('netcdf');
    expect(Number(url.searchParams.get('west'))).toBeCloseTo(-122 - 1 / 24);
    expect(() => buildGridMetUrl({ west: -130, east: -129, south: 39, north: 40 }, 0, DAY)).toThrow(/UNSUPPORTED GEOGRAPHY/);
  });
  it('decodes strict NetCDF Classic metadata, packing, times, orientation, bounds, and fill', () => {
    const encoded = 'Q0RGAQAAAAAAAAAKAAAAAwAAAAR0aW1lAAAAAgAAAANsYXQAAAAAAgAAAANsb24AAAAAAgAAAAAAAAAAAAAACwAAAAQAAAADbGF0AAAAAAEAAAABAAAADAAAAAEAAAAFdW5pdHMAAAAAAAACAAAADWRlZ3JlZXNfbm9ydGgAAAAAAAAGAAAAEAAAAdwAAAADbG9uAAAAAAEAAAACAAAADAAAAAEAAAAFdW5pdHMAAAAAAAACAAAADGRlZ3JlZXNfZWFzdAAAAAYAAAAQAAAB7AAAAAR0aW1lAAAAAQAAAAAAAAAMAAAAAQAAAAV1bml0cwAAAAAAAAIAAAAjaG91cnMgc2luY2UgMjAyNi0wNi0wMSAwMDowMDowMCBVVEMAAAAABgAAABAAAAH8AAAAGGRlYWRfZnVlbF9tb2lzdHVyZV8xMDBocgAAAAMAAAAAAAAAAQAAAAIAAAAMAAAABAAAAAV1bml0cwAAAAAAAAIAAAABJQAAAAAAAAxzY2FsZV9mYWN0b3IAAAAFAAAAAT3MzM0AAAAKX0ZpbGxWYWx1ZQAAAAAAAwAAAAF//wAAAAAADW1pc3NpbmdfdmFsdWUAAAAAAAADAAAAAX//AAAAAAADAAAAEAAAAgxAQ4AAAAAAAEBEAAAAAAAAwF6AAAAAAADAXkAAAAAAAAAAAAAAAAAAQDgAAAAAAAAAZADIASwBkADIASwBkH//';
    const raw = atob(encoded); const bytes = Uint8Array.from(raw, (character) => character.charCodeAt(0)).buffer; const decoded = decodeGridMet(bytes);
    expect(decoded.days).toEqual([Date.UTC(2026, 5, 1), Date.UTC(2026, 5, 2)]);
    expect([...decoded.grids[0].values]).toEqual([10, 20, 30, 40]);
    expect([...decoded.grids[1].values.slice(0, 3)]).toEqual([20, 30, 40]);
    expect(decoded.grids[1].values[3]).toBeNaN();
  });
});

describe('Open-Meteo NCEP NBM exact-byte weather contract', () => {
  it('requests the named model, UTC, four variables, and exactly 72 complete lookback hours', () => {
    const valid = Date.UTC(2026, 5, 4, 12); const request = buildNbmRequest({ west: -121.01, east: -121, south: 39, north: 39.01 }, valid); const url = new URL(request.url);
    expect(url.searchParams.get('models')).toBe('ncep_nbm_conus'); expect(url.searchParams.get('timezone')).toBe('UTC'); expect(url.searchParams.get('hourly')).toBe('temperature_2m,relative_humidity_2m,precipitation,shortwave_radiation'); expect(request.startHourMs).toBe(valid - 72 * HOUR);
    expect(latestCompleteUtcHour(valid + 59 * 60_000)).toBe(valid - HOUR);
  });
  it('decodes a complete shared timeline and rejects a missing hour and negative radiation', () => {
    const valid = Date.UTC(2026, 5, 4, 12); const request = buildNbmRequest({ west: -121.001, east: -121, south: 39, north: 39.001 }, valid); const times = Array.from({ length: 73 }, (_, i) => new Date(request.startHourMs + i * HOUR).toISOString().slice(0, 16));
    const member = (point: number) => ({ latitude: request.lattice.latitudes[point], longitude: request.lattice.longitudes[point], hourly_units: { temperature_2m: '°C', relative_humidity_2m: '%', precipitation: 'mm', shortwave_radiation: 'W/m²' }, hourly: { time: times, temperature_2m: Array(73).fill(25), relative_humidity_2m: Array(73).fill(30), precipitation: Array(73).fill(0), shortwave_radiation: Array(73).fill(400) } });
    const payload = Array.from({ length: request.lattice.rows * request.lattice.cols }, (_, i) => member(i)); const bytes = new TextEncoder().encode(JSON.stringify(payload)).buffer;
    expect(decodeNbmBytes(bytes, request).weather).toHaveLength(payload.length * 73);
    payload[0].hourly.time = times.slice(1); expect(() => decodeNbmBytes(new TextEncoder().encode(JSON.stringify(payload)).buffer, request)).toThrow(/complete 72-hour history/);
    payload[0] = member(0); payload[0].hourly.shortwave_radiation[10] = -1; expect(() => decodeNbmBytes(new TextEncoder().encode(JSON.stringify(payload)).buffer, request)).toThrow(/outside accepted ranges/);
  });
});

describe('NFDRS Nelson conditioning reference boundaries', () => {
  const series = (hour: NelsonWeatherHour) => Array.from({ length: 73 }, () => ({ ...hour }));
  it('uses distinct adsorption/desorption equilibria and produces independently lagged drying', () => {
    expect(equilibriumMoisturePct(50, 25, true)).toBeCloseTo(11.125056955, 8);
    expect(equilibriumMoisturePct(50, 25, false)).toBeCloseTo(12.791231737, 8);
    const weather = series({ airTempC: 30, relativeHumidityPct: 20, precipitationMm: 0, shortwaveWm2: 700 }); weather[0] = { airTempC: 10, relativeHumidityPct: 95, precipitationMm: 0, shortwaveWm2: 0 };
    const result = conditionNelson72(weather); expect(result.oneHourPct).toBeLessThan(result.tenHourPct); expect(result.oneHourPct).toBeGreaterThanOrEqual(0);
  });
  it('covers sustained rain saturation and post-rain evaporation without treating saturation as nodata', () => {
    const rain = series({ airTempC: 12, relativeHumidityPct: 100, precipitationMm: 20, shortwaveWm2: 0 }); const saturated = conditionNelson72(rain); expect(saturated).toEqual({ oneHourPct: 85, tenHourPct: 60 });
    rain.splice(61, 12, ...series({ airTempC: 35, relativeHumidityPct: 10, precipitationMm: 0, shortwaveWm2: 900 }).slice(0, 12)); const drying = conditionNelson72(rain); expect(drying.oneHourPct).toBeLessThan(saturated.oneHourPct); expect(drying.tenHourPct).toBeLessThan(saturated.tenHourPct);
  });
  it('requires the initialization boundary and rejects nonphysical source data', () => {
    expect(() => conditionNelson72(series({ airTempC: 20, relativeHumidityPct: 40, precipitationMm: 0, shortwaveWm2: 0 }).slice(1))).toThrow(/73 samples/);
    const invalid = series({ airTempC: 20, relativeHumidityPct: 40, precipitationMm: 0, shortwaveWm2: 0 }); invalid[72] = { ...invalid[72], precipitationMm: -1 }; expect(() => conditionNelson72(invalid)).toThrow(/precipitation/);
  });
});

describe('content-addressed exact-byte snapshot storage', () => {
  async function manifest(store: MemoryMoistureSnapshotStore, id: string, gridBytes: ArrayBuffer, nbmBytes: ArrayBuffer): Promise<MoistureManifest> { const geometry = { rows: 2, cols: 2, cellSizeM: 30, bbox: { west: -121, east: -120, south: 39, north: 40 }, sampling: 'cell-center/bilinear-four-corners/no-extrapolation' as const }; const value: MoistureManifest = { schemaVersion: MOISTURE_SCHEMA_VERSION, id, requestedTimeMs: 1, nbmValidHourMs: 1, gridMetValidDayMs: 0, gridMet: { requestUrl: 'grid', sha256: await sha256(gridBytes) }, openMeteo: { requestUrl: 'nbm', sha256: await sha256(nbmBytes) }, nelsonVersion: 'test', geometry, createdMs: 2 }; await store.save(value, gridBytes, nbmBytes); return value; }
  it('round-trips exact bytes, verifies geometry/hash/schema, and reference-counts deletion', async () => {
    const store = new MemoryMoistureSnapshotStore(); const grid = new Uint8Array([0, 1, 2, 255]).buffer; const nbm = new TextEncoder().encode('{"exact":true}').buffer; const first = await manifest(store, 'one', grid, nbm); await manifest(store, 'two', grid, nbm);
    const loaded = await store.load('one'); expect(new Uint8Array(loaded.gridMetBytes)).toEqual(new Uint8Array(grid)); expect(new Uint8Array(loaded.openMeteoBytes)).toEqual(new Uint8Array(nbm)); expect(geometryMatches(first.geometry, structuredClone(first.geometry))).toBe(true);
    await store.delete('one'); expect(store.state.blobs.size).toBe(2); await store.delete('two'); expect(store.state.blobs.size).toBe(0);
    await manifest(store, 'corrupt', grid, nbm); store.state.blobs.set(first.gridMet.sha256, new Uint8Array([9]).buffer); await expect(store.load('corrupt')).rejects.toThrow(/SNAPSHOT UNAVAILABLE.*hash/);
  });
});
