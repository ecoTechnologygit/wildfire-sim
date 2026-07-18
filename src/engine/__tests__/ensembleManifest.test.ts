import { describe, expect, it } from 'vitest';
import {
  assertEnsembleReplayGeneration,
  buildEnsembleManifest,
  EnsembleManifestError,
  parseEnsembleManifest,
} from '../ensemble/manifest';
import { aggregateEnsembleMembers } from '../ensemble/aggregate';
import { deriveMemberSeeds, ENSEMBLE_SEED_RULE_ID, ENSEMBLE_SEED_STREAM_ID } from '../ensemble/seedSchedule';
import { runEnsembleMembers } from '../workers/ensembleWorker';
import { horizonTicksFor } from '../ensemble/horizon';
import { fixtureSnapshot } from './ensembleFixtures';
import { sha256 } from '../data/moistureStorage';
import { canonicalJson, finalizeRunManifest, type RunArtifactIdentity, type RunManifestDraft, type RunProviderProvenance } from '../data/runManifest';
import { bboxFromCenter, gridConfigFromBBox } from '../grid';

const ROLES = ['elevation', 'fuel', 'moisture', 'evt', 'weather'] as const;
const NORMALIZED = ['elevation', 'fuel', 'moisture1h', 'moisture10h', 'moisture100h', 'evt', 'weather'] as const;
const CAPTURED_AT = 1_700_000_001_000;
const FIXTURE_GRID = gridConfigFromBBox(bboxFromCenter(39.76, -121.6, 8 * 60), 1, 8);
const CELLS = FIXTURE_GRID.rows * FIXTURE_GRID.cols;
const encoder = new TextEncoder();

/** A minimal, fully-valid live RunManifest fixture (mirrors `runBundle.test.ts`'s pattern, simplified to manual weather). */
async function fixtureRunManifest(seed: number) {
  const bbox = FIXTURE_GRID.bbox;
  const rawBytes: Record<string, ArrayBuffer> = {};
  const providers: Record<string, RunProviderProvenance> = {};
  const bundleArtifacts: RunArtifactIdentity[] = [];
  for (const [index, role] of ROLES.entries()) {
    const providerId = role === 'elevation' ? 'usgs-3dep-bare-earth' : role === 'fuel' ? 'landfire-lf2024-fbfm40' : role === 'moisture' ? 'gridmet-nbm-nelson' : role === 'evt' ? 'landfire-lf2024-evt' : 'manual-environment';
    const path = `raw/${role}/01-source.bin`;
    const bytes = encoder.encode(`${role}-raw-provider-response-${seed}`).buffer as ArrayBuffer;
    const sourceUrl = `https://example.test/${role}`;
    rawBytes[path] = bytes;
    providers[role] = {
      role,
      providerId,
      providerVersion: `${role}-v1`,
      source: { name: `${role} source`, mode: role === 'weather' ? 'manual' : 'live', urls: [sourceUrl] },
      requestedAtMs: CAPTURED_AT - 1_000 + index,
      retrievedAtMs: CAPTURED_AT - 500 + index,
      validTimesMs: role === 'moisture' ? [CAPTURED_AT - 172_800_000, CAPTURED_AT - 1_000] : [],
      coverage: { coveredCells: CELLS, totalCells: CELLS, percent: 100 },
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
    elevation: new Float32Array(CELLS).fill(500).buffer,
    fuel: new Uint8Array(CELLS).fill(102).buffer,
    moisture1h: new Float32Array(CELLS).fill(6).buffer,
    moisture10h: new Float32Array(CELLS).fill(7).buffer,
    moisture100h: new Float32Array(CELLS).fill(8).buffer,
    evt: new Int16Array(CELLS).fill(-9999).buffer,
    weather: encoder.encode(canonicalJson({ seed, kind: 'manual' })).buffer as ArrayBuffer,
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
    generationId: 1,
    createdMs: CAPTURED_AT,
    capturedAtMs: CAPTURED_AT,
    inputProfile: 'live',
    selectedProfileId: null,
    sourcePolicy: 'live-only:verified',
    fallbackDecision: 'none',
    engine: { name: 'emberline', version: '0.1.0', modelVersion: 'rothermel-1972+albini-spotting-research-v1' },
    configuration: {
      seed, rows: FIXTURE_GRID.rows, cols: FIXTURE_GRID.cols, cellSizeM: FIXTURE_GRID.cellSizeM, bbox, crs: 'EPSG:4326',
      environment: { windSpeedMps: 6, windFromDeg: 240, relHumidityPct: 28, airTempC: 31 },
      tuning: { spreadScale: 1, maxSpreadProb: 0.9, minutesPerTick: 1 }, factorOverrides: {}, spottingEnabled: false,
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
    freshnessPolicy: {
      currentAgeExemptOnReplay: true,
      sources: {
        elevation: { providerId: providers.elevation.providerId, basis: 'none', validTimeMs: null, maxAgeMs: null },
        fuel: { providerId: providers.fuel.providerId, basis: 'none', validTimeMs: null, maxAgeMs: null },
        moisture: { providerId: providers.moisture.providerId, basis: 'valid-time', validTimeMs: CAPTURED_AT - 172_800_000, maxAgeMs: 172_800_000 },
        evt: { providerId: providers.evt.providerId, basis: 'none', validTimeMs: null, maxAgeMs: null },
        weather: { providerId: providers.weather.providerId, basis: 'none', validTimeMs: null, maxAgeMs: null },
      },
    },
    artifacts,
    bundleArtifacts,
  };
  return finalizeRunManifest(draft);
}

async function fixtureEnsembleManifest() {
  const { snapshot, scenario } = fixtureSnapshot({ windSpeedMps: 8 });
  const memberSeeds = deriveMemberSeeds(snapshot.seed, 16);
  const members = await runEnsembleMembers(snapshot, scenario, memberSeeds, { forceInline: true });
  const aggregate = aggregateEnsembleMembers(members, snapshot.rows * snapshot.cols, memberSeeds.length);
  const runManifest = await fixtureRunManifest(snapshot.seed);
  const manifest = await buildEnsembleManifest({
    runManifest,
    grid: { rows: snapshot.rows, cols: snapshot.cols },
    scenario,
    memberSeeds,
    aggregate,
    createdMs: 5_000,
  });
  return { snapshot, scenario, memberSeeds, aggregate, runManifest, manifest };
}

describe('T12 EnsembleManifest', () => {
  it('records the resolved seed list, derivation rule, support threshold, and per-aggregate hashes', async () => {
    const { manifest, memberSeeds, aggregate, runManifest } = await fixtureEnsembleManifest();
    expect(manifest.id).toMatch(/^em1-[a-f0-9]{24}$/);
    expect(manifest.runManifestId).toBe(runManifest.id);
    expect(manifest.memberSeeds).toEqual(memberSeeds);
    expect(manifest.seedDerivation).toEqual({ ruleId: ENSEMBLE_SEED_RULE_ID, streamId: ENSEMBLE_SEED_STREAM_ID });
    expect(manifest.supportThreshold).toBe(aggregate.supportThreshold);
    expect(manifest.aggregates.probability.byteLength).toBe(aggregate.probabilityCounts.byteLength);
    expect(manifest.aggregates.arrivalP50.byteLength).toBe(aggregate.arrivalP50Ticks.byteLength);
  });

  it('round-trips through JSON with an identical canonical id', async () => {
    const { manifest } = await fixtureEnsembleManifest();
    const roundTripped = parseEnsembleManifest(JSON.parse(JSON.stringify(manifest)));
    expect(roundTripped.id).toBe(manifest.id);
    expect(roundTripped).toEqual(manifest);
  });

  it('rejects a manifest with an extra or missing field (strict exactKeys)', async () => {
    const { manifest } = await fixtureEnsembleManifest();
    const withExtra = { ...JSON.parse(JSON.stringify(manifest)), rogueField: 1 };
    expect(() => parseEnsembleManifest(withExtra)).toThrow(/unsupported or missing fields/);
    const missing = JSON.parse(JSON.stringify(manifest));
    delete missing.supportThreshold;
    expect(() => parseEnsembleManifest(missing)).toThrow(/unsupported or missing fields/);
  });

  it('horizonTicks in the persisted scenario matches ceil(horizonMinutes / minutesPerTick) from the run', async () => {
    const { manifest, snapshot } = await fixtureEnsembleManifest();
    expect(manifest.scenario.horizonTicks).toBe(horizonTicksFor(manifest.scenario.horizonMinutes, snapshot.minutesPerTick));
  });
});

describe('T12 ensemble replay', () => {
  it('re-running from the manifest against the matching generation reproduces every aggregate buffer hash exactly', async () => {
    const { manifest, runManifest, snapshot, scenario } = await fixtureEnsembleManifest();
    await expect(assertEnsembleReplayGeneration(manifest, runManifest)).resolves.toBeUndefined();

    // Replay uses the recorded seeds/ticks verbatim — never re-derives.
    const replayMembers = await runEnsembleMembers(snapshot, { ...scenario, horizonTicks: manifest.scenario.horizonTicks }, manifest.memberSeeds, { forceInline: true });
    const replayAggregate = aggregateEnsembleMembers(replayMembers, snapshot.rows * snapshot.cols, manifest.memberCount);
    const replayManifest = await buildEnsembleManifest({
      runManifest,
      grid: manifest.grid,
      scenario: manifest.scenario,
      memberSeeds: manifest.memberSeeds,
      aggregate: replayAggregate,
      createdMs: manifest.createdMs,
    });

    expect(replayManifest.aggregates).toEqual(manifest.aggregates);
  });

  it('rejects replay against a mismatched generation with a clear error', async () => {
    const { manifest, runManifest } = await fixtureEnsembleManifest();
    const otherRunManifest = await fixtureRunManifest(999_999);
    expect(otherRunManifest.id).not.toBe(runManifest.id);
    await expect(assertEnsembleReplayGeneration(manifest, otherRunManifest)).rejects.toThrow(EnsembleManifestError);
    await expect(assertEnsembleReplayGeneration(manifest, otherRunManifest)).rejects.toThrow(/current generation is/);
  });
});
