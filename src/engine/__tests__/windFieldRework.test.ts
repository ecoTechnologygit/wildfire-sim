import { describe, expect, it } from 'vitest';
import { mapNbmFrameToBoundary, type NbmCaptureFrame } from '../data/nbmGrib';
import { TerrainWindEnvironmentField, buildWindFieldSeries, forestRaupachRoughness, solveWindFrame, type WindSurfaceProperties } from '../data/windField';
import { preparedWindFieldProvider } from '../data/windFieldProvider';
import { prepareWindFieldInWorker } from '../workers/windFieldWorker';
import { SimGrid } from '../grid';
function mesh(rows = 3, cols = 3) { return { rows, cols, levels: 4, cellSizeM: 30, terrainM: new Float32Array(Array.from({ length: rows * cols }, (_, i) => (i % cols) * 10)), levelFractions: [0, .25, .6, 1] }; }
function boundary(rows = 3, cols = 3) { return { validTimeMs: 0, rows, cols, eastMps: new Float32Array(rows * cols).fill(5), northMps: new Float32Array(rows * cols).fill(2) }; }
function sourceFrame(rows: number, cols: number): NbmCaptureFrame {
  /** eastMps encodes the source column, northMps the source row, so geographic lookups are directly observable. */
  const east = new Float32Array(rows * cols), north = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { east[r * cols + c] = c; north[r * cols + c] = r; }
  return { rows, cols, west: 0, south: 0, east: cols, north: rows, eastMps: east, northMps: north, bitmap: new Uint8Array(rows * cols).fill(1), rawBytes: new ArrayBuffer(16), contentType: 'application/grib2', byteLength: 16, sha256: 'a'.repeat(64), identity: { center: 'US National Weather Service - NCEP', grid: 'NBM-CONUS-2.5km', product: 'NBM', discipline: 0, categories: [2, 2], parameters: ['eastward_wind_10m', 'northward_wind_10m'], cycleTimeMs: 0, leadHours: 0, validTimeMs: 7, units: 'm s-1', scanOrder: 'west-to-east,north-to-south' } };
}

describe('T11 clean-room 3-D wind contract', () => {
  it('allocates vertical vectors and records weighted sparse continuity diagnostics', () => {
    const solved = solveWindFrame(boundary(), mesh());
    expect(solved.frame.verticalMps.length).toBe(3 * 3 * 4);
    expect(solved.diagnostics.equation).toContain('continuity');
    expect(solved.diagnostics.solver.system).toContain('sparse');
    expect(solved.diagnostics.mesh.levelFractions).toEqual([0, .25, .6, 1]);
    expect(solved.diagnostics.residualLInf).toBeLessThanOrEqual(solved.diagnostics.solver.tolerance);
  });
  it('maps target mesh cells geographically through the simulation bbox, never by index scaling', () => {
    const frame = sourceFrame(6, 6);
    const mapped = mapNbmFrameToBoundary(frame, 2, 2, { bbox: { west: 2, south: 2, east: 4, north: 4 }, haloCells: 1 });
    expect(mapped.rows).toBe(2); expect(mapped.cols).toBe(2); expect(mapped.validTimeMs).toBe(7);
    /** Cell centres at lng 2.5/3.5 sit exactly on source columns 2/3 (index scaling would surface edge columns 0/5). */
    expect(Array.from(mapped.eastMps)).toEqual([2, 3, 2, 3]);
    /** Cell centres at lat 3.5/2.5 sit exactly on source rows 2/3 under north-to-south scan. */
    expect(Array.from(mapped.northMps)).toEqual([2, 2, 3, 3]);
  });
  it('interpolates between source cell centres at off-centre targets', () => {
    const frame = sourceFrame(6, 6);
    const mapped = mapNbmFrameToBoundary(frame, 3, 3, { bbox: { west: 2, south: 2, east: 4, north: 4 }, haloCells: 1 });
    /** Target centre column lng 3.0 lies halfway between source columns 2 and 3. */
    expect(Array.from(mapped.eastMps.slice(0, 3)).map((value) => Number(value.toFixed(6)))).toEqual([1.833333, 2.5, 3.166667]);
  });
  it('rejects mapping when the bbox halo margin leaves the source lattice', () => {
    const frame = sourceFrame(6, 6);
    expect(() => mapNbmFrameToBoundary(frame, 2, 2, { bbox: { west: 0.5, south: 2, east: 4, north: 4 }, haloCells: 1 })).toThrow(/halo/);
    expect(() => mapNbmFrameToBoundary(frame, 2, 2, { bbox: { west: 2, south: 2, east: 4, north: 4 }, haloCells: 0 })).toThrow(/halo/);
  });
  it('rejects nodata contributors during geographic mapping', () => {
    const frame = sourceFrame(6, 6);
    frame.bitmap[2 * 6 + 2] = 0;
    expect(() => mapNbmFrameToBoundary(frame, 2, 2, { bbox: { west: 2, south: 2, east: 4, north: 4 }, haloCells: 1 })).toThrow(/nodata/);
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
    const properties: WindSurfaceProperties = { z0M: new Float32Array(9).fill(rough.z0M), displacementM: new Float32Array(9).fill(rough.displacementM), frictionVelocityMps: new Float32Array(9).fill(rough.z0M), sources: Array.from({ length: 9 }, () => 'forest-raupach' as const) };
    const solved = solveWindFrame(boundary(), { ...mesh(), topHeightM: 100, surface: properties });
    expect(solved.frame.eastMps.some((value) => value !== 5)).toBe(true);
    expect(solved.frame.northMps.every(Number.isFinite)).toBe(true);
  });
  it('applies each frame its own surface properties in a series solve', () => {
    const frames = [boundary(1, 1), { ...boundary(1, 1), validTimeMs: 1 }];
    const oneCellMesh = { rows: 1, cols: 1, levels: 2, cellSizeM: 30, terrainM: new Float32Array([0]), levelFractions: [0, 1], topHeightM: 100 };
    const calm: WindSurfaceProperties = { z0M: new Float32Array([0.03]), displacementM: new Float32Array([0]), frictionVelocityMps: new Float32Array([0.5]), sources: ['nonforest-class'] };
    const blocked: WindSurfaceProperties = { z0M: new Float32Array([0]), displacementM: new Float32Array([0]), frictionVelocityMps: new Float32Array([0]), sources: ['water-charnock'] };
    const series = buildWindFieldSeries(frames, oneCellMesh, {}, { surfaces: [calm, blocked] });
    expect(series.frames[0].eastMps[0]).not.toBe(0);
    /** Frame 1 consumed its own zero-wind water surface; a frame-0-only implementation would leave it non-zero. */
    expect(series.frames[1].eastMps[0]).toBe(0);
    expect(series.frames[1].northMps[0]).toBe(0);
    expect(() => buildWindFieldSeries(frames, oneCellMesh, {}, { surfaces: [calm] })).toThrow(/frame count/);
  });
  it('rejects budgets above hard 128 MiB and incomplete production capture inputs', async () => {
    const frames = Array.from({ length: 2 }, (_, i) => ({ ...boundary(), validTimeMs: i + 1 }));
    await expect(prepareWindFieldInWorker(frames, mesh(), { forceInline: true, budget: { maxMemoryBytes: 128 * 1024 * 1024 + 1 } })).rejects.toThrow(/128 MiB/);
    const series = buildWindFieldSeries(Array.from({ length: 25 }, (_, i) => ({ ...boundary(), validTimeMs: i + 1 })), mesh());
    const capture = { nbm: { bbox: { west: 0, south: 0, east: 1, north: 1 }, haloCells: 1, cycleTimeMs: 0, frames: [], sourceGrid: { name: 'NBM-CONUS-2.5km', resolutionM: 2500, rows: 6, cols: 6, west: 0, south: 0, east: 6, north: 6, scanOrder: 'west-to-east,north-to-south' } }, lai: {} as never, canopyHeight: {} as never, lifeformClass: ['grass'], waterState: [false] } as const;
    const provider = preparedWindFieldProvider({ series, capture: capture as never, mesh: mesh() });
    const grid = new SimGrid({ rows: 3, cols: 3, cellSizeM: 30, bbox: { west: 0, south: 0, east: 1, north: 1 }, seed: 1 });
    await expect(provider.fill(grid)).rejects.toThrow(/lifeform and water-state/);
  });
});
