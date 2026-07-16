import { describe, expect, it } from 'vitest';
import { mapNbmFrameToBoundary } from '../data/nbmGrib';
import { TerrainWindEnvironmentField, buildWindFieldSeries, forestRaupachRoughness, solveWindFrame } from '../data/windField';
import { preparedWindFieldProvider } from '../data/windFieldProvider';
import { prepareWindFieldInWorker } from '../workers/windFieldWorker';
import { SimGrid } from '../grid';
function mesh(rows = 3, cols = 3) { return { rows, cols, levels: 4, cellSizeM: 30, terrainM: new Float32Array(Array.from({ length: rows * cols }, (_, i) => (i % cols) * 10)), levelFractions: [0, .25, .6, 1] }; }
function boundary(rows = 3, cols = 3) { return { validTimeMs: 0, rows, cols, eastMps: new Float32Array(rows * cols).fill(5), northMps: new Float32Array(rows * cols).fill(2) }; }

describe('T11 clean-room 3-D wind contract', () => {
  it('allocates vertical vectors and records weighted sparse continuity diagnostics', () => {
    const solved = solveWindFrame(boundary(), mesh());
    expect(solved.frame.verticalMps.length).toBe(3 * 3 * 4);
    expect(solved.diagnostics.equation).toContain('continuity');
    expect(solved.diagnostics.solver.system).toContain('sparse');
    expect(solved.diagnostics.mesh.levelFractions).toEqual([0, .25, .6, 1]);
    expect(solved.diagnostics.residualLInf).toBeLessThanOrEqual(solved.diagnostics.solver.tolerance);
  });
  it('maps both components onto requested target dimensions and owns samples', () => {
    const frame = { ...boundary(2, 2), rows: 2, cols: 2, west: 0, south: 0, east: 2, north: 2, bitmap: new Uint8Array([1, 1, 1, 1]), rawBytes: new ArrayBuffer(16), contentType: 'application/grib2' as const, byteLength: 16, sha256: 'a'.repeat(64), identity: { center: 'US National Weather Service - NCEP', grid: 'NBM-CONUS-2.5km', product: 'NBM', discipline: 0, categories: [2, 2], parameters: ['eastward_wind_10m', 'northward_wind_10m'], cycleTimeMs: 0, leadHours: 0, validTimeMs: 0, units: 'm s-1', scanOrder: 'west-to-east,north-to-south' } as const };
    const mapped = mapNbmFrameToBoundary(frame, 3, 4);
    expect(mapped.rows).toBe(3); expect(mapped.cols).toBe(4); expect(mapped.eastMps.length).toBe(12); expect(mapped.northMps.length).toBe(12);
  });
  it('enforces worker resource limits and deterministic inline scheduling', async () => {
    const frames = Array.from({ length: 2 }, (_, i) => ({ ...boundary(), validTimeMs: i + 1 }));
    const result = await prepareWindFieldInWorker(frames, mesh(), { forceInline: true, budget: { maxCells: 9, maxLevels: 4 } });
    expect(result.usedDedicatedWorker).toBe(false); expect(result.traversal).toBe('frame-major-row-major-level-major'); expect(result.peakMemoryBytes).toBeGreaterThan(0);
    await expect(prepareWindFieldInWorker(frames, mesh(), { forceInline: true, budget: { maxCells: 1 } })).rejects.toThrow(/resource limit/);
  });
  it('isolates source mutation and samples without allocating vector objects', () => {
    const source = buildWindFieldSeries([boundary(), { ...boundary(), validTimeMs: 1 }], mesh()); const field = new TerrainWindEnvironmentField({ bbox: { west: 0, south: 0, east: 1, north: 1 }, series: source }); const out = { windSpeedMps: 0, windFromDeg: 0, relHumidityPct: 0, airTempC: 0 }; source.frames[0].eastMps[0] = 999; field.sampleInto(.5, .5, out); expect(out.windSpeedMps).toBeLessThan(100);
  });
  it('consumes validated roughness/friction in the solved field and interpolates sigma vectors', () => {
    const rough = forestRaupachRoughness(20, 3);
    const properties = { z0M: new Float32Array(9).fill(rough.z0M), displacementM: new Float32Array(9).fill(rough.displacementM), frictionVelocityMps: new Float32Array(9).fill(rough.z0M), source: 'forest-raupach' as const };
    const solved = solveWindFrame(boundary(), { ...mesh(), topHeightM: 100, surface: properties });
    expect(solved.frame.eastMps.some((value) => value !== 5)).toBe(true);
    expect(solved.frame.northMps.every(Number.isFinite)).toBe(true);
  });
  it('rejects budgets above hard 128 MiB and missing production roughness inputs', async () => {
    const frames = Array.from({ length: 2 }, (_, i) => ({ ...boundary(), validTimeMs: i + 1 }));
    await expect(prepareWindFieldInWorker(frames, mesh(), { forceInline: true, budget: { maxMemoryBytes: 128 * 1024 * 1024 + 1 } })).rejects.toThrow(/128 MiB/);
    const series = buildWindFieldSeries(Array.from({ length: 25 }, (_, i) => ({ ...boundary(), validTimeMs: i + 1 })), mesh());
    const provider = preparedWindFieldProvider({ series, boundaryFrames: frames, mesh: mesh(), rawArtifacts: [{ role: 'capture', contentType: 'application/grib2', sourceUrl: null, bytes: new ArrayBuffer(16) }] });
    const grid = new SimGrid({ rows: 3, cols: 3, cellSizeM: 30, bbox: { west: 0, south: 0, east: 1, north: 1 }, seed: 1 });
    await expect(provider.fill(grid)).rejects.toThrow(/roughness/);
  });
});
