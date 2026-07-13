import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../../engine/engine';
import { uniformDeadFuelMoisture, uniformElevation, uniformFuel } from '../../engine/data/synthetic';
import { CellState, ConstantEnvironmentField, DEFAULT_ENV, FBFM } from '../../engine/types';
import { writeRasterCell } from '../fireLayer';
import { MOISTURE_SCALES, writeMoistureColor } from '../moistureLayer';

function engine(fuel = FBFM.GR2): SimulationEngine { return new SimulationEngine({ grid: { rows: 2, cols: 2, cellSizeM: 30, seed: 1, bbox: { west: -121, east: -120, south: 39, north: 40 } }, providers: { elevation: uniformElevation(), fuel: uniformFuel(fuel), deadFuelMoisture: uniformDeadFuelMoisture(0, 60, 40) }, factors: [], environmentField: new ConstantEnvironmentField(DEFAULT_ENV) }); }

describe('dead-fuel moisture raster composition', () => {
  it('uses fixed min/max, intermediate interpolation, and clamping for every class', () => {
    const sim = engine(); const pixels = new Uint8Array(16);
    for (const [index, moistureClass, maximum] of [[0, '1h', 85], [1, '10h', 60], [2, '100h', 40]] as const) {
      expect(MOISTURE_SCALES[moistureClass].max).toBe(maximum);
      const array = moistureClass === '1h' ? sim.grid.deadFuelMoisture1hPct : moistureClass === '10h' ? sim.grid.deadFuelMoisture10hPct : sim.grid.deadFuelMoisture100hPct;
      array[index] = maximum / 2; writeMoistureColor(sim.grid, index, moistureClass, pixels); expect([...pixels.slice(index * 4, index * 4 + 3)]).toEqual([154, 166, 94]);
      array[index] = -1; writeMoistureColor(sim.grid, index, moistureClass, pixels); expect([...pixels.slice(index * 4, index * 4 + 3)]).toEqual(MOISTURE_SCALES[moistureClass].colors[0]);
      array[index] = maximum + 1; writeMoistureColor(sim.grid, index, moistureClass, pixels); expect([...pixels.slice(index * 4, index * 4 + 3)]).toEqual(MOISTURE_SCALES[moistureClass].colors.at(-1));
    }
  });
  it('masks every nonburnable model and preserves exact burning/burned precedence', () => {
    for (const fuel of [91, 92, 93, 98, 99]) { const nonburnable = engine(fuel); const transparent = new Uint8Array(4); writeRasterCell(nonburnable, 0, 'moisture', null, transparent, '100h'); expect(transparent[3]).toBe(0); }
    const sim = engine(); const pixels = new Uint8Array(8); sim.grid.state[0] = CellState.Burning; sim.grid.ignitionTick[0] = 0; sim.grid.state[1] = CellState.Burned; writeRasterCell(sim, 0, 'moisture', null, pixels, '1h'); writeRasterCell(sim, 1, 'moisture', null, pixels, '1h'); expect([...pixels.slice(0, 4)]).toEqual([243, 227, 170, 255]); expect([...pixels.slice(4, 8)]).toEqual([24, 19, 15, 214]);
  });
});
