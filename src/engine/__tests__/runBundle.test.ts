import { describe, expect, it } from 'vitest';
import { createStoredZip, encodeWindSeries, exportRunBundle, importRunBundle, RUN_BUNDLE_LIMITS, windFrameHash } from '../data/runBundle';
import { canonicalJson, canonicalRunManifest, finalizeRunManifest, type RunArtifactIdentity, type RunManifest, type RunManifestDraft, type RunProviderProvenance } from '../data/runManifest';
import { sha256 } from '../data/moistureStorage';
import { OpenMeteoEnvironmentField, type OpenMeteoForecastData } from '../data/openMeteo';
import { encodeNormalizedWeather } from '../data/weatherProfile';
import { copyPreparedProviderResult, ownPreparedProviderResult, type PreparedProviderResult } from '../data/providers';
import type { EnvironmentState } from '../types';
import { buildWindFieldSeries, WIND_FIELD_METHOD_VERSION } from '../data/windField';
import { WIND_FIELD_PROVIDER_ID } from '../data/windFieldProvider';

const encoder = new TextEncoder();
const ROLES = ['elevation', 'fuel', 'moisture', 'evt', 'weather'] as const;
const GRID_NORMALIZED = ['elevation', 'fuel', 'moisture1h', 'moisture10h', 'moisture100h', 'evt'] as const;
const NORMALIZED = [...GRID_NORMALIZED, 'weather'] as const;
const CAPTURED_AT = 1_700_000_001_000;
const MID_LAT = 39;
const CELL_SIZE_M = 30;
const ROWS = 48;
const COLS = 2;
const CELLS = ROWS * COLS;
const BBOX = {
  west: -121,
  east: -121 + (COLS * CELL_SIZE_M) / (111_320 * Math.cos((MID_LAT * Math.PI) / 180)),
  south: MID_LAT - (ROWS * CELL_SIZE_M) / (2 * 111_320),
  north: MID_LAT + (ROWS * CELL_SIZE_M) / (2 * 111_320),
};

interface BundleFixture {
  readonly draft: RunManifestDraft;
  readonly manifest: RunManifest;
  readonly artifactBytes: Record<string, ArrayBuffer>;
  readonly entries: { path: string; bytes: Uint8Array }[];
  readonly originalWeather: OpenMeteoEnvironmentField;
}

function forecast(): OpenMeteoForecastData {
  const first = CAPTURED_AT - 60 * 60 * 1_000;
  return {
    lattice: {
      bbox: { ...BBOX }, rows: 2, cols: 2,
      latitudes: new Float64Array([BBOX.south, BBOX.south, BBOX.north, BBOX.north]),
      longitudes: new Float64Array([BBOX.west, BBOX.east, BBOX.west, BBOX.east]),
    },
    hours: 3,
    currentTimeMs: first,
    validTimesMs: [first, first + 3_600_000, first + 7_200_000],
    windSpeedMps: new Float32Array([1, 2, 3, 10, 20, 30, 4, 5, 6, 40, 50, 60]),
    windFromDeg: new Float32Array([350, 10, 30, 80, 100, 120, 170, 190, 210, 260, 280, 300]),
    relHumidityPct: new Float32Array([10, 20, 30, 40, 50, 60, 15, 25, 35, 45, 55, 65]),
    airTempC: new Float32Array([5, 6, 7, 15, 16, 17, 25, 26, 27, 35, 36, 37]),
  };
}

function sampleWeather(field: OpenMeteoEnvironmentField, minutes: number, lat: number, lng: number): EnvironmentState {
  const output = { windSpeedMps: 0, windFromDeg: 0, relHumidityPct: 0, airTempC: 0 };
  field.resolveTick(minutes);
  field.sampleInto(lat, lng, output);
  return output;
}

async function fixture(): Promise<BundleFixture> {
  const originalWeather = new OpenMeteoEnvironmentField(forecast());
  const environment = sampleWeather(originalWeather, 0, (BBOX.south + BBOX.north) / 2, (BBOX.west + BBOX.east) / 2);
  const rawBytes: Record<string, ArrayBuffer> = {};
  const providers: Record<string, RunProviderProvenance> = {};
  const bundleArtifacts: RunArtifactIdentity[] = [];
  for (const [index, role] of ROLES.entries()) {
    const providerId = role === 'elevation' ? 'usgs-3dep-bare-earth' : role === 'fuel' ? 'landfire-lf2024-fbfm40' : role === 'moisture' ? 'gridmet-nbm-nelson' : role === 'evt' ? 'landfire-lf2024-evt' : 'open-meteo-forecast';
    const path = `raw/${role}/01-source.bin`;
    const bytes = encoder.encode(`${role}-raw-provider-response`).buffer as ArrayBuffer;
    const sourceUrl = `https://example.test/${role}`;
    const weatherTimes = forecast().validTimesMs;
    const moistureValid = CAPTURED_AT - 172_800_000;
    rawBytes[path] = bytes;
    providers[role] = {
      role,
      providerId,
      providerVersion: `${role}-v1`,
      source: { name: `${role} source`, mode: 'live', urls: [sourceUrl] },
      requestedAtMs: CAPTURED_AT - 1_000 + index,
      retrievedAtMs: CAPTURED_AT - 500 + index,
      validTimesMs: role === 'moisture' ? [moistureValid, CAPTURED_AT - 1_000] : role === 'weather' ? [...weatherTimes] : [],
      coverage: { coveredCells: role === 'weather' ? 4 : CELLS, totalCells: role === 'weather' ? 4 : CELLS, percent: 100 },
      resolution: { x: 30, y: 30, unit: 'm' },
      nodata: { count: 0, value: null },
      normalization: { decision: 'none', affectedCells: 0, replacementValue: null },
      configurationIdentity: `${role}-request-v1`,
    };
    bundleArtifacts.push({
      role: 'raw', name: 'source', path, sha256: await sha256(bytes), byteLength: bytes.byteLength, contentType: 'application/octet-stream', sourceUrl,
      sourceRelationship: { providerId, sourceRole: role, derivedFromPaths: [] },
    });
  }
  const payloads: Record<typeof NORMALIZED[number], ArrayBuffer> = {
    elevation: new Float32Array(CELLS).map((_, index) => index + 1).buffer,
    fuel: new Uint8Array(CELLS).fill(102).buffer,
    moisture1h: new Float32Array(CELLS).fill(6).buffer,
    moisture10h: new Float32Array(CELLS).fill(7).buffer,
    moisture100h: new Float32Array(CELLS).fill(8).buffer,
    evt: new Int16Array(CELLS).fill(7001).buffer,
    weather: encodeNormalizedWeather(originalWeather, 'open-meteo-forecast', environment),
  };
  const sourceRole = { elevation: 'elevation', fuel: 'fuel', moisture1h: 'moisture', moisture10h: 'moisture', moisture100h: 'moisture', evt: 'evt', weather: 'weather' } as const;
  const paths = { elevation: 'normalized/elevation.bin', fuel: 'normalized/fuel.bin', moisture1h: 'normalized/moisture1h.bin', moisture10h: 'normalized/moisture10h.bin', moisture100h: 'normalized/moisture100h.bin', evt: 'normalized/evt.bin', weather: 'normalized/weather.json' } as const;
  const contentTypes = { elevation: 'application/vnd.emberline.float32-array', fuel: 'application/vnd.emberline.uint8-array', moisture1h: 'application/vnd.emberline.float32-array', moisture10h: 'application/vnd.emberline.float32-array', moisture100h: 'application/vnd.emberline.float32-array', evt: 'application/vnd.emberline.int16-array', weather: 'application/vnd.emberline.weather+json' } as const;
  const artifacts = {} as Record<typeof NORMALIZED[number], { sha256: string; byteLength: number }>;
  for (const name of NORMALIZED) {
    const hash = await sha256(payloads[name]);
    const role = sourceRole[name];
    artifacts[name] = { sha256: hash, byteLength: payloads[name].byteLength };
    bundleArtifacts.push({
      role: 'normalized', name, path: paths[name], sha256: hash, byteLength: payloads[name].byteLength, contentType: contentTypes[name], sourceUrl: null,
      sourceRelationship: { providerId: providers[role].providerId, sourceRole: role, derivedFromPaths: [`raw/${role}/01-source.bin`] },
    });
  }
  const draft: RunManifestDraft = {
    schemaVersion: 1,
    generationId: 7,
    createdMs: CAPTURED_AT,
    capturedAtMs: CAPTURED_AT,
    inputProfile: 'live',
    selectedProfileId: null,
    sourcePolicy: 'live-only:verified',
    fallbackDecision: 'none',
    engine: { name: 'emberline', version: '0.1.0', modelVersion: 'rothermel-1972+albini-spotting-research-v1' },
    configuration: {
      seed: 42, rows: ROWS, cols: COLS, cellSizeM: CELL_SIZE_M, bbox: BBOX, crs: 'EPSG:4326', environment,
      tuning: { spreadScale: 1, maxSpreadProb: 1, minutesPerTick: 1.25 }, factorOverrides: {}, spottingEnabled: false,
    },
    providers,
    inputs: {
      elevation: { id: providers.elevation.providerId, mode: 'live', validTimesMs: [] },
      fuel: { id: providers.fuel.providerId, mode: 'live', validTimesMs: [] },
      moisture: { id: providers.moisture.providerId, mode: 'live', validTimesMs: [...providers.moisture.validTimesMs] },
      evt: { id: providers.evt.providerId, mode: 'live', validTimesMs: [] },
      weather: { id: providers.weather.providerId, mode: 'live', validTimesMs: [...providers.weather.validTimesMs] },
    },
    weatherTimeline: { currentTimeMs: forecast().currentTimeMs, validTimesMs: [...forecast().validTimesMs] },
    freshnessPolicy: {
      currentAgeExemptOnReplay: true,
      sources: {
        elevation: { providerId: providers.elevation.providerId, basis: 'none', validTimeMs: null, maxAgeMs: null },
        fuel: { providerId: providers.fuel.providerId, basis: 'none', validTimeMs: null, maxAgeMs: null },
        moisture: { providerId: providers.moisture.providerId, basis: 'valid-time', validTimeMs: CAPTURED_AT - 172_800_000, maxAgeMs: 172_800_000 },
        evt: { providerId: providers.evt.providerId, basis: 'none', validTimeMs: null, maxAgeMs: null },
        weather: { providerId: providers.weather.providerId, basis: 'valid-time', validTimeMs: forecast().currentTimeMs, maxAgeMs: 2 * 3_600_000 },
      },
    },
    artifacts,
    bundleArtifacts,
  };
  const manifest = await finalizeRunManifest(draft);
  const artifactBytes = { ...rawBytes, ...Object.fromEntries(NORMALIZED.map((name) => [paths[name], payloads[name]])) };
  const entries = [{ path: 'manifest.json', bytes: canonicalRunManifest(manifest) }, ...manifest.bundleArtifacts.toSorted((a, b) => a.path.localeCompare(b.path)).map((artifact) => ({ path: artifact.path, bytes: new Uint8Array(artifactBytes[artifact.path]) }))];
  return { draft, manifest, artifactBytes, entries, originalWeather };
}

function replaceZipPath(bytes: Uint8Array, from: string, to: string): Uint8Array {
  expect(to).toHaveLength(from.length);
  const output = bytes.slice();
  const view = new DataView(output.buffer);
  const replacement = encoder.encode(to);
  for (let offset = 0; offset <= output.length - 4; offset++) {
    const signature = view.getUint32(offset, true);
    const nameOffset = signature === 0x04034b50 ? offset + 30 : signature === 0x02014b50 ? offset + 46 : -1;
    const nameLength = signature === 0x04034b50 ? view.getUint16(offset + 26, true) : signature === 0x02014b50 ? view.getUint16(offset + 28, true) : 0;
    if (nameOffset >= 0 && nameLength === from.length && new TextDecoder().decode(output.subarray(nameOffset, nameOffset + nameLength)) === from) output.set(replacement, nameOffset);
  }
  return output;
}

function setCompressionMethod(bytes: Uint8Array, method: number): Uint8Array {
  const output = bytes.slice();
  const view = new DataView(output.buffer);
  for (let offset = 0; offset <= output.length - 4; offset++) {
    const signature = view.getUint32(offset, true);
    if (signature === 0x04034b50) view.setUint16(offset + 8, method, true);
    if (signature === 0x02014b50) view.setUint16(offset + 10, method, true);
  }
  return output;
}

function entriesWithManifest(sample: BundleFixture, manifest: unknown): { path: string; bytes: Uint8Array }[] {
  return [{ path: 'manifest.json', bytes: encoder.encode(canonicalJson(manifest)) }, ...sample.entries.slice(1)];
}


describe('canonical run manifest and portable ZIP', () => {
  it('canonicalizes object keys and emits byte-identical archives', async () => {
    expect(canonicalJson({ z: 1, a: { y: 2, x: 3 } })).toBe('{"a":{"x":3,"y":2},"z":1}');
    const sample = await fixture();
    expect(Object.isFrozen(sample.manifest)).toBe(true);
    expect(Object.isFrozen(sample.manifest.providers.moisture.validTimesMs)).toBe(true);
    expect(await exportRunBundle(sample.manifest, sample.artifactBytes)).toEqual(await exportRunBundle(sample.manifest, sample.artifactBytes));
  });

  it('copies provider capture bytes at trust boundaries and transfers one immutable backing into bundle ownership', () => {
    const sourceBytes = new Uint8Array([1, 2, 3]);
    const source: PreparedProviderResult = {
      providerId: 'landfire-lf2024-fbfm40',
      providerVersion: 'test-v1',
      source: { name: 'source', mode: 'live', url: 'https://example.test/fuel' },
      requestedAtMs: 10,
      retrievedAtMs: 11,
      validTimesMs: [],
      coverage: { coveredCells: 1, totalCells: 1, percent: 100 },
      resolution: { x: 30, y: 30, unit: 'm' },
      nodata: { count: 0, value: null },
      normalization: { decision: 'none', affectedCells: 0, replacementValue: null },
      configurationIdentity: 'request',
      rawArtifacts: [{ role: 'geotiff', contentType: 'image/tiff', sourceUrl: 'https://example.test/fuel', bytes: sourceBytes.buffer }],
    };
    const providerOwned = copyPreparedProviderResult(source);
    sourceBytes[0] = 99;
    expect([...new Uint8Array(providerOwned.rawArtifacts[0].bytes)]).toEqual([1, 2, 3]);
    const inspection = copyPreparedProviderResult(providerOwned);
    new Uint8Array(inspection.rawArtifacts[0].bytes)[1] = 88;
    expect([...new Uint8Array(providerOwned.rawArtifacts[0].bytes)]).toEqual([1, 2, 3]);
    const transferred = ownPreparedProviderResult(providerOwned);
    expect(transferred.rawArtifacts[0].bytes).toBe(providerOwned.rawArtifacts[0].bytes);
    expect(Object.isFrozen(transferred.rawArtifacts[0])).toBe(true);
  });

  it('round trips every normalized/raw artifact and preserves multi-time multi-location weather exactly', async () => {
    const sample = await fixture();
    const imported = await importRunBundle(await exportRunBundle(sample.manifest, sample.artifactBytes));
    expect(imported.manifest).toEqual(sample.manifest);
    expect(Object.keys(imported.artifactBytes)).toHaveLength(sample.manifest.bundleArtifacts.length);
    expect(imported.profile.elevation).toBe(imported.artifactBytes['normalized/elevation.bin']);
    expect(imported.profile.providerResults?.moisture.rawArtifacts[0].bytes).toBe(imported.artifactBytes['raw/moisture/01-source.bin']);
    const replay = imported.weather.field as OpenMeteoEnvironmentField;
    for (const [minutes, lat, lng] of [[0, BBOX.south, BBOX.west], [90, BBOX.north, BBOX.east], [120, (BBOX.south + BBOX.north) / 2, (BBOX.west + BBOX.east) / 2]] as const) {
      expect(sampleWeather(sample.originalWeather, minutes, lat, lng)).toEqual(sampleWeather(replay, minutes, lat, lng));
    }
    expect(imported.manifest.configuration.tuning.minutesPerTick).toBe(1.25);
  });

  it('rejects missing, extra, duplicate, unsafe, and compressed ZIP entries before replay', async () => {
    const sample = await fixture();
    await expect(importRunBundle(createStoredZip(sample.entries.slice(0, -1)))).rejects.toThrow(/missing, extra/);
    await expect(importRunBundle(createStoredZip([...sample.entries, { path: 'extra.bin', bytes: new Uint8Array([1]) }]))).rejects.toThrow(/missing, extra/);
    const duplicateBase = createStoredZip([{ path: 'manifest.json', bytes: sample.entries[0].bytes }, { path: 'a.bin', bytes: new Uint8Array([1]) }, { path: 'b.bin', bytes: new Uint8Array([2]) }]);
    await expect(importRunBundle(replaceZipPath(duplicateBase, 'b.bin', 'a.bin'))).rejects.toThrow(/duplicate entry/);
    const archive = createStoredZip(sample.entries);
    await expect(importRunBundle(replaceZipPath(archive, 'raw/weather/01-source.bin', '../weather/01-source.bin.'))).rejects.toThrow(/unsafe entry path/);
    await expect(importRunBundle(setCompressionMethod(archive, 8))).rejects.toThrow(/unsupported flags or compression/);
  });

  it('rejects cross-provider, wrong-role, wrong-path, and missing raw derivation semantics', async () => {
    const sample = await fixture();
    const fuelIndex = sample.draft.bundleArtifacts.findIndex((artifact) => artifact.role === 'normalized' && artifact.name === 'fuel');
    const fuel = sample.draft.bundleArtifacts[fuelIndex];
    const cases: RunArtifactIdentity[][] = [
      sample.draft.bundleArtifacts.map((artifact, index) => index === fuelIndex ? { ...fuel, sourceRelationship: { ...fuel.sourceRelationship, derivedFromPaths: ['raw/elevation/01-source.bin'] } } : artifact),
      sample.draft.bundleArtifacts.map((artifact, index) => index === fuelIndex ? { ...fuel, sourceRelationship: { providerId: sample.draft.providers.elevation.providerId, sourceRole: 'elevation', derivedFromPaths: ['raw/elevation/01-source.bin'] } } : artifact),
      sample.draft.bundleArtifacts.map((artifact, index) => index === fuelIndex ? { ...fuel, path: 'normalized/not-fuel.bin' } : artifact),
      sample.draft.bundleArtifacts.map((artifact) => artifact.role === 'raw' && artifact.sourceRelationship.sourceRole === 'fuel' ? { ...artifact, sourceRelationship: { ...artifact.sourceRelationship, derivedFromPaths: ['raw/fuel/01-source.bin'] } } : artifact),
    ];
    for (const bundleArtifacts of cases) await expect(finalizeRunManifest({ ...sample.draft, bundleArtifacts })).rejects.toThrow(/canonical|derivation|role\/path/);
  });

  it('enforces request-retrieval-capture order and inclusive capture-time freshness while allowing old-now replay', async () => {
    const sample = await fixture();
    await expect(importRunBundle(await exportRunBundle(sample.manifest, sample.artifactBytes))).resolves.toBeDefined();
    const staleSources = { ...sample.draft.freshnessPolicy.sources, moisture: { ...sample.draft.freshnessPolicy.sources.moisture, maxAgeMs: 172_799_999 } };
    await expect(finalizeRunManifest({ ...sample.draft, freshnessPolicy: { currentAgeExemptOnReplay: true, sources: staleSources } })).rejects.toThrow(/stale/);
    const futureSources = { ...sample.draft.freshnessPolicy.sources, weather: { ...sample.draft.freshnessPolicy.sources.weather, validTimeMs: CAPTURED_AT + 1 } };
    await expect(finalizeRunManifest({ ...sample.draft, freshnessPolicy: { currentAgeExemptOnReplay: true, sources: futureSources } })).rejects.toThrow(/valid instant|future-dated/);
    const providers = { ...sample.draft.providers, elevation: { ...sample.draft.providers.elevation, retrievedAtMs: CAPTURED_AT + 1 } };
    await expect(finalizeRunManifest({ ...sample.draft, providers })).rejects.toThrow(/retrieval follows capture/);
    const reversed = { ...sample.draft.providers, elevation: { ...sample.draft.providers.elevation, requestedAtMs: CAPTURED_AT, retrievedAtMs: CAPTURED_AT - 1 } };
    await expect(finalizeRunManifest({ ...sample.draft, providers: reversed })).rejects.toThrow(/request\/retrieval order/);
  });

  it('rejects unknown configuration, invalid domains/grid relationships, coverage/nodata contradictions, and untruthful fuel normalization', async () => {
    const sample = await fixture();
    const configurationCases = [
      { ...sample.draft.configuration, extra: true },
      { ...sample.draft.configuration, bbox: { ...BBOX, west: -181 } },
      { ...sample.draft.configuration, cellSizeM: CELL_SIZE_M + 1 },
      { ...sample.draft.configuration, environment: { ...sample.draft.configuration.environment, relHumidityPct: 101 } },
      { ...sample.draft.configuration, tuning: { ...sample.draft.configuration.tuning, maxSpreadProb: 1.1 } },
      { ...sample.draft.configuration, factorOverrides: { unknown: { enabled: true, weight: 1 } } },
    ];
    for (const configuration of configurationCases) await expect(finalizeRunManifest({ ...sample.draft, configuration })).rejects.toThrow(/configuration|unsupported|domain|grid/);
    const coverage = { ...sample.draft.providers, elevation: { ...sample.draft.providers.elevation, coverage: { coveredCells: 4, totalCells: 5, percent: 100 } } };
    await expect(finalizeRunManifest({ ...sample.draft, providers: coverage })).rejects.toThrow(/coverage|grid geometry/);
    const nodata = { ...sample.draft.providers, evt: { ...sample.draft.providers.evt, nodata: { count: 5, value: -9999 } } };
    await expect(finalizeRunManifest({ ...sample.draft, providers: nodata })).rejects.toThrow(/nodata/);
    const fuel = { ...sample.draft.providers, fuel: { ...sample.draft.providers.fuel, nodata: { count: 1, value: null }, normalization: { decision: 'none' as const, affectedCells: 0, replacementValue: null } } };
    await expect(finalizeRunManifest({ ...sample.draft, providers: fuel })).rejects.toThrow(/disclose unknown-to-barren/);
  });

  it('rejects declared length/hash corruption and schema/canonical identity tampering', async () => {
    const sample = await fixture();
    const raw = sample.manifest.bundleArtifacts.find((artifact) => artifact.role === 'raw' && artifact.sourceRelationship.sourceRole === 'fuel')!;
    const wrongLength = await finalizeRunManifest({ ...sample.draft, bundleArtifacts: sample.draft.bundleArtifacts.map((artifact) => artifact.path === raw.path ? { ...artifact, byteLength: artifact.byteLength + 1 } : artifact) });
    await expect(importRunBundle(createStoredZip([{ path: 'manifest.json', bytes: canonicalRunManifest(wrongLength) }, ...sample.entries.slice(1)]))).rejects.toThrow(/length does not match manifest/);
    const corruptFuel = sample.artifactBytes['normalized/fuel.bin'].slice(0);
    new Uint8Array(corruptFuel)[0] ^= 0xff;
    const corrupted: Record<string, ArrayBuffer> = { ...sample.artifactBytes, 'normalized/fuel.bin': corruptFuel };
    const corruptHash = await sha256(corrupted['normalized/fuel.bin']);
    const corruptManifest = await finalizeRunManifest({
      ...sample.draft,
      artifacts: { ...sample.draft.artifacts, fuel: { sha256: corruptHash, byteLength: corruptFuel.byteLength } },
      bundleArtifacts: sample.draft.bundleArtifacts.map((artifact) => artifact.name === 'fuel' && artifact.role === 'normalized' ? { ...artifact, sha256: corruptHash } : artifact),
    });
    const wrongPayloadEntries = [{ path: 'manifest.json', bytes: canonicalRunManifest(corruptManifest) }, ...corruptManifest.bundleArtifacts.toSorted((a, b) => a.path.localeCompare(b.path)).map((artifact) => ({ path: artifact.path, bytes: new Uint8Array(artifact.path === 'normalized/fuel.bin' ? sample.artifactBytes[artifact.path] : corrupted[artifact.path]) }))];
    await expect(importRunBundle(createStoredZip(wrongPayloadEntries))).rejects.toThrow(/SHA-256 mismatch/);
    await expect(importRunBundle(createStoredZip(entriesWithManifest(sample, { ...sample.manifest, schemaVersion: 2 })))).rejects.toThrow(/schema version/);
    await expect(importRunBundle(createStoredZip(entriesWithManifest(sample, { ...sample.manifest, sourcePolicy: 'tampered' })))).rejects.toThrow(/identity/);
  });

  it('enforces import-side archive, entry-count, manifest, and entry size limits', async () => {
    const sample = await fixture();
    await expect(importRunBundle(new Uint8Array(RUN_BUNDLE_LIMITS.archiveBytes + 1))).rejects.toThrow(/archive exceeds/);
    const countArchive = createStoredZip(sample.entries);
    const countView = new DataView(countArchive.buffer);
    const end = countArchive.byteLength - 22;
    countView.setUint16(end + 8, RUN_BUNDLE_LIMITS.entries + 1, true);
    countView.setUint16(end + 10, RUN_BUNDLE_LIMITS.entries + 1, true);
    await expect(importRunBundle(countArchive)).rejects.toThrow(/entry count/);
    const hugeManifest = createStoredZip([{ path: 'manifest.json', bytes: new Uint8Array(RUN_BUNDLE_LIMITS.manifestBytes + 1) }]);
    await expect(importRunBundle(hugeManifest)).rejects.toThrow(/manifest.json exceeds/);
    expect(() => createStoredZip([{ path: 'huge.bin', bytes: new Uint8Array(RUN_BUNDLE_LIMITS.entryBytes + 1) }])).toThrow(/size limit/);
  });
});

describe('T11 wind bundle identity and source-relationship binding', () => {
  const WIND_START = CAPTURED_AT - 26 * 3_600_000;
  const SOURCE_METADATA = {
    nbm: { grid: 'NBM-CONUS-2.5km', cycleTimeMs: WIND_START, haloCells: 1, frames: [{ leadHours: 0, validTimeMs: WIND_START, sha256: 'a'.repeat(64), byteLength: 16 }] },
    lai: { collection: 'MCD15A2H', granuleIds: ['MCD15A2H.A2026185.H09V05'], rawSha256: 'b'.repeat(64), qaGoodCells: 1 },
    canopyHeight: { dataset: 'LF2022_CH_CONUS', rawSha256: 'c'.repeat(64), sourceUrl: 'https://landfire.gov/ch' },
  };
  const SOURCE_CELL_IDS = ['LF2022_CH_CONUS:0', 'MCD15A2H.A2026185.H09V05:0'];
  const MAPPING = { method: 'geographic-bilinear-cell-center', haloCells: 1, source: { rows: 6, cols: 6 }, target: { rows: 1, cols: 1 } };
  async function windFixture() {
    const meshDef = { rows: 1, cols: 1, levels: 2, cellSizeM: 30, terrainM: new Float32Array([0]), levelFractions: [0, 1] };
    const series = buildWindFieldSeries(Array.from({ length: 25 }, (_, i) => ({ validTimeMs: WIND_START + i * 3_600_000, rows: 1, cols: 1, eastMps: new Float32Array([i * 0.3 + 0.1]), northMps: new Float32Array([1]) })), meshDef, {}, { sourceProvenance: { sourceMetadata: SOURCE_METADATA, sourceCellIdentities: SOURCE_CELL_IDS, mapping: MAPPING } });
    const solvedBytes = await encodeWindSeries(series);
    const solvedHash = await sha256(solvedBytes);
    const base = await fixture();
    const windProvider: RunProviderProvenance = { role: 'windField', providerId: WIND_FIELD_PROVIDER_ID, providerVersion: WIND_FIELD_METHOD_VERSION, source: { name: 'NOAA NBM direct boundary + WFIELD terrain diagnostic', mode: 'live', urls: [] }, requestedAtMs: CAPTURED_AT - 900, retrievedAtMs: CAPTURED_AT - 800, validTimesMs: [...series.validTimesMs], coverage: { coveredCells: CELLS, totalCells: CELLS, percent: 100 }, resolution: { x: 30, y: 30, unit: 'simulation-cell' }, nodata: { count: 0, value: null }, normalization: { decision: 'none', affectedCells: 0, replacementValue: null }, configurationIdentity: 'wfield-test-v1' };
    const draft: RunManifestDraft = {
      ...base.draft,
      providers: { ...base.draft.providers, windField: windProvider },
      inputs: { ...base.draft.inputs, windField: { id: WIND_FIELD_PROVIDER_ID, mode: 'captured', validTimesMs: [...series.validTimesMs] } },
      freshnessPolicy: { currentAgeExemptOnReplay: true, sources: { ...base.draft.freshnessPolicy.sources, windField: { providerId: WIND_FIELD_PROVIDER_ID, basis: 'valid-time', validTimeMs: series.validTimesMs[0], maxAgeMs: 27 * 3_600_000 } } },
      bundleArtifacts: [...base.draft.bundleArtifacts, { role: 'raw', name: 'solved-series', path: 'raw/windField/01-solved-series.bin', sha256: solvedHash, byteLength: solvedBytes.byteLength, contentType: 'application/vnd.emberline.wind-series+json', sourceUrl: null, sourceRelationship: { providerId: WIND_FIELD_PROVIDER_ID, sourceRole: 'windField', derivedFromPaths: [] } }],
      windField: {
        methodVersion: WIND_FIELD_METHOD_VERSION,
        selectedWindMode: 'terrain-solved-10m',
        horizonStartMs: series.validTimesMs[0],
        horizonEndMs: series.validTimesMs[24],
        frameCount: 25,
        frameHashes: await Promise.all(series.frames.map((frame) => windFrameHash(frame))),
        solvedSeriesHash: solvedHash,
        rawHashes: [solvedHash],
        sourceMetadata: SOURCE_METADATA,
        sourceCellIdentities: SOURCE_CELL_IDS,
        mapping: canonicalJson(MAPPING),
        convergence: { maxIterations: Math.max(...series.diagnostics.map((diagnostic) => diagnostic.iterations)), maxResidual: Math.max(...series.diagnostics.map((diagnostic) => diagnostic.residualLInf)), allConverged: true },
        disclosure: 'NBM boundary; solved diagnostic output',
      },
    };
    const manifest = await finalizeRunManifest(draft);
    const artifactBytes: Record<string, ArrayBuffer> = { ...base.artifactBytes, 'raw/windField/01-solved-series.bin': solvedBytes };
    return { series, draft, manifest, artifactBytes };
  }
  it('round-trips a solved terrain wind bundle exactly through export and import', async () => {
    const sample = await windFixture();
    const bundle = await importRunBundle(await exportRunBundle(sample.manifest, sample.artifactBytes));
    expect(bundle.manifest.windField?.sourceMetadata).toEqual(SOURCE_METADATA);
    expect(bundle.manifest.windField?.sourceCellIdentities).toEqual(SOURCE_CELL_IDS);
    expect(bundle.profile.manifest.inputs.windField?.id).toBe(WIND_FIELD_PROVIDER_ID);
    const decoded = bundle.profile.windField;
    expect(decoded).toBeDefined();
    expect([...decoded!.validTimesMs]).toEqual([...sample.series.validTimesMs]);
    for (let index = 0; index < 25; index++) {
      expect(Array.from(decoded!.frames[index].eastMps)).toEqual(Array.from(sample.series.frames[index].eastMps));
      expect(Array.from(decoded!.frames[index].northMps)).toEqual(Array.from(sample.series.frames[index].northMps));
      expect(Array.from(decoded!.frames[index].verticalMps)).toEqual(Array.from(sample.series.frames[index].verticalMps));
    }
  });
  it('rejects tampered wind source metadata through the manifest identity binding', async () => {
    const sample = await windFixture();
    const archive = await exportRunBundle(sample.manifest, sample.artifactBytes);
    const tampered = JSON.parse(JSON.stringify(sample.manifest));
    tampered.windField.sourceMetadata.nbm.haloCells = 99;
    const entries = [{ path: 'manifest.json', bytes: encoder.encode(canonicalJson(tampered)) }, ...sample.manifest.bundleArtifacts.toSorted((a, b) => a.path.localeCompare(b.path)).map((artifact) => ({ path: artifact.path, bytes: new Uint8Array(sample.artifactBytes[artifact.path]) }))];
    await expect(importRunBundle(createStoredZip(entries))).rejects.toThrow(/identity does not match/);
    await expect(importRunBundle(archive)).resolves.toBeDefined();
  });
  it('rejects a wind provider identity that does not bind the solved-field provider', async () => {
    const sample = await windFixture();
    const evil = JSON.parse(JSON.stringify(sample.draft));
    evil.providers.windField.providerId = 'evil-wind-provider';
    evil.inputs.windField.id = 'evil-wind-provider';
    evil.freshnessPolicy.sources.windField.providerId = 'evil-wind-provider';
    for (const artifact of evil.bundleArtifacts) if (artifact.sourceRelationship.sourceRole === 'windField') artifact.sourceRelationship.providerId = 'evil-wind-provider';
    const manifest = await finalizeRunManifest(evil);
    await expect(importRunBundle(await exportRunBundle(manifest, sample.artifactBytes))).rejects.toThrow(/does not bind the solved-field provider/);
  });
  it('rejects a tampered solved-series hash relationship at finalize time', async () => {
    const sample = await windFixture();
    const skewed = JSON.parse(JSON.stringify(sample.draft));
    skewed.windField.solvedSeriesHash = 'd'.repeat(64);
    await expect(finalizeRunManifest(skewed)).rejects.toThrow(/relationship\/hash|raw hash/);
  });
});
