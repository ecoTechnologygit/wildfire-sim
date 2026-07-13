import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../../engine/engine';
import { benchmarkDeadFuelMoisture, uniformElevation, uniformFuel } from '../../engine/data/synthetic';
import { ConstantEnvironmentField, DEFAULT_ENV, FBFM, CellState } from '../../engine/types';
import {
  VIRIDIS_LUT,
  buildElevationColorScale,
  elevationLegendTicks,
  elevationLutIndex,
} from '../elevationLayer';
import { writeRasterCell } from '../fireLayer';

function engine(): SimulationEngine {
  return new SimulationEngine({
    grid: { rows: 2, cols: 2, cellSizeM: 30, seed: 1, bbox: { west: 0, south: 0, east: 1, north: 1 } },
    providers: { elevation: uniformElevation(), fuel: uniformFuel(FBFM.GR2), deadFuelMoisture: benchmarkDeadFuelMoisture },
    factors: [],
    environmentField: new ConstantEnvironmentField(DEFAULT_ENV),
  });
}

function perceptualLightness(red: number, green: number, blue: number): number {
  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const y = 0.2126729 * linear(red) + 0.7151522 * linear(green) + 0.072175 * linear(blue);
  const epsilon = 216 / 24389;
  const kappa = 24389 / 27;
  return 116 * (y > epsilon ? Math.cbrt(y) : (kappa * y + 16) / 116) - 16;
}

describe('Viridis local elevation scale', () => {
  it('uses exact standard endpoints and clamps out-of-range values', () => {
    expect([...VIRIDIS_LUT.slice(0, 3)]).toEqual([0x44, 0x01, 0x54]);
    expect([...VIRIDIS_LUT.slice(-3)]).toEqual([0xfd, 0xe7, 0x25]);
    expect(elevationLutIndex(-100, 0, 10)).toBe(0);
    expect(elevationLutIndex(100, 0, 10)).toBe(255);
    expect(elevationLutIndex(5, 0, 10)).toBe(128);
  });

  it('contains a complete fixed table with strictly increasing perceptual lightness', () => {
    expect(VIRIDIS_LUT).toHaveLength(256 * 3);
    let previous = perceptualLightness(VIRIDIS_LUT[0], VIRIDIS_LUT[1], VIRIDIS_LUT[2]);
    for (let index = 1; index < 256; index++) {
      const offset = index * 3;
      const current = perceptualLightness(
        VIRIDIS_LUT[offset],
        VIRIDIS_LUT[offset + 1],
        VIRIDIS_LUT[offset + 2],
      );
      expect(current, `Viridis lightness at index ${index}`).toBeGreaterThan(previous);
      previous = current;
    }
  });

  it('normalizes negative values locally without mutating full-precision model values', () => {
    const values = new Float32Array([-20.25, -10, 5.5, 30.75]);
    const before = [...values];
    const scale = buildElevationColorScale(values);
    expect(scale.minM).toBe(-20.25);
    expect(scale.maxM).toBe(30.75);
    expect([...scale.rgba.slice(0, 3)]).toEqual([0x44, 0x01, 0x54]);
    expect([...scale.rgba.slice(-4, -1)]).toEqual([0xfd, 0xe7, 0x25]);
    expect([...values]).toEqual(before);
  });

  it('recomputes bounds for replacement generations and reuses a same-sized texture', () => {
    const first = buildElevationColorScale(new Float32Array([0, 1, 2, 3]));
    const second = buildElevationColorScale(new Float32Array([-100, -50, 0, 100]), first.rgba);
    expect(second.rgba).toBe(first.rgba);
    expect([second.minM, second.maxM]).toEqual([-100, 100]);
  });

  it('uses one midpoint swatch/value for flat terrain and five adaptive ticks otherwise', () => {
    const flat = buildElevationColorScale(new Float32Array([12.5, 12.5]));
    expect(flat.flat).toBe(true);
    expect([...flat.rgba.slice(0, 3)]).toEqual([...VIRIDIS_LUT.slice(128 * 3, 128 * 3 + 3)]);
    expect(elevationLegendTicks(12.5, 12.5)).toHaveLength(1);
    const ticks = elevationLegendTicks(-0.02, 0.02);
    expect(ticks.map((tick) => tick.label)).toEqual(['-0.02 m', '-0.01 m', '0.00 m', '0.01 m', '0.02 m']);
  });
});

describe('fire composition precedence', () => {
  it('keeps active and burned cells above both elevation and fuel tint', () => {
    const sim = engine();
    const elevation = buildElevationColorScale(new Float32Array([0, 1, 2, 3]));
    const output = new Uint8Array(16);
    sim.grid.state[0] = CellState.Burning;
    sim.grid.ignitionTick[0] = 0;
    sim.grid.state[1] = CellState.Burned;
    writeRasterCell(sim, 0, 'elevation', elevation, output);
    writeRasterCell(sim, 1, 'elevation', elevation, output);
    expect(output[3]).toBe(255);
    expect([...output.slice(4, 8)]).toEqual([24, 19, 15, 214]);
    writeRasterCell(sim, 0, 'fuel', elevation, output);
    writeRasterCell(sim, 1, 'fuel', elevation, output);
    expect(output[3]).toBe(255);
    expect([...output.slice(4, 8)]).toEqual([24, 19, 15, 214]);
  });
});
