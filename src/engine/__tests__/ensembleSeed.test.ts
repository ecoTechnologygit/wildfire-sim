import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../engine';
import { bboxFromCenter, gridConfigFromBBox } from '../grid';
import { benchmarkDeadFuelMoisture, syntheticFuel, uniformElevation } from '../data/synthetic';
import { ConstantEnvironmentField, DEFAULT_ENV, type GridConfig } from '../types';

const SIZE = 24;

function baseGrid(seed: number, simSeed?: number): GridConfig {
  const bbox = bboxFromCenter(39.76, -121.6, SIZE * 60);
  const grid = gridConfigFromBBox(bbox, seed, SIZE);
  return simSeed === undefined ? grid : { ...grid, simSeed };
}

function buildEngine(grid: GridConfig): SimulationEngine {
  return new SimulationEngine({
    grid,
    tuning: { spreadScale: 1, maxSpreadProb: 0.9 },
    environmentField: new ConstantEnvironmentField({ ...DEFAULT_ENV, windSpeedMps: 6, windFromDeg: 240 }),
    providers: { elevation: uniformElevation(500), fuel: syntheticFuel, deadFuelMoisture: benchmarkDeadFuelMoisture },
    factors: [],
  });
}

function ignitionHash(grid: SimulationEngine['grid']): string {
  let hash = 2166136261;
  for (const value of grid.ignitionTick) hash = Math.imul(hash ^ (value | 0), 16777619);
  return (hash >>> 0).toString(16);
}

async function runToHorizon(grid: GridConfig, ticks: number): Promise<SimulationEngine> {
  const engine = buildEngine(grid);
  await engine.ready;
  engine.ignite(SIZE >> 1, SIZE >> 1);
  for (let t = 0; t < ticks; t++) engine.step();
  return engine;
}

describe('T12 seed identity split', () => {
  it('varying simSeed leaves every grid.seed-derived normalized artifact byte-identical', async () => {
    const a = buildEngine(baseGrid(4242, 1));
    const b = buildEngine(baseGrid(4242, 987_654_321));
    await Promise.all([a.ready, b.ready]);
    expect(new Uint8Array(a.grid.fuel)).toEqual(new Uint8Array(b.grid.fuel));
    expect(new Float32Array(a.grid.elevation)).toEqual(new Float32Array(b.grid.elevation));
  });

  it('varying simSeed changes the simulated spread stream', async () => {
    const a = await runToHorizon(baseGrid(4242, 1), 6);
    const b = await runToHorizon(baseGrid(4242, 987_654_321), 6);
    expect(ignitionHash(a.grid)).not.toBe(ignitionHash(b.grid));
  });

  it('omitting simSeed reproduces the identical stream to an explicit simSeed === seed', async () => {
    const omitted = await runToHorizon(baseGrid(4242), 6);
    const explicit = await runToHorizon(baseGrid(4242, 4242), 6);
    expect(omitted.grid.simSeed).toBe(omitted.grid.seed);
    expect(ignitionHash(omitted.grid)).toBe(ignitionHash(explicit.grid));
  });

  it('two runs with the identical (seed, simSeed) pair are bit-for-bit identical', async () => {
    const first = await runToHorizon(baseGrid(19, 55), 8);
    const second = await runToHorizon(baseGrid(19, 55), 8);
    expect(ignitionHash(first.grid)).toBe(ignitionHash(second.grid));
    expect(Array.from(first.grid.ignitionTick)).toEqual(Array.from(second.grid.ignitionTick));
  });
});
