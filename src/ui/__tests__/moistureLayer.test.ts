import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../../engine/engine';
import { uniformDeadFuelMoisture, uniformElevation, uniformFuel } from '../../engine/data/synthetic';
import { CellState, ConstantEnvironmentField, DEFAULT_ENV, FBFM } from '../../engine/types';
import { writeRasterCell } from '../fireLayer';
import { MOISTURE_SCALES } from '../moistureLayer';

function engine(fuel = FBFM.GR2): SimulationEngine { return new SimulationEngine({ grid: { rows: 2, cols: 2, cellSizeM: 30, seed: 1, bbox: { west: -121, east: -120, south: 39, north: 40 } }, providers: { elevation: uniformElevation(), fuel: uniformFuel(fuel), deadFuelMoisture: uniformDeadFuelMoisture(0, 60, 40) }, factors: [], environmentField: new ConstantEnvironmentField(DEFAULT_ENV) }); }

describe('dead-fuel moisture raster composition', () => {
  it('documents fixed class endpoints and maps the endpoint colors', () => {
    expect(MOISTURE_SCALES['1h'].max).toBe(85); expect(MOISTURE_SCALES['10h'].max).toBe(60); expect(MOISTURE_SCALES['100h'].max).toBe(40);
    const sim = engine(); const pixels = new Uint8Array(16); writeRasterCell(sim, 0, 'moisture', null, pixels, '1h'); writeRasterCell(sim, 1, 'moisture', null, pixels, '10h'); writeRasterCell(sim, 2, 'moisture', null, pixels, '100h');
    expect([...pixels.slice(0, 3)]).toEqual(MOISTURE_SCALES['1h'].colors[0]); expect([...pixels.slice(4, 7)]).toEqual(MOISTURE_SCALES['10h'].colors.at(-1)); expect([...pixels.slice(8, 11)]).toEqual(MOISTURE_SCALES['100h'].colors.at(-1));
  });
  it('masks nonburnable cells and preserves burning/burned precedence', () => {
    const nonburnable = engine(FBFM.NB8); const transparent = new Uint8Array(4); writeRasterCell(nonburnable, 0, 'moisture', null, transparent, '100h'); expect(transparent[3]).toBe(0);
    const sim = engine(); const pixels = new Uint8Array(8); sim.grid.state[0] = CellState.Burning; sim.grid.ignitionTick[0] = 0; sim.grid.state[1] = CellState.Burned; writeRasterCell(sim, 0, 'moisture', null, pixels, '1h'); writeRasterCell(sim, 1, 'moisture', null, pixels, '1h'); expect(pixels[3]).toBe(255); expect([...pixels.slice(4, 7)]).toEqual([24, 19, 15]);
  });
});
