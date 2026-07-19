import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../../engine/engine';
import { CrownClassification } from '../../engine/crown';
import { benchmarkDeadFuelMoisture, uniformElevation, uniformFuel } from '../../engine/data/synthetic';
import { CellState, ConstantEnvironmentField, DEFAULT_ENV, FBFM } from '../../engine/types';
import {
  computeDataTexelColor,
  decodeFireTexel,
  encodeFireTexel,
  FRAGMENT_SOURCE_DATA,
  glslFloatArray,
  glslVec3Array,
  writeRasterCell,
  type FireTexelFields,
} from '../fireLayer';

function engine(): SimulationEngine {
  return new SimulationEngine({
    grid: { rows: 2, cols: 2, cellSizeM: 30, seed: 1, bbox: { west: 0, south: 0, east: 1, north: 1 } },
    providers: { elevation: uniformElevation(), fuel: uniformFuel(FBFM.GR2), deadFuelMoisture: benchmarkDeadFuelMoisture },
    factors: [],
    environmentField: new ConstantEnvironmentField(DEFAULT_ENV),
  });
}

describe('fire texel encode/decode (pure functions)', () => {
  it('round-trips every field exactly, including -1 (never ignited) and large tick values', () => {
    const cases: FireTexelFields[] = [
      { state: CellState.Fuel, ignitionTick: -1, attribution: 0, crown: CrownClassification.Unevaluated },
      { state: CellState.Burning, ignitionTick: 0, attribution: 1, crown: CrownClassification.SurfaceOnly },
      { state: CellState.Burning, ignitionTick: 2147483647, attribution: 2, crown: CrownClassification.CrownInitiated },
      { state: CellState.Burning, ignitionTick: 987654321, attribution: 3, crown: CrownClassification.Rejected },
      { state: CellState.Burned, ignitionTick: 5000000, attribution: 0, crown: CrownClassification.Unevaluated },
      { state: CellState.Burned, ignitionTick: -1, attribution: 3, crown: CrownClassification.Rejected },
    ];
    for (const fields of cases) {
      const [r, g] = encodeFireTexel(fields);
      expect(decodeFireTexel(r, g)).toEqual(fields);
    }
  });

  it('packs state/attribution/crown into independent, non-overlapping bit ranges', () => {
    // Varying one field must never perturb the decoded value of another.
    const base: FireTexelFields = { state: CellState.Fuel, ignitionTick: 42, attribution: 0, crown: CrownClassification.Unevaluated };
    for (const state of [CellState.Fuel, CellState.Burning, CellState.Burned]) {
      const [, g] = encodeFireTexel({ ...base, state });
      expect(decodeFireTexel(0, g).state).toBe(state);
      expect(decodeFireTexel(0, g).attribution).toBe(0);
      expect(decodeFireTexel(0, g).crown).toBe(CrownClassification.Unevaluated);
    }
    for (const attribution of [0, 1, 2, 3]) {
      const [, g] = encodeFireTexel({ ...base, attribution });
      expect(decodeFireTexel(0, g).attribution).toBe(attribution);
      expect(decodeFireTexel(0, g).state).toBe(CellState.Fuel);
    }
    for (const crown of [0, 1, 2, 3]) {
      const [, g] = encodeFireTexel({ ...base, crown });
      expect(decodeFireTexel(0, g).crown).toBe(crown);
      expect(decodeFireTexel(0, g).state).toBe(CellState.Fuel);
    }
  });
});

describe('renderer parity: shader-mirror color matches the CPU ramp', () => {
  it('matches writeRasterCell for Burning cells across ages, attribution, and crown combinations', () => {
    const sim = engine();
    const scratch = new Uint8Array(4);
    for (const tick of [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 25]) {
      for (const attribution of [0, 1, 2, 3]) {
        for (const crown of [
          CrownClassification.Unevaluated,
          CrownClassification.SurfaceOnly,
          CrownClassification.CrownInitiated,
          CrownClassification.Rejected,
        ]) {
          sim.grid.state[0] = CellState.Burning;
          sim.grid.ignitionTick[0] = 0;
          sim.grid.ignitionAttribution[0] = attribution;
          sim.grid.crownClassification[0] = crown;
          sim.tick = tick;
          scratch.fill(0);
          writeRasterCell(sim, 0, 'base', null, scratch);
          const expected = [...scratch];
          const actual = computeDataTexelColor(tick, 0, { state: CellState.Burning, ignitionTick: 0, attribution, crown });
          expect([...actual]).toEqual(expected);
        }
      }
    }
  });

  it('matches writeRasterCell for Burned cells (fixed tint, independent of tick/attribution/crown)', () => {
    const sim = engine();
    sim.grid.state[0] = CellState.Burned;
    const scratch = new Uint8Array(4);
    writeRasterCell(sim, 0, 'base', null, scratch);
    const actual = computeDataTexelColor(999, 7, { state: CellState.Burned, ignitionTick: 3, attribution: 2, crown: 1 });
    expect([...actual]).toEqual([...scratch]);
  });

  it('matches writeRasterCell for never-ignited Fuel cells in base mode (fully transparent)', () => {
    const sim = engine();
    const scratch = new Uint8Array(4); // fresh, zero-filled — matches writeRasterCell's untouched-RGB contract
    writeRasterCell(sim, 0, 'base', null, scratch);
    const actual = computeDataTexelColor(10, 0, { state: CellState.Fuel, ignitionTick: -1, attribution: 0, crown: 0 });
    expect([...actual]).toEqual([...scratch]);
  });
});

describe('shader ramp constants are generated from EMBER_RAMP/AGE_BUCKETS, not hand-duplicated', () => {
  it('glslVec3Array/glslFloatArray render literals parseable back to the same numbers', () => {
    const ramp: readonly [number, number, number][] = [[255, 236, 170], [1, 2, 3]];
    expect(glslVec3Array(ramp)).toBe('vec3[](vec3(255.0,236.0,170.0),vec3(1.0,2.0,3.0))');
    expect(glslFloatArray([0, 1, 3, 6, 10])).toBe('float[](0.0,1.0,3.0,6.0,10.0)');
  });

  it('the generated fragment shader source embeds the exact ramp literals the generators produce', () => {
    // FRAGMENT_SOURCE_DATA is built by interpolating glslVec3Array(EMBER_RAMP) and
    // glslFloatArray(AGE_BUCKETS) at module-load time, so this can only fail if the
    // ramp constants or the interpolation itself changed — there is no separate
    // hand-written literal to drift out of sync.
    const emberRamp: readonly [number, number, number][] = [
      [255, 236, 170], [255, 196, 92], [255, 122, 41], [255, 90, 31], [214, 58, 20], [176, 42, 16],
    ];
    expect(FRAGMENT_SOURCE_DATA).toContain(`const vec3 EMBER_RAMP[6] = ${glslVec3Array(emberRamp)};`);
    expect(FRAGMENT_SOURCE_DATA).toContain(`const float AGE_BUCKETS[5] = ${glslFloatArray([0, 1, 3, 6, 10])};`);
  });
});
