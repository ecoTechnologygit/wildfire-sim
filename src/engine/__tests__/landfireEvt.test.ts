import { describe, expect, it } from 'vitest';
import { applyEvtRaster } from '../data/landfireEvt';
import { SimGrid } from '../grid';
import { FBFM } from '../types';

describe('LF2024 EVT eligibility coverage', () => {
  it('maps signed thematic cells geographically and fails coverage when a burnable target receives nodata', () => {
    const grid = new SimGrid({ rows: 2, cols: 2, cellSizeM: 30, seed: 1, bbox: { west: 0, south: 0, east: 2, north: 2 } });
    grid.fuel.fill(FBFM.GR2);
    const uncovered = applyEvtRaster(grid, {
      data: new Int16Array([2011, -9999, 2033, 2034]), width: 2, height: 2, west: 0, north: 2, dLng: 1, dLat: 1, nodata: -9999,
    });
    expect(uncovered).toBe(1);
    expect([...grid.evt]).toEqual([2011, -9999, 2033, 2034]);
  });
});
