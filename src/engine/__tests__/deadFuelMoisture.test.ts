import { describe, expect, it } from 'vitest';
import { SimGrid } from '../grid';
import { benchmarkDeadFuelMoisture, uniformDeadFuelMoisture } from '../data/synthetic';

function grid(): SimGrid {
  return new SimGrid({
    rows: 2,
    cols: 3,
    cellSizeM: 30,
    seed: 1,
    bbox: { north: 1, south: 0, east: 1, west: 0 },
  });
}

describe('dead-fuel moisture provider contract', () => {
  it('fills the three time-lag classes in percent dry mass', () => {
    const target = grid();
    uniformDeadFuelMoisture(4.5, 10, 22).fill(target);
    expect([...target.deadFuelMoisture1hPct]).toEqual([4.5, 4.5, 4.5, 4.5, 4.5, 4.5]);
    expect([...target.deadFuelMoisture10hPct]).toEqual([10, 10, 10, 10, 10, 10]);
    expect([...target.deadFuelMoisture100hPct]).toEqual([22, 22, 22, 22, 22, 22]);
  });

  it('uses an explicitly test-only deterministic 6/7/8 benchmark fixture', () => {
    const first = grid();
    const second = grid();
    benchmarkDeadFuelMoisture.fill(first);
    benchmarkDeadFuelMoisture.fill(second);
    expect(first.deadFuelMoisture1hPct).toEqual(second.deadFuelMoisture1hPct);
    expect(first.deadFuelMoisture10hPct).toEqual(second.deadFuelMoisture10hPct);
    expect(first.deadFuelMoisture100hPct).toEqual(second.deadFuelMoisture100hPct);
    expect(first.deadFuelMoisture1hPct[0]).toBe(6);
    expect(first.deadFuelMoisture10hPct[0]).toBe(7);
    expect(first.deadFuelMoisture100hPct[0]).toBe(8);
  });
});
