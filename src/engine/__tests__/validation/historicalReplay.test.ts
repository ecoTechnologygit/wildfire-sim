import { describe, expect, it } from 'vitest';
import { validateFixtureSeparation, validateHistoricalReplayManifest } from '../../validation/manifest';
import { intersectionOverUnion, scoreIntervalCensoredArrival, symmetricMeanBoundaryDistanceM } from '../../validation/metrics';
import { rasterFromCells, rasterizeBurnedExtent } from '../../validation/raster';
import { evaluateHeldOutRatchet, proposeTightenedHeldOutRatchet } from '../../validation/ratchet';
import { runHeadlessReplay } from '../../validation/replay';
import { buildHistoricalValidationReport, conciseHumanSummary, stableMachineReport } from '../../validation/report';
import { scoreTimestampedReplay } from '../../validation/score';
import type { HistoricalReplayManifest, HeldOutRatchet, ReplayScores } from '../../validation/types';

const HASH = 'a'.repeat(64);
const T0 = Date.parse('2021-08-01T00:00:00.000Z');
const T1 = T0 + 60 * 60_000;
const T2 = T1 + 60 * 60_000;

function manifest(role: 'training' | 'held-out', incidentId: string): HistoricalReplayManifest {
  const artifact = (path: string) => ({
    path,
    sha256: HASH,
    sourceUrl: 'https://example.gov/artifact',
    sourceLicense: 'U.S. Government work; public domain',
    acquiredAt: '2026-07-15T00:00:00.000Z',
    transformation: 'Lossless compact extraction from recorded source.',
  });
  const geometry = { type: 'Polygon' as const, coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] as const };
  return {
    version: 1,
    role,
    incidentId,
    incidentName: 'Schema validation test only',
    vegetation: 'Douglas-fir forest',
    region: 'Northern California',
    ignitionTime: '2021-08-01T00:00:00.000Z',
    ignitionCell: { row: 0, col: 0 },
    replayHorizon: '2021-08-01T02:00:00.000Z',
    tickMinutes: 10,
    seed: 7,
    grid: { crs: 'local-equirectangular', originX: 0, originY: 0, rows: 2, cols: 2, cellSizeM: 5, bbox: { west: -122, south: 40, east: -121.99, north: 40.01 } },
    inputs: { terrain: artifact('terrain.bin'), fuel: artifact('fuel.bin'), moisture: artifact('moisture.json'), weather: artifact('weather.json') },
    observed: [
      { timestamp: '2021-08-01T00:00:00.000Z', geometry, sourceUrl: 'https://example.gov/observed/0', archiveUrl: 'https://archive.example.gov/observed/0', sourceFilenameTimestamp: '2021-08-01T00:00:00.000Z', sourceAttributeTimestamp: '2021-08-01T00:00:00.000Z', sha256: HASH },
      { timestamp: '2021-08-01T01:00:00.000Z', geometry, sourceUrl: 'https://example.gov/observed/1', archiveUrl: 'https://archive.example.gov/observed/1', sourceFilenameTimestamp: '2021-08-01T01:00:00.000Z', sourceAttributeTimestamp: '2021-08-01T01:00:00.000Z', sha256: HASH },
    ],
    provenance: {
      source: 'Schema validation test source',
      sourceUrl: 'https://example.gov/archive/',
      datasetUrl: 'https://example.gov/dataset',
      license: 'U.S. Government work; public domain',
      licenseUrl: 'https://www.usa.gov/government-copyright',
      acquiredAt: '2026-07-15T00:00:00.000Z',
    },
  };
}

const SCORES: ReplayScores = {
  perTimestamp: [
    { timestamp: new Date(T1).toISOString(), iou: 0.8, symmetricMeanBoundaryDistanceM: 4 },
    { timestamp: new Date(T2).toISOString(), iou: 0.9, symmetricMeanBoundaryDistanceM: 2 },
  ],
  macroIou: 0.85,
  macroSymmetricMeanBoundaryDistanceM: 3,
  arrival: { meanIntervalExceedanceMinutes: 5, withinIntervalFraction: 0.75, observableCells: 4 },
};

const RATCHET: HeldOutRatchet = {
  version: 1,
  fixtureHashes: [HASH],
  iou: { macroFloor: 0.8, perTimestampFloors: { [new Date(T1).toISOString()]: 0.7, [new Date(T2).toISOString()]: 0.8 } },
  boundaryDistanceM: { macroCeiling: 4, perTimestampCeilings: { [new Date(T1).toISOString()]: 5, [new Date(T2).toISOString()]: 3 } },
  arrival: { meanIntervalExceedanceCeilingMinutes: 6, withinIntervalFractionFloor: 0.7 },
};

describe('historical replay validation primitives', () => {
  it('rasterizes a polygon onto one deterministic common grid', () => {
    const grid = { crs: 'local-equirectangular', originX: 0, originY: 0, rows: 2, cols: 2, cellSizeM: 10, bbox: { west: -122, south: 40, east: -121.99, north: 40.01 } };
    const geometry = { type: 'Polygon' as const, coordinates: [[[0, 10], [10, 10], [10, 20], [0, 20], [0, 10]]] as const };
    expect([...rasterizeBurnedExtent(grid, geometry).cells]).toEqual([1, 0, 0, 0]);
    const withHoleAndIsland = {
      type: 'Polygon' as const,
      coordinates: [
        [[0, 0], [12, 0], [12, 20], [0, 20], [0, 0]],
        [[2, 2], [8, 2], [8, 8], [2, 8], [2, 2]],
        [[14, 14], [20, 14], [20, 20], [14, 20], [14, 14]],
      ] as const,
    };
    expect([...rasterizeBurnedExtent(grid, withHoleAndIsland).cells]).toEqual([1, 1, 0, 0]);
  });

  it('scores IoU and symmetric boundary distance in metres', () => {
    const predicted = rasterFromCells(3, 3, [0, 1]);
    const observed = rasterFromCells(3, 3, [1, 2]);
    expect(intersectionOverUnion(predicted, observed)).toBeCloseTo(1 / 3);
    expect(symmetricMeanBoundaryDistanceM(predicted, observed, 10)).toBe(5);
    expect(symmetricMeanBoundaryDistanceM(rasterFromCells(2, 2, []), rasterFromCells(2, 2, [0]), 10)).toBe(Infinity);
  });

  it('uses interval-censored arrival error, excludes first-snapshot burns, and penalizes no arrival through horizon', () => {
    const observed = [
      { timestampMs: T0, raster: rasterFromCells(1, 3, [0]) },
      { timestampMs: T1, raster: rasterFromCells(1, 3, [0, 1]) },
      { timestampMs: T2, raster: rasterFromCells(1, 3, [0, 1, 2]) },
    ];
    const result = scoreIntervalCensoredArrival(observed, [T0, T0 + 30 * 60_000, null], T2 + 60 * 60_000);
    expect(result).toEqual({ meanIntervalExceedanceMinutes: 30, withinIntervalFraction: 0.5, observableCells: 2 });
    expect(() => scoreIntervalCensoredArrival([observed[1], observed[0]], [null, null, null], T2)).toThrow('strictly increasing');
  });

  it('validates manifests, hashes/provenance, ordered truth, and training/held-out separation', () => {
    const training = manifest('training', 'egp-training-stable-id');
    const heldOut = manifest('held-out', 'egp-held-out-stable-id');
    expect(() => validateHistoricalReplayManifest(training)).not.toThrow();
    expect(() => validateFixtureSeparation([training, heldOut])).not.toThrow();
    expect(() => validateFixtureSeparation([training, { ...heldOut, incidentId: training.incidentId }])).toThrow('distinct incident IDs');
    expect(() => validateHistoricalReplayManifest({ ...training, inputs: { ...training.inputs, fuel: { ...training.inputs.fuel, sha256: 'not-a-hash' } } })).toThrow('SHA-256');
    expect(() => validateHistoricalReplayManifest({ ...training, provenance: { ...training.provenance, license: '' } })).toThrow('license is required');
    expect(() => validateHistoricalReplayManifest({ ...training, observed: [training.observed[1], training.observed[0]] })).toThrow('strictly increasing');
  });

  it('enforces aggregate and per-timestamp held-out ratchets independently', () => {
    expect(evaluateHeldOutRatchet(SCORES, RATCHET)).toEqual({ passed: true, failures: [] });
    const perTimestampFailure = { ...SCORES, perTimestamp: [{ ...SCORES.perTimestamp[0], iou: 0.6 }, SCORES.perTimestamp[1]] };
    expect(evaluateHeldOutRatchet(perTimestampFailure, RATCHET)).toMatchObject({ passed: false });
    const boundaryFailure = { ...SCORES, macroSymmetricMeanBoundaryDistanceM: 5 };
    expect(evaluateHeldOutRatchet(boundaryFailure, RATCHET).failures.join(' ')).toContain('macro boundary distance');
    const relaxed = { ...RATCHET, iou: { ...RATCHET.iou, macroFloor: 0.79 } };
    expect(() => proposeTightenedHeldOutRatchet(RATCHET, relaxed, SCORES, SCORES)).toThrow('may not lower');
    expect(proposeTightenedHeldOutRatchet(RATCHET, RATCHET, SCORES, SCORES)).toMatchObject({ kind: 'held-out-ratchet-update', fixtureHashes: [HASH] });
  });

  it('reports training without allowing it to change held-out baseline evaluation', () => {
    const report = buildHistoricalValidationReport(manifest('training', 'train'), { ...SCORES, macroIou: 1 }, manifest('held-out', 'held'), SCORES, RATCHET);
    expect(report.heldOut.ratchetPassed).toBe(true);
    expect(report.heldOut.scores).toBe(SCORES);
    expect(stableMachineReport(report)).toContain('"schemaVersion":1');
    expect(conciseHumanSummary(report)).toContain('PASS historical replay validation');
  });

  it('runs the ordinary SimulationEngine headlessly from pinned arrays', async () => {
    const result = await runHeadlessReplay({
      grid: { rows: 2, cols: 2, cellSizeM: 30, bbox: { west: -122, south: 40, east: -121.99, north: 40.01 }, seed: 7 },
      tuning: { minutesPerTick: 10 },
      ignition: { row: 0, col: 0 },
      startedAtMs: T0,
      snapshotTimesMs: [T0, T0 + 10 * 60_000],
      bbox: { west: -122, south: 40, east: -121.99, north: 40.01 },
    }, {
      elevationM: new Float32Array(4).fill(500),
      fuelModel: new Uint8Array(4).fill(183),
      moisture1hPct: new Float32Array(4).fill(6),
      moisture10hPct: new Float32Array(4).fill(7),
      moisture100hPct: new Float32Array(4).fill(8),
      environment: { windSpeedMps: 0, windFromDeg: 0, relHumidityPct: 30, airTempC: 20 },
    });
    expect(result.snapshots).toHaveLength(2);
    expect(result.snapshots[0].raster.cells[0]).toBe(1);
    expect(result.arrivalMs[0]).toBe(T0);
  });

  it('aggregates timestamped scores only on aligned snapshots', () => {
    const raster = rasterFromCells(1, 1, [0]);
    const scores = scoreTimestampedReplay([{ timestampMs: T0, raster }, { timestampMs: T1, raster }], [{ timestampMs: T0, raster }, { timestampMs: T1, raster }], 10, [T0], T1);
    expect(scores.macroIou).toBe(1);
    expect(scores.arrival.observableCells).toBe(0);
  });
});
