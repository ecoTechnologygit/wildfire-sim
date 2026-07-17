/**
 * Shared offline fixture loading and replay scoring for `npm run validate`
 * and the explicit held-out baseline seeding script. Everything here reads
 * committed bytes only; there is deliberately no fetch anywhere in this path.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateFixtureSeparation } from '../src/engine/validation/manifest';
import { rasterizeBurnedExtent } from '../src/engine/validation/raster';
import { runHeadlessReplay, type PinnedEngineInputs } from '../src/engine/validation/replay';
import { scoreTimestampedReplay } from '../src/engine/validation/score';
import type { HistoricalReplayManifest, ReplayScores } from '../src/engine/validation/types';

export const FIXTURE_ROOT = join(process.cwd(), 'src', 'engine', '__fixtures__', 'historical');

interface CatalogIndex {
  version: 1;
  manifests: string[];
  ratchet: string;
  evidence: string[];
}

export interface LoadedFixture {
  manifest: HistoricalReplayManifest;
  /** Directory containing the manifest, relative paths inside it resolve here. */
  root: string;
  /** SHA-256 of the committed manifest bytes; pins every referenced artifact hash. */
  manifestSha256: string;
}

export interface LoadedCatalog {
  training: LoadedFixture;
  heldOut: LoadedFixture;
  ratchetPath: string;
}

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

interface AcquisitionRecord {
  path: string;
  sha256: string;
}

/**
 * Verifies the whole committed evidence chain of one fixture: every derived
 * input referenced by the manifest, every raw capture recorded in the
 * incident's acquisition file, and every observed-progression hash must match
 * a committed raw artifact byte-for-byte.
 */
function verifyFixtureIntegrity(fixture: LoadedFixture): void {
  const { manifest, root } = fixture;
  for (const [name, artifact] of Object.entries(manifest.inputs)) {
    const actual = sha256File(join(root, artifact.path));
    if (actual !== artifact.sha256) throw new Error(`${manifest.incidentId}: ${name} artifact ${artifact.path} hash ${actual} != manifest ${artifact.sha256}`);
  }
  const acquisition = JSON.parse(readFileSync(join(root, 'raw', 'acquisition.json'), 'utf8')) as Record<string, AcquisitionRecord>;
  for (const record of Object.values(acquisition)) {
    const actual = sha256File(join(root, record.path));
    if (actual !== record.sha256) throw new Error(`${manifest.incidentId}: raw capture ${record.path} hash ${actual} != recorded ${record.sha256}`);
  }
  for (const [index, observation] of manifest.observed.entries()) {
    const name = observation.sourceUrl.split('/').pop() ?? '';
    const actual = sha256File(join(root, 'raw', name));
    if (actual !== observation.sha256) throw new Error(`${manifest.incidentId}: observed[${index}] raw ${name} hash ${actual} != manifest ${observation.sha256}`);
  }
}

export function loadCatalog(): LoadedCatalog {
  const index = JSON.parse(readFileSync(join(FIXTURE_ROOT, 'index.json'), 'utf8')) as CatalogIndex;
  if (index.version !== 1) throw new Error('fixture catalog version must be 1');
  const fixtures = index.manifests.map((relative): LoadedFixture => {
    const manifestPath = join(FIXTURE_ROOT, relative);
    const bytes = readFileSync(manifestPath);
    return {
      manifest: JSON.parse(bytes.toString('utf8')) as HistoricalReplayManifest,
      root: join(FIXTURE_ROOT, relative, '..'),
      manifestSha256: createHash('sha256').update(bytes).digest('hex'),
    };
  });
  validateFixtureSeparation(fixtures.map((fixture) => fixture.manifest));
  for (const fixture of fixtures) verifyFixtureIntegrity(fixture);
  const training = fixtures.find((fixture) => fixture.manifest.role === 'training')!;
  const heldOut = fixtures.find((fixture) => fixture.manifest.role === 'held-out')!;
  return { training, heldOut, ratchetPath: join(FIXTURE_ROOT, index.ratchet) };
}

function readFloat32(path: string, expectedLength: number, label: string): Float32Array {
  const bytes = readFileSync(path);
  if (bytes.length !== expectedLength * 4) throw new Error(`${label} has ${bytes.length} bytes, expected ${expectedLength * 4}`);
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

/**
 * Replays one pinned fixture through the ordinary SimulationEngine and scores
 * prediction against observed truth on the manifest's common raster.
 */
export async function scoreFixture(fixture: LoadedFixture): Promise<ReplayScores> {
  const { manifest, root } = fixture;
  const size = manifest.grid.rows * manifest.grid.cols;
  const elevationM = readFloat32(join(root, manifest.inputs.terrain.path), size, 'elevation');
  const fuelBytes = readFileSync(join(root, manifest.inputs.fuel.path));
  if (fuelBytes.length !== size) throw new Error(`fuel has ${fuelBytes.length} bytes, expected ${size}`);
  const moisture = readFloat32(join(root, manifest.inputs.moisture.path), 3 * size, 'moisture');
  const weather = JSON.parse(readFileSync(join(root, manifest.inputs.weather.path), 'utf8')) as {
    constant: { windSpeedMps: number; windFromDeg: number; relHumidityPct: number; airTempC: number };
  };

  const inputs: PinnedEngineInputs = {
    elevationM,
    fuelModel: new Uint8Array(fuelBytes.buffer.slice(fuelBytes.byteOffset, fuelBytes.byteOffset + fuelBytes.byteLength)),
    moisture1hPct: moisture.subarray(0, size),
    moisture10hPct: moisture.subarray(size, 2 * size),
    moisture100hPct: moisture.subarray(2 * size, 3 * size),
    environment: weather.constant,
  };

  const startedAtMs = Date.parse(manifest.ignitionTime);
  const horizonMs = Date.parse(manifest.replayHorizon);
  const snapshotTimesMs = manifest.observed.map((observation) => Date.parse(observation.timestamp));
  const replay = await runHeadlessReplay({
    grid: { rows: manifest.grid.rows, cols: manifest.grid.cols, cellSizeM: manifest.grid.cellSizeM, bbox: manifest.grid.bbox, seed: manifest.seed },
    tuning: { minutesPerTick: manifest.tickMinutes },
    ignition: manifest.ignitionCell,
    startedAtMs,
    snapshotTimesMs,
    bbox: manifest.grid.bbox,
  }, inputs);

  const observedRasters = manifest.observed.map((observation, index) => ({
    timestampMs: snapshotTimesMs[index],
    raster: rasterizeBurnedExtent(manifest.grid, observation.geometry),
  }));
  const predictedRasters = replay.snapshots.map((snapshot) => ({ timestampMs: snapshot.timestampMs, raster: snapshot.raster }));
  return scoreTimestampedReplay(predictedRasters, observedRasters, manifest.grid.cellSizeM, replay.arrivalMs, horizonMs);
}
