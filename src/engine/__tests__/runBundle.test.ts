import { describe, expect, it } from 'vitest';
import { createStoredZip, exportRunBundle, importRunBundle, RUN_BUNDLE_LIMITS } from '../data/runBundle';
import { canonicalJson, canonicalRunManifest, finalizeRunManifest, type RunArtifactIdentity, type RunManifestDraft, type RunProviderProvenance } from '../data/runManifest';
import { sha256 } from '../data/moistureStorage';

const encoder = new TextEncoder();
const ROLES = ['elevation', 'fuel', 'moisture', 'evt', 'weather'] as const;
const NORMALIZED = ['elevation', 'fuel', 'moisture1h', 'moisture10h', 'moisture100h', 'evt'] as const;

async function fixture() {
  const rawBytes: Record<string, ArrayBuffer> = {};
  const providers: Record<string, RunProviderProvenance> = {};
  const bundleArtifacts: RunArtifactIdentity[] = [];
  for (const [index, role] of ROLES.entries()) {
    const providerId = role === 'elevation' ? 'usgs-3dep-bare-earth' : role === 'fuel' ? 'landfire-lf2024-fbfm40' : role === 'moisture' ? 'gridmet-nbm-nelson' : role === 'evt' ? 'landfire-lf2024-evt' : 'manual-environment';
    const path = `raw/${role}/01-source.bin`;
    const bytes = encoder.encode(`${role}-raw-provider-response`).buffer as ArrayBuffer;
    rawBytes[path] = bytes;
    providers[role] = {
      role,
      providerId,
      providerVersion: `${role}-v1`,
      source: { name: `${role} source`, mode: role === 'weather' ? 'manual' : 'live', urls: role === 'weather' ? [] : [`https://example.test/${role}`] },
      requestedAtMs: 1_700_000_000_000 + index,
      retrievedAtMs: 1_700_000_000_100 + index,
      validTimesMs: role === 'moisture' ? [1_699_920_000_000, 1_700_000_000_000] : [],
      coverage: { coveredCells: role === 'weather' ? 1 : 4, totalCells: role === 'weather' ? 1 : 4, percent: 100 },
      resolution: { x: 30, y: 30, unit: 'm' },
      nodata: { count: 0, value: null },
      configurationIdentity: `${role}-request-v1`,
    };
    bundleArtifacts.push({
      role: 'raw', name: 'source', path, sha256: await sha256(bytes), byteLength: bytes.byteLength, contentType: 'application/octet-stream',
      sourceRelationship: { providerId, sourceRole: role, derivedFromPaths: [] },
    });
  }
  const payloads: Record<string, ArrayBuffer> = {
    elevation: new Float32Array([1, 2, 3, 4]).buffer,
    fuel: new Uint8Array([101, 102, 103, 104]).buffer,
    moisture1h: new Float32Array([6, 6, 6, 6]).buffer,
    moisture10h: new Float32Array([7, 7, 7, 7]).buffer,
    moisture100h: new Float32Array([8, 8, 8, 8]).buffer,
    evt: new Int16Array([7001, 7002, 7003, 7004]).buffer,
  };
  const sourceRole = { elevation: 'elevation', fuel: 'fuel', moisture1h: 'moisture', moisture10h: 'moisture', moisture100h: 'moisture', evt: 'evt' } as const;
  const artifacts = {} as Record<typeof NORMALIZED[number], { sha256: string; byteLength: number }>;
  for (const name of NORMALIZED) {
    const path = `normalized/${name}.bin`;
    const hash = await sha256(payloads[name]);
    const role = sourceRole[name];
    artifacts[name] = { sha256: hash, byteLength: payloads[name].byteLength };
    bundleArtifacts.push({
      role: 'normalized', name, path, sha256: hash, byteLength: payloads[name].byteLength, contentType: 'application/octet-stream',
      sourceRelationship: { providerId: providers[role].providerId, sourceRole: role, derivedFromPaths: [`raw/${role}/01-source.bin`] },
    });
  }
  const draft: RunManifestDraft = {
    schemaVersion: 1,
    generationId: 7,
    createdMs: 1_700_000_001_000,
    capturedAtMs: 1_700_000_001_000,
    inputProfile: 'live',
    selectedProfileId: null,
    sourcePolicy: 'live-only:verified',
    fallbackDecision: 'none',
    engine: { name: 'emberline', version: '0.1.0', modelVersion: 'rothermel-1972+albini-spotting-research-v1' },
    configuration: {
      seed: 42, rows: 2, cols: 2, cellSizeM: 30, bbox: { west: -121, south: 39, east: -120.99, north: 39.01 }, crs: 'EPSG:4326',
      environment: { windSpeedMps: 5, windFromDeg: 270, relHumidityPct: 25, airTempC: 30 },
      tuning: { spreadScale: 1, maxSpreadProb: 1, minutesPerTick: 1 }, factorOverrides: {}, spottingEnabled: false,
    },
    providers,
    inputs: {
      elevation: { id: providers.elevation.providerId, mode: 'live', validTimesMs: [] },
      fuel: { id: providers.fuel.providerId, mode: 'live', validTimesMs: [] },
      moisture: { id: providers.moisture.providerId, mode: 'live', validTimesMs: [...providers.moisture.validTimesMs] },
      evt: { id: providers.evt.providerId, mode: 'live', validTimesMs: [] },
      weather: { id: providers.weather.providerId, mode: 'manual', validTimesMs: [] },
    },
    weatherTimeline: { currentTimeMs: null, validTimesMs: [] },
    freshnessPolicy: { enforcedAtCapture: true, currentAgeExemptOnReplay: true, limitsMs: { gridMet: 172_800_000 } },
    artifacts,
    bundleArtifacts,
  };
  const manifest = await finalizeRunManifest(draft);
  const artifactBytes = { ...rawBytes, ...Object.fromEntries(NORMALIZED.map((name) => [`normalized/${name}.bin`, payloads[name]])) };
  const entries = [{ path: 'manifest.json', bytes: canonicalRunManifest(manifest) }, ...manifest.bundleArtifacts.toSorted((a, b) => a.path.localeCompare(b.path)).map((artifact) => ({ path: artifact.path, bytes: new Uint8Array(artifactBytes[artifact.path]) }))];
  return { draft, manifest, artifactBytes, entries };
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

describe('canonical run manifest and portable ZIP', () => {
  it('canonicalizes object keys and emits byte-identical archives', async () => {
    expect(canonicalJson({ z: 1, a: { y: 2, x: 3 } })).toBe('{"a":{"x":3,"y":2},"z":1}');
    const sample = await fixture();
    expect(Object.isFrozen(sample.manifest)).toBe(true);
    expect(Object.isFrozen(sample.manifest.providers.moisture.validTimesMs)).toBe(true);
    const first = await exportRunBundle(sample.manifest, sample.artifactBytes);
    const second = await exportRunBundle(sample.manifest, sample.artifactBytes);
    expect(second).toEqual(first);
  });

  it('round trips six normalized arrays plus every raw response and relationship', async () => {
    const sample = await fixture();
    const archive = await exportRunBundle(sample.manifest, sample.artifactBytes);
    const imported = await importRunBundle(archive);
    expect(imported.manifest).toEqual(sample.manifest);
    expect(Object.keys(imported.artifactBytes)).toHaveLength(sample.manifest.bundleArtifacts.length);
    expect(imported.profile.elevation).toEqual(sample.artifactBytes['normalized/elevation.bin']);
    expect(imported.profile.providerResults?.moisture.rawArtifacts).toHaveLength(1);
    for (const normalized of imported.manifest.bundleArtifacts.filter((artifact) => artifact.role === 'normalized')) expect(normalized.sourceRelationship.derivedFromPaths).not.toHaveLength(0);
  });

  it('rejects missing, extra, duplicate, unsafe, and compressed ZIP entries before replay', async () => {
    const sample = await fixture();
    await expect(importRunBundle(createStoredZip(sample.entries.slice(0, -1)))).rejects.toThrow(/missing, extra/);
    await expect(importRunBundle(createStoredZip([...sample.entries, { path: 'extra.bin', bytes: new Uint8Array([1]) }]))).rejects.toThrow(/missing, extra/);
    const archive = createStoredZip(sample.entries);
    const duplicateBase = createStoredZip([{ path: 'manifest.json', bytes: sample.entries[0].bytes }, { path: 'a.bin', bytes: new Uint8Array([1]) }, { path: 'b.bin', bytes: new Uint8Array([2]) }]);
    const duplicate = replaceZipPath(duplicateBase, 'b.bin', 'a.bin');
    await expect(importRunBundle(duplicate)).rejects.toThrow(/duplicate entry/);
    const unsafe = replaceZipPath(archive, 'raw/weather/01-source.bin', '../weather/01-source.bin.');
    await expect(importRunBundle(unsafe)).rejects.toThrow(/unsafe entry path/);
    await expect(importRunBundle(setCompressionMethod(archive, 8))).rejects.toThrow(/unsupported flags or compression/);
  });

  it('rejects SHA tampering, geometry, coverage, capture policy, schema, and size violations', async () => {
    const sample = await fixture();
    const corruptedBytes: Record<string, ArrayBuffer> = { ...sample.artifactBytes, 'normalized/fuel.bin': new Uint8Array([9, 9, 9, 9]).buffer };
    const corruptHash = await sha256(corruptedBytes['normalized/fuel.bin']);
    const corruptDraft: RunManifestDraft = {
      ...sample.draft,
      artifacts: { ...sample.draft.artifacts, fuel: { sha256: corruptHash, byteLength: 4 } },
      bundleArtifacts: sample.draft.bundleArtifacts.map((artifact) => artifact.name === 'fuel' && artifact.role === 'normalized' ? { ...artifact, sha256: corruptHash } : artifact),
    };
    const corruptManifest = await finalizeRunManifest(corruptDraft);
    const wrongPayloadEntries = [{ path: 'manifest.json', bytes: canonicalRunManifest(corruptManifest) }, ...corruptManifest.bundleArtifacts.toSorted((a, b) => a.path.localeCompare(b.path)).map((artifact) => ({ path: artifact.path, bytes: new Uint8Array(artifact.path === 'normalized/fuel.bin' ? sample.artifactBytes[artifact.path] : corruptedBytes[artifact.path]) }))];
    await expect(importRunBundle(createStoredZip(wrongPayloadEntries))).rejects.toThrow(/SHA-256 mismatch/);

    const geometryManifest = await finalizeRunManifest({ ...sample.draft, configuration: { ...sample.draft.configuration, rows: 3, cols: 2 } });
    const geometryEntries = [{ path: 'manifest.json', bytes: canonicalRunManifest(geometryManifest) }, ...sample.entries.slice(1)];
    await expect(importRunBundle(createStoredZip(geometryEntries))).rejects.toThrow(/geometry/);

    const invalidCoverage = {
      ...sample.manifest,
      providers: {
        ...sample.manifest.providers,
        elevation: { ...sample.manifest.providers.elevation, coverage: { ...sample.manifest.providers.elevation.coverage, coveredCells: 3 } },
      },
    };
    const coverageEntries = [{ path: 'manifest.json', bytes: encoder.encode(canonicalJson(invalidCoverage)) }, ...sample.entries.slice(1)];
    await expect(importRunBundle(createStoredZip(coverageEntries))).rejects.toThrow(/coverage is incomplete/);

    const invalidSchema: Record<string, unknown> = { ...sample.manifest, schemaVersion: 2 };
    const schemaEntries = [{ path: 'manifest.json', bytes: encoder.encode(canonicalJson(invalidSchema)) }, ...sample.entries.slice(1)];
    await expect(importRunBundle(createStoredZip(schemaEntries))).rejects.toThrow(/schema version/);

    const incompatiblePolicy = { ...sample.manifest, freshnessPolicy: { ...sample.manifest.freshnessPolicy, currentAgeExemptOnReplay: false } };
    const policyEntries = [{ path: 'manifest.json', bytes: encoder.encode(canonicalJson(incompatiblePolicy)) }, ...sample.entries.slice(1)];
    await expect(importRunBundle(createStoredZip(policyEntries))).rejects.toThrow(/freshness policy is incompatible/);

    expect(() => createStoredZip([{ path: 'huge.bin', bytes: new Uint8Array(RUN_BUNDLE_LIMITS.entryBytes + 1) }])).toThrow(/size limit/);
  });
});
