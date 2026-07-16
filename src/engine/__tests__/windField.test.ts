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
  it('matches Floors WES Eq. 5–8 / Raupach primary and derived equation vectors exactly', () => {
    /** Expected values computed directly from a=√(2·7.5·λ), b=(1−e^−a)/a, d=h(1−b), γ=min(√(0.003+0.3λ),0.3), z0=h·b·e^(−0.4/γ−0.193). */
    const vectors = [
      { h: 20, lai: 3, d: 15.820349486879, z0: 0.908367996866, gamma: 0.3 },
      { h: 10, lai: 1, d: 6.584621154113, z0: 0.742268003279, gamma: 0.3 },
      { h: 30, lai: 6, d: 25.533323874070, z0: 0.970747585815, gamma: 0.3 },
      /** λ=0.1 exercises the uncapped γ=√(C_S+C_R·λ) branch. */
      { h: 15, lai: 0.2, d: 6.351251669425, z0: 0.788586701234, gamma: 0.181659021246 },
    ];
    for (const vector of vectors) {
      const result = forestRaupachRoughness(vector.h, vector.lai);
      expect(result.displacementM).toBeCloseTo(vector.d, 10);
      expect(result.z0M).toBeCloseTo(vector.z0, 10);
      expect(result.gamma).toBeCloseTo(vector.gamma, 10);
    }
    const documented = forestRaupachRoughness(20, 3);
    expect(documented.method).toBe('Raupach1994-Floors-WES-Eq5-8');
    expect(documented.constants).toEqual({ cd1: 7.5, cs: 0.003, cr: 0.3, gammaMax: 0.3, psiH: 0.193, lambdaFactor: 0.5, kappa: 0.4 });
    expect(() => forestRaupachRoughness(0, 3)).toThrow(/validity/);
    expect(() => forestRaupachRoughness(20, 13)).toThrow(/validity/);
  });
  it('accepts explicit z0=0 only for zero-wind water and zeroes the column', () => {
    const mesh = { rows: 1, cols: 1, levels: 2, cellSizeM: 30, terrainM: new Float32Array([0]), levelFractions: [0, 1], topHeightM: 100 };
    const calmWater = { z0M: new Float32Array([0]), displacementM: new Float32Array([0]), frictionVelocityMps: new Float32Array([0]), sources: ['water-charnock' as const] };
    const solved = solveWindFrame({ validTimeMs: 0, rows: 1, cols: 1, eastMps: new Float32Array([3]), northMps: new Float32Array([4]) }, { ...mesh, surface: calmWater });
    expect(solved.frame.eastMps[0]).toBe(0);
    expect(solved.frame.northMps[0]).toBe(0);
    /** z0=0 outside zero-wind water — or with residual stress — stays rejected. */
    const invalidLand = { ...calmWater, sources: ['nonforest-class' as const] };
    expect(() => solveWindFrame({ validTimeMs: 0, rows: 1, cols: 1, eastMps: new Float32Array([3]), northMps: new Float32Array([4]) }, { ...mesh, surface: invalidLand })).toThrow(/surface properties/);
    const stressedWater = { ...calmWater, frictionVelocityMps: new Float32Array([0.2]) };
    expect(() => solveWindFrame({ validTimeMs: 0, rows: 1, cols: 1, eastMps: new Float32Array([3]), northMps: new Float32Array([4]) }, { ...mesh, surface: stressedWater })).toThrow(/surface properties/);
    const mislabeled = { ...calmWater, sources: ['open-water' as never] };
    expect(() => solveWindFrame({ validTimeMs: 0, rows: 1, cols: 1, eastMps: new Float32Array([3]), northMps: new Float32Array([4]) }, { ...mesh, surface: mislabeled })).toThrow(/source label/);
  });
});
