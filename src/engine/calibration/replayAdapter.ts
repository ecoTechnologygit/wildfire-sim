/**
 * T15 — thin adapter over T7's `src/engine/validation/` primitives. Reuses
 * `runHeadlessReplay`, `rasterizeBurnedExtent`, and `scoreTimestampedReplay`
 * unchanged (read-only); the only new code here is I/O glue to read the
 * training fixture's pinned arrays off disk and to allow an overridable
 * `spreadScale`, which T7's own `scripts/historicalFixtures.ts#scoreFixture`
 * does not expose. No metric or manifest definition is forked — every score
 * is computed by T7's `scoreTimestampedReplay`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rasterizeBurnedExtent } from '../validation/raster';
import { runHeadlessReplay, type PinnedEngineInputs } from '../validation/replay';
import { scoreTimestampedReplay } from '../validation/score';
import type { ReplayScores } from '../validation/types';
import type { TrainingFixture } from './trainingFixture';

function readFloat32(path: string, expectedLength: number, label: string): Float32Array {
  const bytes = readFileSync(path);
  if (bytes.length !== expectedLength * 4) throw new Error(`${label} has ${bytes.length} bytes, expected ${expectedLength * 4}`);
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

/** Replays the training fixture through the ordinary SimulationEngine at a candidate spreadScale and scores it via T7's metrics. */
export async function scoreTrainingReplay(fixture: TrainingFixture, spreadScale: number): Promise<ReplayScores> {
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
  const replay = await runHeadlessReplay(
    {
      grid: { rows: manifest.grid.rows, cols: manifest.grid.cols, cellSizeM: manifest.grid.cellSizeM, bbox: manifest.grid.bbox, seed: manifest.seed },
      tuning: { minutesPerTick: manifest.tickMinutes, spreadScale },
      ignition: manifest.ignitionCell,
      startedAtMs,
      snapshotTimesMs,
      bbox: manifest.grid.bbox,
    },
    inputs,
  );

  const observedRasters = manifest.observed.map((observation, index) => ({
    timestampMs: snapshotTimesMs[index],
    raster: rasterizeBurnedExtent(manifest.grid, observation.geometry),
  }));
  const predictedRasters = replay.snapshots.map((snapshot) => ({ timestampMs: snapshot.timestampMs, raster: snapshot.raster }));
  return scoreTimestampedReplay(predictedRasters, observedRasters, manifest.grid.cellSizeM, replay.arrivalMs, horizonMs);
}
