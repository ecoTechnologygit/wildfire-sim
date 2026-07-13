import { describe, expect, it } from 'vitest';
import { sampleBilinear } from '../data/bilinear';
import { assertConus, buildGridMetUrl, decodeGridMet, GRIDMET_FRESH_MS, insideConusSourceDomain, selectGridMetAt, type GridMetDecoded } from '../data/gridmet';
import { conditionNelson72, equilibriumMoisturePct, NELSON_IMPLEMENTATION, type NelsonWeatherHour } from '../data/nelson';
import { buildNbmRequest, decodeNbmBytes, latestCompleteUtcHour, NBM_LAT_SNAP_TOLERANCE_DEGREES, NBM_LON_SNAP_TOLERANCE_DEGREES } from '../data/openMeteoMoisture';
import { canonicalMoistureSnapshotId, geometryMatches, MemoryMoistureSnapshotStore, MOISTURE_SCHEMA_VERSION, parseMoistureManifest, sha256, type MoistureManifest, type SourceLatticeIdentity } from '../data/moistureStorage';
import { capturedGridMetNcssFixture, gridMetFixture, nbmFixture } from './moistureFixtures';
const HOUR = 3_600_000; const DAY = 24 * HOUR; const BASE = Date.UTC(2026, 5, 1);

describe('gridMET CDF-1, temporal, spatial, and geography contracts', () => {
  const spatial = { west: -2, east: 0, south: 10, north: 12, rows: 2, cols: 2, values: new Float32Array([10, 20, 30, 40]) };
  it('samples all source-center edges and north/south orientation without extrapolation or nodata renormalization', () => {
    expect(sampleBilinear(spatial, -2, 10)).toBe(10); expect(sampleBilinear(spatial, 0, 10)).toBe(20); expect(sampleBilinear(spatial, -2, 12)).toBe(30); expect(sampleBilinear(spatial, 0, 12)).toBe(40); expect(sampleBilinear(spatial, -1, 11)).toBe(25);
    for (const [longitude, latitude] of [[-2.000001, 11], [0.000001, 11], [-1, 9.999999], [-1, 12.000001]]) expect(() => sampleBilinear(spatial, longitude, latitude)).toThrow(/extrapolation/);
    for (let missing = 0; missing < 4; missing++) { const values = new Float32Array(spatial.values); values[missing] = NaN; expect(() => sampleBilinear({ ...spatial, values }, -1, 11)).toThrow(/four valid/); }
  });
  it('decodes the captured fixed-layout NCSS response and rejects malformed extents, axes, records, and packing before raster reads', () => {
    const captured = decodeGridMet(capturedGridMetNcssFixture());
    expect(captured.days).toEqual([Date.UTC(2026, 6, 9), Date.UTC(2026, 6, 10), Date.UTC(2026, 6, 11)]);
    expect(captured.grids[0]).toMatchObject({ rows: 4, cols: 4, west: -105.09999996666667, east: -104.97499996666667, south: 39.69166666666667, north: 39.81666666666667 });
    expect([...captured.grids[0].values].map((value) => Math.round(value * 10) / 10)).toEqual([5.2, 5, 4.8, 4.6, 5.2, 5.4, 5.2, 4.9, 5, 5.2, 5.1, 4.9, 5.1, 5.1, 5.1, 5.3]);

    const decoded = decodeGridMet(gridMetFixture());
    expect(decoded.days).toEqual([BASE, BASE + DAY]);
    expect([...decoded.grids[0].values]).toEqual([30, 40, 10, 20]);
    const bounded = decodeGridMet(gridMetFixture({ packed: [-1, 0, 400, 401, 0, 0, 0, 0] }));
    expect(bounded.grids[0].values[0]).toBe(40);
    expect(bounded.grids[0].values[1]).toBeNaN();
    expect(bounded.grids[0].values[2]).toBeNaN();
    expect(bounded.grids[0].values[3]).toBe(0);

    expect(() => decodeGridMet(gridMetFixture({ overlapTargetWith: 'lat' }))).toThrow(/extents overlap/);
    expect(() => decodeGridMet(gridMetFixture({ numRecords: 1 }))).toThrow(/numrecs=0/);
    for (const bytes of [
      gridMetFixture({ lat: [91, 90.97] }),
      gridMetFixture({ lon: [181, 181.03] }),
    ]) expect(() => decodeGridMet(bytes)).toThrow(/WGS84 geographic bounds/);
    for (const bytes of [
      gridMetFixture({ fillValueType: 5 }),
      gridMetFixture({ missingValueType: 4 }),
      gridMetFixture({ scaleFactorType: 5 }),
      gridMetFixture({ fillValueCardinality: 2 }),
      gridMetFixture({ missingValueCardinality: 2 }),
      gridMetFixture({ scaleFactorCardinality: 2 }),
    ]) expect(() => decodeGridMet(bytes)).toThrow(/type\/cardinality|packing/);

    const invalidFixtures = [
      gridMetFixture({ omitAttribute: 'scale_factor' }), gridMetFixture({ omitAttribute: '_FillValue' }), gridMetFixture({ omitAttribute: 'missing_value' }), gridMetFixture({ omitAttribute: 'coordinates' }), gridMetFixture({ omitAttribute: 'grid_mapping' }), gridMetFixture({ omitAttribute: 'standard_name' }), gridMetFixture({ omitAttribute: 'axis' }),
      gridMetFixture({ overrideText: { 'fuel.units': 'fraction' } }), gridMetFixture({ overrideText: { 'lat.units': 'degrees_east' } }), gridMetFixture({ overrideText: { 'global.coordinate_system': 'EPSG:3857' } }), gridMetFixture({ targetType: 3 }), gridMetFixture({ lat: [39, 39] }), gridMetFixture({ lon: [-121.02, -121, -120.95], dimensions: [2, 2, 3], packed: Array(12).fill(100) }), gridMetFixture({ days: [0, 2] }), gridMetFixture({ days: [1, 0] }), gridMetFixture({ truncate: 300 }),
      gridMetFixture({ scaleFactor: 0.2 }), gridMetFixture({ fillValue: 123 }), gridMetFixture({ missingValue: 123 }), gridMetFixture({ targetDimensions: [0, 1, 9] }), gridMetFixture({ targetDimensions: [0, 2, 1] }), gridMetFixture({ targetSizeDelta: 4 }), gridMetFixture({ targetOffsetDelta: 1 }), gridMetFixture({ lat: [NaN, 39] }), gridMetFixture({ lat: [39.03, 39.01, 38.98], dimensions: [2, 3, 2], packed: Array(12).fill(100) }),
    ];
    invalidFixtures.forEach((bytes) => expect(() => decodeGridMet(bytes)).toThrow());
  });
  it('selects exact first/interior/last, fractional elapsed UTC, missing brackets, and exact newest threshold', () => {
    const grids = [0, 10, 20].map((start) => ({ ...spatial, values: new Float32Array([start, start + 1, start + 2, start + 3]) })); const decoded: GridMetDecoded = { days: [BASE, BASE + DAY, BASE + 2 * DAY], grids };
    expect(selectGridMetAt(decoded, BASE).grid).toBe(grids[0]); expect(selectGridMetAt(decoded, BASE + DAY).grid).toBe(grids[1]); expect(selectGridMetAt(decoded, BASE + 2 * DAY).grid).toBe(grids[2]); expect(selectGridMetAt(decoded, BASE + DAY / 4).grid.values[0]).toBeCloseTo(2.5);
    const missing: GridMetDecoded = { days: [BASE, BASE + DAY], grids: [{ ...grids[0], values: new Float32Array([NaN, 1, 2, 3]) }, grids[1]] }; expect(selectGridMetAt(missing, BASE + DAY / 2).grid.values[0]).toBeNaN();
    expect(selectGridMetAt(decoded, BASE + 2 * DAY + GRIDMET_FRESH_MS, BASE + 4 * DAY).validDayMs).toBe(BASE + 2 * DAY); expect(() => selectGridMetAt(decoded, BASE + 2 * DAY + GRIDMET_FRESH_MS + 1)).toThrow(/48 hours/); expect(() => selectGridMetAt(decoded, BASE - 1)).toThrow(/precedes/);
    expect(() => selectGridMetAt({ days: [BASE, BASE + 2 * DAY], grids: grids.slice(0, 2) }, BASE + DAY)).toThrow(/gapped/);
  });
  it('uses the exact NCSS identity and authoritative Census boundary with a one-cell collar', () => {
    const url = new URL(buildGridMetUrl({ west: -105.1, east: -105, south: 39.7, north: 39.8 }, BASE, BASE + DAY));
    expect(url.searchParams.get('var')).toBe('dead_fuel_moisture_100hr');
    expect(url.searchParams.get('accept')).toBe('netcdf');
    expect(Number(url.searchParams.get('west'))).toBeCloseTo(-105.1 - 1 / 24);
    expect(() => assertConus({ west: -105.1, east: -105, south: 39.7, north: 39.8 })).not.toThrow();

    const immediateBoundaries = [
      { name: 'Pacific', inside: [-123.2084, 38.5], outside: [-123.2284, 38.5] },
      { name: 'Gulf', inside: [-95.2333, 29], outside: [-95.2133, 29] },
      { name: 'Atlantic', inside: [-75.0609, 38.5], outside: [-75.0409, 38.5] },
      { name: 'Canada', inside: [-110, 48.99], outside: [-110, 49.01] },
      { name: 'Mexico', inside: [-109, 31.34], outside: [-109, 31.32] },
    ] as const;
    for (const boundary of immediateBoundaries) {
      expect(insideConusSourceDomain(boundary.inside[0], boundary.inside[1]), `${boundary.name} immediate inside`).toBe(true);
      expect(insideConusSourceDomain(boundary.outside[0], boundary.outside[1]), `${boundary.name} immediate outside`).toBe(false);
    }
    const collarCrossings = [
      { west: -123.198, east: -123.19, south: 38.497, north: 38.503 },
      { west: -110.01, east: -109.99, south: 48.97, north: 48.98 },
      { west: -95.245, east: -95.235, south: 28.997, north: 29.003 },
    ];
    for (const bbox of collarCrossings) {
      expect([[bbox.west, bbox.south], [bbox.west, bbox.north], [bbox.east, bbox.south], [bbox.east, bbox.north]].every(([longitude, latitude]) => insideConusSourceDomain(longitude, latitude))).toBe(true);
      expect(() => assertConus(bbox)).toThrow(/UNSUPPORTED GEOGRAPHY/);
    }
  });
});

describe('Open-Meteo NCEP NBM exact-byte contract', () => {
  const bbox = { west: -105.01, east: -105, south: 39.7, north: 39.71 }; const valid = Date.UTC(2026, 5, 4, 12);
  it('requires a finite aligned hour and named live-only model/variables/UTC timeline', () => { const request = buildNbmRequest(bbox, valid); const url = new URL(request.url); expect(url.searchParams.get('models')).toBe('ncep_nbm_conus'); expect(url.searchParams.get('timezone')).toBe('UTC'); expect(url.searchParams.get('hourly')).toBe('temperature_2m,relative_humidity_2m,precipitation,shortwave_radiation'); expect(request.startHourMs).toBe(valid - 72 * HOUR); expect(latestCompleteUtcHour(valid + HOUR - 1)).toBe(valid - HOUR); for (const time of [NaN, Infinity, valid + 1]) expect(() => buildNbmRequest(bbox, time)).toThrow(/complete UTC hour/); expect(() => buildNbmRequest({ west: -140, east: -139, south: 40, north: 41 }, valid)).toThrow(/UNSUPPORTED/); });
  it('validates the half-NBM-cell snap boundary, target coverage, timeline, units, and physical ranges', () => {
    const request = buildNbmRequest(bbox, valid);
    const decoded = decodeNbmBytes(nbmFixture(request), request);
    expect(decoded.timesMs[0]).toBe(valid - 72 * HOUR);
    expect(decoded.timesMs[72]).toBe(valid);
    expect(decoded.lattice.bbox).toEqual(request.lattice.bbox);
    const shifted = (latitude: number, longitude: number) => nbmFixture(request, { mutate: (members) => {
      for (const member of members) {
        member.latitude += latitude;
        member.longitude += longitude;
      }
    } });
    for (const [latitude, longitude] of [
      [NBM_LAT_SNAP_TOLERANCE_DEGREES, 0],
      [NBM_LAT_SNAP_TOLERANCE_DEGREES - 1e-9, 0],
      [0, NBM_LON_SNAP_TOLERANCE_DEGREES],
      [0, NBM_LON_SNAP_TOLERANCE_DEGREES - 1e-9],
    ]) expect(() => decodeNbmBytes(shifted(latitude, longitude), request)).not.toThrow();
    expect(() => decodeNbmBytes(shifted(NBM_LAT_SNAP_TOLERANCE_DEGREES + 1e-9, 0), request)).toThrow(/snapping envelope/);
    expect(() => decodeNbmBytes(shifted(0, NBM_LON_SNAP_TOLERANCE_DEGREES + 1e-9), request)).toThrow(/snapping envelope/);

    const targetRequest = buildNbmRequest(bbox, valid, { rows: 2, cols: 2 });
    const inward = nbmFixture(targetRequest, { mutate: (members) => { for (const member of members) member.latitude += 0.003; } });
    expect(() => decodeNbmBytes(inward, targetRequest)).toThrow(/cover target cell center/);
    expect(() => decodeNbmBytes(nbmFixture(targetRequest), targetRequest)).not.toThrow();

    const malformed = [
      nbmFixture(request, { mutate: (members) => { members[0].latitude = members.at(-1)!.latitude; members[0].longitude = members.at(-1)!.longitude; } }),
      nbmFixture(request, { mutate: (members) => { [members[0].longitude, members[1].longitude] = [members[1].longitude, members[0].longitude]; } }),
      nbmFixture(request, { mutate: (members) => { members[0].hourly.time[0] = 'invalid'; } }),
      nbmFixture(request, { mutate: (members) => { members[0].hourly.time[1] = members[0].hourly.time[0]; } }),
      nbmFixture(request, { mutate: (members) => { members[0].hourly.time.pop(); } }),
      ...(['temperature_2m', 'relative_humidity_2m', 'precipitation', 'shortwave_radiation'] as const).map((variable) => nbmFixture(request, { mutate: (members) => { members[0].hourly_units[variable] = 'bad'; } })),
      nbmFixture(request, { mutate: (members) => { members[0].hourly.temperature_2m[0] = null; } }),
    ];
    malformed.forEach((bytes, index) => expect(() => decodeNbmBytes(bytes, request), `malformed NBM case ${index}`).toThrow());
    for (const weather of [{ temperature: -60, humidity: 0.1, precipitation: 0, radiation: 0 }, { temperature: 60, humidity: 100, precipitation: 300, radiation: 1400 }]) expect(() => decodeNbmBytes(nbmFixture(request, { weather }), request)).not.toThrow();
    for (const weather of [{ temperature: -60.001, humidity: 50, precipitation: 0, radiation: 0 }, { temperature: 60.001, humidity: 50, precipitation: 0, radiation: 0 }, { temperature: 20, humidity: 0, precipitation: 0, radiation: 0 }, { temperature: 20, humidity: 50, precipitation: -0.001, radiation: 0 }, { temperature: 20, humidity: 50, precipitation: 0, radiation: 1400.001 }]) expect(() => decodeNbmBytes(nbmFixture(request, { weather }), request)).toThrow(/outside accepted ranges/);
  });
});

describe('pinned FireLab NFDRS4 Nelson vectors', () => {
  const hour = (tuple: readonly [number, number, number, number]): NelsonWeatherHour => ({ airTempC: tuple[0], relativeHumidityPct: tuple[1], precipitationMm: tuple[2], shortwaveWm2: tuple[3] });
  const vector = (first: readonly [number, number, number, number], remaining: readonly [number, number, number, number], replace?: { from: number; value: readonly [number, number, number, number] }) => { const result = Array.from({ length: 73 }, () => hour(remaining)); result[0] = hour(first); if (replace) for (let index = replace.from; index < 73; index++) result[index] = hour(replace.value); return result; };
  const cases = [
    ['drying-solar', vector([8, 95, 0, 0], [35, 15, 0, 900]), 3.48296142313228, 1.70283718217328],
    ['adsorption', vector([30, 15, 0, 800], [5, 95, 0, 0]), 26.7398617854612, 32.0310675322308],
    ['sustained-rain', vector([12, 100, 20, 0], [12, 100, 20, 0]), 34.9999999999997, 34.9999999357256],
    ['post-rain', vector([12, 100, 20, 0], [12, 100, 20, 0], { from: 61, value: [35, 10, 0, 900] }), 2.69700543710329, 6.99856005137117],
    ['condensation', vector([20, 40, 0, 0], [2, 100, 0, 0]), 32.7051770568729, 29.8588449007941],
    ['final-boundary', vector([20, 40, 0, 0], [20, 40, 0, 0], { from: 72, value: [31, 18, 0, 750] }), 8.22171018012058, 10.6987707527047],
  ] as const;
  it.each(cases)('%s matches independently compiled upstream C++', (_, weather, expectedOne, expectedTen) => { const actual = conditionNelson72(weather); expect(actual.oneHourPct).toBeCloseTo(expectedOne, 9); expect(actual.tenHourPct).toBeCloseTo(expectedTen, 9); });
  it('is sensitive to final update, rain, solar, and initialization coefficient/order', () => { const base = vector([20, 40, 0, 0], [20, 40, 0, 0]); const final = base.map((item) => ({ ...item })); final[72] = hour([31, 18, 0, 750]); expect(conditionNelson72(final)).not.toEqual(conditionNelson72(base)); const rain = base.map((item) => ({ ...item, precipitationMm: 1 })); expect(conditionNelson72(rain).oneHourPct).toBeGreaterThan(conditionNelson72(base).oneHourPct); expect(equilibriumMoisturePct(40, 20)).toBeCloseTo(9.29312720437, 8); expect(NELSON_IMPLEMENTATION).toContain('c6368b0f'); expect(() => conditionNelson72(base.slice(1))).toThrow(/73 samples/); });
});

const lattice: SourceLatticeIdentity = { rows: 3, cols: 3, bbox: { west: -105.01, east: -105, south: 39.7, north: 39.71 }, rowOrientation: 'south-to-north', regular: true };
async function manifest(id: string, gridBytes: ArrayBuffer, nbmBytes: ArrayBuffer): Promise<MoistureManifest> { return { schemaVersion: MOISTURE_SCHEMA_VERSION, id, requestedTimeMs: BASE, nbmValidHourMs: BASE, gridMetValidDayMs: BASE, gridMet: { requestUrl: 'https://grid.test/request', sha256: await sha256(gridBytes), byteLength: gridBytes.byteLength }, openMeteo: { requestUrl: 'https://nbm.test/request', sha256: await sha256(nbmBytes), byteLength: nbmBytes.byteLength }, nelsonVersion: NELSON_IMPLEMENTATION, geometry: { rows: 2, cols: 2, cellSizeM: 30, bbox: { west: -105.01, east: -105, south: 39.7, north: 39.71 }, crs: 'EPSG:4326', rowOrientation: 'north-to-south', cellRegistration: 'simulation-cell-center', sampling: 'bilinear-four-source-centers/all-corners/no-extrapolation' }, createdMs: BASE, reconstruction: { gridMetVariable: 'dead_fuel_moisture_100hr', gridMetFormat: 'CDF-1', gridMetScaleFactor: 0.1, gridMetFillValue: 32767, gridMetCellDegrees: 1 / 24, collarCells: 1, gridMetCadenceMs: DAY, gridMetMaximumHoldMs: 2 * DAY, gridMetTemporal: 'exact-or-linear-utc-bracket-newest-hold', nbmModel: 'ncep_nbm_conus', nbmVariables: ['temperature_2m', 'relative_humidity_2m', 'precipitation', 'shortwave_radiation'], nbmTimelineHours: 73, conditioningLookbackHours: 72, conditioningStepMs: HOUR, initialization: 'first-hour-nfdrs4-equilibrium', nbmRequestedLattice: lattice, nbmReturnedLattice: lattice, gridMetDecodedLattice: lattice } }; }

describe('runtime-validated content-addressed storage identity', () => {
  it('round-trips exact bytes, canonicalizes time/hash prefixes, rejects mutations, and reference-counts payloads', async () => {
    const store = new MemoryMoistureSnapshotStore();
    const grid = new Uint8Array([0, 1, 2, 255]).buffer;
    const nbm = new TextEncoder().encode('{"exact":true}').buffer;
    const otherNbm = new TextEncoder().encode('{"exact":"second"}').buffer;
    const gridHash = await sha256(grid);
    const nbmHash = await sha256(nbm);
    const otherNbmHash = await sha256(otherNbm);
    const first = await manifest(canonicalMoistureSnapshotId(BASE, gridHash, nbmHash), grid, nbm);
    const second = await manifest(canonicalMoistureSnapshotId(BASE, gridHash, otherNbmHash), grid, otherNbm);
    await store.save(first, grid, nbm);
    await store.save(second, grid, otherNbm);
    const loaded = await store.load(first.id);
    expect(new Uint8Array(loaded.gridMetBytes)).toEqual(new Uint8Array(grid));
    expect(geometryMatches(first.geometry, structuredClone(first.geometry))).toBe(true);
    await store.delete(first.id);
    expect(store.state.blobs.size).toBe(2);
    await store.delete(second.id);
    expect(store.state.blobs.size).toBe(0);

    const [prefix, timestamp, gridPrefix, nbmPrefix] = /^m2-(.+Z)-([a-f0-9]{12})-([a-f0-9]{12})$/.exec(first.id)!;
    expect(prefix).toBe(first.id);
    const falseTimeId = `m2-${new Date(BASE + HOUR).toISOString()}-${gridPrefix}-${nbmPrefix}`;
    const falseGridId = `m2-${timestamp}-${gridPrefix[0] === '0' ? '1' : '0'}${gridPrefix.slice(1)}-${nbmPrefix}`;
    const falseNbmId = `m2-${timestamp}-${gridPrefix}-${nbmPrefix[0] === '0' ? '1' : '0'}${nbmPrefix.slice(1)}`;
    for (const id of [falseTimeId, falseGridId, falseNbmId]) expect(() => parseMoistureManifest({ ...first, id })).toThrow(/canonical time\/payload identity/);

    const mutations: unknown[] = [
      { ...first, schemaVersion: 1 },
      { ...first, requestedTimeMs: BASE + 1 },
      { ...first, nbmValidHourMs: BASE + HOUR },
      { ...first, gridMetValidDayMs: BASE + 1 },
      { ...first, nelsonVersion: '' },
      { ...first, geometry: { ...first.geometry, rowOrientation: 'south-to-north' } },
      { ...first, reconstruction: { ...first.reconstruction, collarCells: 2 } },
      { ...first, reconstruction: { ...first.reconstruction, nbmModel: 'other' } },
      { ...first, reconstruction: { ...first.reconstruction, nbmReturnedLattice: { ...lattice, rows: 1 } } },
      { ...first, gridMet: { ...first.gridMet, sha256: 'bad' } },
      { ...first, openMeteo: { ...first.openMeteo, byteLength: 0 } },
    ];
    mutations.forEach((value) => expect(() => parseMoistureManifest(value)).toThrow(/SNAPSHOT UNAVAILABLE/));
  });
});
