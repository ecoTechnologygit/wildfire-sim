import { describe, expect, it } from 'vitest';
import { buildWindFieldSeries, forestRaupachRoughness, nonforestRoughness, sampleWindInto, solveCharnock, solveWindFrame } from '../data/windField';

describe('T11 deterministic wind physics', () => {
  it('keeps flat uniform boundary vectors unchanged and converges', () => {
    const east = new Float32Array(4).fill(3), north = new Float32Array(4).fill(4);
    const result = solveWindFrame({ validTimeMs: 0, rows: 2, cols: 2, eastMps: east, northMps: north }, { rows: 2, cols: 2, levels: 4, cellSizeM: 30, terrainM: new Float32Array(4), levelFractions: [0, .33, .66, 1] });
    expect(result.diagnostics.converged).toBe(true); expect(Array.from(result.frame.eastMps)).toEqual([3, 3, 3, 3]); expect(Array.from(result.frame.northMps)).toEqual([4, 4, 4, 4]);
  });
  it('interpolates components rather than bearings', () => {
    const mesh = { rows: 1, cols: 1, levels: 2, cellSizeM: 30, terrainM: new Float32Array([0]), levelFractions: [0, 1] };
    const series = buildWindFieldSeries([{ validTimeMs: 0, rows: 1, cols: 1, eastMps: new Float32Array([0]), northMps: new Float32Array([4]) }, { validTimeMs: 3_600_000, rows: 1, cols: 1, eastMps: new Float32Array([4]), northMps: new Float32Array([0]) }], mesh);
    const out = { eastMps: 0, northMps: 0 }; sampleWindInto(series, 0, 1_800_000, out); expect(out.eastMps).toBe(2); expect(out.northMps).toBe(2); expect(() => sampleWindInto(series, 0, 3_600_001, out)).toThrow(/horizon/);
  });
  it('uses bounded Raupach, nonforest, and Charnock relations', () => {
    const forest = forestRaupachRoughness(20, 3); expect(forest.z0M).toBeGreaterThan(0); expect(forest.displacementM).toBeGreaterThan(0); expect(forest.displacementM).toBeLessThan(20);
    expect(nonforestRoughness('grass')).toEqual(expect.objectContaining({ displacementM: 0 })); const water = solveCharnock(8); expect(water.converged).toBe(true); expect(water.frictionVelocityMps).toBeGreaterThan(0); expect(solveCharnock(0).z0M).toBe(0);
  });
});
